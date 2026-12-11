# 11 — Known bugs & limitations

Back to [00](00_MASTER_CONTEXT.md). Full evidence for B-01…B-09 in [09](09_SECURITY_AND_CODE_QUALITY.md).

## Open bugs (ordered by fix priority)

| ID   | Sev           | Summary                                                                                                                     | Where                                         | Fix sketch                                                                                                                                             | Status                                                                                                             |
| ---- | ------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| B-05 | CRIT (deploy) | Manifest fails validation (handler paths, 2 keys > 23 chars, skill `allowed-tools`)                                         | `manifest.yml`, `skills/*/SKILL.md`           | drop `src/` prefix; rename `agent-prepare-remediation`→`agent-prepare-remed`, `agent-get-approval-status`→`agent-approval-status`; space-delimit tools | FIXED `e2ec42f`                                                                                                    |
| B-01 | CRIT          | `KvsAuditRepository.readAll` awaits builder without `.getMany()`                                                            | `src/storage/auditStore.ts:47-53`             | add `.getMany()`; make fake KVS non-thenable                                                                                                           | FIXED `e2ec42f`                                                                                                    |
| B-02 | HIGH          | Anonymous `requestJira`                                                                                                     | `src/resolvers/index.ts:9,39`                 | `api.asUser().requestJira(route…)`                                                                                                                     | FIXED `e2ec42f`                                                                                                    |
| B-03 | HIGH          | Rovo handlers read wrong argument shape                                                                                     | `src/rovo/index.ts`, `src/rovo/actions.ts:32` | handler `(payload, context)`; inputs from `payload`; `cloudId` from `payload.context`; accountId from context (confirm via `forge logs`)               | FIXED `e2ec42f`                                                                                                    |
| B-04 | HIGH          | `listProposals` passes viewerId `''`                                                                                        | `src/resolvers/index.ts:463`                  | pass `context.accountId`                                                                                                                               | FIXED `e2ec42f`                                                                                                    |
| B-08 | MED           | CI audit gate fails on cross-spawn (dev)                                                                                    | `package-lock.json`                           | `npm audit fix` (re-run checks)                                                                                                                        | FIXED `e2ec42f`                                                                                                    |
| B-06 | MED           | Replay guard not atomic                                                                                                     | `resolvers/index.ts:595-607`                  | lock record before write                                                                                                                               | FIXED 2026-12-03: claim-then-verify execution lock with expiry (`storage/execLock.ts`); residual window documented |
| B-07 | MED           | `execute` not rate-limited                                                                                                  | `resolvers/index.ts:576`                      | consume `execute` bucket                                                                                                                               | FIXED `e2ec42f`                                                                                                    |
| B-09 | MED           | O(n²) audit writes                                                                                                          | `audit/auditLog.ts:34`                        | store a `audit-tail:{cloudId}` pointer                                                                                                                 | FIXED 2026-12-03: `audit-tail:{cloudId}` pointer, falls back to full read if stale                                 |
| B-10 | LOW           | Live "prepare" from Review queue returns `UNSUPPORTED`                                                                      | `ReviewQueue.tsx:142`                         | call `prepareProposal`                                                                                                                                 | FIXED 2026-12-03                                                                                                   |
| B-11 | LOW           | Remediation issue type hard-coded `Task`                                                                                    | `core/execution.ts:192`                       | query create-meta or fall back                                                                                                                         | FIXED 2026-12-03: `pickIssueType` reads the project's issue types                                                  |
| B-12 | LOW           | Misleading "asUser" comments                                                                                                | 5 places                                      | update with B-02                                                                                                                                       | FIXED `e2ec42f`                                                                                                    |
| B-13 | HIGH          | Finding ids came from a process counter that restarts per Forge runtime → findings of different issues overwrote each other | `core/contradiction.ts`                       | derive ids from tenant, issue, type, evidence                                                                                                          | FIXED 2026-12-03 (`finding-ids.test.ts`)                                                                           |

## Fixed recently

