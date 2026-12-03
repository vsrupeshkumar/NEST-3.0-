# 11 — Known bugs & limitations

Back to [00](00_MASTER_CONTEXT.md). Full evidence for B-01…B-09 in [09](09_SECURITY_AND_CODE_QUALITY.md).

## Open bugs (ordered by fix priority)

| ID   | Sev           | Summary                                                                             | Where                                         | Fix sketch                                                                                                                                             | Status          |
| ---- | ------------- | ----------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| B-05 | CRIT (deploy) | Manifest fails validation (handler paths, 2 keys > 23 chars, skill `allowed-tools`) | `manifest.yml`, `skills/*/SKILL.md`           | drop `src/` prefix; rename `agent-prepare-remediation`→`agent-prepare-remed`, `agent-get-approval-status`→`agent-approval-status`; space-delimit tools | FIXED `e2ec42f` |
| B-01 | CRIT          | `KvsAuditRepository.readAll` awaits builder without `.getMany()`                    | `src/storage/auditStore.ts:47-53`             | add `.getMany()`; make fake KVS non-thenable                                                                                                           | FIXED `e2ec42f` |
| B-02 | HIGH          | Anonymous `requestJira`                                                             | `src/resolvers/index.ts:9,39`                 | `api.asUser().requestJira(route…)`                                                                                                                     | FIXED `e2ec42f` |
| B-03 | HIGH          | Rovo handlers read wrong argument shape                                             | `src/rovo/index.ts`, `src/rovo/actions.ts:32` | handler `(payload, context)`; inputs from `payload`; `cloudId` from `payload.context`; accountId from context (confirm via `forge logs`)               | FIXED `e2ec42f` |
| B-04 | HIGH          | `listProposals` passes viewerId `''`                                                | `src/resolvers/index.ts:463`                  | pass `context.accountId`                                                                                                                               | FIXED `e2ec42f` |
| B-08 | MED           | CI audit gate fails on cross-spawn (dev)                                            | `package-lock.json`                           | `npm audit fix` (re-run checks)                                                                                                                        | FIXED `e2ec42f` |
| B-06 | MED           | Replay guard not atomic                                                             | `resolvers/index.ts:595-607`                  | lock record before write                                                                                                                               | OPEN            |
| B-07 | MED           | `execute` not rate-limited                                                          | `resolvers/index.ts:576`                      | consume `execute` bucket                                                                                                                               | FIXED `e2ec42f` |
| B-09 | MED           | O(n²) audit writes                                                                  | `audit/auditLog.ts:34`                        | store a `audit-tail:{cloudId}` pointer                                                                                                                 | OPEN            |
| B-10 | LOW           | Live "prepare" from Review queue returns `UNSUPPORTED`                              | `ReviewQueue.tsx:142`                         | call `prepareProposal`                                                                                                                                 | OPEN            |
| B-11 | LOW           | Remediation issue type hard-coded `Task`                                            | `core/execution.ts:192`                       | query create-meta or fall back                                                                                                                         | OPEN            |
| B-12 | LOW           | Misleading "asUser" comments                                                        | 5 places                                      | update with B-02                                                                                                                                       | FIXED `e2ec42f` |

## Fixed recently

- Sandbox Approve dead end (viewer treated as author) — `0c62c64`, regression assertions in `tests/integration/sandbox-engine.test.ts`.
- Blank standalone preview (`@forge/bridge` import throw) — `301b12a`.
- Polarity inversion / owner "the" capture / scope false positives — `3e43735`.

## Product limitations (by design or not yet built)

- Evidence = **one issue's description + comments only**; no linked issues, Confluence, Bitbucket, Teamwork Graph. Biggest functional gap.
- Pattern-based language understanding: misses synonyms ("sign-off" ≠ approval) and event-vs-rule conflicts (documented in `benchmarks/RESULTS.md`).
- Staleness never set live (`evidence.ts` → `current`).
- Benchmark is synthetic and author-generated (templates in `benchmarks/generate-dataset.mjs`); unseen probe is only 24 pairs. Treat 1.000 precision as "no regressions on known patterns", not real-world precision.
- No scheduled/continuous scanning (no Forge `trigger`/`scheduledTrigger`), no notifications.
- No i18n; English only.
- Sandbox data resets on reload (in-memory by design).
