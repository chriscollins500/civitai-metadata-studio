import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { siteOutput, validateReleaseEvidence } from "./build-site.mjs";
import { checkSite } from "./check-site.mjs";
import { RELEASE_ASSETS } from "./release-attestation.mjs";
import { createSiteServer } from "./serve-site.mjs";
import { pages, project } from "../site/content.mjs";
import { publicFiles } from "../site/contract.mjs";
import { releaseAttestationArgs, releaseDownloadUrl, releaseWorkflow } from "../site/release-links.mjs";

const httpDeadline = 15_000;
const siteDeadline = 25_000;
const fetchOptions = { redirect: "manual", credentials: "omit", cache: "no-store" };
const cdnOrigin = "https://release-assets.githubusercontent.com";
const mime = {
  html: ["text/html"], css: ["text/css"], js: ["text/javascript", "application/javascript"],
  json: ["application/json"], svg: ["image/svg+xml"], png: ["image/png"],
  xml: ["application/xml", "text/xml"], txt: ["text/plain"]
};

const publicRoutes = publicFiles.filter(name => name !== ".nojekyll").map(file => ({
  file, route: pages.find(page => page.path === file)?.route ?? (file === "app/index.html" ? "app/" : file), status: 200
}));
const routeChecks = [...publicRoutes, { file: "404.html", route: "__studio-verifier__/missing/", status: 404 }];

class ByteMismatch extends Error {}

async function badResponse(response, message) {
  await response.body?.cancel().catch(() => {});
  throw new Error(message);
}

async function readExact(response, expected, label, keepBytes = false) {
  if (!response.body) throw new Error(`${label}: missing response body.`);
  const hash = createHash("sha256");
  const content = keepBytes ? Buffer.alloc(expected.bytes) : undefined;
  let bytes = 0;
  for await (const chunk of response.body) {
    if (bytes + chunk.byteLength > expected.bytes) throw new ByteMismatch(`${label}: response exceeds the expected ${expected.bytes} bytes.`);
    hash.update(chunk);
    content?.set(chunk, bytes);
    bytes += chunk.byteLength;
  }
  if (bytes !== expected.bytes) throw new ByteMismatch(`${label}: expected ${expected.bytes} bytes, received ${bytes}.`);
  const sha256 = hash.digest("hex");
  if (sha256 !== expected.sha256) throw new ByteMismatch(`${label}: SHA-256 mismatch; expected ${expected.sha256}, received ${sha256}.`);
  return { bytes, sha256, content };
}

export async function verifySiteResponses(base, expected, fetchResponse = fetch) {
  const url = new URL(base);
  const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port && url.pathname === project.base;
  if ((!loopback && url.href !== project.url) || url.username || url.password || url.search || url.hash) throw new Error("Use the fixed public Pages URL or a project-prefixed loopback preview.");
  const deadline = AbortSignal.timeout(siteDeadline);
  const receipts = [];
  for (const { file, route, status } of routeChecks) {
    const request = new URL(route, url);
    const label = request.pathname;
    const receipt = expected[file];
    if (!receipt) throw new Error(`${label}: missing checked build receipt for ${file}.`);
    const response = await fetchResponse(request, { ...fetchOptions, signal: AbortSignal.any([deadline, AbortSignal.timeout(httpDeadline)]) });
    if (response.status !== status) await badResponse(response, `${label}: expected HTTP ${status}, received ${response.status}.`);
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const extension = file.split(".").at(-1);
    if (!mime[extension].includes(type)) await badResponse(response, `${label}: expected ${mime[extension].join(" or ")} content type.`);
    const disposition = response.headers.get("content-disposition")?.split(";")[0].trim().toLowerCase();
    if (extension === "html" && disposition && disposition !== "inline") await badResponse(response, `${label}: HTML must open in the browser, not as an attachment.`);
    const { bytes, sha256 } = await readExact(response, receipt, label);
    receipts.push({ route: label, status, bytes, sha256 });
  }
  return receipts;
}

export async function verifyAfterDeployment(check, pause = delay) {
  const pauses = [0, 5_000, 12_000];
  for (const [attempt, milliseconds] of pauses.entries()) {
    if (milliseconds) await pause(milliseconds);
    try { return await check(); }
    catch (error) {
      // Retry only the exact stale-byte symptom of a propagating deployment.
      // Redirects, policy/headers, timeouts, 429, and other statuses fail fast.
      if (!(error instanceof ByteMismatch) || attempt === pauses.length - 1) throw error;
    }
  }
}

async function downloadSignedAsset(release, asset, fetchResponse) {
  const signal = AbortSignal.timeout(httpDeadline);
  const request = destination => fetchResponse(destination, { ...fetchOptions, signal });
  let response = await request(releaseDownloadUrl(release.tag, asset.filename));
  const label = `${release.tag} / ${asset.filename}`;
  if (response.status === 302) {
    const location = response.headers.get("location");
    const redirect = location && URL.parse(location);
    if (!redirect || redirect.origin !== cdnOrigin || redirect.username || redirect.password || redirect.hash || !redirect.pathname.startsWith("/github-production-release-asset/")) {
      await badResponse(response, `${label}: unexpected GitHub release redirect.`);
    }
    await response.body?.cancel();
    response = await request(redirect);
  }
  if (response.status !== 200) await badResponse(response, `${label}: expected HTTP 200 from the pinned download, received ${response.status}.`);
  return readExact(response, asset, label, true);
}

