# 06 — API & data flow

Back to [00](00_MASTER_CONTEXT.md). All resolvers are in `src/resolvers/index.ts`
and receive `{ payload, context: { cloudId, accountId, … } }` from Forge.

## Resolver API (Custom UI → `invoke(key, payload)`)

| Key                | Payload (zod)                                                    | Returns                                                                                                             | Writes                                          |
| ------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `health`           | —                                                                | `{app, version, integrations:{jira, teamworkGraph:'not-wired', rovoAgent:'not-wired', mcp:'not-wired'}, checkedAt}` | — (probes `GET /rest/api/3/myself`)             |
| `analyzeIssue`     | `issueKey` `^[A-Z][A-Z0-9]*-\d+$`                                | `{status, issue, findings, evidenceCount, evaluatedAt, caseId?}` or `ANALYSIS_FAILED`                               | `finding:*`, `case:*`, `ratelimit`, `audit:*`   |
| `listCases`        | —                                                                | `{cases}`                                                                                                           | —                                               |
| `getCase`          | `caseId` `^[A-Za-z0-9_-]+$`                                      | `{status, case, findings, invalidFindings?}`                                                                        | —                                               |
| `prepareProposal`  | `{caseId, findingId, operation=add_decision_reference}`          | `{status:'OK', proposalId, state}`                                                                                  | `proposal:*`, audit                             |
| `listProposals`    | —                                                                | `{proposals:[publicProposal + priorityExplanation + verification]}` (viewerId `''` — B-04)                          | —                                               |
| `decideProposal`   | `{proposalId ^prop_…, decision approve\|reject, rationale ≤500}` | `{status, proposal}` / `DECISION_REJECTED{code}`                                                                    | proposal, audit                                 |
| `executeProposal`  | `{proposalId}`                                                   | `{status, outcome:{state, detail, resultRef}, proposal}`                                                            | Jira write, proposal, executed-digest, audit ×2 |
| `cancelProposal`   | `{proposalId, rationale?}`                                       | `{status, proposal}`                                                                                                | proposal, audit                                 |
| `listAuditEvents`  | —                                                                | `{events}`                                                                                                          | —                                               |
| `verifyAuditChain` | —                                                                | `{status, valid, eventCount, firstEventAt}`                                                                         | —                                               |
| `getCaseTimeline`  | `caseId`                                                         | `{status, events, proposals}`                                                                                       | —                                               |

Error vocabulary: `UNAUTHENTICATED`, `INVALID_INPUT`, `NOT_FOUND`, `RATE_LIMITED`,
`ANALYSIS_FAILED`, `PROPOSAL_FAILED`, `DECISION_REJECTED`, `DECISION_FAILED`,
`CANCEL_FAILED`. Errors are returned as values; `executeProposal` has **no**
try/catch, so thrown errors surface as bridge rejections. [FACT]

## Workflow traces

### W1 Analyze (live)

User types key → `Overview.tsx` `invoke('analyzeIssue')` (`:125`) → resolver
(`:148`) zod + cloudId/accountId → `investigateIssueCore` (`:184`) →
`consumeRateLimitToken` (KVS get/set) → `JiraAdapter.getIssue` →
`resilientProductionJiraFetcher` → `requestJira(assumeTrustedRoute(path))`
(**anonymous**, B-02) → `buildIssueEvidence` (sanitize) → `normalizeAll` →
`analyze` → `persistAnalysisResult` (findings + case) → `recordAnalysisAuditEvent`
→ `KvsAuditRepository.readAll` (**throws**, B-01) → caught → second audit attempt
swallowed → `{status:'ANALYSIS_FAILED'}` → `AnalysisResult` renders error.

### W1' Analyze (sandbox) — verified

`runSandboxAnalysis` (`sandboxEngine.ts`) builds an in-memory `JiraIssue` from
the fixture → same `buildIssueEvidence` / `normalizeAll` / `analyze` → in-memory
case + audit → UI.

### W2 Prepare → approve → execute → verify (live)

CaseDetail `invoke('prepareProposal')` (`CaseDetail.tsx:143`) → `draftProposal`
(digest of payload) → `KvsProposalRepository.put` → audit (throws) →
`PROPOSAL_FAILED` even though the proposal exists. Review tab
`invoke('listProposals')` → `viewerIsActor=false, viewerIsApprover=false`
for everyone → Approve enabled for all (server enforces SoD: `SelfApprovalError`
→ `DECISION_REJECTED`) → Execute disabled for all (B-04). If invoked directly:
`executeProposal` checks approver, expiry, tenant, digest, replay → POST
`/rest/api/3/issue/{key}/comment` (ADF, trace marker) or POST `/rest/api/3/issue`
(project = target key prefix, issuetype `Task`) → `verifyExecutionOutcome`
re-reads → proposal.verification → audit.

### W3 Rovo action

Rovo calls `investigateIssueHandler(payload, context)`; code reads
`req.payload` / `req.context.context` → `undefined` → `UNAUTHENTICATED` (B-03).

## KVS data model → [08](08_DATABASE_AND_DATA_MODELS.md)

## External calls (all Jira REST v3, via Forge product fetch)

`GET /rest/api/3/myself` · `GET /rest/api/3/issue/{key}?fields=…` ·
`POST /rest/api/3/search/jql` (adapter only; no caller in entry points) ·
`POST /rest/api/3/issue/{key}/comment` · `POST /rest/api/3/issue` ·
`GET /rest/api/3/issue/{key}?fields=comment|summary` (verification).
No Confluence, Bitbucket, Teamwork Graph or third-party calls at runtime. [FACT]
