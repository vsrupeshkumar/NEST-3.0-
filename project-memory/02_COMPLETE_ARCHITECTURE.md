# 02 — Complete architecture

Back to [00](00_MASTER_CONTEXT.md). Data flows in detail: [06](06_API_AND_DATA_FLOW.md).

## Deployment model [FACT — manifest.yml]

A single **Forge app** (modular monolith) on the Atlassian-hosted runtime
`nodejs24.x`. No external servers, no database other than Forge KVS
(`storage:app`), no egress permissions.

```
                      ┌──────────────────── Atlassian cloud (Forge) ────────────────────┐
 Jira user ──▶ jira:globalPage "ContextCourt AI" ┐                                       │
 Jira user ──▶ jira:issuePanel "ContextCourt"  ──┼─▶ Custom UI (React, src/frontend/dist)│
                                                 │      │  @forge/bridge invoke()        │
                                                 │      ▼                                │
                                                 │  function main-resolver               │
                                                 │  src/resolvers/index.ts (12 resolvers)│
 Rovo chat ──▶ rovo:agent contextcourt-investigator                                      │
 MCP client ─▶ rovo:mcp contextcourt-mcp ──▶ 6 action functions (src/rovo/index.ts)      │
                                                 │      │                                │
                     core (pure, tested) ◀───────┴──────┘                                │
                     src/core/*  src/audit/*  src/security/*                             │
                     adapters: src/integrations/jira.ts ──▶ Jira REST v3 (requestJira)   │
                               src/integrations/teamworkGraph.ts (NOT WIRED)             │
                     storage:  src/storage/*  ──▶ @forge/kvs                             │
                     └──────────────────────────────────────────────────────────────────┘
 Outside Forge (browser preview / judges): same React bundle; bridge absent →
 sandbox mode → src/frontend/sandbox/sandboxEngine.ts runs the SAME src/core in-tab.
```

## Layers and rules

| Layer        | Files                                                                          | Rule                                                                                                              |
| ------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Core domain  | `src/core/*.ts`, `src/audit/auditLog.ts`, `src/security/injection.ts`          | Pure TS, no Forge imports, deterministic, injected clocks/fetchers. Shared by backend, sandbox, benchmarks, demo. |
| Adapters     | `src/integrations/{jira,evidence,adf,teamworkGraph}.ts`                        | Transport injected as `JiraFetcher` / `GraphFetcher`; never call Forge directly.                                  |
| Storage      | `src/storage/{case,proposal,audit}Store.ts`                                    | Structural `KvsLike` interfaces; tenant (cloudId) prefix on every key.                                            |
| Entry points | `src/resolvers/index.ts` (Custom UI), `src/rovo/{index,actions}.ts` (Rovo/MCP) | zod validation → tenant context → core → store → audit.                                                           |
| Frontend     | `src/frontend/**`                                                              | React 18 + Vite; `bridge.ts` lazily imports `@forge/bridge`; `sandbox/` provides a full in-browser backend.       |

## Startup sequences

**Forge Custom UI** [FACT for code; runtime UNVERIFIED]: Jira loads
`src/frontend/dist/index.html` (Vite `base: ''`, relative assets) →
`main.tsx` renders `App` → `App.tsx` checks `forgeBridgeAvailable()`
(`bridge.ts:17`, presence of `window.__bridge.callBridge`) → in Forge: `view.getContext()`
for `extension.issue.key` (issue panel), default view `overview` (Courtroom),
`invoke('health')` / `listProposals` → resolvers.

**Standalone** [FACT, browser-verified]: no bridge → `SandboxProvider` sandbox =
true → default view `home` (landing page) → all reads/writes go to
`sandboxEngine.ts` in-memory maps.

**Backend invocation** [FACT]: Forge calls `handler` (= `resolver.getDefinitions()`,
`src/resolvers/index.ts:832`) with `{payload, context:{cloudId, accountId,…}}`.

## Cross-cutting mechanisms

- **Reliability:** `src/core/reliability.ts` — 10 s timeout + circuit breaker (5 failures → 30 s open) around the Jira fetcher for reads; Jira adapter retries 429/5xx with backoff (`src/integrations/jira.ts:113-148`); POST retries are guarded for idempotency. [FACT]
- **Rate limiting:** token buckets in KVS per tenant+user+action (`src/core/rateLimit.ts:33-37`): analyze 10 burst/0.1 s⁻¹, prepare 20/0.2, decide 30/0.5, execute policy defined but **unused**. [FACT]
- **Prompt-injection hygiene:** evidence text is sanitized and flagged before use (`src/security/injection.ts`, `src/integrations/evidence.ts:37`). [FACT]
- **Audit:** every analysis/prepare/decide/execute/verify/cancel → `recordAuditEvent` which reads the whole tenant ledger to chain the tail digest (`src/audit/auditLog.ts:28-50`). [FACT]

## Architectural decisions (from code + `docs/ARCHITECTURE_DECISIONS.md`)

- Deterministic engine over LLM classification (reproducible benchmark). [FACT]
- KVS without compare-and-swap; last-writer-wins accepted, both audit events kept (ADR-007, `src/resolvers/index.ts:497-506`). [FACT]
- One case per issue: `case-${issueKey.toLowerCase()}` (`src/resolvers/index.ts:306`). [FACT]
- Sandbox = real engine, not mocks (enforced by `tests/integration/sandbox-engine.test.ts`). [FACT]
