# 16 — Development session log

Back to [00](00_MASTER_CONTEXT.md). Newest first. Record real command results only.

---

## 2026-12-11 — 0.13.0: plan check, before the work

Goal (user): find the best competing projects and make ContextCourt better than them everywhere. Measured 30
Codegeist repositories (docs/COMPETITOR_RESEARCH_2026-12-11.md); the field's next front is plans and coding agents.
Built the plan check: `core/planCheck.ts`, `resolvers/record.ts` (shared record read), `resolvers/planCheck.ts`,
Rovo action / MCP tool / skill, Plan check tab, sandbox. Found and fixed during the work: a plan was STOPped on a
decision the record itself disputed (now REVIEW); a stopped claim was also listed as "follows" a decision on a
disjoint range (`conditionCovers`). `npm run bench:plan`: STOP precision 1.000 on every split, 0 contradictions
cleared (baselines 55 / 33). vitest 671/671 (78 files), Playwright 20, forge lint clean.

---

## 2026-12-09 — 0.12.0: conflicts, not pairs

Goal (user): "make it even better". Findings were pairs: 49,018 on a 2,000-comment thread, and the
500-finding cap could fill with one restated conflict and hide another. Added `core/grouping.ts`
(question key = type, predicate, canonical subject, both conditions, environment; owners/values are
N-way), conflict-fair selection, conflicts on case records, Case detail section, plain-language
questions. Found and fixed: analysis response returned every finding; sandbox severity compared as
text; Case detail styled success as error. vitest 634/634 (75 files), Playwright 19.

## 2026-12-09 — 0.11.0: large issues 11–68× faster, identical answers

Goal (user): "10× better performance". Probe: `analyze()` was quadratic in claims _and_ findings
(all-pairs scan; per-pair supersession parsing; `findings.some` id check). 2,000 comments: 24.2 s.
- Fix: predicate buckets (same pair order), cached subject tokens, `VerificationMemo` (also in
  re-hearing), sets for finding ids / exceptions, one id prefix per run.
- Measured old vs new in one process: thread 800 576→52 ms (11×), 2,000 24.2 s→0.36 s (68×);
  mixed 1,136 4.7 s→0.15 s (31×). Small inputs 4–8×.
- Same answers: diffed old vs new JSON on 11 workloads (all equal); gate keeps all-pairs equality
  and SHA-256 digests from the old engine. Detection bench unchanged.
- Results: vitest 613/613 (73 files), coverage thresholds pass.
- Follow-up ("continue"): persistence was the real wall. 2,000 comments → 49,018 single `kvs.set`,
  49k certificates, a 1,197 KiB case record (limit 240 KiB). Now: cap 500 ranked findings + counts,
  certificates for stored findings only, `storage/batch.ts` (batches of 20). 98,038 → 52 calls.
  Found and fixed: case severity was always `LOW`. vitest 622/622 (74 files).

## 2026-12-09 — 0.10.0: close the loop and prove it (branch `vsrupeshkumar/affectionate-heisenberg-c2di8n`)

Goal (user): beat the Codegeist field on resolution, not detection: owner's decision, approved
source update, proof the original conflict is gone, reopen on change; never treat a comment or
follow-up issue as proof; measured on hard cases.
- Detection: exceptions, disjoint environments, hedged claims (`b2b2446`).
- Core: authority, rulings, evidence-bound approval, correction + notice, re-hearing (`069f258`).
- Wiring: resolvers, delegated execution, trigger → due, Rovo proof action, erasure, demo court.
- UI: Resolve view; Review queue shows ruling/verdict. Playwright 18/18.
- Bench: `bench:resolution` ContextCourt 11/11, 0 false resolved; action-success 5/11; read-back 5/11;
  naive re-run 7/11; stale writes 0/2 vs 2/2 unbound.
- Results: vitest 604/604 (72 files); detection bench unchanged (P 1.000, R 0.867, FPR 0.000).
- CI e2e flake (reduced-motion canvas sampled before layout settled) fixed in the test.

## 2026-12-05 — Release versions (v0.1.0 … v0.9.0)

At the user's request ("add release versions"):
- **`CHANGELOG.md`**: nine releases reconstructed from the git history, one per milestone, each tagged on
  the commit where it landed on main: 0.1.0 `38852f7`, 0.2.0 `f1c5217`, 0.3.0 `bb4358b`, 0.4.0 `a0eb45c`,
  0.5.0 `3e72ac9`, 0.6.0 `6de97e5`, 0.7.0 `0febf26`, 0.8.0 `4b1e6f2`, 0.9.0 = the release commit.
  (Older tags point at commits whose `package.json` still read 0.1.0; versions were not tracked then.)
