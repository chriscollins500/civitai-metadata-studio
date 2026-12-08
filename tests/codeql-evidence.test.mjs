import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { codeqlEventRevision, verifyCodeqlEvidence } from "../scripts/verify-codeql-evidence.mjs";
import { releaseRepository } from "../site/release-links.mjs";

const revision = { ref: "refs/pull/42/merge", sha: "a".repeat(40) };
const env = {
  GITHUB_REPOSITORY: releaseRepository,
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_REF: revision.ref,
  GITHUB_SHA: revision.sha,
  STUDIO_CODEQL_ACTIONS_RESULT: "success",
  STUDIO_CODEQL_ACTIONS_SARIF: "fixture-actions",
  STUDIO_CODEQL_JAVASCRIPT_RESULT: "success",
  STUDIO_CODEQL_JAVASCRIPT_SARIF: "fixture-javascript"
};

function fixture({ editRecord = record => record, status = () => "complete", analyses = record => [record] } = {}) {
  const calls = [];
  const fetchResponse = async (url, options) => {
    assert.equal(url.origin, "https://api.github.com");
    assert.ok(url.pathname.startsWith(`/repos/${releaseRepository}/code-scanning/`));
    assert.equal(options.redirect, "manual");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers.Authorization, "Bearer synthetic-proof-token");
    calls.push(url.pathname + url.search);
    const id = url.searchParams.get("sarif_id") ?? url.pathname.split("/").at(-1);
    assert.ok(["fixture-actions", "fixture-javascript"].includes(id));
    if (url.pathname.includes("/sarifs/")) {
      const state = status(id);
      return typeof state === "number" ? new Response("", { status: state }) :
        Response.json({ processing_status: state, analyses_url: "https://ignore-this.example.invalid" });
    }
    const actions = id === "fixture-actions";
    const record = editRecord({
      ref: revision.ref, commit_sha: revision.sha, sarif_id: id, error: "",
      tool: { name: "CodeQL" }, category: actions ? "/language:actions/" : "/language:javascript-typescript",
      rules_count: 23, id: actions ? 4001 : 4002
    });
    const response = analyses(record);
    return response instanceof Response ? response : Response.json(response);
  };
  return { calls, fetchResponse };
}
const options = fetchResponse => ({ token: "synthetic-proof-token", fetchResponse, pause: async () => {} });

test("CodeQL evidence requires the correct repository and event revision", () => {
  assert.deepEqual(codeqlEventRevision(env), revision);
  for (const event of ["push", "schedule", "workflow_dispatch"]) {
    assert.equal(codeqlEventRevision({ ...env, GITHUB_EVENT_NAME: event, GITHUB_REF: "refs/heads/main" }).ref, "refs/heads/main");
  }
  for (const change of [
    { GITHUB_REPOSITORY: "other/test" }, { GITHUB_EVENT_NAME: "pull_request_target" },
    { GITHUB_REF: "refs/pull/42/head" }, { GITHUB_SHA: "abc123" },
    ...["push", "schedule", "workflow_dispatch"].map(GITHUB_EVENT_NAME => ({ GITHUB_EVENT_NAME }))
  ]) assert.throws(() => codeqlEventRevision({ ...env, ...change }), /exact PR merge revision/);
});

test("CodeQL gate confirms both uploads and accepts valid scans with no findings requirement", async () => {
  const { calls, fetchResponse } = fixture();
  assert.deepEqual(await verifyCodeqlEvidence(env, options(fetchResponse)), [
    { language: "actions", analysis: 4001, rules: 23 },
    { language: "javascript-typescript", analysis: 4002, rules: 23 }
  ]);
  assert.equal(calls.length, 4);
});

test("CodeQL gate rejects the observed neutral warning, missing outputs and skipped scan before going online", async () => {
  const { calls, fetchResponse } = fixture();
  for (const edit of [
    { STUDIO_CODEQL_ACTIONS_RESULT: "neutral" }, { STUDIO_CODEQL_JAVASCRIPT_RESULT: "skipped" },
    { STUDIO_CODEQL_JAVASCRIPT_RESULT: "cancelled" }, { STUDIO_CODEQL_ACTIONS_RESULT: "failure" },
    { STUDIO_CODEQL_JAVASCRIPT_SARIF: "" }, { STUDIO_CODEQL_JAVASCRIPT_SARIF: "elsewhere/../fake" }
  ]) await assert.rejects(verifyCodeqlEvidence({ ...env, ...edit }, options(fetchResponse)), /must succeed and deliver/);
  await assert.rejects(verifyCodeqlEvidence({ ...env, STUDIO_CODEQL_JAVASCRIPT_SARIF: "fixture-actions" }, options(fetchResponse)), /distinct uploads/);
  await assert.rejects(verifyCodeqlEvidence(env, { fetchResponse }), /read-only GitHub Actions token/);
  assert.equal(calls.length, 0);
});

