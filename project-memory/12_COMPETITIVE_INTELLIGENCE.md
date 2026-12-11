# 12 — Competitive intelligence

Back to [00](00_MASTER_CONTEXT.md). Researched 2026-12-03 via web search of
marketplace.atlassian.com listings. **Competitor capabilities are taken from
vendor listing text and are NOT independently verified** — treat as claims.

## Closest alternatives

| Product                                                              | Claimed capability (listing)                                                                                                                             | Overlap with ContextCourt                   | Where we differ (verified on our side)                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Anchor** (marketplace.atlassian.com/apps/3628381141)               | Analyzes new Jira issues in real time against stored product knowledge (past decisions, architectural guidelines) and flags conflicts before work starts | Highest — same problem space                | We cite both sides with evidence ids, refuse verdicts without evidence, have a measured precision gate, human-approved remediation and read-back proof. They appear to compare against a curated knowledge store; we read the issue's own evidence (cross-source not built yet). |
| **EthicGuard AI – Acceptance Criteria Review Gate** (apps/914032111) | Grades acceptance criteria incl. contradictions with linked tickets; sprint gate moves unverified stories back                                           | Medium (contradictions with linked tickets) | They gate stories; we remediate with approval + audit. We do **not** yet read linked tickets — gap.                                                                                                                                                                              |
| **Dependency Exceptions** (apps/4173391993)                          | Review queue for conflicting/stale/incomplete dependency links; read-only                                                                                | Low–medium (review queue concept)           | We act (approved writes) and verify.                                                                                                                                                                                                                                             |
| **ConDec for Jira** (apps/1219690)                                   | Decision-knowledge documentation (academic origin)                                                                                                       | Decision records                            | We detect violations of decisions; they document decisions. Possible evidence source pattern.                                                                                                                                                                                    |
| Decisions for Jira / Teamcision                                      | Decision logs (listing archived / unsupported)                                                                                                           | Low                                         | —                                                                                                                                                                                                                                                                                |
| RMsis, Requira, Requirements Review for Jira                         | Requirements traceability / review                                                                                                                       | Low                                         | No automatic contradiction detection advertised.                                                                                                                                                                                                                                 |
| **Atlassian Rovo (native)**                                          | General AI search/chat/agents over Jira+Confluence                                                                                                       | Users can _ask_ "does this conflict?"       | Rovo answers are not evidence-gated, not benchmarked, not tied to an approval/execution/audit loop. ContextCourt plugs **into** Rovo as an agent — complement, not competitor. [INFERENCE]                                                                                       |

## Positioning statement (evidence-backed)

"The only Jira app that refuses to call something a contradiction without
citing both sides — measured at 0 false verified contradictions on 260
labeled scenarios, with every fix approved by a second human and proven by
read-back." Caveat: the benchmark is synthetic ([11](11_KNOWN_BUGS_AND_LIMITATIONS.md)).

## Adoption barriers

1. Must work on the team's real data — today live mode is broken (P0).
2. Single-issue scope is narrower than the "decisions vs reality" promise; cross-source evidence needed.
3. Pattern engine misses paraphrases → recall on real text unknown.
4. Trust: needs a visible false-alarm feedback loop (see A/B plan in [14](14_PRODUCT_ROADMAP.md)).
5. Admin consent for `write:jira-work` — mitigated by approval loop.

## Opportunities (each tied to a user problem)

- **Linked-issue + Confluence decision evidence** — problem: decisions live outside the ticket. Metric: % of seeded cross-source contradictions detected.
- **Feedback + shadow A/B evaluation** — problem: teams can't trust an alert system they can't measure. Metric: labeled precision per engine variant on their own data.
- **Continuous watch on issue update** — problem: drift appears after the analysis was run. Metric: time from contradicting comment to alert.

Unverified hypotheses: market size, willingness to pay, whether Anchor already
does cross-source citation. [UNKNOWN]

## 2026-12-03 — Decision Labs landscape and benchmarks

Full table with links and measured results: [docs/COMPETITIVE_BENCHMARKS.md](../docs/COMPETITIVE_BENCHMARKS.md).

- **Experiments:** Statsig and GrowthBook already ship sequential testing → statistical **parity**.
  Our edge is governance (sealed contract, second-person launch, SRM/guardrail/spec gates,
  decision becomes Jira evidence). LaunchDarkly / Flagsmith Jira integrations link flags to
  issues but do not govern readouts.
- **Continuity:** CodeScene's off-boarding simulator does bus factor for _code_; we do it for
  _decisions_, counting stated rules rather than activity (held-out F1 0.839 vs 0.314).
- **Contradictions:** Anchorr / Slack Agent+ / EthicGuard method classes benchmarked as
  similarity and keyword baselines (unseen-probe F1 0.909 vs 0.692; FPR 0 vs 0.417).
- Baselines are method classes, not vendor code; vendor capabilities are listing claims.

## 2026-12-11 — Codegeist 2026 field (30 repositories measured)

Full tables: [docs/COMPETITOR_RESEARCH_2026-12-11.md](../docs/COMPETITOR_RESEARCH_2026-12-11.md). [FACT: GitHub search API + shallow clones, counted locally]

- Field converged on "decision memory + drift warning"; the next front is plans and coding agents (kketchup777-cpu/specfence, softkleenex/precedent, harshkumarsingh12/precedent, thebigheadlab/countersign).
- Largest competitors: specfence (13.9k src lines, 206 test cases, install link + 2:30 video), mandate-decision-debt (10.8k, 365 cases). Ours: 38.6k, 671 tests.
- They lead on: install link + demo video (specfence, demonjd2026-afk/precedent, softkleenex/precedent); wired Teamwork Graph reads (demonjd2026-afk/precedent); scheduled re-checks (9 of 30); Forge LLM (7 of 30).
- Answered this session: plan check (0.13.0), measured: STOP precision 1.000, 0 broken plans cleared in 284 checks vs 55 / 33 for baselines.