- `package.json` / lockfile → 0.9.0 (the app shows it in the banner, masthead and landing footer).
- `scripts/release-notes.mjs` (`npm run release:notes`): notes per tag; `--check` refuses a tag that
  disagrees with `package.json`, the lockfile or the newest changelog section.
- `.github/workflows/release.yml`: on a `vX.Y.Z` tag, check → typecheck, lint, test, build → GitHub
  Release with the changelog notes, the built sandbox site zip and SHA-256 sums. Run by hand with a past
  tag to publish notes only (`--latest=false`).
- `tests/unit/release.test.ts`: versions agree, sections newest first, links present, README lists them.

Checks: typecheck, lint, format; `npm test` 556/556; coverage above thresholds; Playwright 16/16; the
workflow's packaging step run locally (zip + sums).

## 2026-12-05 — Make it easy to judge: self-check, hosted demo, honest README

At the user's request (turn the things that make judging hard into strengths):
- **Self-check** (`#/verify`, public): 12 claims run by the real engine in the tab (benchmark with the CI-gate
  floors, no-evidence-no-verdict, both sides cited and sealed, draft-only, no self-approval, no write before
  approval, **the reader approves or rejects**, runs once, read-back VERIFIED, replay refused, audit chain
  intact, tampering caught). Refusal checks use read-only probes added to `sandboxEngine.ts` so a refused
  attempt never changes the proposal. Downloadable JSON report.
- **Hosted demo workflow** (`.github/workflows/pages.yml`): builds the sandbox, runs the gate and self-check
  e2e against that build, deploys to GitHub Pages. Guarded by `vars.PAGES_DEMO == 'on'` so main stays green
  until the owner enables Pages. The build works under the Pages sub-path (served locally: 0 failed requests,
  0 page errors).
- **README:** a 3-minute judge path at the top; stale totals fixed ("361 / 361", "404 / 404",
  "2 Playwright tests"); `tests/unit/readme-facts.test.ts` now fails when README counts disagree with each
  other, with `e2e/`, with `engines` or with the self-check's claim count.
