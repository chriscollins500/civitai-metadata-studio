import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, unlink, rm, symlink } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite, validateReleaseEvidence } from "../../scripts/build-site.mjs";
import { checkSite, decodeSiteAttribute } from "../../scripts/check-site.mjs";
import { createSiteServer } from "../../scripts/serve-site.mjs";
import { verifyAfterDeployment, verifyServedSite, verifySiteResponses, verifySignedRelease } from "../../scripts/verify-served-site.mjs";
import { createHash } from "node:crypto";
import { publicFiles } from "../contract.mjs";
import { guides, pages, project } from "../content.mjs";
import { renderPage } from "../pages.mjs";
import Studio from "../../src/engine.mjs";

let output, preview;
const temporary = fileURLToPath(new URL("../../.tmp/", import.meta.url));
before(async () => {
  await mkdir(temporary, { recursive: true });
  output = await mkdtemp(resolve(temporary, "site-test-"));
  await buildSite(output);
  preview = await createSiteServer(output);
});
after(async () => {
  await preview?.close();
  if (output && resolve(output).startsWith(resolve(temporary, "site-test-"))) await rm(output, { recursive: true, force: true });
});
async function mutate(name, change, expected) {
  const path = resolve(output, name), original = await readFile(path);
  try {
    await writeFile(path, change(original.toString("utf8")));
    assert.match((await checkSite(output)).errors.join("\n"), expected);
  } finally { await writeFile(path, original); }
}
test("site packages the complete public hub and exact portable artifact", async () => {
  const result = await checkSite(output);
  assert.deepEqual(result.errors, []);
  assert.equal(result.files, 20); assert.equal(publicFiles.length, 20);
  assert.equal(result.manifest.guideCount, 28); assert.equal(guides.length, 28);
  assert.equal(result.manifest.pages.length, 7); assert.equal(pages.length, 7);
  assert.ok(result.localLinks > 200);
  assert.equal(result.manifest.version, JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")).version);
  assert.equal(result.manifest.portable.bytes, (await readFile(new URL("../../dist/civitai-metadata-studio.html", import.meta.url))).length);
});
test("Developers links to the canonical project principles charter", async () => {
  const response = await fetch(preview.url + "developers/", { redirect: "error" });
  assert.equal(response.status, 200);
  const html = await response.text();
  const anchors = [...html.matchAll(/<a\b[^<>]*>Project principles<\/a>/gu)];
  assert.equal(anchors.length, 1, "The Developers page must expose exactly one charter link");
  const target = anchors[0][0].match(/\shref="([^"<>]+)"/u)?.[1];
  assert.ok(target, "The charter link must have a destination");
  assert.equal(decodeSiteAttribute(target), `${project.repository}/blob/main/PROJECT_PRINCIPLES.md`);
});
test("site rejects modified hosted application bytes", async () => {
  await mutate("app/index.html", value => value + "\nchanged", /Hosted app differs/);
});
test("site rejects private or unreviewed deployment files", async () => {
  const path = resolve(output, "unreviewed.txt");
  try {
    await writeFile(path, "Synthetic unreviewed file.");
    assert.match((await checkSite(output)).errors.join("\n"), /deployment file/);
  } finally { await unlink(path); }
});
test("site rejects broken cross-page files, fragments, and unsafe protocols", async () => {
  for (const [link, pattern] of [
    [project.base + "missing/", /Broken local file link/],
    [project.base + "learn/#missing", /Broken local anchor/],
    ["javascript:alert(1)", /Unexpected link protocol/],
    ["/elsewhere/", /escapes the site/],
    [project.base + "%2e%2e/private.txt", /escapes the site/]
  ]) await mutate("community/index.html", value => value.replace("</main>", '<a href="' + link + '">Synthetic regression</a></main>'), pattern);
});
test("every page rejects inline scripts, event handlers, forms and unapproved code", async () => {
  for (const extra of ['<script>/* synthetic */</script>', '<p onclick="test()">text</p>', '<form></form>', '<iframe></iframe>', '<style>body{}</style>']) {
    await mutate("learn/index.html", value => value.replace("</main>", extra + "</main>"), /approved local script|No inline code/);
  }
});
test("site requires deny-by-default CSP and exact SRI on each page", async () => {
  await mutate("trust/index.html", value => value.replace("connect-src 'none'", "connect-src https:"), /CSP/);
  await mutate("downloads/index.html", value => value.replace('integrity="sha384-', 'integrity="changed-'), /SRI/);
});
test("attribute entity decoding is single-pass, including nested escaped entities", () => {
  assert.equal(decodeSiteAttribute("&amp;&quot;&#39;&lt;&gt;"), "&\"'<>");
  assert.equal(decodeSiteAttribute("&amp;quot; &amp;#39; &amp;lt; &amp;gt; &amp;amp;"), "&quot; &#39; &lt; &gt; &amp;");
  assert.equal(decodeSiteAttribute("plain &unknown; &#x22;"), "plain &unknown; &#x22;");
});
test("script contract rejects valid alternate closing syntax and hidden inline code", async () => {
  for (const closing of ["</script >", "</ScRiPt\n>", "</script\t>"]) {
    await mutate("index.html", value => value.replace("</script>", closing), /approved local script/);
    await mutate("index.html", value => value.replace("</main>", "<script>/*synthetic*/" + closing + "</main>"), /approved local script/);
  }
  await mutate("index.html", value => value.replace("defer></script>", "defer>/*synthetic*/</script>"), /approved local script/);
});
test("site rejects changed assets and asset manifest receipt drift", async () => {
  await mutate("site.js", value => value + "\n/* changed */", /Asset differs|SRI/);
  await mutate("release.json", value => { const json = JSON.parse(value); json.assets["styles.css"].sha256 = "0".repeat(64); return JSON.stringify(json); }, /Asset differs/);
});
test("stable release evidence is separate from development build evidence", async () => {
  await mutate("stable-release.json", value => { const json = JSON.parse(value); json.sourceCommit = "a".repeat(40); return JSON.stringify(json); }, /reviewed receipt|Stable release manifest/);
  await mutate("release.json", value => { const json = JSON.parse(value); json.stableRelease.version = "9.9.9"; return JSON.stringify(json); }, /Stable release manifest/);
  const release = JSON.parse(await readFile(resolve(output, "stable-release.json"), "utf8"));
  for (const change of [{ ...release, sourceCommit: "main" }, { ...release, tag: "latest" }, { ...release, assets: release.assets.slice(1) }, { ...release, workflowRun: -1 }]) assert.throws(() => validateReleaseEvidence(change), /evidence/);
  const { manifest } = await checkSite(output);
  const digest = manifest.portable.sha256;
  const different = { ...manifest, portable: { ...manifest.portable, sha256: (digest[0] === "0" ? "1" : "0") + digest.slice(1) } };
  const html = renderPage(pages.find(page => page.key === "downloads"), { release, manifest: different });
  assert.match(html, /This hosted editor differs from the signed standalone HTML/);
  assert.doesNotMatch(html, /match byte for byte/);
});
test("stable download links must be pinned, even when a correct link exists elsewhere", async () => {
  const tag = (await checkSite(output)).release.tag;
  await mutate("downloads/index.html", html => html.replaceAll(`/releases/download/${tag}/`, "/releases/download/v0.0.0/"), /Unpinned or stale stable-release link/);
  await mutate("downloads/index.html", html => html.replace(`/releases/download/${tag}/`, "/releases/latest/download/"), /Unpinned or stale stable-release link/);
  await mutate("downloads/index.html", html => html.replace(`${project.repository}/releases/download/${tag}/civitai-metadata-studio.zip`, "https://example.invalid/civitai-metadata-studio.zip"), /Primary download-zip link must target/);
});
test("search and guide inventory cannot silently drift", async () => {
  await mutate("release.json", value => { const json = JSON.parse(value); json.guideCount = 27; return JSON.stringify(json); }, /Guide catalog/);
  await mutate("release.json", value => { const json = JSON.parse(value); json.pages.pop(); return JSON.stringify(json); }, /Page manifest/);
});
test("accessible labels, heading structure, duplicate IDs and canonical URLs are checked", async () => {
  await mutate("index.html", value => value.replace('id="main"', 'id="other"'), /missing|reference|anchor/);
  await mutate("index.html", value => value.replace("</main>", '<div id="main"></div></main>'), /Duplicate HTML IDs/);
  await mutate("index.html", value => value.replace("<h1>", "<h2>").replace("</h1>", "</h2>"), /one h1/);
  await mutate("index.html", value => value.replace('rel="canonical" href="', 'rel="canonical" href="wrong'), /canonical/);
  await mutate("learn/index.html", value => value.replace('type="search"', 'type="file"'), /labeled bounded local search/);
});
test("site has local-only scripting, optional theme-only storage and bounded assets", async () => {
  await mutate("site.js", value => value + "\nfetch('/test');", /must stay local/);
  await mutate("site.js", value => value.replaceAll("cms.site.theme", "undisclosed.key"), /theme preference/);
  await mutate("site.js", value => value + " ".repeat(32768), /performance budget/);
  await mutate("styles.css", value => value + '\n@import "https://example.invalid";', /must not import/);
});
test("learning sample demonstrates pixel-truth defaults and byte-preserving export", async () => {
  const bytes = await readFile(resolve(output, "assets/night-shift.png"));
  const file = new File([bytes], "night-shift.png", { type: "image/png" });
  const record = await Studio.canonical.createRecord(file, await Studio.canonical.inspectFile(file));
  assert.equal(record.fields.width.value, 768); assert.equal(record.fields.height.value, 512);
  assert.equal(record.resources.length, 0);
  assert.ok(bytes.includes(Buffer.from("Size: 1024x1024")));
  Studio.canonical.setField(record, "positivePrompt", "A synthetic edited learning recipe");
  const copy = Studio.canonical.rewrite(record);
  assert.equal((await Studio.integrity.verifyExport(record, copy)).preserved, true);
  const reopened = await Studio.canonical.createRecord(copy, await Studio.canonical.inspectFile(copy));
  assert.equal(reopened.fields.positivePrompt.value, "A synthetic edited learning recipe");
});
test("site rejects damaged sample or unsafe vector content", async () => {
  await mutate("assets/night-shift.png", () => "not an image", /sample PNG/);
  await mutate("assets/observatory.svg", value => value.replace("</svg>", "<script>/*synthetic*/</script></svg>"), /Unsafe vector/);
});
test("site build refuses output outside a dedicated generated directory", async () => {
  for (const path of [new URL("../../", import.meta.url), new URL("../../.tmp/", import.meta.url), new URL("../../dist/", import.meta.url)]) {
    await assert.rejects(() => buildSite(fileURLToPath(path)), /dedicated directory inside/);
  }
});
test("site build and check reject junction/symlink output traversal", async t => {
  const link = resolve(output, "linked"), target = resolve(output, "learn");
  try { await symlink(target, link, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "EACCES", "ENOSYS"].includes(error.code)) { t.skip("Host disallows creating test symlinks"); return; } throw error; }
  try {
    await assert.rejects(() => buildSite(output), /symlink|junction/);
    assert.match((await checkSite(output)).errors.join("\n"), /symlink|junction/);
  } finally { await unlink(link); }
});
test("preview serves exact assets and nested 404 recovery with project-base links", async () => {
  for (const page of pages) {
    const response = await fetch(preview.url + page.route);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(await response.text(), await readFile(resolve(output, page.path), "utf8"));
  }
  const missing = await fetch(preview.url + "missing/deep/");
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /A little <em>off the map/);
  const head = await fetch(preview.url + "assets/night-shift.png", { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0);
  const post = await fetch(preview.url, { method: "POST", body: "synthetic" });
  assert.equal(post.status, 405);
});
test("preview never exposes arbitrary workspace files or accepts malformed paths", async () => {
  for (const path of ["../package.json", ".git/config", "src/engine.mjs", "%2e%2e%2fpackage.json", "%5c..%5cpackage.json"]) {
    const response = await fetch(preview.url + path);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /"private": true|bearer/i);
  }
  assert.equal((await fetch(preview.url + "%ZZ")).status, 400);
});
test("maintained verifier checks the same routes a visitor uses and reports both identities", async () => {
  const checked = await checkSite(output);
  const report = await verifyServedSite({ output });
  assert.equal(report.mode, "loopback");
  assert.equal(report.routes.length, 20);
  assert.equal(report.routes[0].route, project.base);
  assert.equal(report.routes.filter(({ status }) => status === 200).length, 19);
  assert.equal(report.routes.at(-1).status, 404);
  assert.equal(report.routes.at(-1).sha256, checked.fileReceipts["404.html"].sha256);
  assert.equal(report.hosted.sha256, checked.manifest.portable.sha256);
  assert.equal(report.signedRelease.tag, checked.release.tag);
  assert.equal(report.signedRelease.status, "not-requested");
  assert.deepEqual(report.signedRelease.artifacts, []);
});
test("served verification rejects exact-length drift, navigation failures, and inconsistent receipts", async () => {
  const { fileReceipts } = await checkSite(output);
  const app = await readFile(resolve(output, "app/index.html"));
  const manifest = await readFile(resolve(output, "release.json"), "utf8");
  const changed = Buffer.from(app); changed[changed.length - 1] ^= 1;
  const wrongHash = manifest.replace(fileReceipts["app/index.html"].sha256, "0".repeat(64));
  assert.notEqual(wrongHash, manifest);
  assert.equal(changed.length, app.length);
  const html = { "Content-Type": "text/html" };
  for (const [route, faulty, reason] of [
    ["app/", new Response(changed, { headers: html }), /app\/: SHA-256 mismatch/],
    ["app/", new Response(null, { status: 302, headers: { Location: "index.html" } }), /expected HTTP 200, received 302/],
    ["app/", new Response(app, { headers: { ...html, "Content-Disposition": "attachment" } }), /HTML must open in the browser/],
    ["app/", new Response(app, { headers: { "Content-Type": "application/octet-stream" } }), /expected text\/html/],
    ["release.json", new Response(wrongHash, { headers: { "Content-Type": "application/json" } }), /release\.json: SHA-256 mismatch/],
    ["release.json", new Response(manifest + " ", { headers: { "Content-Type": "application/json" } }), /response exceeds the expected/],
    ["__studio-verifier__/missing/", new Response("wrong error page", { status: 404, headers: html }), /missing\/: expected .* bytes/]
  ]) {
    await assert.rejects(verifySiteResponses(preview.url, fileReceipts, (url, options) => {
      assert.equal(options.redirect, "manual");
      if (url.pathname === project.base + route) return faulty;
      return fetch(url, options);
    }), reason);
  }
});
test("Pages waits within a fixed propagation budget only for stale bytes", async () => {
  const { fileReceipts } = await checkSite(output);
  const html = { "Content-Type": "text/html" }, pauses = [];
  const stale = () => new Response("an older site", { headers: html });
  let attempts = 0;
  const result = await verifyAfterDeployment(() => {
    attempts += 1;
    return verifySiteResponses(preview.url, fileReceipts, (url, options) => attempts === 1 ? stale() : fetch(url, options));
  }, ms => pauses.push(ms));
  assert.equal(result.length, 20);
  assert.deepEqual(pauses, [5000]);
  pauses.length = 0;
  await assert.rejects(verifyAfterDeployment(() => verifySiteResponses(preview.url, fileReceipts, stale), ms => pauses.push(ms)), /expected .* bytes/);
  assert.deepEqual(pauses, [5000, 12000]);
  await assert.rejects(verifyAfterDeployment(() => verifySiteResponses(preview.url, fileReceipts, () => new Response(null, { status: 429 })), () => assert.fail("Must not retry HTTP 429")), /expected HTTP 200, received 429/);
});
test("release verification passes only matching download bytes to the attestation tool", async () => {
  const release = (await checkSite(output)).release;
  const cdn = "https://release-assets.githubusercontent.com/github-production-release-asset/test/";
  const filenames = ["civitai-metadata-studio.html", "civitai-metadata-studio.zip", "SHA256SUMS.txt"];
  const artifacts = new Map();
  // Use a synthetic pin independent of dist and the current production release.
  artifacts.set(filenames[0], Buffer.from("test html"));
  artifacts.set(filenames[1], Buffer.from("test zip"));
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  artifacts.set("SHA256SUMS.txt", Buffer.from(filenames.filter(name => name !== "SHA256SUMS.txt").map(name => `${digest(artifacts.get(name))}  ${name}\n`).join("")));
  const fixture = { ...release, assets: filenames.map(filename => ({ filename, bytes: artifacts.get(filename).length, sha256: digest(artifacts.get(filename)) })) };
  const requests = [], reviewed = [];
  const fetchResponse = (url, options) => {
    assert.equal(options.redirect, "manual"); assert.equal(options.credentials, "omit");
    const filename = new URL(url).pathname.split("/").at(-1);
    requests.push(String(url));
    return String(url).startsWith(cdn) ? new Response(artifacts.get(filename)) : new Response(null, { status: 302, headers: { Location: cdn + filename } });
  };
  let savedPath;
  const receipts = await verifySignedRelease(fixture, { fetchResponse, verifyAttestation: async (file, candidate, filename) => {
    assert.equal(candidate.sourceCommit, release.sourceCommit);
    assert.deepEqual(await readFile(file), artifacts.get(filename));
    reviewed.push(filename); savedPath = file;
    return 1;
  } });
  assert.deepEqual(reviewed, filenames);
  assert.deepEqual(receipts.map(({ sha256 }) => sha256), fixture.assets.map(({ sha256 }) => sha256));
  assert.ok(requests.every((url, index) => url === (index % 2 ? cdn : `${project.repository}/releases/download/${fixture.tag}/`) + filenames[Math.floor(index / 2)]));
  await assert.rejects(readFile(savedPath), { code: "ENOENT" });

  const noAttestation = () => assert.fail("Invalid bytes or redirect reached the attestation tool");
  await assert.rejects(verifySignedRelease(fixture, {
    fetchResponse: () => new Response(Buffer.alloc(fixture.assets[0].bytes)), verifyAttestation: noAttestation
  }), /SHA-256 mismatch/);
  let requestsMade = 0;
  await assert.rejects(verifySignedRelease(fixture, {
    fetchResponse: () => { requestsMade += 1; return new Response(null, { status: 302, headers: { Location: "https://example.invalid/download" } }); },
    verifyAttestation: noAttestation
  }), /unexpected GitHub release redirect/);
  assert.equal(requestsMade, 1);
});
