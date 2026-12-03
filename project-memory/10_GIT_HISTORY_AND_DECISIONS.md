# 10 — Git history & decisions

Back to [00](00_MASTER_CONTEXT.md). 18 commits, 2026-10-28 → 2026-12-03.
`main` = `f1c5217`; branch `claude/magical-bohr-xlnwzf` = `main` + 3 commits.

## Timeline

| Date  | Commit               | What happened                                                                                                                                                  |
| ----- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10-28 | `046fd74`            | M0 starter: Forge scaffold, evidence engine, Jira adapter, tests, CI.                                                                                          |
| 10-28 | `db4e9b8`            | "Recover M3–M7": Teamwork Graph adapter, supersession/impact/remediation, audit ledger, integration tests.                                                     |
| 10-28 | `9cbe6bd`            | Evidence engine, Jira/TWG adapters, **Rovo agent + MCP**, audit chain, benchmarks.                                                                             |
| 10-28 | `481aed3`            | Manifest: nested function modules, app id, SKILL.md frontmatter "per Oct 2026 schema". (Validator still fails today — see [07](07_ATLASSIAN_INTEGRATIONS.md).) |
| 10-28 | `8b0ea67`, `38852f7` | Verification/push evidence docs.                                                                                                                               |
| 10-31 | `d3acfca`            | **Human approval loop**, dynamic UI, real-engine sandbox; audit chain order fix.                                                                               |
| 10-31 | `04be21a`            | 927-record registers, post-execution verification, queue ordering, judge demo. Introduced sandbox `viewerIsActor` bug (fixed `0c62c64`).                       |
| 10-31 | `fb72427`            | Cancel/revoke, rejection rationale, case timeline, countdown, search/sort/paging.                                                                              |
| 10-31 | `666860f`            | Retry idempotency guard, finding validation on read, decision-conflict safety, injection-governance tests.                                                     |
| 10-31 | `c4c9223`            | eslint 8→9 flat config.                                                                                                                                        |
| 10-31 | `943f765`, `9a790c9` | Rate limiting, audit logical clock, closure docs; push evidence.                                                                                               |
| 10-31 | `ae5327b`            | **Standalone browser preview** (sandbox without credentials).                                                                                                  |
| 10-31 | `f1c5217`            | Tamper-evidence button, filters, copyable citations. ← `main`, last green CI.                                                                                  |
| 12-03 | `3e43735`            | **Language-aware normalizer + 5 live detection types**, 260-scenario benchmark, CI gate, unseen probe (F1 0.00 → 0.86).                                        |
| 12-03 | `301b12a`            | Fix blank standalone preview (`@forge/bridge` throws at import outside Atlassian → lazy `bridge.ts`); one-click demo per detector.                             |
| 12-03 | `0c62c64`            | Landing page, 36 s film, masthead/tabs replacing sidebar, "court paper" theme; sandbox review persona fix; PAY-142 fixture title.                              |

## Major decisions (with reasons)

1. **Deterministic engine, no LLM** — reproducible precision; benchmark is a CI gate. (`3e43735`)
2. **Verification may only downgrade** — protects the "no evidence, no verdict" invariant. (`core/contradiction.ts`)
3. **Separation of duties + digest-bound approval** — agents draft, humans decide. (`d3acfca`)
4. **Sandbox runs the real core** instead of mocks — credible judging without an Atlassian site. (`d3acfca`, `ae5327b`)
5. **Lazy bridge import** — standalone page must not crash. (`301b12a`, guarded by a test)
6. **KVS without CAS, last-writer-wins** — ADR-007 in `docs/ARCHITECTURE_DECISIONS.md`.

## Hotspots (changes per file, excluding docs)

`src/resolvers/index.ts` 8 · `ReviewQueue.tsx` 7 · `sandboxEngine.ts` 7 · `styles.css` 6 · `App.tsx` 6 · `jira.ts` 5 · `Overview.tsx` 5.

## Regressions / risk introduced recently

- `0c62c64` replaced `Sidebar.tsx` with `Masthead.tsx` and made Home the standalone default; Forge default view stays `overview` (verify inside Jira — [18](18_UNVERIFIED_ASSUMPTIONS.md)).
- `3e43735` changed normalizer predicates (`value:<attr>`); stored findings from older versions may not match new proposition ids — irrelevant today (no live data).

## Previous implementations vs current

- Sidebar navigation → masthead tabs (`0c62c64`).
- Guided overlay auto-opened → opens only from `?` (`0c62c64`).
- Engine produced only `direct_semantic_contradiction` before `3e43735`; other types were dead code.

## Documentation history

Between 10-28 and 10-31 the project generated 44 markdown reports in `docs/`
(e.g. `FINAL_FEATURE_COMPLETION_REPORT.md`, `ENGINEERING_TASK_REGISTER.md`,
`MISTRAL_VIBE_HANDOFF.md`) plus JSON registers built by
`scripts/author-registers.mjs`. They are useful history but not authoritative;
`project-memory/` supersedes them.
