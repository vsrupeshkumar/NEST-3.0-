# 05 — Source code map

Back to [00](00_MASTER_CONTEXT.md). 162 tracked files. Line counts from `wc -l` (2026-12-03).

## Backend entry points

| File                     | LOC | Purpose / key symbols                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifest.yml`           | 214 | Forge modules: `jira:globalPage` + `jira:issuePanel` (resource `main` = `src/frontend/dist`), `rovo:agent`, 6 `action`s, `rovo:mcp`, 2 `rovo:skill`, 7 `function`s, app id `ari:cloud:ecosystem::app/c4afe958-…`, scopes `read:jira-work read:jira-user write:jira-work storage:app`. **Fails validation** — see [07](07_ATLASSIAN_INTEGRATIONS.md).                                                                                             |
| `src/resolvers/index.ts` | 832 | `handler`; resolvers `health, listCases, listAuditEvents, getCase, analyzeIssue, prepareProposal, listProposals, decideProposal, executeProposal, cancelProposal, verifyAuditChain, getCaseTimeline`; exported cores `investigateIssueCore`, `persistAnalysisResult`, `decideProposalCore`, `getCaseTimelineCore`, `verifyAuditChainCore`; `productionJiraFetcher` (`:36`), `resilientProductionJiraFetcher` (`:65`), `publicProposal` (`:810`). |
| `src/rovo/index.ts`      | 31  | 6 Forge handlers wrapping `actions.ts` (wrong argument shape — B-03).                                                                                                                                                                                                                                                                                                                                                                            |
| `src/rovo/actions.ts`    | 279 | `getCase, investigateIssue, getEvidence, getImpact, getApprovalStatus, prepareRemediation`, `tenantContext` (`:32`). Module-level KVS repos.                                                                                                                                                                                                                                                                                                     |

## Core (pure, shared with sandbox/bench/demo)

| File                                               | LOC       | Purpose                                                                                                                                                                         |
| -------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/types.ts`                                    | 212       | `EvidenceRecord`, `Proposition`, `Finding`, `DetectionType` (9, 5 live), `ContradictionStatus` (7), `ApprovalState` (8), `RemediationProposal`, `AuditEvent`, `Severity`.       |
| `core/normalizer.ts`                               | 424       | Sentence → `Proposition` (predicates incl. `value:<attr>`), contractions, negation guards, questions skipped, owner/value extraction.                                           |
| `core/conditions.ts`                               | 131       | `parseAmount`, `extractCondition`, `conditionsOverlap`.                                                                                                                         |
| `core/contradiction.ts`                            | 500       | `analyze()`; candidate pairing; verification steps (`subject_scope`, `condition_compatibility`, staleness, access) that only downgrade; `supersessionInfo`, `describeConflict`. |
| `core/severity.ts`, `supersession.ts`, `impact.ts` | 83/98/105 | Severity scoring; superseded-decision logic; BFS impact over verified/inferred edges.                                                                                           |
| `core/remediation.ts`                              | 117       | `draftProposal` (refuses CONSISTENT/INSUFFICIENT findings; digest via `core/digest.ts`).                                                                                        |
| `core/approval.ts`                                 | 123       | Approval binding (user, tenant, target, payload digest, 1 h expiry), `SelfApprovalError`.                                                                                       |
| `core/execution.ts`                                | 285       | `decideProposal`, `executeProposal` (approver-only, replay registry, ADF bodies via `integrations/adf.ts`), `cancelProposal`, `DecisionError` codes.                            |
| `core/verification.ts`                             | 156       | `verifyExecutionOutcome` — re-reads comment/issue, trace marker `[contextcourt:<proposalId>]`.                                                                                  |
| `core/queue.ts`                                    | 99        | `orderReviewQueue` (severity × risk × age) + explanations.                                                                                                                      |
| `core/rateLimit.ts`                                | 78        | KVS token buckets, `RATE_LIMIT_POLICIES`.                                                                                                                                       |
| `core/reliability.ts`                              | 184       | `createCircuitBreaker`, `resilientJiraFetcher`, timeouts.                                                                                                                       |
| `core/findingValidation.ts`                        | 56        | `isValidFinding` (storage-corruption defense).                                                                                                                                  |
| `core/digest.ts`                                   | 28        | `sha256Hex`, `digestPayload` (Web Crypto).                                                                                                                                      |
| `audit/auditLog.ts`                                | 83        | `recordAuditEvent` (reads full ledger, chains tail digest, logical clock), `verifyAuditChain`, `orderAuditEvents`.                                                              |
| `security/injection.ts`                            | 56        | `sanitizeUntrusted` — flags instruction-like text.                                                                                                                              |