- **Node:** `engines` lowered from `>=24.22.1` to `>=22.12.0` (Vite 8's floor), which is what was verified:
  every check in this session ran on Node 22.23.5. `.nvmrc` still pins 24.22.1 (Forge runtime, CI).

Checks:
- typecheck, lint, format;
- `npm test` 550/550 (new: `self-check.test.ts`, `readme-facts.test.ts`), coverage above thresholds;
- Playwright 16/16 (new: `e2e/verify.spec.ts`).

## 2026-12-05 — Landing page, sign-in, then the dashboard

At the user's request (landing, then login, then the dashboard; not all on one page):
- **Three stages, standalone only** (`gate/route.ts`): `#/` landing, `#/sign-in?next=<view>`, `#/app/<view>`.
  `guard()` is the only way into the app stage: no seat → sign-in, remembering the view. Hash routing gives
  Back/Forward, reload and links; only stage and view names go in the URL. Inside Jira: no gate, as before.
- **Sign-in = take a seat** (`gate/SignIn.tsx`): Analyst, Reviewer, Lead (admin), each with what is waiting for
  it read from the live sandbox stores. Honest about what it is: no password, stays in this tab, not an account;
  in Jira, Atlassian signs you in. The seat lands where its work is (reviewer with pending → Review, lead →
  Operate) unless a view was requested.
- **One identity** (`gate/seat.ts`, `sandbox/personas.ts`): the seat *is* the "Acting as" persona; switching
  either updates both. The engine still enforces separation of duties; the seat authorizes nothing by itself.
- Landing gets its own bar (no dashboard nav); masthead gets the seat chip + sign out; palette: Home page,
  Switch seat, Sign out. Doors with a split seal open into the dashboard (off under reduced motion).
- **Root-caused bug:** Chromium's `scrollTo` now returns a Promise, so `useEffect(() => window.scrollTo(…))`
  handed React a Promise as cleanup and crashed on unmount. Fixed, and made a lint rule
  (`eslint.config.mjs`: effects need a block body). Palette: Escape now closes it from anywhere (focus reaches
  the input a tick after opening, so a fast Escape was lost).
- Dashboard screenshots re-taken through the gate (`00a-landing`, `00b-sign-in`, `01`…`14`).

Checks:
- typecheck, lint, format;
- `npm test` 543/543 (new: `gate.test.ts`), coverage above thresholds;
- Playwright 14/14 (new: `e2e/gate.spec.ts`; existing specs now sign in via `e2e/gate.ts`);
- the dashboard tour: no console errors.

## 2026-12-05 — People web, Contrast lens, command palette, dashboard tour

At the user's request (more features, more dynamic, "connecting characters", contrast):
- **People web** (`views/Web.tsx`, `live/webGraph.ts`): people ↔ subjects ↔ issues from `osGraph` asOf/conflicts,
  red animated clash lines, hover-to-connect, drag-to-pin, a deterministic force layout (no dependency), and
  time travel (slider + Replay) through the dates facts began. "Map" starts the same `investigate` run as Operate
  (read steps only; the write waits for a second person).
- **Contrast lens** (`live/contrast.ts`, `components/ContrastLens.tsx`): word-level LCS diff, overlap and day gap;
  in the Web panel and in Handoff passport findings.
- **Command palette** (`components/CommandPalette.tsx`): Ctrl/⌘ K; views, demo analyses, map the web.
- Overview takes an `autoRun` key from the palette. New icons: web, contrast, command, pause. Styles in `web.css`
  (covered by `ads-tokens.test.ts`).
- Full-page screenshots of all 13 views after driving the sandbox: `docs/screenshots/dashboards/`.

Checks:
- typecheck, lint, format;
- `npm test` 530/530 (new: `contrast.test.ts`, `web-graph.test.ts`), coverage above thresholds;
- Playwright 10/10 (new: `e2e/web.spec.ts`);
- the dashboard tour: no console errors.

## 2026-12-05 — Short copy, distinct icons, motion everywhere

At the user's request ("make everything dynamic, differentiate the symbols, make it short and crisp"):
- **Icons:** one line-icon set, `components/Icon.tsx` (plain SVG, no dependency): every tab and view header,
  status pills, stats, the loop, buttons and Integrations rows. Each kind of drift on Home has its own shape and
  its own ADS accent colour (`motion.css`).
- **Motion:** `live/Motion.tsx`: numbers count up (Home, Courtroom, Cases, Memory, Proofs, Continuity, Operate),
  the Home headline word rotates, the loop's "now" step travels, every view's blocks rise in as they scroll into
  view, cards tilt toward the pointer, icons draw on hover. All of it is off under `prefers-reduced-motion`.
- **Copy:** view ledes, empty states, hints and card notes were cut to a line or less in every view. Labels and
  texts the e2e tests use are unchanged. Safety notices were shortened without dropping their meaning (seal
  intact/broken, passphrase channel, self-approval, view-only governance, privacy purpose limit kept verbatim).

Checks:
- typecheck, lint, format;
- `npm test` 516/516, coverage above thresholds;
- Playwright 8/8;
- a 12-view sweep at 1440px and on iPhone 13: no console errors and no horizontal scroll.

## 2026-12-05 — Glassier, bluer, classic headline serif (additions only)

At the user's request, only additions; nothing in `styles.css` or `film.css` was removed or edited. A new layer,
`src/frontend/glass.css`, is imported after `styles.css` in `main.tsx`:
- **Classic serif:** Playfair Display (OFL, bundled) for the upright part of `h1`–`h3`, the brand name and the
  display numbers. The script accent and the sans labels (`.card h2`) keep their own families; body text is
  untouched.
- **Background:** a bluish wash (`body::after`, ADS Blue200/300/400) over the existing drifting field.
- **Glass:** blue-tinted frosted glass on the light surfaces (masthead, cards, detectors, loop steps, metrics, chips,
  status rail): blur 28px, saturate 180%, a Blue300 edge, a top highlight and a Blue900 shadow, plus a hover lift.
  The dark tiles are excluded; the backdrop blur is dropped under `prefers-reduced-transparency`.
- **Buttons:** primary buttons use a Blue700→Blue800 gradient (white text 5.0:1 and above).

The `ads-tokens` test now covers `glass.css`: palette, font licensing, headings in the classic serif, no body-font
change, and that it loads after `styles.css`. The faintest text on the tinted glass measures at least 4.57:1.

Checks:
- typecheck, lint, format;
- `npm test` 515/515, coverage above thresholds;
- Playwright 8/8;
- `npm audit` 0;
- a 12-view sweep at 1440px and on iPhone 13: no console errors and no horizontal scroll.

## 2026-12-05 — Headline font: half upright, half cursive

At the user's request, headlines now mix upright and cursive: the emphasised words (`<em>`: "decided.",
"Confluence.", "not claimed.", and the film's key words) are set in Dancing Script, a connected script (OFL,
`@fontsource-variable/dancing-script`, latin woff2, bundled locally). The rest of each headline and all body text
stay in the ADS stack (Atlassian Sans → Inter). The accent is 1.12em with no negative tracking, so its smaller
x-height matches the sans and the joins don't collide. A test in `ads-tokens.test.ts` keeps `--font-script` limited
to `h1 em, h2 em` and `.film em`.

