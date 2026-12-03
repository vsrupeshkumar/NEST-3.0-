# ContextCourt AI

**Your team already made the decision. ContextCourt detects when reality no longer agrees.**

ContextCourt AI is an evidence-driven decision intelligence app for Atlassian Forge/Jira.
It detects contradictions between organizational decisions, project requirements,
implementation activity, and delivery outcomes — always traceable to accessible source
records — and supports safe, human-approved remediation.

**Fundamental invariant: NO EVIDENCE → NO VERIFIED CONTRADICTION.**

Built for Codegeist 2026 (Apps for Software Teams).

## Status

| Workstream                                                                                                                                                                                                        | Status                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Forge app scaffold, core engine, Jira adapter, tests, CI                                                                                                                                                          | VERIFIED LOCALLY (215/215 tests; live Forge deployment BLOCKED — credentials)                             |
| Evidence + contradiction engine (deterministic, evidence-cited)                                                                                                                                                   | VERIFIED LOCALLY                                                                                          |
| **Five live detection types**: direct contradiction, release-readiness discrepancy, ownership inconsistency, incompatible requirements (thresholds, limits, retention, deadlines), decision-supersession conflict | VERIFIED LOCALLY (`tests/unit/detectors.test.ts`)                                                         |
| **Language-aware normalizer**: contractions/negation polarity, numeric conditions (`> $10k` vs `< $1k` are not a conflict), subject scope, questions skipped                                                      | VERIFIED LOCALLY (`tests/unit/normalizer-language.test.ts`)                                               |
| **Benchmark**: 260 labeled scenarios, precision 1.000 / recall 0.867 / F1 0.929 / FPR 0.000; CI fails on any false verified contradiction                                                                         | VERIFIED LOCALLY (`npm run bench`, `benchmarks/RESULTS.md`)                                               |
| **Human approval loop: prepare → review → approve/reject → execute (Jira write, replay-proof, approver-only)**                                                                                                    | VERIFIED LOCALLY (integration + unit tests)                                                               |
| Audit ledger (digest-chained: analysis, preparation, decision, execution)                                                                                                                                         | VERIFIED LOCALLY                                                                                          |
| Custom UI — fully dynamic: analysis, cases, review queue, audit ledger                                                                                                                                            | VERIFIED LOCALLY (build + contract tests)                                                                 |
| **Independent post-execution verification** (VERIFIED / MISMATCH / UNVERIFIED read-back)                                                                                                                          | VERIFIED LOCALLY (`tests/unit/verification.test.ts`)                                                      |
| **Documented queue ordering** (review utility: severity × risk × age, per-item explanations)                                                                                                                      | VERIFIED LOCALLY (`tests/unit/queue-ordering.test.ts`)                                                    |
| One-command demo of Scenarios A–F                                                                                                                                                                                 | VERIFIED LOCALLY (`npm run demo`, deterministic 6/6)                                                      |
| Dynamics: cancel/revocation, rejection rationale, case timeline, search/sort/paging, live countdown                                                                                                               | VERIFIED LOCALLY                                                                                          |
| Capability registers: 468 features + 459 engineering tasks, validated                                                                                                                                             | VERIFIED LOCALLY (`npm run validate:registers`)                                                           |
| Sandbox demo — the real engine running in-browser over deterministic fixtures; one-click demo issue per detector                                                                                                  | VERIFIED LOCALLY (`tests/integration/sandbox-engine.test.ts`, `tests/security/standalone-bridge.test.ts`) |
| Teamwork Graph adapter                                                                                                                                                                                            | IMPLEMENTED — UNVERIFIED (adapter tested; not wired, needs graph scopes + dev site)                       |
| Rovo agent + 6 actions + 2 skills + MCP tools                                                                                                                                                                     | IMPLEMENTED — UNVERIFIED (live invocation BLOCKED)                                                        |
| Marketplace listing                                                                                                                                                                                               | NOT STARTED                                                                                               |

See `docs/` for the full verification trail. Statuses are used truthfully:
`IMPLEMENTED — UNVERIFIED`, `VERIFIED LOCALLY`, `BLOCKED — EXTERNAL ACTION REQUIRED`.

## Development

Requirements: Node `>=24.22.1` (see `.nvmrc`).

