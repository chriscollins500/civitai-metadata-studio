import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { releaseRepository } from "../site/release-links.mjs";

const languages = ["actions", "javascript-typescript"];
const api = `https://api.github.com/repos/${releaseRepository}/code-scanning/`;
const shaPattern = /^[a-f0-9]{40}$/u;
const sarifIdPattern = /^[a-z0-9_-]{1,128}$/iu;
const pollingDelays = [0, 3_000, 7_000, 15_000, 25_000, 40_000];
const maxBytes = 64 * 1024;

export function codeqlEventRevision(env) {
  const { GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_SHA: sha } = env;
  const validRef = event === "pull_request" ? /^refs\/pull\/[1-9]\d*\/merge$/u.test(ref) :
    ["push", "schedule", "workflow_dispatch"].includes(event) && ref === "refs/heads/main";
  if (repository !== releaseRepository || !validRef || !shaPattern.test(sha)) {
    throw new Error("CodeQL evidence requires this repository's exact PR merge revision or a main-branch revision.");
  }
  return { ref, sha };
}

async function getJson(endpoint, { token, fetchResponse, signal }) {
  let response;
  try {
    response = await fetchResponse(endpoint, {
      redirect: "manual", credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${token}`
      }
    });
  } catch {
    throw new Error("GitHub code-scanning evidence request failed or timed out.");
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`GitHub code-scanning evidence returned HTTP ${response.status}; check scan access, then rerun.`);
  }
  if (!response.body || response.headers.has("link")) {
    await response.body?.cancel();
    throw new Error("GitHub returned incomplete code-scanning evidence.");
  }
  const parts = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error("too large");
      parts.push(chunk);
    }
    return JSON.parse(Buffer.concat(parts, size).toString("utf8"));
  } catch {
    throw new Error("GitHub code-scanning evidence is malformed, incomplete, or larger than 64 KiB.");
  }
}

async function verifyScan({ language, sarifId }, { ref, sha }, options) {
  const category = `/language:${language}`;
  const analyses = new URL("analyses", api);
  analyses.searchParams.set("sarif_id", sarifId);
  analyses.searchParams.set("per_page", "5");
  for (const wait of pollingDelays) {
    if (wait) await options.pause(wait, undefined, { signal: options.signal });
    options.signal.throwIfAborted();
    const upload = await getJson(new URL(`sarifs/${sarifId}`, api), options);
    if (upload?.processing_status === "pending") continue;
    if (upload?.processing_status !== "complete") {
      throw new Error(`CodeQL ${language} upload failed or GitHub returned an unknown processing state.`);
    }
    // Ignore link targets returned by the API. Query this same repository and upload ID only.
    options.signal.throwIfAborted();
    const records = await getJson(analyses, options);
    if (Array.isArray(records) && records.length === 0) continue; // Processing and indexing may finish at different times.
    const record = records?.[0];
    if (!Array.isArray(records) || records.length !== 1 ||
        record?.ref !== ref || record.commit_sha !== sha || record.sarif_id !== sarifId ||
        ![category, `${category}/`].includes(record.category) || record.tool?.name !== "CodeQL" ||
        record.error !== "" || !Number.isSafeInteger(record.rules_count) || record.rules_count < 1 ||
        !Number.isSafeInteger(record.id) || record.id < 1) {
      throw new Error(`CodeQL ${language} evidence does not identify one completed analysis for this exact revision and language.`);
    }
    return { language, analysis: record.id, rules: record.rules_count };
  }
  throw new Error(`CodeQL ${language} evidence did not become ready within the bounded wait; rerun after indexing.`);
}

export async function verifyCodeqlEvidence(env, { token, fetchResponse = fetch, pause = delay } = {}) {
  const revision = codeqlEventRevision(env);
  const scans = languages.map((language, index) => {
    const prefix = index ? "STUDIO_CODEQL_JAVASCRIPT" : "STUDIO_CODEQL_ACTIONS";
    const sarifId = env[`${prefix}_SARIF`];
    if (env[`${prefix}_RESULT`] !== "success" || typeof sarifId !== "string" || !sarifIdPattern.test(sarifId)) {
      throw new Error(`CodeQL ${language} must succeed and deliver an upload ID; skipped, neutral or missing results are not sufficient.`);
    }
    return { language, sarifId };
  });
  if (scans[0].sarifId === scans[1].sarifId) throw new Error("CodeQL languages must supply two distinct uploads.");
  if (!token) throw new Error("CodeQL evidence requires the read-only GitHub Actions token.");
  const stop = new AbortController();
  const verified = await Promise.all(scans.map(scan => verifyScan(scan, revision, { token, fetchResponse, pause, signal: stop.signal })))
    .catch(error => { stop.abort(); throw error; });
  if (verified[0].analysis === verified[1].analysis) throw new Error("CodeQL languages must resolve to distinct analyses.");
  return verified;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyCodeqlEvidence(process.env, { token: process.env.GH_TOKEN }).then(results => {
    for (const { language, analysis, rules } of results) {
      console.log(`CodeQL evidence: ${language}, processed analysis ${analysis}, ${rules} rules.`);
    }
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
