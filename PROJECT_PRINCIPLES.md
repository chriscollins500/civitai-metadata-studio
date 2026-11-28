# Project principles

Adopted 2026-11-25. These principles govern Civitai Metadata Studio as a whole: the portable editor, shared engine, optional HTTP/MCP companion, website, tooling, documentation, and future R&D. They are requirements for how we investigate, choose, implement, evaluate, and describe technology—not a claim that a capability is already demonstrated.

## Maximum technical ambition

Maximum technical ambition is a governing requirement of this project.

Pursue speculative, frontier-expanding R&D, including concepts starting at TRL 1 where appropriate. Treat current best practice and the current state of the art as starting points to challenge and exceed.

Apply this ambition across architecture, algorithms, protocols, implementation, tooling, design, and capabilities. For consequential decisions, investigate the strongest plausible alternatives, including recent research, experimental implementations, theoretical approaches, unconventional combinations, and original methods.

Do not select an approach merely because it is familiar, widely adopted, mature, or easier to implement. Assess alternatives against the project’s actual goals and constraints.

Uncertainty should trigger investigation and experimentation. The absence of an existing library, reference implementation, or established development pattern is not sufficient reason to abandon an approach.

When recommending a more conventional solution, identify the concrete constraint, evidence, or tradeoff that justifies it. General statements such as “too experimental,” “too complex,” or “not standard practice” are insufficient by themselves.

Carry promising approaches through implementation and meaningful evaluation. Clearly distinguish demonstrated capability, theoretical support, and speculative assumptions. Claims of improvement must be supported by evidence.

The objective is working technology that advances what is possible. Explore aggressively, invent where needed, and be precise about what has actually been achieved.

## Put the requirement into practice

For consequential decisions, keep a concise decision record in the relevant design note, experiment report, issue, or pull request:

1. **Goal and actual constraints.** State the desired capability or improvement, the current baseline, and the concrete user, product, security, resource, or permission constraints. Do not invent a constraint to protect a familiar solution.
2. **Strongest plausible alternatives.** Investigate relevant recent primary research, experimental implementations, theoretical approaches, unconventional combinations, and original methods. Record source URLs and access dates where findings can drift; identify what was investigated and what remains unknown.
3. **Hypothesis and meaningful evaluation.** Define what would support or falsify the proposed advantage, the comparison baseline, representative inputs, correctness requirements, and applicable performance, memory, usability, or protocol measures. Explain whether the evaluation can distinguish competing approaches.
4. **Implementation and experimentation.** Carry promising approaches into working prototypes and meaningful evaluation within the authorized scope. Investigate missing tools or implementations, including constructing an original method where needed. If an action or capability is unavailable, identify that concrete blocker and the next experiment or approval needed; do not label the approach impossible.
5. **Results and decision.** Retain reproducible methods, actual results, failures, tradeoffs, and unrun checks. If a conventional approach wins, explain the concrete evidence or constraint that justifies it against the strongest plausible challengers.
6. **Next uncertainty.** Identify the remaining assumption, follow-up experiment, or evidence needed for integration. An inconclusive experiment should refine the investigation rather than become an unsupported claim of success or impossibility.

The depth of investigation follows the consequence of the decision. A wording correction does not require a research program; a significant architecture, algorithm, protocol, toolchain, or interaction-design choice does. Low maturity is not an automatic veto, and familiarity is not a substitute for comparison.

## Distinguish the evidence

- **Demonstrated capability:** identify the exact implementation or artifact, environment, inputs, procedure, observations, and limitations. A prototype result does not establish shipped behavior or universal coverage.
- **Theoretical support:** identify the analysis or primary source, assumptions, and the conditions under which it applies. Do not present theoretical support as an executed benchmark or product capability.
- **Speculative assumption:** label the conjecture, why it is promising, and what investigation could test it. Speculation is a valid starting point, not demonstrated improvement.

Claims that an approach improves on a baseline or advances the state of the art must identify the comparison and supporting evidence. Adoption of these principles alone establishes no frontier-level capability, readiness level, benchmark result, or completed feature.

## Ambition within this project's boundaries

The standalone, dependency-free browser editor and one shared canonical metadata engine remain current product requirements. Their continued use must be justified by the actual goals and evaluated alternatives, not by familiarity. Isolated research prototypes may challenge existing approaches without silently becoming a second production parser, metadata model, or writer. A proposal to change an established product constraint must identify it explicitly and obtain the required approval before integration.

Experiments and integrations must retain exact resource-identity evidence, visible conflicts and uncertainty, actual-pixel dimension defaults, new-copy-only exports, encoded-payload and original-carrier preservation, private-data boundaries, bounded untrusted-input handling, rate-limit discipline, and accessible operation. Evaluate the relevant boundaries alongside any claimed advance; a faster or more capable prototype does not establish production suitability by itself.

Maximum ambition does not expand action authority. Existing approval requirements for installations, downloads, cloud/GPU execution, spending, credentials, dependency or architecture changes, external transmission, publishing, and destructive actions still apply. Use public-safe or authorized fixtures and keep experimental state separate from user originals, trusted caches, and release deliverables. Do not relax TLS, privacy, identity, preservation, or release gates to obtain a favorable result.

Research maturity and release readiness are separate judgments. Promising TRL 1 concepts can enter the research agenda without being advertised as shipped capabilities, changing roadmap statuses, or promising delivery dates. Uncertainty can be explicit while implementation work remains ambitious.

## Where these principles apply

[Contributor guidance](CONTRIBUTING.md), [roadmap and research direction](ROADMAP.md), [pull-request review](.github/pull_request_template.md), [security boundaries](SECURITY.md), and [release validation](docs/wiki/Development-and-Testing.md) put this charter into practice. Project-local agent instructions must load this charter for consequential decisions. Keep this file authoritative rather than maintaining competing copies of the governing requirement.