Checks:
- typecheck, lint, format;
- `npm test` 513/513, coverage above thresholds;
- build ships Inter plus Dancing Script woff2 only;
- Playwright 8/8;
- registers, `npm audit` 0;
- screenshots at 1440px (Home, drift section, Handoff, film) and on iPhone 13: no console errors and no horizontal
  scroll.

## 2026-12-05 — Clean CI logs, eslint 10, determinism flake fixed

- **CI:** `actions/checkout`, `setup-node` and `upload-artifact` moved from v4 to v7. v7 runs on Node 24; the Node 20
  deprecation annotation and the `punycode` / `url.parse()` warnings came from inside the v4 actions.
- **eslint 9 → 10:** eslint 9 is no longer supported. `@eslint/js` is now a direct devDependency, since eslint 10
  no longer pulls it in. Its new `no-useless-assignment` rule found 3 dead initialisers (`Cases.tsx`, both
  production fetchers in `resolvers/index.ts`); removed without changing behaviour.
- **`whatwg-encoding` deprecation:** it came via `@forge/manifest` → cheerio → `encoding-sniffer` 0.2. An
  `encoding-sniffer` ^1.0.2 override fixes it; that version has the same API and is used only by manifest
  validation, never by the runtime bundle. The Forge contract tests pass.
- **`os-determinism` flake, root cause fixed:** `sha256Hex` now hashes synchronously with node:crypto on Node (through
  `process.getBuiltinModule`, so the browser bundle keeps Web Crypto). Web Crypto finished on the thread pool,
  so parallel steps resumed in a varying order. Before: 16 of 120 run pairs differed. After: 0 of 120, and 30 of 30
  isolated runs passed. `tests/unit/digest.test.ts` pins the test vectors, Node vs Web Crypto equality
  (non-ASCII, lone surrogates, 100 KB) and call-order resolution; the ordering test fails with the old path.
- **Sandbox persist test:** now asserts the intended "saved state unreadable" warning instead of printing it
  to stderr in CI.

Checks:
- typecheck, lint, format;
- `npm test` 512/512 (59 files), coverage above thresholds, no stderr;
- build;
- Playwright 8/8;
- demo 6/6, all four benches, registers;
- `npm audit` 0;
- a 12-view sweep at 1440px and on iPhone 13: no console errors and no horizontal scroll.

The container runs Node 22.23.5 (no Node 24 is installed), so npm prints EBADENGINE here; CI uses `.nvmrc` 24.22.1.

## 2026-12-04 — Atlassian Design System colour and type (retheme, same layout)

Recoloured and retyped the whole UI to the Atlassian Design System. No layout change; the live dot field
stays and only its colours changed.
- `styles.css` declares the ADS `--ds-*` tokens with the values of `@atlaskit/tokens` 20.15.0 (`atlassian-light`,
  `atlassian-dark`): neutral text #292A2E, Blue brand #1868DB, semantic status colours, raised/overlay
  shadows. Product roles (`--teal`, `--ink`, `--deep`, …) now point at those tokens.
- Type: the ADS stack ("Atlassian Sans", then bundled Inter Variable, OFL), headings at 653, code in the ADS mono
  stack. Atlassian Sans/Mono and Charlie are not redistributable and are not bundled. No Atlassian logo is used.
- `film.css` moved to the Blue ramp; its emphasis words inherit colour (they were brand blue on blue).
- Live field palettes: Blue700/400/300, Purple700/400, Orange300.
- `@atlaskit/tokens` pinned exact as a devDependency. `tests/unit/ads-tokens.test.ts` checks every annotated token,
  every colour literal (hex, rgb, named, other syntaxes, alpha kept separate), the font stacks and the heading weight
  against it. A mutation run (wrong token, old teal, weight 700) failed the three intended checks.
