import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { releaseRepository } from "../site/release-links.mjs";

const sha = /^[a-f0-9]{40}$/u;
const severities = new Set(["low", "moderate", "high", "critical"]);
const snapshotWarnings = "x-github-dependency-graph-snapshot-warnings";
const maxBytes = 1024 * 1024;

export function pullRequestRange(event) {
  const pr = event?.pull_request;
  if (event?.repository?.full_name !== releaseRepository || pr?.base?.repo?.full_name !== releaseRepository || pr.base.ref !== "main") {
    throw new Error("Dependency Review requires a pull request into this repository's main branch.");
  }
  return [pr.base.sha, pr.head?.sha];
}

async function decodeChanges(response) {
  if (!response.body || response.headers.has("link")) {
    await response.body?.cancel();
    throw new Error("GitHub returned an incomplete dependency comparison.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error("The dependency comparison exceeds 1 MiB; split the pull request.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
  catch { throw new Error("GitHub did not return valid dependency comparison JSON."); }
}

function evaluate(changes) {
  if (!Array.isArray(changes)) throw new Error("GitHub did not return a dependency change list.");
  const findings = [];
  let added = 0;
  for (const item of changes) {
    if (item?.change_type === "removed") continue;
    if (item?.change_type !== "added" || typeof item.name !== "string" || typeof item.version !== "string" || typeof item.manifest !== "string" || !Array.isArray(item.vulnerabilities)) {
      throw new Error("GitHub returned an incomplete or unknown dependency change.");
    }
    added += 1;
    for (const advisory of item.vulnerabilities) {
      if (!severities.has(advisory?.severity) || typeof advisory.advisory_ghsa_id !== "string" || !/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/u.test(advisory.advisory_ghsa_id)) {
        throw new Error("GitHub returned an unrecognized dependency advisory; review the pull request on GitHub.");
      }
      findings.push({ name: item.name, version: item.version, manifest: item.manifest, severity: advisory.severity, advisory: advisory.advisory_ghsa_id });
    }
  }
  return { added, changes: changes.length, findings };
}

export async function reviewDependencyRange(base, head, { token, fetchResponse = fetch, pause = delay } = {}) {
  if (![base, head].every(ref => typeof ref === "string" && sha.test(ref))) throw new Error("Expected full GitHub commit SHAs for both dependency snapshots.");
  if (!token) throw new Error("Dependency Review requires the read-only GitHub Actions token for this repository.");
  const endpoint = `https://api.github.com/repos/${releaseRepository}/dependency-graph/compare/${base}...${head}`;
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${token}` };
  // Wait only for GitHub's snapshot-indexing signal, never for HTTP errors or rate limits.
  const pauses = [0, 5_000, 10_000];
  for (const milliseconds of pauses) {
    if (milliseconds) await pause(milliseconds);
    const response = await fetchResponse(endpoint, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(10_000), headers });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`GitHub dependency comparison returned HTTP ${response.status}; confirm graph availability and read permission, then rerun.`);
    }
    if (response.headers.get(snapshotWarnings)?.trim()) { await response.body?.cancel(); continue; }
    const result = evaluate(await decodeChanges(response));
    if (result.findings.length) {
      // Do not allow dependency metadata to become a workflow command.
      const diagnostics = result.findings.slice(0, 20).map(item => JSON.stringify(item));
      throw new Error(`Dependency Review blocked ${result.findings.length} known advisory match(es) for added versions. Update or remove the affected versions.\n${diagnostics.join("\n")}`);
    }
    return { changes: result.changes, added: result.added };
  }
  throw new Error("GitHub dependency snapshots did not become ready; rerun Dependency Review after indexing finishes.");
}

async function main() {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request" || !process.env.GITHUB_EVENT_PATH) throw new Error("Run Dependency Review in the pull_request workflow.");
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  const [base, head] = pullRequestRange(event);
  const result = await reviewDependencyRange(base, head, { token: process.env.GH_TOKEN });
  console.log(`Dependency Review: ${result.changes} graph change(s), ${result.added} added version(s), no known advisory matches.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
