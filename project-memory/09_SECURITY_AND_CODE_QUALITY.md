# 09 — Security & code-quality audit (2026-12-03)

Back to [00](00_MASTER_CONTEXT.md). Bug IDs (B-xx) are shared with
[11](11_KNOWN_BUGS_AND_LIMITATIONS.md). Only findings with evidence are listed.

## CRITICAL

**B-01 Live audit store breaks every write workflow.**
Evidence: `src/storage/auditStore.ts:47-53` does `const page = await kvs.query().where(…).cursor(c).limit(50)` and then iterates `page.results`.
Real `@forge/kvs` 2.1.1 `KvsQueryBuilder.limit()` returns `this`; results require `.getMany()` (`node_modules/@forge/kvs/out/query.js:19-40`); the builder has no `then`.
`page.results` is `undefined` → `TypeError` in `readAll`, which `recordAuditEvent` calls on **every** audit write (`src/audit/auditLog.ts:34`).
Masked because `tests/helpers/fakeKvs.ts:50` adds a `then()` to the fake query ("like the real Forge KVS query object" — false).
Impact: live analyze → `ANALYSIS_FAILED`; prepare → `PROPOSAL_FAILED` (proposal still stored); decide → `DECISION_FAILED` (state already changed); execute → Jira write happens, then resolver throws; Audit tab and timeline fail.
Fix: add `.getMany()` (same as `caseStore.ts:76`); remove `then` from the fake so tests match reality; add a test that fails if any repository awaits the builder.

## HIGH

**B-02 Jira calls are anonymous, not user-scoped.** `src/resolvers/index.ts:9,39` uses top-level `requestJira` = `provider:'none'` (`@forge/api/out/api/fetch.js:193`). Impact: reads of non-public issues fail (`404/401`), health reports `unavailable`, writes fail; also contradicts the documented security model "permission-scoped evidence". Fix: `api.asUser().requestJira(route…)`.

**B-03 Rovo actions/MCP unusable.** `src/rovo/index.ts:20-31` + `src/rovo/actions.ts:32-38` read `req.payload` / `context.context.cloudId`; Forge passes inputs at the top level of `payload` and `cloudId` in `payload.context` (official docs). Impact: all 6 actions return `UNAUTHENTICATED`.

**B-04 Live UI cannot execute.** `src/resolvers/index.ts:463` `publicProposal(r.proposal, '')` → `viewerIsApprover` false for everyone → Execute disabled (`ReviewQueue.tsx:359`); `viewerIsActor` false → authors see Approve enabled (server rejects with `SELF_APPROVAL`, so no security hole, but bad UX). Fix: pass `context.accountId`.

**B-05 Manifest invalid** (deploy blocker) — details in [07](07_ATLASSIAN_INTEGRATIONS.md).

## MEDIUM

- **B-06 Replay guard race:** `executedDigests` read → Jira write → `recordExecutedDigest` (`resolvers/index.ts:595-607`) is not atomic; two concurrent Execute calls by the approver can both write. Mitigation idea: write an "executing" lock record before the Jira call and re-check; trace marker lets verification detect duplicates. [INFERENCE]
- **B-07 `execute` not rate-limited** although `RATE_LIMIT_POLICIES.execute` exists (`core/rateLimit.ts:37`). [FACT]
- **B-08 CI will fail on `npm audit --audit-level=high`** — cross-spawn critical via eslint (dev-only, Windows-only exploit). [FACT for audit output; CI failure INFERENCE]
- **B-09 Audit write cost O(n)** per event → O(n²) overall (`auditLog.ts:34`). [FACT]
- **Error handling:** `executeProposal` resolver has no try/catch; unexpected errors (e.g. KVS) become opaque bridge errors. [FACT]

## LOW

- `create_remediation_issue` hard-codes `issuetype: { name: 'Task' }` and derives the project from the target key (`core/execution.ts:169-193`); fails in projects without a "Task" type. [FACT]
- Rate-limit buckets use get-then-set (no CAS) → bursts can slightly exceed limits. [INFERENCE]
- `health` hard-codes Teamwork Graph / Rovo / MCP as `not-wired`. [FACT]
- `evidence.ts` marks all evidence `staleness: 'current'` — staleness detection never triggers live; STALE_EVIDENCE only reachable in benchmark data. [FACT]
- Code comments claim asUser in 5 places (`resolvers/index.ts:6,165,176`, `integrations/jira.ts:4`, `rovo/actions.ts:6`) — misleading documentation. [FACT]

## INFORMATIONAL / positives (verified)

- No secrets in repo (CI secret grep + manual review of `.env.example`). Manifest has no egress → no data leaves Atlassian.
- All resolver inputs zod-validated; issue keys regex-validated before building trusted routes.
- Tenant prefix + payload tenant check on every read (`caseStore.ts:61`, `proposalStore.ts:40`).
- Prompt-injection sanitizing of evidence; agent prompt forbids following instructions in content (`manifest.yml` prompt rule 3).
- Separation of duties enforced server-side (`core/execution.ts:86,126`).
- Frontend: no `dangerouslySetInnerHTML`/`innerHTML` in source (dist excluded) [FACT via grep]; keyboard support + `aria-live` in film; `prefers-reduced-motion`; responsive at 820 px (tabs scroll horizontally on phones).

## Code quality

- Strict TS, eslint, prettier all clean. 215 tests green, but **tests validate logic, not Forge integration** (fake KVS thenable, Rovo called with wrapper object, fake fetchers). The biggest quality gap is the absence of contract tests that mirror real SDK shapes.
- `docs/` holds 44 overlapping historical reports + 927-entry registers generated by scripts; high maintenance cost and several stale claims ([18](18_UNVERIFIED_ASSUMPTIONS.md)).