- Removed the unused `@fontsource-variable/fraunces`, `@fontsource-variable/bricolage-grotesque` and
  `@fontsource/instrument-serif`.

Checks:
- typecheck, lint, format;
- `npm test` 508/508 (58 files), coverage above thresholds;
- build: only Inter woff2 ships, no remote URLs;
- Playwright 8/8;
- registers;
- `npm audit` 0.

Visual QA follow-up (measured, 1440px and iPhone 13), all fixed:
- Home loop descriptions: 3.74:1 → 5.10:1, by dropping the extra opacity.
- Ticker pause buttons: 4.06:1 / 3.6:1 → 5.66:1 / 6.00:1, at full colour.
- Neutral lozenges and gate details: 4.48:1 → 7.81:1 / 6.86:1, now text.subtle.
- Experiments readout: was a 140px tile grid that turned gate pills into tall ovals; now a single-column stack.
- Hero field: reached 4px past the page gutter; the page now matches the viewport (390, 800, 1024).
- Demo issue keys no longer break at the hyphen.
- Timeline dots are centred on the rail and the text line. The pseudo-element was content-box, so it rendered at 18px.
- Evidence quotes use border.brand instead of the teal accent.

Left as is:
- The 3D padlock render is still mint; changing it needs a re-render in `scripts/render-3d/`.
- The timeline rail is ADS color.border (#0B120E24), so it is correct.

Known flake, pre-existing and unrelated: `tests/integration/os-determinism.test.ts` fails about 1 run in 20. Parallel
steps each await Web Crypto (`crypto.subtle.digest`, which finishes on the thread pool), so the order in which they
read the shared injected clock varies. Pinning `Math.random` did not change the rate.

## 2026-12-04 — Live layer (motion, same palette) + warning fixes

Added motion to the existing UI, modeled on a user-supplied screen recording, with no new colors and no layout
change. `src/frontend/live/field.ts` holds the pure parts: seeded value noise, the cell model and ticker/notes
builders that show "…" until a value is measured. `src/frontend/live/LiveField.tsx` renders them:
- a canvas dot-matrix field at 24 fps, paused off screen, one still frame under reduced motion, pointer lens on Home;
- `LiveTicker`, with a pause button (WCAG 2.2.2);
- `FieldAnnotations`, labels that type themselves on;
- `DotLoader`.

Placed:
- **Home:** a hero field that floods and then recedes, four loop notes fed by the in-browser benchmark and counters,
  a ticker of measured values, a dark field in the false-alarm card, registration dots on the stage, and dot grips
  on primary CTAs.
- **Every view:** a field behind the header.
- **App-wide:** a status rail (engine state and ticker), plus a verdict scan-in.

Also fixed: Forge egress entry in object form (manifest validates clean), and `vitest.config.mts` (no ESM/CJS warning).

Checks:
- typecheck, lint, format;
- `npm test` 450/450 (57 files), coverage above thresholds;
- build;
- Playwright 8/8 (3 new in `e2e/live.spec.ts`);
- a sweep of 12 views with 0 console errors;
- about 42 rAF/s in headless software rendering with no long tasks.

## 2026-12-04 — Context Relay (Context Passports), competitive analysis (commits `e118296` + docs)

Built Context Relay end to end. Core: `src/core/passport.ts`. Service: `src/memory/passport.ts`.
Forge: `src/resolvers/passport.ts`, with `readableSourceIds` extracted from `resolvers/os.ts`. Sandbox:
`sandboxPassportDraft` / `sandboxSealPassport`. UI: `views/Handoff.tsx`, Courtroom and Case-detail entry points.
Benchmark: `benchmarks/passport-bench.ts`, `npm run bench:handoff`. Gate: `tests/unit/handoff-gate.test.ts`.
E2E: `e2e/handoff.spec.ts`.

Fixed a withheld-side leak through finding explanations, caught by a test before release. Fixed the fresh-clone
`forge-contract` failure; CI stays strict. The DOC-7 sandbox page now states a rationale.

Docs: COMPETITOR_RESEARCH_2026-12-04 (background agent, cited), COMPETITIVE_GAP_ANALYSIS,
CONTEXTCOURT_PRODUCT_POSITIONING, CONTEXTCOURT_EVALUATION_STRATEGY, COMPETITIVE_ROADMAP, CONTEXT_RELAY_SPEC;
`.agent/{plan,findings,implementation-report}.md`.

Checks run this session, all passing:
- typecheck, lint, format:check;
- `npm test` 438/438 (56 files);
- build;
- bench P 1.000 R 0.867 FPR 0 (unchanged);
- bench:context −74.3%, 260/260;
- bench:compare unchanged;
- bench:handoff: 0 leaks, 130/130 coverage;
- demo 6/6;
- Playwright 5/5;
- `npm audit` 0.

Not live-verified: the passport resolvers have run only against fakes.

## 2026-12-03 — Session L: the operating loop (INTENT → … → LEARN)

Built `src/os/`: bi-temporal knowledge graph (`kg.ts`), agent identities and
two-gate policy (`governance.ts`), versioned skills over existing product
functions (`skills.ts`), intent parser + plan templates (`planner.ts`), durable
engine over KVS (`engine.ts`), OTel GenAI-shaped telemetry + SLO (`telemetry.ts`),
evaluation suite + capability rollout with auto-rollback (`evaluation.ts`),
view specs (`views.ts`), resolver surface (`service.ts`). Forge wiring in
`resolvers/os.ts` (asUser reads, Jira ADMINISTER gating, isolated evaluation
store); sandbox in `frontend/sandbox/osSandbox.ts` (persisted); new **Operate**
view. Bugs found by tests: event-chain race under parallel steps (emits now
serialized per run); dependents of failed steps never settled (added `blocked`
cascade); rollout missed a broken variant (per-case regression rule). Found in
the browser: evaluating an unconfigured capability returned NOT_FOUND (now
evaluated from its default). Checks: typecheck, lint, format, 391/391 tests
(50 files), build; bench unchanged; Playwright Operate flow, 0 page errors.
Architecture and sources: `docs/OPERATING_LOOP_ARCHITECTURE.md`.

---

## 2026-12-03 — Session K: hackathon theme map, PII governance, flag debt

The owner supplied the 36 WeMakeDevs archive entries; mapped all of them in
`docs/HACKATHON_THEME_COVERAGE.md` (covered / partial / gap / out of scope, ranked
build queue). Built `security/pii.ts` (validated detectors, equality-preserving
pseudonyms) applied to live + sandbox evidence; normalizer owner pattern accepts
pseudonyms (found by test: redaction had hidden an ownership contradiction). Built
`core/flagDebt.ts` + `getFlagDebt` + Experiments card. Dropped IP detection: it
matched 4-part version numbers. Checks: typecheck, lint, format, 361/361 tests
(48 files), build; bench P=1.000 FPR=0, unseen F1 0.909 (unchanged).

---

## 2026-12-03 — Session J: proofs (certificates, minimal repair, survival)

Added `core/certificate.ts` (sealed verdict certificates, independent verifier),
`core/repair.ts` (exact min-weight vertex cover, B&B + LP-dual bound, budget → proven
lower bound), `core/survival.ts` (Kaplan–Meier, Greenwood log-log CI, log-rank). Certificates
are stored as `cert:{t}:{findingId}` after each live analysis; resolvers `getVerdictCertificate`,
`getProofs`; sandbox org gained dated contradictions; new Proofs view. Bug caught via
screenshot: later contradicting statements counted as "contradicted at 0 d", which dragged the
median from 24 d to 5 d; now excluded as drift. Checks: typecheck, lint, format, 354/354 tests
(47 files), build, demo 6/6; Playwright Proofs at 1280/390 px, 0 page errors.

---

## 2026-12-03 — Session I: lighter, persistent, exportable, audited

Code-split all views and the film (main chunk 416 KB → 198 KB), error boundary with retry,
sandbox persistence in localStorage with Reset (bug found and fixed: page-hide autosave
re-saved state during reset), audit JSON/CSV and readout JSON export (CSV-injection safe).
Accessibility/mobile audit over 9 views at 1280 and 390 px: no unnamed controls, unlabeled
inputs, missing alt or duplicate ids; one overflow (demo keys at 390 px) fixed. Checks:
typecheck, lint, format, 335/335 tests (45 files), build; all Playwright flows 0 page errors.

## 2026-12-03 — Session H: hygiene bugs, labels, skills

Fixed B-06 (execution claim lock), B-09 (audit tail pointer), B-11 (issue type from project).
**B-13 found while testing:** finding ids came from a per-runtime counter and collided across
issues (sandbox and production); ids are now derived. Added finding labels with Wilson-bounded
measured precision (UI + resolvers + sandbox) and two Rovo skills. Checks: typecheck, lint,
format, 333/333 tests (43 files), build, bench FPR 0, bench:compare unseen F1 0.909, demo 6/6,
registers passed, audit (high) exit 0. Playwright: 2 labeled findings → 50 % (9–91 %); Labs,
Review and landing flows re-run; 0 page errors.

## 2026-12-03 — Session G: remove remaining static paths

Review "prepare" was stubbed in live mode (`UNSUPPORTED`) and no button triggered it: now a
"Verified cases without a proposal" section drafts via `prepareProposal` / sandbox engine.
Landing-page metrics were literals: now computed on load by the real harness over
`benchmarks/dataset.json` + `unseen-probe.json` (`sandbox/liveBenchmark.ts`, test
`live-benchmark.test.ts`). Checks: see commit message. Playwright: metrics 0.000 / 0.929 / 0.909,
draft → "Proposal drafted", 0 page errors.

## 2026-12-03 — Session F: Decision Labs + competitive benchmarks

**Goal:** add the Codegeist plan's features (experiments with approval gates and
Flagsmith, knowledge continuity / bus factor, multi-agent case room), study
competitors, and prove the edge with reproducible benchmarks.
**Did:**

