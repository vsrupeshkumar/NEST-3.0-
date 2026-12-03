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
propositions (e.g. _approval required for high-value transfers_ = true / false),
detects pairs of claims that cannot both hold, cites both sides by evidence id,
lets a human prepare **one** remediation (comment or new issue), requires a
**second** human to approve it, executes exactly the approved payload once, reads
the result back from Jira to prove it landed, and writes every step into a
digest-chained audit ledger. Invariant: **no evidence → no verified
contradiction**; verification steps may only _downgrade_ a verdict.

## 2. State in one table (2026-12-03, after commit `53f295b`)

| Area                                                                  | Status                                                                                   | Evidence                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contradiction engine (5 detection types + "stay quiet")               | IMPLEMENTED, tested                                                                      | `src/core/contradiction.ts`, `src/core/normalizer.ts`; 361/361 tests pass; bench P=1.000 R=0.867 F1=0.929 FPR=0 (synthetic, author-generated)                                                                                               |
| Decision Labs: Decision Experiments, Knowledge Continuity, Case Rooms | IMPLEMENTED, tested, sandbox + Playwright verified, **not yet run live**                 | `src/core/{stats,experiments,continuity,room}.ts`, `src/labs/{core,service}.ts`, `src/resolvers/labs.ts`, `views/labs/*`; `bench:compare` vs approach-class baselines ([docs/COMPETITIVE_BENCHMARKS.md](../docs/COMPETITIVE_BENCHMARKS.md)) |
| Rovo: 3 agents, 12 actions, MCP                                       | Manifest valid; action list pinned to handlers in `injection-governance.test.ts`         | `manifest.yml`                                                                                                                                                                                                                              |
| Flagsmith (optional)                                                  | Read path checked against a real response (fixture redacted); write path UNVERIFIED LIVE | `src/integrations/flags.ts`, `api.flagsmith.com` egress                                                                                                                                                                                     |
| Cross-source evidence (parent + linked issues, Confluence pages)      | IMPLEMENTED, tested, **not yet run live**                                                | `src/integrations/{context,confluence}.ts`; `tests/integration/cross-source-evidence.test.ts`; sandbox DOC-7 / EPIC-3                                                                                                                       |
| Approval / execution / verification / audit **logic**                 | IMPLEMENTED, unit-tested                                                                 | `src/core/{approval,execution,verification}.ts`, `src/audit/auditLog.ts`                                                                                                                                                                    |
| Standalone browser sandbox + landing page + film                      | IMPLEMENTED, browser-verified                                                            | `src/frontend/**`, Playwright runs 2026-12-03, no console errors                                                                                                                                                                            |
| Forge manifest                                                        | VALID (0 errors)                                                                         | `tests/contract/forge-contract.test.ts` runs `@forge/manifest` validate                                                                                                                                                                     |
| Live audit ledger (KVS)                                               | FIXED (B-01)                                                                             | `.getMany()`; contract test uses the real `KvsQueryBuilder`                                                                                                                                                                                 |
| Rovo actions (6)                                                      | FIXED (B-03); accountId path still unconfirmed live                                      | `src/rovo/index.ts` `normalizeRovoInvocation`                                                                                                                                                                                               |
| Live Jira / Confluence calls                                          | FIXED (B-02): `api.asUser()`                                                             | `src/resolvers/index.ts`                                                                                                                                                                                                                    |
| Live Execute button                                                   | FIXED (B-04)                                                                             | `listProposalsCore`                                                                                                                                                                                                                         |
| Health                                                                | Jira + Confluence probed as user; Rovo/MCP `declared`                                    | `healthCore`                                                                                                                                                                                                                                |
| Teamwork Graph                                                        | Adapter only, NOT WIRED                                                                  | `src/integrations/teamworkGraph.ts`                                                                                                                                                                                                         |
| Atlassian site `ruphexstores.atlassian.net`                           | Connected via MCP; **0 Jira projects, Confluence not activated**                         | `listJiraProjects` → 0; Confluence search → 404                                                                                                                                                                                             |
| Never deployed to a real Atlassian site                               | FACT                                                                                     | needs Forge credentials                                                                                                                                                                                                                     |

**Bottom line:** the Forge path is now valid and contract-tested. What remains
is live: the site needs a Jira space (key `CC`) and Confluence, then
`forge deploy` + `forge install`, then the seed data in
[15](15_ACTIVE_TASKS.md).

## 3. Where to go next

| Need                                                   | Read                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Today's task list + exact next step                    | [15_ACTIVE_TASKS.md](15_ACTIVE_TASKS.md)                                      |
| What must never break                                  | [17_DO_NOT_BREAK.md](17_DO_NOT_BREAK.md)                                      |
| Architecture + request lifecycles                      | [02](02_COMPLETE_ARCHITECTURE.md), [06](06_API_AND_DATA_FLOW.md)              |
| Every feature + status                                 | [04_FEATURE_REGISTRY.md](04_FEATURE_REGISTRY.md)                              |
| File-by-file map                                       | [05_SOURCE_CODE_MAP.md](05_SOURCE_CODE_MAP.md)                                |
| Forge/Jira/Rovo truth + how to connect the user's site | [07_ATLASSIAN_INTEGRATIONS.md](07_ATLASSIAN_INTEGRATIONS.md)                  |
| Bugs & audit findings                                  | [09](09_SECURITY_AND_CODE_QUALITY.md), [11](11_KNOWN_BUGS_AND_LIMITATIONS.md) |
| Codegeist rules / deadline (2026-12-22)                | [13_CODEGEIST_REQUIREMENTS.md](13_CODEGEIST_REQUIREMENTS.md)                  |
| Roadmap incl. the requested A/B-testing capability     | [14_PRODUCT_ROADMAP.md](14_PRODUCT_ROADMAP.md)                                |
| Unverified claims                                      | [18_UNVERIFIED_ASSUMPTIONS.md](18_UNVERIFIED_ASSUMPTIONS.md)                  |

## 4. Session protocol (mandatory)

**Before coding:** read this file → [15](15_ACTIVE_TASKS.md) → the docs for the
area you touch → `git status` / `git log -5` → open the real source → confirm
this memory still matches (fix it if not).

**During coding:** keep the core/adapter/resolver layering ([02](02_COMPLETE_ARCHITECTURE.md));
no static `@forge/bridge` import in the frontend (test-enforced); no rewrites
without a reason; run the affected tests.

**After coding:** append to [16_DEVELOPMENT_SESSION_LOG.md](16_DEVELOPMENT_SESSION_LOG.md)
(files changed, commands run _with real results_, decisions); update statuses in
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
