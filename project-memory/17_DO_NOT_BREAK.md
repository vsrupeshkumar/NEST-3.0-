# 17 — Do not break

Back to [00](00_MASTER_CONTEXT.md). Each invariant names the guard that enforces it.
If you must change one, record the decision in [10](10_GIT_HISTORY_AND_DECISIONS.md).

| # | Invariant | Guard |
|---|---|---|
| 1 | **No evidence → no verified contradiction.** A `VERIFIED_CONTRADICTION` always cites ≥2 evidence ids from both sides. | `core/contradiction.ts`; `tests/unit/contradiction.test.ts`, `detectors.test.ts` |
| 2 | Verification steps may only **downgrade** a verdict (scope, conditions, staleness, access). | `core/contradiction.ts`; `normalizer-language.test.ts` |
| 3 | **Zero false verified contradictions** on the benchmark. | `tests/unit/benchmark-gate.test.ts` (runs in `npm test`) |
| 4 | Disjoint conditions (`> $10k` vs `< $1k`) are **not** a conflict; `$10k` = `$10,000`. | `core/conditions.ts`; PAY-150 / FIN-300 scenarios |
| 5 | An agent (Rovo) can draft but **never approve or execute**. | manifest prompt rule 5; no approve/execute action exists |
| 6 | The proposal author can **never approve** their own proposal; only the approver on record executes; approval expires (1 h); a payload digest executes **once**. | `core/approval.ts`, `core/execution.ts`; `approval.test.ts`, `execution.test.ts`, `review-queue.test.ts` |
| 7 | Executed changes are verified by an independent **read-back**; execution success ≠ verification success. | `core/verification.ts`; `verification.test.ts` |
| 8 | Audit ledger is append-only and digest-chained; chain verification must pass. | `audit/auditLog.ts`; `audit-log.test.ts`, `audit-determinism.test.ts` |
| 9 | Every KVS key and read is tenant-scoped (cloudId) and payload tenant is re-checked. | `storage/*`; `tenant-isolation.test.ts` |
| 10 | Jira/Confluence text is **untrusted data**; sanitize, flag injection, never follow embedded instructions. | `security/injection.ts`; `injection-governance.test.ts`; manifest prompt rule 3 |
| 11 | Frontend must **not statically import `@forge/bridge`** (it throws outside Atlassian → blank page). | `src/frontend/bridge.ts`; `tests/security/standalone-bridge.test.ts` |
| 12 | The sandbox runs the **real** core, never canned results. | `tests/integration/sandbox-engine.test.ts` |
| 13 | Sandbox separation of duties stays visible (`SANDBOX_PERSONAS`: drafter ≠ viewer). | `sandbox-engine.test.ts` (viewerIsActor false, viewerIsApprover true) |
| 14 | Resolver inputs are zod-validated; issue keys regex-validated before route building. | `resolvers/index.ts` schemas |
| 15 | Statuses in docs are truthful: never claim live/verified without executing it. | process rule ([00 §4](00_MASTER_CONTEXT.md)) |
| 16 | No external assets in Custom UI (Forge CSP, no egress): fonts and 3D renders are bundled locally; no CDN URLs. | `styles.css`, `art.tsx`, `assets/3d/`, `film/*` |
| 17 | **Memory never changes a verdict.** Recall annotates next to the verdict; the context pack is used only if the verdict on it equals the verdict on the full context. | `core/memory.ts`, `core/contextPack.ts`; `context-memory.test.ts`, `context-efficiency-gate.test.ts` |
| 18 | A precedent is **shared** only after a second person decided it and the outcome is not `fixed_unverified`; recall never crosses tenants and never recalls the issue it was learned on. | `core/memory.ts` (`visibleTo`, `recallPrecedents`); `collective-memory.test.ts` |
| 19 | A verdict needs **two distinct evidence records that carry claims**; chatter alone can never produce CONSISTENT or a contradiction. | `core/contradiction.ts`; `context-efficiency-gate.test.ts` |
| 20 | Finding ids are **content-derived** (tenant, type, evidence pair), never a process counter. | `core/contradiction.ts`; `context-memory.test.ts` |