- Core: `stats.ts` (Wilson, Fleiss sample size, mSPRT always-valid p, SRM χ²),
  `experiments.ts` (sealed contract, second-person launch, 6 downgrade-only gates,
  decision statement), `continuity.ts` (decayed claim-weighted DOK, bus/truck factor,
  handover), `room.ts` (cite-or-reject, motions, digest-chained log).
- Normalizer: `value:variant` so a recorded winner and "shipping variant A" contradict.
- `labs/core.ts` (Forge-free, zod) + `labs/service.ts` + `resolvers/labs.ts` (15 resolvers);
  decisions feed `investigateIssueCore`; analysis captures authorship.
- Optional Flagsmith (`integrations/flags.ts`): approval reads + seals plan; approver applies.
- Rovo: agents ContextCourt Experiments + Continuity, 4 actions, MCP tools; egress `api.flagsmith.com`.
- UI: Experiments, Continuity, Room tabs; sandbox runs the same core with 3 personas.
- Benchmarks: `bench:compare` vs approach-class baselines, CI `competitive-gate.test.ts`;
  `docs/COMPETITIVE_BENCHMARKS.md`.
  **Checks run (real results):** typecheck OK · lint OK · format:check OK · 323/323 tests
  (38 files) · build OK · bench overall P 1.000 R 0.867 F1 0.929 FPR 0.000 · demo 6/6 ·
  validate:registers passed · manifest validate 0 errors (contract test) ·
  `npm audit --audit-level=high` exit 0 (2 pre-existing moderate: glob/minimatch) ·
  `bench:compare` matches the saved run · Playwright on `vite preview`: self-approval refused,
  SRM → INVALID_SAMPLE_RATIO, treatment → VERIFIED_WINNER, decision recorded, handover
  2 orphaned / 50 %, sponsor ruling refused, room log verified, **0 page errors**.
  **Honest notes:** continuity knower threshold changed once (0.5 → 0.3) after the first
  dev run; always-valid monitoring costs ~1.9× sample; Flagsmith write path and all Labs
  resolvers are not yet run on a live site.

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

