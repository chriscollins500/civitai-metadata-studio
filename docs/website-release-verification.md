# Verify what visitors actually receive

The project has two independent identities: the **hosted editor** described by `/civitai-metadata-studio/release.json`, and the **pinned signed portable release** described by `/civitai-metadata-studio/stable-release.json`. Both may contain the same app bytes, but a signature on the download does not sign the site, its HTML pages, or its JSON manifests.

## Maintainer commands

```powershell
npm run site:build
npm run site:verify-served
npm --silent run site:verify-served -- --json
npm run site:verify-served -- --release
npm run site:verify-served -- --live
```

- **Default:** inspect the build under `.tmp/pages` using the existing site checker, then fetch the normal visitor routes from an ephemeral loopback preview. It makes no public requests. The 19 public responses and the nested 404 must have the expected status, media type, decoded byte length, and SHA-256. HTML must open in the browser. `.nojekyll` is a build marker, not a served page. The JSON report lists each exact route and digest; use `npm --silent` for machine-readable output.
- **`--release`:** opt in to public release download checks and an authenticated GitHub CLI. The pinned HTML, ZIP, and checksum file must match the reviewed record. The CLI verifies each exact download with the expected repository, tag, source and signer revisions, CI workflow, and GitHub-hosted runner policy. The checksum file must describe the two downloads. This phase does not rely on `dist/` already containing the stable release. Files are checked in an owned scratch directory and removed on exit. Separately, run `gh release verify TAG --repo chriscollins500/civitai-metadata-studio` with the tag from [the stable receipt](../site/release-evidence.json) to verify GitHub's **immutable release** attestation, distinct from each file's build provenance.
- **`--live`:** compare the canonical Pages URL against the checked build from the **revision that was deployed**, built from its committed app. An unpublished candidate is expected to fail, even if live is internally consistent. Only post-deploy checks need `--live --wait`: on size or digest drift, retry twice (after 5 and 12 seconds), with a 25-second deadline for each full comparison. Redirects, 429, unexpected HTTP status, timeouts, and header failures stop immediately. The check proves the bytes observed from this client; it cannot prove all CDN edges updated together.

The verifier follows no redirects for site routes. For release downloads it accepts the version-pinned GitHub URL and at most one redirect to GitHub's release asset CDN. Downloads cannot exceed the reviewed sizes and new receipt entries are capped at 64 MiB each. It does not fetch external guide links, request credentials from users, alter GitHub settings, or upload anything. If the Windows sandbox blocks the GitHub CLI from accessing Sigstore trust, rerun the command in a normal trusted terminal with the existing CLI session; do not turn off TLS verification.

