# For coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. These rules are checked on every pull request by this repository's own
Action (`action.yml`).

- Do not edit files under `benchmarks/contextcon/fixtures/`.
- Do not edit `benchmarks/plan-natural-set.json`.

Those files are held-out test data, frozen before the engine was measured on them. Changing them would make the published
figures mean nothing.

These need judgement, so a person checks them:

- `cli/contextcourt.mjs` is built from the source. Run `npm run build:cli`; never edit it by hand.
- A change in `src/core` or `src/meko` needs `npm run bench:contextcon`, then `npm run verify:contextcon`.
- Never let a file under `src` read a benchmark label or an expected answer.
- Say what was run and what was not. Never write that something passed without having seen it pass.