## 2026-12-15 — Retarget to ContextCon (Meko + YugabyteDB), v0.14.0

**Goal:** enter ContextCourt in ContextCon (theme 07, Show Your Work) instead of Codegeist.

**Files:** `src/meko/{client,inMemory,court,report}.ts` (new), `benchmarks/meko-set.ts` (Northwind record +
14 plans), `scripts/meko-court.ts` (`npm run meko`), `tests/unit/meko-court.test.ts` (11 tests),
`docs/CONTEXTCON_SUBMISSION.md`, `docs/contextcon/{AUDIT_REPORT.md,run.json}` (generated), README,
CHANGELOG 0.14.0, `.env.example` (`MEKO_MCP_URL`, `MEKO_TOKEN`, `MEKO_DATAPACK`).

**Commands (real results):** `npx vitest run` 794 / 794 (84 files); `npm run lint`, `npm run typecheck`,
`npm run format:check` clean; `npm run meko` (in-memory stand-in): 85.7% fewer tokens, 14 / 14 same verdict as
the whole record, 0 contradictions cleared, 2 / 2 repeats recognized, 14 / 14 replayed.

**Decisions:** Meko chooses what the judge reads; the verdict stays with the deterministic plan check.
The pooled benchmark dataset holds both sides of the same questions, so the demo uses a hand-written,
self-consistent record. Decision digests are content-based so an edited decision breaks replay (a test
caught the id-based digest). Core engine untouched; known REVIEW noise: subjects sharing "service".