- Sandbox case severity compared as text; Case detail success messages styled as errors; analysis response returned every finding — 0.12.0.
- Large issues unstorable (49k single KVS writes, 1.2 MB case record) and case severity always `LOW` — 0.11.0, `tests/integration/persistence-scale.test.ts`.
- Sandbox Approve dead end (viewer treated as author) — `0c62c64`, regression assertions in `tests/integration/sandbox-engine.test.ts`.
- Blank standalone preview (`@forge/bridge` import throw) — `301b12a`.
- Polarity inversion / owner "the" capture / scope false positives — `3e43735`.

## Product limitations (by design or not yet built)

- Evidence = **one issue's description + comments only**; no linked issues, Confluence, Bitbucket, Teamwork Graph. Biggest functional gap.
- Pattern-based language understanding: misses synonyms ("sign-off" ≠ approval) and event-vs-rule conflicts (documented in `benchmarks/RESULTS.md`).
- Staleness is never set live (`evidence.ts` → `current`) — **deliberate** (2026-12-03): age alone does not make a policy obsolete, and marking old evidence stale would downgrade real contradictions against long-standing policies. Age feeds severity recency instead; supersession is detected explicitly (`decision_supersession_conflict`).
- Benchmark is synthetic and author-generated (templates in `benchmarks/generate-dataset.mjs`); unseen probe is only 24 pairs. Treat 1.000 precision as "no regressions on known patterns", not real-world precision.
- Drift watch exists (`trigger` on `avi:jira:commented|updated:issue` → `events/index.ts` marks the issue's context changed); no scheduled re-analysis, because analysis must read as a user, no notifications.
- No i18n; English only.
- Sandbox data persists in this browser's localStorage (`sandbox/persist.ts`, autosave 1.5 s + on hide; "Reset sandbox" in the banner). If storage is unavailable it stays in memory and logs a warning.


## Context Relay limitations (2026-12-04)

- The seal is a SHA-256 digest: it detects edits but does not prove authorship. Signing is roadmap P1-1.
- Not revocable, and `reviewBy` is advisory. Permission filtering happens at export, so nothing re-checks the reader.
- Reason extraction uses cue words; a reason without a cue word is reported as missing.
- A passport is about 450 tokens of fixed structure, larger than short threads.
- Dictation uses the browser's speech service, which may send audio to the browser vendor. It is disclosed in the UI.
- The passport resolvers have run only against fakes, not on a live site.

## Closed-loop resolution limitations (2026-12-09)

- Ruling resolvers, the delegated execution path and the trigger have run only against fakes and the in-memory site, not on a live Jira/Confluence site.
- Jira issue events and Confluence page-edit events mark rulings due; the Confluence trigger and its `read:confluence-content.summary` scope are unverified on a live site. Pages are indexed when a ruling is prepared, so a page linked later is caught only by the next Jira event or "Re-hear now".
- A requirement correction edits the issue description only; linked issues and Confluence pages are never written. A ruling over those is recorded and stays `ORDER_PENDING` until a person edits the source.
- The resolution benchmark is 11 author-built scenarios on one subject; it shows the behaviour exists, not how it generalizes.
- KVS has no compare-and-swap; the execution lock (ADR-007) is the guard against double application.

## Scale limitations (2026-12-09, 0.11.0)

- A case stores the 500 most important findings; the rest are counted but cannot be opened or drafted against until a re-run after the top ones are resolved.
- Restated decisions still yield one finding per pair; since 0.12.0 a case groups them into conflicts (49k findings → 10). Grouping keys on normalized propositions: two wordings the normalizer maps to different subjects stay separate conflicts.
- Batch sizes and KVS call counts are measured on an in-memory store with Forge-style batching, not on a live site.

## Plan check limitations (2026-12-11, 0.13.0)

- Reads one issue's record (description, comments, linked issues, linked pages, lab decisions); no space-wide or Teamwork Graph search yet.
- Questions, double negations and past-tense reports ("we shipped it without sign-off") yield no claims, so UNCHECKED: safe, but a miss (unseen probe recall 10 / 12).
- A narrower or wider subject than the decision ("this contract" vs "enterprise contracts") is REVIEW, never STOP or CLEAR.
- Agreement needs the same predicate: "was approved by the controller" does not count as following "must be approved by the controller" (UNCHECKED).
- Not run on a live Forge site yet (CC-P0-4).
