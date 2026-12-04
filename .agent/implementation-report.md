# Implementation report: Context Relay, 2026-12-04

## Initial state
- Branch `claude/epic-planck-uvlb7j` at `3e72ac9`, the same as `main`. Working tree clean. Remote branches:
  `main`, `claude/inspiring-thompson-hbmsa3` (= main) and `claude/magical-bohr-xlnwzf`.
- typecheck, lint and format were clean. Tests were **403/404**: `forge-contract` failed on a fresh clone because no dist was built.
- Benchmarks reproduced the README numbers.

## Repository discoveries
- None of the prior-session artifacts named in the brief existed: no Context Relay or Passport code, no
  CONTEXT_RELAY_* docs, no competitor research, no `.agent/`.
- The decision trace already stores a sanitized evidence snapshot per analysis. That made a passport a thin,
  honest layer over stored state, not a new memory system.
- The operating loop already had a per-user, rate-budgeted and fail-closed readability check. It was extracted
  and reused.

## Competitors investigated
About 35 products in five categories, each with cited sources: `docs/COMPETITOR_RESEARCH_2026-12-04.md`. This was
produced by a background research agent with web access, and I reviewed it before using it.

Most important findings:
1. No product found combines a portable, cited, permission-filtered, sealed and human-reviewed decision handoff.
   Every single property does exist somewhere.
2. Glean and Rovo enforce permissions at view time inside the tenant, which is stronger than an export can be.
3. The Rovo MCP server (GA, OAuth 2.1) substitutes for an AI-prompt export when the AI's user has Atlassian access.
4. A digest seal is not authentication. The IETF audit-trail drafts sign their records.
5. Amp withdrew public thread sharing over sensitive-snippet risk, which supports making human review mandatory.
6. The name "Passport" collides with ServiceNow, Egoist and a GitHub project.

## Strategy chosen and why
The flagship is **Context Relay: the Context Passport** (DECISION → REASON → EVIDENCE → TIMELINE → CURRENT STATE →
NEXT ACTION). It:
- solves a named problem: handoffs lose the why, and raw sharing leaks;
- reuses the trace, findings, proposals, drift, PII, injection and readability code;
- completes the SHARE stage of the lifecycle, which was missing;
- is measurable against approach-class baselines;
- keeps every invariant: verdicts are never upgraded, nothing is shared without review, and agents cannot approve.

I rejected a broader set of features, such as new agent roles, a Slack connector or a decision register. None could
be finished, tested and verified in the window, and the brief asked for one coherent vertical slice.

## Changes (every file)

| File | Change |
|---|---|
| `src/core/passport.ts` | **New.** Draft, review gate, seal and verify, strict import, Markdown/JSON/AI-prompt exports, narration, AES-256-GCM + PBKDF2 envelope, next-action and resolution state machine, `scrubWithheld` |
| `src/memory/passport.ts` | **New.** One service for Forge and the sandbox: draft and seal, zod input, `passport_sealed` audit event with no text |
| `src/memory/service.ts` | `passportInputs()`: full latest trace plus drift, server-side only |
| `src/resolvers/passport.ts` | **New.** `draftPassport` and `sealPassport` Forge resolvers; reads findings and proposals from KVS; per-requester readability |
| `src/resolvers/os.ts` | Extracted `readableSourceIds` (behaviour unchanged) |
| `src/resolvers/index.ts` | Registers the passport resolvers |
| `src/frontend/views/Handoff.tsx` | **New.** Sender (pick, review, exclude, audience, note with optional dictation, advisory review-by date, confirm, seal, export, encrypt, listen) and recipient (file or paste, decrypt, seal badge, reader) |
| `src/frontend/passportApi.ts` | **New.** Switches between sandbox and Forge |
| `src/frontend/App.tsx` | Handoff tab and `openHandoff` |
| `src/frontend/views/Overview.tsx` | "Hand this decision off →" after an analysis |
| `src/frontend/views/CaseDetail.tsx` | "Hand off this decision →" |
| `src/frontend/sandbox/sandboxEngine.ts` | Sandbox passport functions; the DOC-7 decision page now states its rationale |
| `src/frontend/styles.css` | Handoff styles using the existing tokens |
| `benchmarks/passport-bench.ts`, `benchmarks/passport-cli.ts` | **New.** Handoff benchmark with Wilson intervals |
| `package.json` | `bench:handoff` script |
| `tests/unit/passport.test.ts` | **New.** 18 tests |
| `tests/integration/passport-live.test.ts` | **New.** 4 tests through the Forge resolver deps |
| `tests/unit/handoff-gate.test.ts` | **New.** 12 invariant gates |
| `tests/contract/forge-contract.test.ts` | Fresh-clone fix (strict in CI) |
| `e2e/handoff.spec.ts` | **New.** 3 browser journeys |
| docs | COMPETITOR_RESEARCH_2026-12-04, COMPETITIVE_GAP_ANALYSIS, CONTEXTCOURT_PRODUCT_POSITIONING, CONTEXTCOURT_EVALUATION_STRATEGY, COMPETITIVE_ROADMAP, CONTEXT_RELAY_SPEC; README section and counts |
| project-memory | 04, 11, 15, 16 updated |

## Preserved
All existing features, tests and gates. No thresholds changed and no dependencies added. Detection benchmark,
context pack and competitive comparisons are unchanged. The operating-loop tests pass after the readability
extraction.

## Commands and exact results (this session)
- `npm run typecheck`: pass
- `npm run lint`: pass
- `npm run format:check`: pass
- `npm test`: **438/438**, 56 files
- `npm run build`: pass; Handoff chunk 18.8 kB (5.8 kB gzip)
- `npm run bench`: P 1.000, R 0.867, F1 0.929, FPR 0.000
- `npm run bench:context`: −74.3%; 260/260 verdicts preserved
- `npm run bench:compare`: engine rows unchanged
- `npm run bench:handoff`, passport: 0/52 restricted, 0/87 PII, 0/38 unfenced injection, 130/130 both sides cited,
  130/130 replay agreement, 58/58 reasons, 0/197 invented, 260/260 tamper detected; 584 tokens on average
- `npm run demo`: 6/6
- `npx playwright test`: **5/5**
- `npm audit`: 0 vulnerabilities

## Security checks
See the table in `docs/CONTEXT_RELAY_SPEC.md`. Every control has a test. One real leak (the finding explanation)
was found and fixed before the first commit.

## Known limitations
- Not run on a live Atlassian site.
- The seal is not a signature.
- Not revocable.
- Permissions are filtered at export only.
- Reason extraction uses cue words.
- The passport is larger than short threads.
- The benchmark is synthetic, with hazards planted in recognizable forms.
- No user study.
- Headless screenshots of the glass UI showed compositing artifacts. Layout was verified by measurement and by Playwright assertions.

## Remaining
P0 deploy and seed; P1-1 signing; P1-2 Rovo action; P1-4 navigation grouping; P2-5 user study. See `docs/COMPETITIVE_ROADMAP.md`.
