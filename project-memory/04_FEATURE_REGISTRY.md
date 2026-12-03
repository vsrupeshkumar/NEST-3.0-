# 04 — Feature registry

Back to [00](00_MASTER_CONTEXT.md). Statuses: IMPLEMENTED · PARTIALLY_IMPLEMENTED ·
MOCKED · PLACEHOLDER · PLANNED · BROKEN · UNVERIFIED. Two columns matter:
**Sandbox** (in-browser, verified by tests + Playwright) and **Live Forge**
(never executed on a real site; status derived from code inspection).

> `docs/registers/features.json` (468 entries) and `docs/FEATURE_CATALOG.md` are
> an older, more granular register. They claim more "VERIFIED" than the live
> path supports — prefer this table.

## Missing connections (frontend ↔ backend)

- ✅ FIXED 2026-12-03: Review lists verified cases without a proposal and drafts one via `prepareProposal` (live) or the sandbox engine. [FACT]
- ✅ FIXED 2026-12-03: landing-page benchmark figures are computed in the browser by `benchmarks/harness.ts` (`sandbox/liveBenchmark.ts`), not typed in. [FACT]
- ✅ `executeProposal` consumes the `execute` rate-limit bucket. [FACT]
- `health` always reports Teamwork Graph / Rovo / MCP as `not-wired` regardless of manifest. [FACT]

## Looks complete but is not (live)

F07–F12 and F17–F19: green tests, but the tests run against `tests/helpers/fakeKvs.ts`
whose query object is _thenable_ (real `@forge/kvs` builder is not) and call
Rovo functions with a `{payload, context}` wrapper Forge never sends.