```bash
npm ci
npm run typecheck
npm run lint
npm test                  # 215 tests (engine, detectors, governance, verification, queue, isolation, benchmark gate)
npm run build             # builds src/frontend/dist for the Forge resource
npm run demo              # Scenarios A–F, deterministic, exits non-zero on failure
npm run bench             # benchmark: precision/recall/F1 per split, suite and template
npm run validate:registers # validates the 468-feature + 459-task registers
```

### Try it in your browser right now (no Atlassian account needed)

```bash
npm ci
npm run preview
# open http://localhost:4173
```

The app detects it is running outside the Forge panel and starts in **sandbox
mode**: the REAL ContextCourt engine (evidence → contradiction → proposal →
human approval → authorized execution → independent verification → audit
chain) runs in your browser over deterministic fixtures. Every control is
live.

It opens on a **landing page** whose framed "stage" is the live sandbox (its
counters read the in-memory stores and its quick-run box calls the engine),
followed by a click-to-run card for each detector and the measured benchmark
numbers. **▶ Watch the film** plays a ~36-second kinetic walkthrough of the
loop (Space pauses, ←/→ step scenes, Esc closes; it respects
`prefers-reduced-motion`). **Open the courtroom** enters the app: Courtroom,
Cases, Review, Audit and Integrations tabs, with the `?` button opening a
guided walkthrough. One click runs a demo issue for each detector:

| Key       | What the engine finds                                                       |
| --------- | --------------------------------------------------------------------------- |
| `PAY-142` | Policy vs. Jira comment — direct contradiction                              |
| `REL-88`  | Declared release-ready while a critical defect blocks it                    |
| `OPS-12`  | Two different owners stated for one service                                 |
| `FIN-300` | Approval threshold stated as $10,000 and as $25k                            |
| `POL-24`  | Work follows a policy that the current policy supersedes                    |
| `PAY-150` | `> $10,000` needs approval, `< $1,000` does not — correctly **no** conflict |

Then walk a proposal through the Review queue. In the sandbox, proposals are
drafted as `sandbox-analyst` and you review as `sandbox-reviewer`, so you can
approve and execute while separation of duties still holds (the engine refuses
self-approval). Live Jira integration activates after the
Forge deployment below — the sandbox is clearly labeled and never touches
live Jira.

For judges / a 5-minute check: `npm ci && npm test && npm run demo && npm run preview`
(215/215 tests incl. the benchmark gate · 6/6 deterministic demo scenarios · clickable UI).

## Deploying to Forge

Forge deployment requires an authenticated Atlassian account:

```bash
npm install -g @forge/cli@latest
forge login
forge register          # one-time app registration
forge deploy
forge install           # into a Jira development site
```

Secrets must never be committed. Use GitHub Codespaces secrets or interactive
`forge login` — never API tokens in files.

## Architecture

```
Jira (issues, comments)  ──┐
Teamwork Graph (planned,  ├──►  Evidence layer ──► Contradiction engine ──► Findings ──► Cases
  scoped, not wired yet)  │      (provenance)       (detect + verify)            │
                          ┘                                                   ▼
                                               Review queue ──► Human approval (binding) ──► Approved execution (Jira write)
                                                                                     │
                                                                        Audit ledger (digest-chained, tamper-evident)
```

- `src/core/` — domain model, contradiction engine, severity, approval state machine, decision + execution
- `src/integrations/` — Jira adapter (user-scoped REST, ADF in/out), shared sanitized evidence builder, Teamwork Graph (unwired)
- `src/resolvers/` — Forge backend resolvers (analysis, cases, proposals, decisions, execution, health)
- `src/rovo/` — Rovo agent actions and MCP tool surface (agents investigate and draft; **never approve or execute**)
- `src/frontend/` — Custom UI (React); the sandbox demo runs the real `src/core` engine in-browser
- `src/storage/` — tenant-isolated Forge KVS repositories (cases, findings, proposals, audit)
- `tests/` — unit, security, integration (incl. the full approval→execution loop), sandbox engine

See `docs/atlassian-compatibility.md` for verified platform capabilities and decisions,
and `docs/FINAL_VALIDATION_REPORT.md` for the current verification state.

## License

MIT — see LICENSE.
