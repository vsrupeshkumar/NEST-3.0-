# Contributing

Repository: https://github.com/vsrupeshkumar/context-con

1. Branch from `main` (conventional commits: `feat:`, `fix:`, `test:`, `docs:`, `chore:`).
2. `npm ci && npm run typecheck && npm run lint && npm test` must pass locally.
3. New behavior needs tests, especially anything touching the plan check or contradiction engine
   (`src/core/`), the Meko court (`src/meko/`), receipts and replay, or the approval state machine.
4. Changing a Meko call? Run `npm run meko` on the stand-in, and `npm run meko:check` against a live Meko
   before a live run: it compares every call with Meko's tool schemas and writes nothing.
5. `docs/contextcon/AUDIT_REPORT.md`, `SCIENCE_REPORT.md`, `run.json` and `science-run.json` are generated.
   Do not edit them by hand: re-run `npm run meko` or `npm run meko:science`.
6. Never commit secrets (`MEKO_TOKEN` included). Never mark a feature verified without evidence recorded
   in `docs/`.

## Truthful status reporting

Distinguish _implemented_ from _verified_, and a stand-in run from a live one. Use these statuses:
`IMPLEMENTED — UNVERIFIED`, `VERIFIED LOCALLY` (tests and the in-memory stand-in), `VERIFIED ON LIVE MEKO`
(a committed report whose header names the live endpoint), `BLOCKED — EXTERNAL ACTION REQUIRED`.
