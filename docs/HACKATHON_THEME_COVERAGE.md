# Hackathon theme coverage: the 36 WeMakeDevs archive entries

Date: 2026-12-03. This maps the 36 archive entries the owner supplied to what
ContextCourt actually implements. Its purpose is to make the next sessions
plan from facts. A theme counts as **covered** only when there is code and a
test for it in this repository. Otherwise it is **partial**, a **gap**, or
**out of scope** for an Atlassian Forge decision-governance app.

ContextCourt's spine is evidence-cited contradiction verdicts over Jira and
Confluence, with gated human approval and a digest-chained audit trail. A theme
is adopted when it strengthens that spine. A theme that would turn the product
into something else (a video agent, a contact-book app) is not adopted, even if
it is technically possible.

## Status by entry

| #   | Theme (short)                                                       | Status                    | Where it lives / what is missing                                                                                                                                                                        |
| --- | ------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | Open real-world problem, 7 tech domains                             | Covered                   | The product as a whole: Agents & AI (Rovo agents), Data & Search, Authentication & Policy (separation of duties).                                                                                       |
| 02  | Experimentation, AI + feature flags, flag tooling, agent skills     | Covered (2 ideas partial) | `core/experiments.ts`, `core/stats.ts`, Flagsmith adapter, `core/flagDebt.ts` (stale flags, debt), Rovo skills. Partial: IDE plugin, migration from legacy flag systems.                                |
| 03  | Festive/wedding consumer apps                                       | Out of scope              | Consumer event tools; not decision governance.                                                                                                                                                          |
| 04  | AI code review, observability, AI SRE, hybrid RAG, accessibility    | Partial                   | Accessibility pass (labels, 390 px layout). Retrieval is evidence-scoped, not a vector RAG. Gap: incident root-cause over observability data.                                                           |
| 05  | Human + AI workflow automation, OSS contributions                   | Covered                   | Draft → approve → execute remediation (`core/remediation.ts`, `core/execution.ts`), human gate on every write.                                                                                          |
| 06  | AI memory integrations, knowledge graph                             | Partial                   | `core/memory.ts`, `core/contextPack.ts`, knowledge events. Teamwork Graph adapter exists, live wiring deferred (owner's manual step).                                                                   |
| 07  | Voice-built tools                                                   | Out of scope              | A build-method constraint, not a product feature.                                                                                                                                                       |
| 08  | Graph agents, web data, agent harness, AI code review               | Partial                   | Harness: MCP tools, skills, human approval (manifest + resolvers). Graph multi-hop: decision trace only. Web scraping: not adopted (Forge egress is allow-listed).                                      |
| 09  | Agents on connected data, agent memory, company brain               | Covered                   | Decision traceability (`core/trace.ts`), knowledge ownership (`core/continuity.ts`), source-grounded answers (cite-or-reject rooms), multi-agent handoff (`core/room.ts`).                              |
| 10  | Environmental monitoring                                            | Out of scope              | —                                                                                                                                                                                                       |
| 11  | Open problem, local vs deployed, best UI                            | Covered                   | Sandbox runs fully local in the browser; Forge deployment path is documented and blocked only on owner credentials.                                                                                     |
| 12  | Reusable, inspectable agent workflows                               | Covered                   | Rovo skills (`skills/*/SKILL.md`), sealed contracts and audit chain make each run inspectable.                                                                                                          |
| 13  | Agent harness, AI code quality, agent interface design              | Covered                   | Approval UI, live state in Review/Room, digest-bound approvals, CI gates (lint, format, benchmark gates).                                                                                               |
| 14  | Meetup                                                              | Not applicable            | —                                                                                                                                                                                                       |
| 15  | Contact avatars and addresses                                       | Out of scope              | —                                                                                                                                                                                                       |
| 16  | Website → structured data, self-healing scrapers                    | Out of scope              | Forge egress is allow-listed per host; scraping arbitrary sites is not a fit.                                                                                                                           |
| 17  | Architecture, resilient extraction, production observability        | Partial                   | Architecture docs; `core/reliability.ts`. Gap: analysis-run tracing and SLO view (see build queue).                                                                                                     |
| 18  | Build and deploy a real app                                         | Partial                   | Builds and packages; live deployment waits on owner credentials.                                                                                                                                        |
| 19  | AI/agent observability, signals, SLO dashboards                     | Gap                       | No per-run trace or SLO/error budget yet. Strong fit: see build queue item 1.                                                                                                                           |
| 20  | AI memory: remember, recall, improve, forget                        | Partial                   | Remember/recall/improve exist (`core/memory.ts`, labels). Gap: **forget** (selective deletion with an audit tombstone). Build queue item 2.                                                             |
| 21  | Enterprise agents: org search, incidents, sprint health, escalation | Partial                   | Rovo agents for cases, experiments, continuity. Gap: sprint-health view (decisions in flux per sprint).                                                                                                 |
| 22  | MCP, data observability, governance, PII, lineage, compliance       | Covered (lineage partial) | MCP tools in manifest; **PII redaction** (`security/pii.ts`, validated detectors, equality-preserving pseudonyms); policy enforcement via approvals; lineage = evidence provenance + certificates.      |
| 23  | Real-time video agents                                              | Out of scope              | —                                                                                                                                                                                                       |
| 24  | GenUI, MCP agents, automation, video                                | Partial                   | MCP agents and automation covered; GenUI and video not adopted.                                                                                                                                         |
| 25  | Task automation, OSS contribution                                   | Partial                   | Document generation = remediation drafts and exports. Desktop/file automation not a Forge fit.                                                                                                          |
| 26  | MCP servers, orchestration, governed tool access, cost control      | Covered (cost partial)    | `rovo:mcp` tools, action allow-list test, rate limits (`core/rateLimit.ts`). Gap: per-tenant cost accounting.                                                                                           |
| 27  | Generative / intent-first UI                                        | Gap (low priority)        | Views are fixed. Could adapt Overview to the case's state; not planned.                                                                                                                                 |
| 28  | Unified backend: jobs, queues, durable workflows                    | Partial                   | Review queue ordering (`core/queue.ts`), execution lock. Gap: Forge async events for long scans.                                                                                                        |
| 29  | Data summarization → decisions, coding agents, deployment, OSS      | Covered (track 1)         | Evidence from several sources → verdict → decision. Other tracks out of scope.                                                                                                                          |
| 30  | Multilingual AI, localization                                       | Gap                       | Normalizer reads English only. A Sarvam AI connection exists in this environment; translating evidence before normalization is possible but would need its own precision benchmark. Build queue item 4. |
| 31  | Inference, open-source GenAI, Docker/MCP gateway                    | Out of scope              | No model hosting in Forge.                                                                                                                                                                              |
| 32  | Controllable, human-in-the-loop, audited agents                     | Covered                   | The core promise: no agent approves, launches, decides or executes; audit chain verifies.                                                                                                               |
| 33  | Workflow automation, event-driven workflows                         | Partial                   | Drift-watch trigger on issue updates. Gap: reusable workflow blueprints.                                                                                                                                |
| 34  | Orchestration, UI/UX, AI/ML, docs                                   | Covered                   | Approval orchestration, documented UI, statistical ML parts, extensive docs.                                                                                                                            |
| 35  | Chat, activity feeds, education apps                                | Partial                   | Case Room is a cited chat; audit ledger is an activity feed.                                                                                                                                            |
| 36  | Cloud-native, DevOps                                                | Out of scope              | —                                                                                                                                                                                                       |

## Combinations from the owner's list, against this product

| Combination                                                    | Status                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 01 Graph intelligence + agent memory + company knowledge graph | Partial: trace, memory and continuity exist; Teamwork Graph live deferred. |
| 04 Feature flags + A/B + coding agents                         | Covered except coding agents (agents never change code here, by design).   |
| 06 Metadata governance + MCP + lineage + compliance            | Covered: PII, MCP, provenance, certificates.                               |
| 07 Human-approved harness + sandbox + audit trails             | Covered: the product's core.                                               |
| 09 Personal data intelligence + enterprise agents + memory     | Partial.                                                                   |
| 02, 03, 05, 08, 10                                             | Not adopted (scraping, SRE remediation, voice, GenUI, environment).        |

## Build queue for the next sessions (ranked by fit)

1. **Analysis observability (19, 17):** a per-run trace (stages, durations,
   evidence counts, gates passed or failed) stored with each analysis, plus an
   SLO view (analysis success rate, p95 latency, error budget). It reads only
   our own runs.
2. **Forget (20):** delete a source's evidence, findings, certificates and
   knowledge events on request. Leave an audit tombstone that records what was
   deleted (by digest), never the content, so the chain still verifies.
3. **Sprint decision health (21):** decisions changed, contradicted or
   superseded within a sprint's dates, from existing findings and survival
   data.
4. **Multilingual evidence (30):** translate non-English evidence before
   normalization, keeping the original text for citation. It must pass the
   precision gate on a translated probe before it is enabled.
5. **Cost accounting (26):** count reads and writes per tenant and per action,
   shown next to rate limits.

## Built in this session (2026-12-03, session K)

- `src/security/pii.ts`:
  - validated PII detection: Luhn for cards, Verhoeff for Aadhaar, mod-97 for
    IBAN, plus PAN, e-mail, phone and secrets;
  - each value is replaced with an equality-preserving, tenant-salted
    pseudonym.
  - It is applied to all live and sandbox evidence before analysis, so
    findings, certificates and knowledge never hold the raw values.
  - The owner pattern in the normalizer now accepts a pseudonym, so "owned by
    ana@… vs bo@…" still verifies, where before it read only "ana".
  - Benchmarks were unchanged after the change: precision 1.000, FPR 0,
    unseen-probe F1 0.909.
- `src/core/flagDebt.ts`: finds flags decided but never applied, experiments
  stopped without a decision, stale launch approvals, experiments running past
  their planned sample, and flag-key collisions. Exposed through the
  `getFlagDebt` resolver and a card on the Experiments page.