## Adapters & storage

| File                            | Purpose                                                                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integrations/jira.ts`          | `JiraAdapter.getIssue` (`fields=summary,description,status,updated,labels,comment,issuelinks`), `searchIssues` (POST `/rest/api/3/search/jql`, 25/page), retry/backoff, `validateIssueKey`. |
| `integrations/evidence.ts`      | `buildIssueEvidence` — description + every comment → `EvidenceRecord` (all `staleness:'current'`).                                                                                          |
| `integrations/adf.ts`           | ADF ⇄ text.                                                                                                                                                                                 |
| `integrations/teamworkGraph.ts` | `TeamworkGraphAdapter` + 4 curated GraphQL queries; **unused** by any entry point.                                                                                                          |
| `storage/caseStore.ts`          | `KvsCaseRepository` keys `case:{cloudId}:{caseId}`; list via `query().where().cursor().limit().getMany()` ✔.                                                                                |
| `storage/proposalStore.ts`      | `KvsProposalRepository` keys `proposal:{cloudId}:{id}`, executed digests registry ✔ `.getMany()`.                                                                                           |
| `storage/auditStore.ts`         | `KvsAuditRepository` keys `audit:{cloudId}:{eventId}`; **`readAll` missing `.getMany()`** (B-01).                                                                                           |

## Frontend (`src/frontend`)

| File                                                                                          | Purpose                                                                                                                                                |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `main.tsx`, `index.html`                                                                      | Mount.                                                                                                                                                 |
| `App.tsx`                                                                                     | Shell: `Masthead`, view switch (`home`, `overview`, `cases`, `case-detail`, `review`, `audit`, `integrations`), film overlay, help fab, Forge context. |
| `bridge.ts`                                                                                   | Lazy `@forge/bridge` (`forgeBridgeAvailable`, `invoke`, `view`). Static import forbidden by `tests/security/standalone-bridge.test.ts`.                |
| `components/Masthead.tsx`, `Pills.tsx`                                                        | Header/tabs/clock, `BrandMark`; status pills.                                                                                                          |
| `views/Home.tsx`                                                                              | Landing page (standalone only).                                                                                                                        |
| `views/Overview.tsx`                                                                          | "Courtroom": analyze form, demo chips, `AnalysisResult` (exported).                                                                                    |
| `views/Cases.tsx`, `CaseDetail.tsx`, `ReviewQueue.tsx`, `AuditLedger.tsx`, `Integrations.tsx` | App views; every one branches `sandbox ? sandboxEngine : invoke(...)`.                                                                                 |
| `film/Film.tsx`, `film/film.css`                                                              | 8-scene kinetic film, `FILM_DURATION_MS`.                                                                                                              |
| `sandbox/sandboxEngine.ts`                                                                    | In-memory stores + fixtures (`SANDBOX_DEMO_KEYS`: PAY-142, REL-88, OPS-12, FIN-300, POL-24, PAY-150), personas `SANDBOX_PERSONAS`.                     |
| `sandbox/SandboxContext.tsx`, `WorkflowOverlay.tsx`, `workflowSteps.ts`                       | Sandbox flag + guided overlay.                                                                                                                         |
| `styles.css`                                                                                  | "Court paper" theme, dark mode, responsive.                                                                                                            |

## Tests (27 files, 215 tests) — `tests/`

unit (16), integration (8), security (3); helper `tests/helpers/fakeKvs.ts`
(**thenable query — masks B-01**) and `FakeJiraFetcher`.

## Tooling, data, docs

`benchmarks/` (dataset 260, unseen probe 24, harness, RESULTS.md) ·
`scripts/demo-scenarios.ts` · `scripts/register-data/*`, `author-registers.mjs`,
`validate-registers.mjs`, `generate-closure-docs.mjs` · `skills/*/SKILL.md` ·
`docs/` (44 historical reports — many overlapping, partially stale; see
[10](10_GIT_HISTORY_AND_DECISIONS.md)) · `.github/workflows/ci.yml`.