The [v1.0.3 release](https://github.com/chriscollins500/civitai-metadata-studio/releases/tag/v1.0.3) was published and verified on **2026-12-08**. Its three public downloads matched the independently reproduced tag build; the per-file build attestations and GitHub's separate immutable release attestation both verified. The stable receipt names the tag, source revision, and [signing run](https://github.com/chriscollins500/civitai-metadata-studio/actions/runs/48107193754). This does not change the historical v1.0.2 checks below.

## Protected Pages redeploy

On **2026-11-28**, after Dependency Review became required on `main` and full commit-SHA pinning took effect, the [Pages workflow's second attempt](https://github.com/chriscollins500/civitai-metadata-studio/actions/runs/46164438904/attempts/2) redeployed the already verified `main` commit `1383fadf799859d4b30540ba441c809003e4fc88`. The [deploy job](https://github.com/chriscollins500/civitai-metadata-studio/actions/runs/46164438904/job/141048583433) created successful deployment `8132579783` using the retained `github-pages` artifact (370,859 bytes, SHA-256 `9a0d930cb1415ca352cddd6a4e9ea391ba9df96eef28178ad1ae1efa043246c7`). No new artifact was uploaded for this redeploy.

The [post-deploy job](https://github.com/chriscollins500/civitai-metadata-studio/actions/runs/46164438904/job/141048643691) and an independent `npm run site:verify-served -- --live --wait --release` passed. All **19 public routes plus the nested 404** matched the verified build byte for byte. The hosted HTML was **401,007 bytes**, SHA-256 `62e35b46a75e6344d2827afd62934d70c43e7a185d70f5007cdd104e5e758cd9`; the hosted `release.json` SHA-256 was `43aa2d3b17ddca24afa811dc714d0373706639d674d5ac089e81f4c054945f1d`. On the live Downloads page, Chrome checks at 390×844 and 1440×1000 found all four download/verification controls above the fold and both receipt headings reachable by keyboard.

The [signed v1.0.2 downloads](https://github.com/chriscollins500/civitai-metadata-studio/releases/tag/v1.0.2) and their attestations verified again without changes. The redeploy reused the Pages build on a standard public runner; it did not publish an application release or sign the website. This is evidence for that deployment and the responses observed at verification time, not a statement about every future deployment or CDN edge.

## Evaluation, 2026-11-28

**Hypothesis.** The portfolio pilot's task-first presentation can bring both verification paths into the first viewport without sacrificing either download. A trusted build comparison at the real navigation routes detects wrong delivery that disk checks and path-only probes miss. The test budget was one clean comparison and controlled single-fault cases; browser acceptance was fully visible actions with at least 44×44 CSS pixels, normal Tab/Enter focus, no root horizontal overflow, and no new browser requests, runtime script, or install. Both layouts used the same Chrome, project prefix, 390×844 and 1440×1000 viewports, reduced motion, and content.

**Baseline and alternatives.** The [portfolio pilot](https://chriscollins500.github.io/) exposed its main exploration link and task choices in the initial mobile viewport. The [Studio site](https://chriscollins500.github.io/civitai-metadata-studio/) already put both downloads there, but the in-page receipts were discoverable only farther down. The original checker accepted a deliberately stale versioned link; the older live script compared literal files. With the same disposable forked HTTP routing, that script could still find exact `/app/index.html` even though the normal `/app/` had changed by one byte. A browser checker that reads only same-origin manifests could accept a mutually stale app and receipt; it would also expand the intentionally local-only hub. Signing each Pages deployment would authenticate another subject, but it would not prove current delivery without an independent fetch, and deployment signing is outside this task. We kept the passive HTML/CSS design and used independent, maintainer-owned build expectations and release attestations as the comparison anchors.

| Measured on Chrome 158.0.8127.89 | Published baseline | Local candidate |
| --- | --- | --- |
| 390×844: ZIP / HTML button bottom | 634 / 700 px | 574 / 640 px |
| 390×844: signed / hosted receipt shortcuts | No first-viewport shortcut | Both at 747 px; 174×88 px targets |
| 1440×1000: ZIP / HTML button bottom | 602 / 602 px | 552 / 552 px |
| 1440×1000: signed / hosted receipt shortcut bottom | No first-viewport shortcut | 356 / 442 px; 365×76 px targets |
| Requests to other origins, uncaught page errors, horizontal scroll in these visits | None | None |

The verifier rejected a stale or moving download link, a same-size incorrect route, changed manifest digest, bad MIME or attachment headers, unexpected redirect, oversized response, wrong nested-404 body, and unexpected release host. Keyboard focus lands on both intended headings even without JavaScript. Tests retain the real practice-PNG edit/save/reopen with encoded-pixel comparison. The published site matched all 19 canonical routes plus the nested 404 against the clean build evidence from `2a2f52edf16c0a5e55c544925501fefa1cbf4984`. The unpublished candidate correctly failed the live comparison, while passing loopback. The published and candidate hosted app both retained the same signed HTML bytes:

| Stable tag `v1.0.2` (`cc02cfb65ea872312dbe2e7f1304df271bf02c52`) | Bytes | SHA-256 |
| --- | ---: | --- |
| `civitai-metadata-studio.html` | 401,007 | `62e35b46a75e6344d2827afd62934d70c43e7a185d70f5007cdd104e5e758cd9` |
| `civitai-metadata-studio.zip` | 89,711 | `bf0ca437e70979feb34c5e9bcad9a2aea02ac9b2c9d4ae3bcf8c33e1b2617cb2` |
| `SHA256SUMS.txt` | 189 | `2b9abb917158657b641d9d2690c3604f7351c8daf97adcd386342cdecd576109` |

One build attestation was verified for each downloaded file; the immutable release attestation also passed. The HTML build date remains 2026-11-17. The build checker verified the CSP hash `QueFzdpDQsTl222v39gVPsbu9OjIXXJcD4Z1vYVDUC0=` and the ZIP's only HTML entry matched the standalone file. No new release was built for publication or uploaded.

**Local qualification before the PR.** Windows, Node 26.13.0 and Playwright 1.65.1: 130 core (including three local-only charter checks), 117 automation, 24 site, and 84 Chrome/Edge browser tests passed, with no skips. Chrome 158.0.8127.89 covered 390, 1440 and 2560 px widths; Edge 158.0.4370.45 covered the desktop. The built site occupies 908,998 bytes across the public files, 1,471 bytes above baseline; `site.js` is unchanged. The candidate `release.json` SHA-256 is `43aa2d3b17ddca24afa811dc714d0373706639d674d5ac089e81f4c054945f1d`; `stable-release.json` is unchanged at `237bed4a805514ea606bed1eed0a6adfe2c140d7e4ff1b47990403dc8aa73e7e`. Hosted Windows/Linux CI, CodeQL, Dependency Review, and post-deploy results belong to the PR and deployment runs, not this local qualification. Manual assistive-technology certification was not run.

Primary references checked 2026-11-28: [GitHub build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations), [GitHub CLI verification policies](https://cli.github.com/manual/gh_attestation_verify), and [verifying an immutable release](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/verify-release-integrity). See the [repository capability audit](github-capabilities.md) for GitHub rollout and billing boundaries.
