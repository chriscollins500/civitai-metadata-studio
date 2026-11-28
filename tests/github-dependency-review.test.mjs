import test from "node:test";
import assert from "node:assert/strict";
import { pullRequestRange, reviewDependencyRange } from "../scripts/review-dependencies.mjs";

const base = "b".repeat(40), head = "a".repeat(40);
const repo = "chriscollins500/civitai-metadata-studio";
const manifest = "automation/package-lock.json";
const clean = { change_type: "added", name: "synthetic-package", version: "3.0.0", manifest, vulnerabilities: [] };
const advisory = { severity: "low", advisory_ghsa_id: "GHSA-abcd-efgh-2345" };
const response = changes => Response.json(changes);
const run = (fetchResponse, options = {}) => reviewDependencyRange(base, head, { token: "synthetic-read-only", fetchResponse, ...options });

test("Dependency Review accepts a safe addition and ignores a removed vulnerable version", async () => {
  let calls = 0;
  const result = await run((url, options) => {
    calls += 1;
    assert.equal(url, `https://api.github.com/repos/${repo}/dependency-graph/compare/${base}...${head}`);
    assert.equal(options.headers.Authorization, "Bearer synthetic-read-only");
    assert.equal(options.redirect, "manual");
    assert.equal(options.credentials, "omit");
    return response([clean, { ...clean, version: "2.0.0", change_type: "removed", vulnerabilities: [advisory] }]);
  });
  assert.deepEqual(result, { changes: 2, added: 1 });
  assert.equal(calls, 1);
});

test("Dependency Review blocks a newly added version with a known advisory", async () => {
  const risky = { ...clean, vulnerabilities: [advisory], name: "synthetic\n::warning::data, not a command" };
  await assert.rejects(run(() => response([risky])), error => {
    assert.match(error.message, /blocked 1 known advisory match/);
    assert.match(error.message, /GHSA-abcd-efgh-2345/);
    assert.match(error.message, /automation\/package-lock\.json/);
    assert.doesNotMatch(error.message, /\n::warning::/);
    return true;
  });
});

test("snapshot indexing waits only on the documented warning and stops on a fixed budget", async () => {
  const indexing = () => Response.json([], { headers: { "x-github-dependency-graph-snapshot-warnings": "d2FpdA==" } });
  const pauses = [];
  let requests = 0;
  assert.deepEqual(await run(() => ++requests === 1 ? indexing() : response([clean]), { pause: ms => pauses.push(ms) }), { changes: 1, added: 1 });
  assert.deepEqual(pauses, [5000]);
  const waits = [];
  await assert.rejects(run(indexing, { pause: ms => waits.push(ms) }), /snapshots did not become ready/);
  assert.deepEqual(waits, [5000, 10000]);
});

test("a failed, oversized or incomplete GitHub response never supplies a passing review", async () => {
  for (const status of [302, 403, 404, 429, 500]) {
    let calls = 0;
    await assert.rejects(run(() => { calls += 1; return new Response(null, { status }); }), new RegExp(`HTTP ${status}`));
    assert.equal(calls, 1);
  }
  await assert.rejects(run(() => new Response("{")), /valid dependency comparison JSON/);
  await assert.rejects(run(() => new Response(" ".repeat(1024 * 1024 + 1))), /exceeds 1 MiB/);
  await assert.rejects(run(() => Response.json([], { headers: { Link: "<https://example.invalid>; rel=next" } })), /incomplete dependency comparison/);
  await assert.rejects(run(() => response({ data: [] })), /dependency change list/);
  await assert.rejects(run(() => response([{ ...clean, vulnerabilities: undefined }])), /unknown dependency change/);
  await assert.rejects(run(() => response([{ ...clean, vulnerabilities: [{ ...advisory, severity: "unknown" }] }])), /unrecognized dependency advisory/);
});

test("the workflow reads only full SHAs from PR events targeting this repository's main", async () => {
  const event = { repository: { full_name: repo }, pull_request: { base: { repo: { full_name: repo }, sha: base, ref: "main" }, head: { sha: head } } };
  assert.deepEqual(pullRequestRange(event), [base, head]);
  for (const candidate of [null, { ...event, repository: { full_name: "example/fork" } }, { ...event, pull_request: { ...event.pull_request, base: { ...event.pull_request.base, ref: "other" } } }]) {
    assert.throws(() => pullRequestRange(candidate), /into this repository's main/);
  }
  const noNetwork = () => assert.fail("Unreviewed ref or missing token reached GitHub");
  await assert.rejects(reviewDependencyRange("main", head, { token: "test", fetchResponse: noNetwork }), /full GitHub commit SHAs/);
  await assert.rejects(reviewDependencyRange(base, head, { fetchResponse: noNetwork }), /read-only GitHub Actions token/);
});
