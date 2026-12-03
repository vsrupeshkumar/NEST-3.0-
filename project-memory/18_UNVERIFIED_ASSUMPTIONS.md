# 18 — Unverified assumptions & doc discrepancies

Back to [00](00_MASTER_CONTEXT.md). Promote an item to FACT only after verifying it, and note how.

## UNKNOWN / unverified

| #   | Assumption                                                                                                       | Why unverified                                                 | How to verify                                         |
| --- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| U1  | Exact location of `accountId` for Rovo actions (`payload.context.accountId`? second `context` arg?)              | Official page says "context contains accountId" without path   | `forge logs` after first deploy, log both args        |
| U2  | Anonymous `requestJira` fails for the user's private issues                                                      | Inferred from SDK source; never run in Forge                   | Live smoke test before/after B-02 fix                 |
| U3  | Custom UI renders correctly inside Jira iframe (CSP, sizing of issue panel, masthead layout)                     | Only tested standalone                                         | Open global page + issue panel on dev site            |
| U4  | `rovo:mcp` and `rovo:skill` module shapes accepted at deploy                                                     | Validator passes once fixed, but deploy-time checks may differ | `forge deploy`                                        |
| U5  | Codegeist rules, deadline (Dec 22 vs 23), deliverables, bonus requirements, eligibility of code begun 2026-10-27 | Devpost returned 403                                           | Read Devpost in a browser                             |
| U6  | Current `app.id` (`c4afe958-…`) ownership                                                                        | No credentials in repo                                         | `forge register` under user's account will replace it |
| U7  | Required Confluence scope names / Teamwork Graph scopes                                                          | Not researched in detail                                       | Forge scopes docs during P1                           |
| U8  | Engine precision on real-world Jira text                                                                         | Benchmark is synthetic; unseen probe is 24 pairs               | Live labels (Decision Experiments, P2)                |
| U9  | Competitor capabilities (Anchor, EthicGuard, …)                                                                  | Listing text only                                              | Trial installs                                        |
| U10 | CI would fail on `npm audit --audit-level=high` today                                                            | Inferred from local audit; CI not run since 10-31              | Push to a PR against `main`                           |
| U11 | KVS key charset/length and value-size limits are respected                                                       | Not checked in code                                            | Forge KVS limits doc                                  |
| U12 | Problem/demand validation with real users                                                                        | No research in repo                                            | Interviews / community post                           |

## Documentation that contradicts the code

| Doc claim                                                                                                                     | Reality                                               | Evidence                                |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- |
| "Reads run asUser" / "user-scoped REST" (`docs/EXTERNAL_INTEGRATION_CREDENTIAL_MATRIX.md:10`, README.md:124, 5 code comments) | Top-level `requestJira` = `provider:'none'`           | [07 B-02](07_ATLASSIAN_INTEGRATIONS.md) |
| `docs/ENGINEERING_COMPLETION_REPORT.md:264` "Forge lint guidance — app-id note only"                                          | 11 validator errors                                   | [07 B-05](07_ATLASSIAN_INTEGRATIONS.md) |
| `tests/helpers/fakeKvs.ts` "awaitable, like the real Forge KVS query object"                                                  | Real builder is not thenable                          | `@forge/kvs/out/query.js`               |
| README "Rovo agent + 6 actions + 2 skills + MCP tools — IMPLEMENTED — UNVERIFIED"                                             | Implemented but **broken** (argument shape, manifest) | [09](09_SECURITY_AND_CODE_QUALITY.md)   |
| README "Audit ledger … VERIFIED LOCALLY"                                                                                      | True for logic; live store broken                     | B-01                                    |
| `docs/DEPLOYMENT_READINESS.md:17` "app id already in manifest"                                                                | Id must be re-registered under the user's account     | U6                                      |
| Various docs: "Custom UI fully dynamic … VERIFIED"                                                                            | Verified in sandbox only                              | [04](04_FEATURE_REGISTRY.md)            |

## Inferences currently relied on

- Codegeist judges will install the app from an install link and expect live Jira behaviour (sandbox alone likely insufficient for "Technological implementation"). [INFERENCE, high]
- "Apps for Software Teams" is the best category fit. [INFERENCE, medium — user decision]
