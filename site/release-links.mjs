import { project } from "./content.mjs";

export const releaseRepository = new URL(project.repository).pathname.slice(1);
export const releaseWorkflow = `${releaseRepository}/.github/workflows/ci.yml`;
export const releaseDownloadUrl = (tag, filename) => `${project.repository}/releases/download/${tag}/${filename}`;

export function releaseAttestationArgs(release) {
  return ["--repo", releaseRepository, "--signer-workflow", releaseWorkflow, "--source-ref", `refs/tags/${release.tag}`,
    "--source-digest", release.sourceCommit, "--signer-digest", release.sourceCommit, "--deny-self-hosted-runners"];
}
