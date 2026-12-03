# 04 — Feature registry

Back to [00](00_MASTER_CONTEXT.md). Statuses: IMPLEMENTED · PARTIALLY_IMPLEMENTED ·
MOCKED · PLACEHOLDER · PLANNED · BROKEN · UNVERIFIED. Two columns matter:
**Sandbox** (in-browser, verified by tests + Playwright) and **Live Forge**
(never executed on a real site; status derived from code inspection).

> `docs/registers/features.json` (468 entries) and `docs/FEATURE_CATALOG.md` are
> an older, more granular register. They claim more "VERIFIED" than the live
> path supports — prefer this table.

| # | Feature | User problem | Entry point | Key files | Sandbox | Live Forge | Tests |
|---|---|---|---|---|---|---|---|
| F01 | Analyze issue for contradictions | "Does this ticket contradict itself / its policy?" | Courtroom form, Home quick-run, issue panel, Rovo `investigate-issue` | `views/Overview.tsx` → resolver `analyzeIssue` → `investigateIssueCore` (`resolvers/index.ts:184`) → `JiraAdapter.getIssue` → `buildIssueEvidence` → `normalizeAll` → `analyze` | IMPLEMENTED | **BROKEN**: anonymous `requestJira` (B-02) + audit write throws (B-01) → returns `ANALYSIS_FAILED` after persisting findings | `contradiction`, `detectors`, `normalizer-language`, `persistence`, `jira-adapter` |
| F02 | Five detectors | Different kinds of drift | engine | `core/contradiction.ts` (`POLARITY_TYPE`, owner/value candidates), `core/normalizer.ts` | IMPLEMENTED | IMPLEMENTED (pure) | `detectors.test.ts` |
| F03 | "Stay quiet" (condition/scope aware) | False alarms kill trust | engine | `core/conditions.ts` (`conditionsOverlap`), `subject_scope`/`condition_compatibility` steps | IMPLEMENTED | IMPLEMENTED | `normalizer-language`, benchmark gate |
| F04 | Evidence with provenance + injection sanitizing | Claims must be citable, untrusted text must not steer the agent | analysis | `integrations/evidence.ts`, `security/injection.ts` | IMPLEMENTED | IMPLEMENTED (pure) | `injection-governance` |
| F05 | Cases list + case detail | Track open contradictions | Cases tab | `views/Cases.tsx`, `views/CaseDetail.tsx`, resolvers `listCases`/`getCase`, `storage/caseStore.ts` | IMPLEMENTED | PARTIALLY (depends on F01; list/get code itself correct, uses `.getMany()`) | `persistence`, `tenant-isolation` |
| F06 | Prepare remediation proposal | Turn a finding into one safe fix | CaseDetail "draft", Rovo `prepare-remediation` | `core/remediation.ts` `draftProposal`, resolver `prepareProposal` (`:368`) | IMPLEMENTED | **BROKEN-ish**: proposal stored, then audit write throws → UI shows `PROPOSAL_FAILED` | `impact-remediation`, `review-queue` |
| F07 | Approve / reject with separation of duties | No agent or author self-approves | Review tab | `core/execution.ts` `decideProposal`, `core/approval.ts`, resolver `decideProposal` | IMPLEMENTED (viewer = reviewer persona) | PARTIALLY: server rule correct; state written, then audit throws → `DECISION_FAILED`; UI cannot tell author from reviewer (viewerId `''`) | `approval`, `review-queue`, `decision-conflicts` |
| F08 | Execute approved proposal (Jira comment / new issue) | Act exactly once on approval | Review "Execute" | `core/execution.ts` (`/rest/api/3/issue/{k}/comment`, `/rest/api/3/issue`), resolver `executeProposal` (`:576`) | IMPLEMENTED (scripted writes) | **BROKEN**: button never enabled (viewerIsApprover always false, B-04); if called, Jira write as anonymous fails; audit throws after write | `execution`, `review-queue` |
| F09 | Cancel / revoke | Withdraw a bad proposal | Review | `cancelProposal` | IMPLEMENTED | PARTIALLY (audit throw) | `review-queue` |
| F10 | Post-execution read-back verification | Prove the fix landed | after execute | `core/verification.ts` | IMPLEMENTED | UNVERIFIED (depends on F08) | `verification.test.ts` |
| F11 | Audit ledger + "verify chain" | Tamper-evident trail | Audit tab | `audit/auditLog.ts`, `storage/auditStore.ts`, resolvers `listAuditEvents`/`verifyAuditChain` | IMPLEMENTED | **BROKEN** (B-01) | `audit-log`, `audit-determinism`, `chain-verify-endpoint` (fake KVS masks bug) |
| F12 | Case lifecycle timeline | See history of a case | CaseDetail | `getCaseTimelineCore` (`:729`) | IMPLEMENTED | **BROKEN** (reads audit, B-01) | `case-timeline` |
| F13 | Review-queue ordering with explanations | What to review first | Review | `core/queue.ts` `orderReviewQueue` | IMPLEMENTED | IMPLEMENTED | `queue-ordering` |
| F14 | Rate limiting | Abuse / cost | analyze, prepare, decide | `core/rateLimit.ts` | n/a | IMPLEMENTED (execute bucket unused) | `rate-limit` |
| F15 | Timeout + circuit breaker + retry | Jira outages | Jira reads | `core/reliability.ts`, `integrations/jira.ts` | n/a | IMPLEMENTED | `reliability` |
| F16 | Health / Integrations view | Know what's connected | Integrations tab | resolver `health` (probes `/rest/api/3/myself`), `views/Integrations.tsx` | IMPLEMENTED (sandbox labels) | UNVERIFIED (anonymous probe would report `unavailable`) | — |
| F17 | Rovo agent + 6 actions | Ask in natural language | Rovo chat | `manifest.yml` `rovo:agent`, `src/rovo/*` | n/a | **BROKEN** (B-03 argument shape; manifest errors B-05) | `src/rovo` logic only via direct calls |
| F18 | MCP tools | Use from external agents | `rovo:mcp` | same functions as F17 | n/a | **BROKEN** (same) | — |
| F19 | Rovo skills (2) | Agent playbooks | `skills/*/SKILL.md` | | n/a | **BROKEN** (`allowed-tools` must be space-delimited) | — |
| F20 | Impact analysis via issue links | What else is affected | Rovo `get-impact` | `core/impact.ts`, `rovo/actions.ts:133` | n/a | PARTIALLY (Jira links only; broken via F17) | `impact-remediation` |
| F21 | Teamwork Graph evidence | Cross-product context, bonus prize | — | `integrations/teamworkGraph.ts` (4 curated queries) | n/a | **PLACEHOLDER** — not wired, no scope, health says `not-wired` | `teamwork-graph` (adapter with fake) |
| F22 | Confluence / linked-issue decisions as evidence | Decisions live outside the ticket | — | `SourceSystem` includes `confluence` (`core/types.ts:8`) | — | **PLANNED** (not implemented) | — |
| F23 | Sandbox mode (real engine in browser) | Judges without Atlassian account | standalone URL | `sandbox/sandboxEngine.ts`, `SandboxContext.tsx` | IMPLEMENTED | n/a (toggle shown in Forge) | `sandbox-engine`, `standalone-bridge` |
| F24 | Landing page | Explain + try in 90 s | `home` view (standalone only) | `views/Home.tsx` | IMPLEMENTED | hidden in Forge | Playwright (ad-hoc) |
| F25 | Product film (36 s, 8 scenes) | Demo video asset | "Watch the film" | `film/Film.tsx`, `film/film.css` | IMPLEMENTED | available | Playwright (ad-hoc) |
| F26 | Guided walkthrough overlay | Onboarding | `?` button | `sandbox/WorkflowOverlay.tsx`, `workflowSteps.ts` | IMPLEMENTED | sandbox only | — |
| F27 | Benchmark + CI gate | Prove precision | `npm run bench`, `npm test` | `benchmarks/*`, `tests/unit/benchmark-gate.test.ts` | IMPLEMENTED | n/a | itself |
| F28 | Deterministic demo scenarios A–F | Repeatable judge check | `npm run demo` | `scripts/demo-scenarios.ts` | IMPLEMENTED | n/a | itself (6/6) |
| F29 | Issue panel auto-context | Open on an issue → analyze it | `jira:issuePanel` | `App.tsx:63-66` (`extension.issue.key`) | n/a | UNVERIFIED | — |
| F30 | Severity, supersession, impact core | Prioritize | engine | `core/severity.ts`, `core/supersession.ts`, `core/impact.ts` | IMPLEMENTED | IMPLEMENTED | `severity`, `impact-remediation` |
| F31 | Marketplace listing | Distribution / bonus | — | — | — | **PLANNED / not started** | — |
| F32 | Team memory: precedents + recall | Never solve the same drift twice | "Seen before" panel; Memory tab | `core/memory.ts`, `memory/service.ts`, `storage/memoryStore.ts` | IMPLEMENTED (PAY-142 → PAY-143) | UNVERIFIED | `context-memory`, `collective-memory`, `sandbox-memory` |
| F33 | Search memory before solving | Has the team handled this? | Memory tab; Rovo `contextcourt-search-memory` | `core/memory.ts` (`searchMemory`), `resolvers/index.ts` | IMPLEMENTED | UNVERIFIED | `collective-memory` |
| F34 | Context pack (token efficiency) | Fewer tokens, same verdict | "Context sent" panel; `npm run bench:context` | `core/contextPack.ts`, `benchmarks/context-efficiency.ts` | IMPLEMENTED | UNVERIFIED | `context-efficiency-gate` |
| F35 | Gap detection | Know what is missing | "Gaps" panel; agent prompt | `core/gaps.ts` | IMPLEMENTED | UNVERIFIED | `context-memory` |
| F36 | Decision trace + replay | Why did it decide this, and can we prove it? | "Why" panel; Rovo `contextcourt-get-decision-trace` | `core/trace.ts`, `memory/service.ts` | IMPLEMENTED | UNVERIFIED | `context-memory`, `collective-memory` |
| F37 | Drift trigger | Don't act on a stale verdict | Forge `trigger` (comment / update events) | `events/index.ts` | simulated button | UNVERIFIED | `collective-memory` |
| F38 | Team-memory dashboard gadget | Memory on a Jira dashboard | `jira:dashboardGadget` | `App.tsx` (gadget mode), `views/Memory.tsx` | compact view renders | UNVERIFIED | — |

## Missing connections (frontend ↔ backend)
- ReviewQueue "prepare" in live mode returns a hard-coded `UNSUPPORTED` (`views/ReviewQueue.tsx:142`); live preparation only works from CaseDetail. [FACT]
- `execute` rate-limit policy exists but `executeProposal` never consumes it. [FACT]
- `health` always reports Teamwork Graph / Rovo / MCP as `not-wired` regardless of manifest. [FACT]

## Looks complete but is not (live)
F07–F12 and F17–F19: green tests, but the tests run against `tests/helpers/fakeKvs.ts`
whose query object is *thenable* (real `@forge/kvs` builder is not) and call
Rovo functions with a `{payload, context}` wrapper Forge never sends.
