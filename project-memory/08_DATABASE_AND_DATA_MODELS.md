# 08 — Database & data models

Back to [00](00_MASTER_CONTEXT.md). The only database is **Forge KVS**
(`@forge/kvs`, scope `storage:app`), which is already isolated per app
installation; the `cloudId` prefix is defense in depth. No ORM, no SQL, no
migrations. [FACT]

## Key space

| Key pattern                                                         | Value type                                                                                                                     | Writer                        | Reader                                                         | Source                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `case:{cloudId}:{caseId}` (`caseId = case-<issuekey lowercased>`)   | `CaseRecord {caseId, tenantId, title, status, severity, findingIds[], createdAt, updatedAt, owner}`                            | `persistAnalysisResult`       | `listCases`, `getCase`, Rovo `get-case`                        | `storage/caseStore.ts:28-31`                          |
| `finding:{cloudId}:{findingId}`                                     | `Finding` (`core/types.ts:108`)                                                                                                | `persistAnalysisResult`       | `getCase`, `prepareProposal` (validated with `isValidFinding`) | `resolvers/index.ts:309`                              |
| `proposal:{cloudId}:{proposalId}` (`prop_…`)                        | `RemediationProposal` (+ `binding`, `verification`, `decisionRationale`)                                                       | prepare/decide/execute/cancel | `listProposals`, Rovo `get-approval-status`                    | `storage/proposalStore.ts:25`                         |
| `executed-digests:{cloudId}:{proposalId}`                           | `string[]` payload digests                                                                                                     | `executeProposal`             | replay guard                                                   | `storage/proposalStore.ts:26,72-84`                   |
| `audit:{cloudId}:{eventId}` (`audit_{cloudId}_{ms}_{seq6}_{rand8}`) | `AuditEvent {id, tenantId, actor, action, target, result, timestamp, linkedEvidenceIds, requestFingerprint, precedingDigest…}` | `recordAuditEvent`            | ledger, timeline, chain verify                                 | `storage/auditStore.ts:26,39`; `audit/auditLog.ts:50` |
| `ratelimit:{cloudId}:{userId}:{action}`                             | `{tokens, updatedAt}`                                                                                                          | `consumeRateLimitToken`       | same                                                           | `core/rateLimit.ts:54`                                |

## State machines

**Contradiction status** (`ContradictionStatus`): `VERIFIED_CONTRADICTION`,
`POTENTIAL_CONTRADICTION`, `CONSISTENT`, `INSUFFICIENT_EVIDENCE`, `STALE_EVIDENCE`,
`ACCESS_RESTRICTED`, `ANALYSIS_FAILED`. Only the first two create a case.

**Proposal** (`ApprovalState`): `DRAFT → PENDING_APPROVAL → APPROVED → EXECUTED`
with side exits `REJECTED`, `CANCELLED` (author withdraws PENDING; approver
revokes APPROVED), `EXPIRED` (binding 1 h), `EXECUTION_FAILED`. Terminal states
are irreversible (`core/execution.ts:281`).

## Data-model risks

- **O(n²) audit writes:** every `recordAuditEvent` reads the full tenant ledger (`auditLog.ts:34`). Fine for a demo, slow at thousands of events. [FACT/INFERENCE]
- **No CAS:** concurrent decisions/executions can interleave (ADR-007); the replay registry is read-then-write (`proposalStore.ts:72-76`), so two simultaneous Execute calls could both pass. [INFERENCE, plausible]
- **One case per issue** — later analyses merge finding ids into the same case. [FACT]
- KVS value limit and key charset are not checked by the code [UNKNOWN whether any value can exceed limits; findings are small].
- No retention/deletion path (no uninstall trigger, no data export) — relevant for Marketplace privacy review. [FACT]