**Not done / next:** no live Meko run yet (needs a Meko Cloud key or local `meko start`);
`conversation_add_message` argument names unconfirmed live; knowledge-base upload not used yet.

## 2026-12-15 — Meko court hardened for the first live run (v0.14.0, same PR)

**Goal:** make `npm run meko` work against a real Meko datapack the first time, and safely more than once.

**Files:** `src/meko/{client,court,inMemory,report}.ts`, `scripts/meko-court.ts`,
`tests/unit/meko-court.test.ts` (11 → 22 tests), `docs/CONTEXTCON_SUBMISSION.md`,
`docs/contextcon/{AUDIT_REPORT.md,run.json}` (regenerated), README totals, CHANGELOG 0.14.0.

**Fixed against Meko's MCP reference (docs.mekodata.ai):** the MCP handshake and session id; every call
names a conversation (datapack calls use a fixed service conversation); no argument Meko Cloud would
refuse (`datapack_create` had an `agent_id`); `plan` is an array of actions; turns are seeded;
`session_id` is scoped by datapack; the datapack is found by name before one is made, and a taken name is
re-listed; the record is added only when its manifest artifact is missing; promoted rulings are read
from the knowledge base bucket, where Meko moves them; receipt order no longer depends on search order;
only the clerk's memories count as decisions and only the auditor's as rulings; a plan is saved as the
agent's answer, not the user turn, because Meko extracts facts from user turns.

**Commands (real results):** `npx vitest run` 805 / 805 (84 files); `npm run lint`, `npm run typecheck`,
`npm run format:check` clean; `npm run meko` (stand-in): unchanged results (85.7% fewer tokens, 14 / 14 same
verdict, 0 contradictions cleared, 2 / 2 repeats, 14 / 14 replayed); a second run on the same stand-in
datapack stores nothing and recognizes every STOP and REVIEW as a repeat.

**Not done / next:** still no live run (needs the user's Meko key). Free tier: 1,000 turns and 1,000
context searches for the account's life; a run uses 43 turns and 14 searches.

## 2026-12-16 — A read-only check before the first live Meko run (v0.14.0, same PR)

**Goal:** the user chose not to give this session their Meko key, so the live run stays with them. Make
their first live run safe instead: a run that stops partway can leave part of the record in the
datapack, and the next run would add that part again.

**Files:** `src/meko/preflight.ts` (new), `scripts/meko-check.ts` (new, `npm run meko:check`),
`src/meko/client.ts` (`listTools`, paged `tools/list`; one session-retry helper for calls and lists),
`src/meko/court.ts` (`findDatapack`, the read-only half of `openDatapack`), `src/meko/inMemory.ts`
(`listTools` from the stand-in's own argument table), `tests/unit/meko-preflight.test.ts` (9 tests),
`tests/unit/meko-court.test.ts` (22 → 23), README, `docs/CONTEXTCON_SUBMISSION.md`, CHANGELOG 0.14.0.

**What the check does:** runs the court on the stand-in to collect every call, then compares each with
Meko's tool schemas: missing tool, unknown argument (Meko Cloud refuses those), required argument left
out, wrong type (an integer passes as a number; `anyOf`, `oneOf` and type lists are read). Looks the
datapack up with `datapack_list`. A test runs it over HTTP against the stand-in and shows the only tool
it calls is `datapack_list`.

**Commands (real results):** `npx vitest run` 815 / 815 (85 files); three deliberate breaks of the
check each fail a test; `npm run meko:check` with no `MEKO_MCP_URL` exits 1 with guidance; against a
local fake Meko server (scratch only) it passes all 9 tools, reports 43 turns, 14 searches and 40 memory
adds, and the server saw one tool call (`datapack_list`); with a wrong key it says Meko refused the key
(HTTP 401) and exits 1.

**Docs:** the README's token figure now says it was measured on the stand-in; a live run's figure
depends on Meko's search.

**Not done / next:** the live run. The user runs `npm run meko:check`, then `npm run meko`, with their own
key, or saves it as a network secret in the cloud environment's settings for a later session.
