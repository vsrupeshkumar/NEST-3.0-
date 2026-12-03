# 00 — MASTER CONTEXT (read this first, every session)

> Engineering memory for **ContextCourt** — a Forge app for the Atlassian
> Codegeist 2026 hackathon. Built 2026-12-03 from source inspection, executed
> tests, Forge's own manifest validator and git history. Where this file and
> older `docs/*.md` disagree, **this folder wins**; where this folder and the
> code disagree, **the code wins** — then fix this folder.

Legend used everywhere: **[FACT]** verified from code / execution / git /
official docs · **[INFERENCE]** evidence-based but not directly confirmed ·
**[UNKNOWN]** not verified.

## 1. What we are building (one paragraph)

ContextCourt is an "evidence court" for Jira. It reads the text attached to a
Jira issue (description + comments), turns sentences into normalized
propositions (e.g. *approval required for high-value transfers* = true / false),
detects pairs of claims that cannot both hold, cites both sides by evidence id,
lets a human prepare **one** remediation (comment or new issue), requires a
**second** human to approve it, executes exactly the approved payload once, reads
the result back from Jira to prove it landed, and writes every step into a
digest-chained audit ledger. Invariant: **no evidence → no verified
contradiction**; verification steps may only *downgrade* a verdict.

## 2. State in one table (2026-12-03)

| Area | Status | Evidence |
|---|---|---|
| Contradiction engine (5 detection types + "stay quiet") | IMPLEMENTED, tested | `src/core/contradiction.ts`, `src/core/normalizer.ts`; 215/215 tests pass; bench P=1.000 R=0.867 F1=0.929 FPR=0 (synthetic, author-generated) |
| Approval / execution / verification / audit **logic** | IMPLEMENTED, unit-tested | `src/core/{approval,execution,verification}.ts`, `src/audit/auditLog.ts` |
| Standalone browser sandbox + landing page + film | IMPLEMENTED, browser-verified | `src/frontend/**`, Playwright runs 2026-12-03, no console errors |
| **Forge deploy** | **BROKEN — 11 manifest validation errors** | `@forge/manifest` 13.8.0 `validate()` → see [07](07_ATLASSIAN_INTEGRATIONS.md) |
| **Live audit ledger (KVS)** | **BROKEN in real Forge** — `await query().limit()` without `.getMany()` | `src/storage/auditStore.ts:47-53` vs `node_modules/@forge/kvs/out/query.js` |
| **Rovo actions (6)** | **BROKEN** — handler reads wrong argument shape | `src/rovo/index.ts:20-31` vs official Rovo action docs |
| **Live Jira calls** | **BROKEN (likely)** — top-level `requestJira` is `provider:'none'` (anonymous), not asUser | `src/resolvers/index.ts:9,39`; `node_modules/@forge/api/out/api/fetch.js:193` |
| **Live Execute button** | **BROKEN** — `listProposals` passes viewerId `''` | `src/resolvers/index.ts:463` |
| Teamwork Graph | Adapter only, NOT WIRED | `src/integrations/teamworkGraph.ts`; health reports `not-wired` |
| Confluence / linked-issue evidence | NOT IMPLEMENTED (engine reads one issue only) | `src/integrations/evidence.ts:57-93` |
| Never deployed to a real Atlassian site | FACT (no credentials so far) | README, docs, no forge CLI in repo |

**Bottom line:** the product is excellent *in the sandbox* and *in unit tests*,
but the Forge path has never run and contains four confirmed blockers. Fix
them (task CC-P0-1…4 in [15](15_ACTIVE_TASKS.md)) **before** connecting the
user's Atlassian site.

## 3. Where to go next

| Need | Read |
|---|---|
| Today's task list + exact next step | [15_ACTIVE_TASKS.md](15_ACTIVE_TASKS.md) |
| What must never break | [17_DO_NOT_BREAK.md](17_DO_NOT_BREAK.md) |
| Architecture + request lifecycles | [02](02_COMPLETE_ARCHITECTURE.md), [06](06_API_AND_DATA_FLOW.md) |
| Every feature + status | [04_FEATURE_REGISTRY.md](04_FEATURE_REGISTRY.md) |
| File-by-file map | [05_SOURCE_CODE_MAP.md](05_SOURCE_CODE_MAP.md) |
| Forge/Jira/Rovo truth + how to connect the user's site | [07_ATLASSIAN_INTEGRATIONS.md](07_ATLASSIAN_INTEGRATIONS.md) |
| Bugs & audit findings | [09](09_SECURITY_AND_CODE_QUALITY.md), [11](11_KNOWN_BUGS_AND_LIMITATIONS.md) |
| Codegeist rules / deadline (2026-12-22) | [13_CODEGEIST_REQUIREMENTS.md](13_CODEGEIST_REQUIREMENTS.md) |
| Roadmap incl. the requested A/B-testing capability | [14_PRODUCT_ROADMAP.md](14_PRODUCT_ROADMAP.md) |
| Unverified claims | [18_UNVERIFIED_ASSUMPTIONS.md](18_UNVERIFIED_ASSUMPTIONS.md) |

## 4. Session protocol (mandatory)

**Before coding:** read this file → [15](15_ACTIVE_TASKS.md) → the docs for the
area you touch → `git status` / `git log -5` → open the real source → confirm
this memory still matches (fix it if not).

**During coding:** keep the core/adapter/resolver layering ([02](02_COMPLETE_ARCHITECTURE.md));
no static `@forge/bridge` import in the frontend (test-enforced); no rewrites
without a reason; run the affected tests.

**After coding:** append to [16_DEVELOPMENT_SESSION_LOG.md](16_DEVELOPMENT_SESSION_LOG.md)
(files changed, commands run *with real results*, decisions); update statuses in
[04](04_FEATURE_REGISTRY.md) and [15](15_ACTIVE_TASKS.md); record new bugs in
[11](11_KNOWN_BUGS_AND_LIMITATIONS.md); write the exact next step.

Never report a check as passing unless it was executed in that session.

## 5. Verification commands (all executed 2026-12-03, all pass unless noted)

```bash
npm ci
npm run typecheck && npm run lint && npm run format:check
npm test                 # 27 files, 215 tests
npm run build            # Vite → src/frontend/dist (gitignored)
npm run bench            # 260 scenarios
npm run demo             # 6/6 scenarios
npm run validate:registers
npm run preview          # http://localhost:4173 sandbox
npm audit                # FAILS --audit-level=high: cross-spawn (critical, dev-only via eslint)
```

Manifest check that mirrors `forge lint` (no Atlassian login needed):

```bash
node -e "require('./node_modules/@forge/manifest').validate(false,'manifest.yml').then(r=>{console.log(r.success);(r.errors||[]).forEach(e=>console.log(e.level,e.message))})"
```

## 6. Repository facts

- Repo: `github.com/victrvondoom/ContextCourt--Atlassian-teams` (public, created 2026-10-27, default `main`).
- Working branch: `claude/magical-bohr-xlnwzf` — 3 commits ahead of `main` (`3e43735`, `301b12a`, `0c62c64`); no PR opened.
- CI (`.github/workflows/ci.yml`) runs only on `main` push/PR; last green run `f1c5217` (2026-10-31).
- Node 24 (`.nvmrc` 24.22.1), Forge runtime `nodejs24.x`.