const runFile = promisify(execFile);
async function verifyGitHubAttestation(file, release, name) {
  let stdout;
  try {
    ({ stdout } = await runFile("gh", ["attestation", "verify", file, ...releaseAttestationArgs(release), "--hostname", "github.com", "--format", "json"], {
      windowsHide: true, timeout: 45_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, GH_DEBUG: "", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1" }
    }));
  } catch (error) {
    const reason = error.code === "ENOENT" ? "GitHub CLI is not on PATH." : error.killed ? "GitHub CLI timed out." : "Check GitHub CLI authentication and Sigstore trust using the documented verification command.";
    throw new Error(`${name}: GitHub/Sigstore attestation verification failed. ${reason}`);
  }
  let verified;
  try { verified = JSON.parse(stdout); } catch { throw new Error(`${name}: GitHub CLI did not return verification evidence.`); }
  if (!Array.isArray(verified) || !verified.length) throw new Error(`${name}: GitHub CLI did not return a verified attestation.`);
  return verified.length;
}

export async function verifySignedRelease(release, { fetchResponse = fetch, verifyAttestation = verifyGitHubAttestation } = {}) {
  validateReleaseEvidence(release);
  // The CLI validates the exact download, not the working copy in dist/.
  // Use one owned scratch directory and only known filenames.
  const directory = await mkdtemp(resolve(dirname(siteOutput), "site-signed-"));
  const receipts = [];
  try {
    for (const filename of RELEASE_ASSETS) {
      const asset = release.assets.find(item => item.filename === filename);
      const { bytes, sha256, content } = await downloadSignedAsset(release, asset, fetchResponse);
      if (filename === "SHA256SUMS.txt") {
        const lines = receipts.map(entry => `${entry.sha256}  ${entry.filename}\n`).join("");
        if (!content.equals(Buffer.from(lines))) throw new Error(`${filename}: checksums do not describe the signed HTML and ZIP.`);
      }
      const file = resolve(directory, filename);
      try {
        await writeFile(file, content, { flag: "wx", mode: 0o600 });
        const verifiedAttestations = await verifyAttestation(file, release, filename);
        if (!Number.isSafeInteger(verifiedAttestations) || verifiedAttestations < 1) throw new Error(`${filename}: no verified attestation.`);
        receipts.push({ filename, bytes, sha256, verifiedAttestations });
      } finally { await rm(file, { force: true }); }
    }
  } finally { await rmdir(directory); }
  return receipts;
}

export async function verifyServedSite({ output = siteOutput, live = false, signedRelease = false, wait = false } = {}) {
  if (wait && !live) throw new Error("--wait is only available with --live.");
  const local = await checkSite(output);
  if (local.errors.length) throw new Error(`Checked build required (run npm run site:build):\n${local.errors.join("\n")}`);
  const preview = live ? null : await createSiteServer(output);
  const baseUrl = preview?.url ?? project.url;
  let routes;
  const check = () => verifySiteResponses(baseUrl, local.fileReceipts);
  try { routes = await (wait ? verifyAfterDeployment(check) : check()); }
  finally { await preview?.close(); }
  const { version, portableBuildDate } = local.manifest;
  const { bytes, sha256 } = routes.find(check => check.route === `${project.base}app/`);
  const artifacts = signedRelease ? await verifySignedRelease(local.release) : [];
  return {
    schemaVersion: 1, mode: live ? "live" : "loopback", baseUrl, routes,
    servedBytes: routes.reduce((total, item) => total + item.bytes, 0),
    hosted: { version, buildDate: portableBuildDate, bytes, sha256 },
    signedRelease: { tag: local.release.tag, sourceCommit: local.release.sourceCommit, signerWorkflow: releaseWorkflow,
      status: signedRelease ? "verified" : "not-requested", artifacts }
  };
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("Usage: npm run site:verify-served -- [--live] [--wait] [--release] [--json]\nBuild with npm run site:build first. By default only the loopback preview is checked.\n--live     Compare the fixed Pages URL to this checkout's checked build.\n--wait     With --live, allow two bounded rechecks for Pages byte propagation.\n--release  Verify the pinned GitHub download bytes and their attestations with gh.\n--json     Print the measured route and release receipts as JSON.");
    return;
  }
  if (new Set(args).size !== args.length || args.some(arg => !["--live", "--wait", "--release", "--json"].includes(arg))) throw new Error("Unknown or repeated option. See npm run site:verify-served -- --help.");
  const report = await verifyServedSite({ live: args.includes("--live"), signedRelease: args.includes("--release"), wait: args.includes("--wait") });
  if (args.includes("--json")) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log(`${report.mode} ${report.baseUrl}: ${report.routes.length - 1} public routes and a nested 404 match the checked build (${report.servedBytes} response bytes).`);
  console.log(`Hosted app ${report.hosted.version} (${report.hosted.buildDate}): ${report.hosted.bytes} bytes; SHA-256 ${report.hosted.sha256}.`);
  console.log(`Signed release ${report.signedRelease.tag}: ${report.signedRelease.status}.`);
  for (const asset of report.signedRelease.artifacts) console.log(`  ${asset.filename}: SHA-256 ${asset.sha256}; ${asset.verifiedAttestations} verified attestation(s).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
