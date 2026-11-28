import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const governingStatement = [
  "Maximum technical ambition is a governing requirement of this project.",
  "Pursue speculative, frontier-expanding R&D, including concepts starting at TRL 1 where appropriate. Treat current best practice and the current state of the art as starting points to challenge and exceed.",
  "Apply this ambition across architecture, algorithms, protocols, implementation, tooling, design, and capabilities. For consequential decisions, investigate the strongest plausible alternatives, including recent research, experimental implementations, theoretical approaches, unconventional combinations, and original methods.",
  "Do not select an approach merely because it is familiar, widely adopted, mature, or easier to implement. Assess alternatives against the project’s actual goals and constraints.",
  "Uncertainty should trigger investigation and experimentation. The absence of an existing library, reference implementation, or established development pattern is not sufficient reason to abandon an approach.",
  "When recommending a more conventional solution, identify the concrete constraint, evidence, or tradeoff that justifies it. General statements such as “too experimental,” “too complex,” or “not standard practice” are insufficient by themselves.",
  "Carry promising approaches through implementation and meaningful evaluation. Clearly distinguish demonstrated capability, theoretical support, and speculative assumptions. Claims of improvement must be supported by evidence.",
  "The objective is working technology that advances what is possible. Explore aggressively, invent where needed, and be precise about what has actually been achieved."
];

test("project charter preserves the full governing ambition statement", async () => {
  const charter = await read("PROJECT_PRINCIPLES.md");
  assert.ok(charter.includes(governingStatement.join("\n\n")));
  for (const heading of ["## Put the requirement into practice", "## Distinguish the evidence", "## Ambition within this project's boundaries"]) {
    assert.ok(charter.includes(heading), heading);
  }
  assert.ok(charter.includes("Maximum ambition does not expand action authority."));
  assert.ok(charter.includes("Research maturity and release readiness are separate judgments."));
});

test("project and review entry points link to the one canonical charter", async () => {
  const base = new URL("https://github.com/chriscollins500/civitai-metadata-studio/blob/main/");
  const target = new URL("PROJECT_PRINCIPLES.md", base);
  for (const path of ["README.md", "CONTRIBUTING.md", "ROADMAP.md", ".github/pull_request_template.md", "docs/wiki/Contributing-and-Support.md"]) {
    const source = await read(path);
    // Check ordinary inline links only; a new bracket ends a possible match.
    const links = [...source.matchAll(/\[[^\[\]\r\n]*\]\(([^\[\]()\s]+)\)/gu)];
    assert.ok(links.some(([, href]) => {
      try {
        const url = new URL(href, new URL(path, base));
        return url.origin === target.origin && url.pathname === target.pathname && !url.username && !url.password && !url.search && !url.hash;
      } catch { return false; }
    }), path + ": missing canonical charter link");
  }
});

test("consequential review asks for alternatives, experiments, evidence and justified choices", async () => {
  const template = (await read(".github/pull_request_template.md")).toLowerCase();
  for (const requirement of ["goal, actual constraints", "strongest plausible alternatives", "hypothesis, baseline", "meaningful evaluation", "demonstrated capability", "theoretical support", "speculative assumptions", "remaining uncertainty", "concrete justification"]) {
    assert.ok(template.includes(requirement), requirement);
  }
  const charter = await read("PROJECT_PRINCIPLES.md");
  for (const boundary of ["exact resource-identity evidence", "new-copy-only exports", "original-carrier preservation", "private-data boundaries", "accessible operation", "privacy, identity, preservation, or release gates"]) {
    assert.ok(charter.includes(boundary), boundary);
  }
});