test("CodeQL gate allows bounded processing and indexing delays, never accepting pending or missing evidence", async () => {
  let uploads = 0, reads = 0;
  const { fetchResponse } = fixture({
    status: id => id === "fixture-actions" && !uploads++ ? "pending" : "complete",
    analyses: record => record.id === 4001 && !reads++ ? [] : [record]
  });
  assert.equal((await verifyCodeqlEvidence(env, options(fetchResponse))).length, 2);
  const staysPending = fixture({ status: () => "pending" });
  await assert.rejects(verifyCodeqlEvidence(env, options(staysPending.fetchResponse)), /bounded wait/);
  assert.equal(staysPending.calls.length, 12);
});

test("CodeQL gate refuses stale SHAs, other refs or categories, wrong tool, and empty or ambiguous analyses", async () => {
  for (const edit of [
    { commit_sha: "b".repeat(40) }, { ref: "refs/pull/43/merge" }, { tool: { name: "Other tool" } },
    { category: "/language:other" }, { sarif_id: "other-upload" }, { rules_count: 0 }, { error: "incomplete" }
  ]) {
    const { fetchResponse } = fixture({ editRecord: record => ({ ...record, ...edit }) });
    await assert.rejects(verifyCodeqlEvidence(env, options(fetchResponse)), /exact revision and language/);
  }
  for (const analyses of [record => [record, record], () => ({ unexpected: [] })]) {
    const { fetchResponse } = fixture({ analyses });
    await assert.rejects(verifyCodeqlEvidence(env, options(fetchResponse)), /exact revision and language/);
  }
});

test("CodeQL gate rejects failed uploads and 429, and stops sibling polling once evidence is denied", async () => {
  const denied = fixture({ status: id => id === "fixture-actions" ? 429 : "pending" });
  await assert.rejects(verifyCodeqlEvidence(env, options(denied.fetchResponse)), /HTTP 429/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(denied.calls.length, 2);
  const failed = fixture({ status: () => "failed" });
  await assert.rejects(verifyCodeqlEvidence(env, options(failed.fetchResponse)), /upload failed/);
});

test("CodeQL gate treats redirected, paginated, bad JSON and oversized API responses as failures", async () => {
  for (const [response, pattern] of [
    [() => new Response("", { status: 302, headers: { Location: "https://example.invalid" } }), /HTTP 302/],
    [() => Response.json([], { headers: { Link: '<https://example.invalid>; rel="next"' } }), /incomplete code-scanning/],
    [() => new Response("not-json"), /malformed/],
    [() => new Response("x".repeat(65_537)), /larger than 64 KiB/]
  ]) {
    const { fetchResponse } = fixture({ analyses: response });
    await assert.rejects(verifyCodeqlEvidence(env, options(fetchResponse)), pattern);
  }
});

test("CodeQL rollout adds a source-bound gate and native scan policy without weakening the live rules profile", async () => {
  const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const profile = JSON.parse(await read(".github/repository/codeql-evidence-ruleset-proposed.json"));
  const live = JSON.parse(await read(".github/repository/main-ruleset.json"));
  const workflow = await read(".github/workflows/codeql.yml");
  assert.deepEqual(profile.conditions, live.conditions);
  assert.deepEqual(profile.bypass_actors, []);
  assert.equal(profile.enforcement, "active");
  assert.deepEqual(profile.rules, [
    { type: "required_status_checks", parameters: {
      strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
      required_status_checks: [{ context: "CodeQL evidence", integration_id: 15368 }]
    } },
    { type: "code_scanning", parameters: { code_scanning_tools: [
      { tool: "CodeQL", alerts_threshold: "errors", security_alerts_threshold: "high_or_higher" }
    ] } }
  ]);
  assert.match(workflow, /^on:\s+pull_request:\s+branches: \[main\]/mu);
  assert.match(workflow, /^  schedule:\s+(?:#[^\r\n]+\s+)?- cron: "43 12 \* \* 0"/mu);
  assert.match(workflow, /STUDIO_CODEQL_LANGUAGE: actions\s+[\s\S]+STUDIO_CODEQL_LANGUAGE: javascript-typescript/u);
  assert.match(workflow, /name: CodeQL evidence\s+needs: \[actions, javascript\]\s+if: \$\{\{ always\(\) \}\}/u);
  const gate = workflow.slice(workflow.indexOf("  evidence:"));
  assert.match(gate, /security-events: read/u);
  assert.match(gate, /ref: \$\{\{ github.event.pull_request.base.sha \|\| github.sha \}\}/u);
  assert.match(gate, /run: node --use-system-ca scripts\/verify-codeql-evidence\.mjs/u);
  assert.doesNotMatch(gate, /:\s+write|secrets\.|continue-on-error/u);
  assert.doesNotMatch(workflow, /pull_request_target|continue-on-error|paths-ignore|paths:/u);
});
