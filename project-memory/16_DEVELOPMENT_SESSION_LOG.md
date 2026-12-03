# 16 — Development session log

Back to [00](00_MASTER_CONTEXT.md). Newest first. Record real command results only.

---

## 2026-12-03 — Session F: team memory (ContextCon concepts, native to Forge) (commits `2300dc9` + this one)
**Goal:** bring the ContextCon "context engine" ideas into the Atlassian app itself, with
no external memory service: shared memory, search before solving, gap detection,
decision traces with replay, fewer tokens at equal quality, learning from fixes and people.
**Did:**
- Core: `contextPack.ts` (relevance by role, threshold 0.4, 2000-token budget,
  `verdictPreserved` re-check), `gaps.ts` (missing reference, unreadable, stale,
  one-sided, unavailable), `memory.ts` (precedents; private → shared only when
  decidedBy ≠ drafter and not `fixed_unverified`; recall = 0.7·Jaccard + 0.3·same type ≥ 0.45;
  never recalls the issue it was learned on), `trace.ts` (steps with actor kind
  engine/agent/human/system, snapshot + sha256, replay detects tampering; `drift` step).
- Engine: a verdict needs ≥ 2 distinct evidence records that carry claims (chatter had
  flipped 20 INSUFFICIENT → CONSISTENT). Finding ids are content-derived (FNV-1a 64-bit
  over tenant, type, evidence pair): the module counter collided across issues after a
  cold start (PAY-143's finding overwrote PAY-142's).
- Wiring: `memory/service.ts`, `storage/memoryStore.ts`, resolvers `searchMemory`,
  `memoryOverview`, `getDecisionTrace`, `replayDecisionTrace`; trace steps in prepare,
  decide (reject → learn) and execute (execute, read-back, learn); Rovo actions + MCP tools
  `contextcourt-search-memory`, `contextcourt-get-decision-trace` (8 tools, none can act);
  `trigger` on `avi:jira:commented:issue` / `avi:jira:updated:issue` marks drift;
  `jira:dashboardGadget` renders the compact Memory view.
- Sandbox parity: in-memory `MapKvs` runs the production `MemoryService`; PAY-142 gained
  4 chatter comments; new PAY-143 (same drift, another issue) demonstrates recall.
- UI: Memory tab (totals, search, precedents, drift watch); under every analysis the
  "Seen before", "Context sent" (sent/rejected with reasons), "Gaps" and "Why" panels
  (trace, replay, simulate a Jira comment in sandbox). Fixed a stale-trace bug when
  switching issues (panels keyed by trace id).
- Benchmark `npm run bench:context`; README section with math, chart and screenshots.
**Measured:** benchmark 32,556 → 8,381 tokens (74.3% fewer), 260/260 same verdict, chatter
changed 0 verdicts, FPR 0.000 on the pack; unseen probe 2,853 → 660 (76.9%), 24/24.
**Checks run:** format:check, lint, typecheck, 272 tests, build, bench (P 1.000, R 0.867,
FPR 0.000), bench:context (both datasets), demo 6/6, registers, manifest validate
(success), `npm audit --audit-level=high` (0 high/critical; 2 moderate) — all passed.
Playwright (1360×900, sandbox): PAY-142 → prepare → approve → execute → PAY-143 shows the
recall at 68%, replay "same verdict, snapshot intact", drift step after a simulated comment;
0 page errors.
**Not verified live:** trigger, gadget, new Rovo tools (need the Forge deployment).

## 2026-12-03 — Session E: "glass court" redesign with 3D renders
**Goal:** redesign every surface after the reference product film (teal-to-sky field,
light type with a serif italic accent, glass objects, phone mockup, deep green cards).
**Did:**
- 3D objects (glass scale ×2, gold coin, emerald seal, glass padlock, evidence cards)
  rendered offline with three.js in headless Chromium (`scripts/render-3d/`), bundled
  as WebP in `src/frontend/assets/3d/`, mapped by `src/frontend/art.tsx`.
- `styles.css` rewritten: drifting gradient field, frosted glass cards, pill controls,
  floating glass masthead with a segmented tab bar, per-view 3D object in each header
  (`.app-main[data-view]`), deep green finding cards, scroll reveal, reduced motion.
- Fonts bundled locally: Inter variable and Instrument Serif (`@fontsource*`).
- Landing (`Home.tsx`) rebuilt as scenes; unseen-probe metric corrected to the honest
  0.86 (was 0.91, the post-fix number).
- Film rebuilt: phone device, 3D objects in place of SVGs, new cross-source scene
  ("Decided in Confluence. Undone in Jira."), pill CTA.
- Audit and Cases wrapped in glass cards; mobile tab bar fades to hint scrolling.
**Checks run:** format:check, lint, typecheck, 248 tests, build, bench (260 scenarios,
P 1.000, FPR 0.000), unseen probe (F1 0.909), demo 6/6, registers,
`npm audit --audit-level=high` (exit 0, 2 moderate). Playwright at 2× on every view,
the landing, all 9 film scenes and an iPhone 14 Pro viewport: 0 page errors.

## 2026-12-03 — Session C: "Project God Mode" investigation (no app code changed)
**Goal:** build persistent engineering memory; no source modifications.
**Did:** read resolvers, Rovo handlers, adapters, storage, core; compared SDK
behaviour in `node_modules/@forge/{api,kvs,manifest}`; ran Forge manifest
validator; fetched official Rovo action docs; web research on competitors and
Codegeist; git history analysis.
**Commands & results (executed):**
- `npm test` → 27 files / 215 tests passed.
- `npm run bench` → 260 scenarios, P 1.000 / R 0.867 / F1 0.929 / FPR 0.000.
- `@forge/manifest validate()` → **success:false, 11 errors** (see [07](07_ATLASSIAN_INTEGRATIONS.md)); corrected scratch copy → 0 errors, 1 warning.
- `npm audit` → cross-spawn critical (dev), minimatch/glob moderate.
- `gh api …/actions/runs` → last CI run `f1c5217` on `main`, success (2026-10-31).
**Discoveries:** B-01 audit `.getMany()`; B-02 anonymous `requestJira`; B-03 Rovo
argument shape; B-04 viewerId `''`; B-05 manifest errors; fake KVS thenable masks B-01.
**Files added:** `project-memory/00…18`. **App files changed:** none.
**Next:** CC-P0-1 ([15](15_ACTIVE_TASKS.md)).

## 2026-12-03 — Session D: P0 blockers + P1 cross-source (commits `e2ec42f`, `53f295b`)
P0: B-01 (KVS `.getMany()`), B-02 (`api.asUser()`), B-03 (Rovo `(payload, context)`),
B-04 (viewerId), B-05 (manifest: 0 errors), B-07 (execute rate limit), B-08 (audit).
Contract tests pin the real `KvsQueryBuilder` and `@forge/manifest`.
P1: parent/linked-issue and Confluence-page evidence (`src/integrations/context.ts`,
`confluence.ts`), `read:page:confluence` scope, health probes Confluence, UI "also
weighed" panel + cross-source chip, sandbox DOC-7/EPIC-3, landing cards.
Normalizer: role-qualified approvals ("finance approval", "sign-off").
Checks run: typecheck, lint, format:check, 248 tests, build, bench (FPR 0), demo 6/6,
registers, manifest validate (0 errors), `npm audit --audit-level=high` — all passed.
Playwright: DOC-7 renders the cross-source chip and Confluence source, 0 console errors.
Site check via MCP: 0 Jira projects; Confluence 404 (not activated). No create-project
operation exists in the connector.

## 2026-12-03 — Session B: UI/UX redesign (commit `0c62c64`)
Landing page (`views/Home.tsx`), film (`film/*`), masthead tabs
(`components/Masthead.tsx`, `Sidebar.tsx` deleted), theme rewrite
(`styles.css`), sandbox reviewer persona fix + regression assertions, PAY-142
fixture title, README. Checks: typecheck, lint, format, 215 tests, build, demo,
registers — all passed; Playwright flow (approve → execute → verified) with 0
console errors; film recorded to mp4.

## 2026-12-03 — Session A: engine "10×" (commits `3e43735`, `301b12a`)
Language-aware normalizer, five live detection types, benchmark 260 + unseen
probe 24 (F1 0.86 first run), CI benchmark gate, lazy bridge fix for blank
standalone preview, one-click demo keys.

## 2026-10-28 → 10-31 — earlier sessions (from git only)
See [10](10_GIT_HISTORY_AND_DECISIONS.md). Detailed narrative is in
`docs/EXECUTION_STATE.md`, `docs/ENGINEERING_COMPLETION_REPORT.md` (partially stale).
