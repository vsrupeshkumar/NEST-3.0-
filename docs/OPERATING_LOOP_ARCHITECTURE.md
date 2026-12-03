# The operating loop: one architecture for the 15 tracks

Date: 2026-12-03. This document comes first, so every later choice traces back
to the evidence here.

## 1. What exists (audit)

| Layer         | What is there                                                                                                                          | Constraint it imposes                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Runtime       | Atlassian Forge functions (Node 24), one Jira event trigger (drift watch), Rovo agents, actions, MCP tools and skills (`manifest.yml`) | No long-lived processes, no containers, no queue in use; egress only to allow-listed hosts |
| Storage       | Forge KVS (key-value plus prefix queries); all repositories take a `KvsLike`                                                           | No SQL, no graph DB: graphs and indexes are key layouts                                    |
| Engine        | `src/core/*`: normalizer → candidates → verification gates → findings; severity, supersession, conditions                              | Deterministic, no model calls in the backend; the language model is Rovo, outside our code |
| Governance    | Digest-bound approvals, separation of duties, execution lock, digest-chained audit (`audit/auditLog.ts`), injection sanitizer, PII     | Every write already needs a second person                                                  |
| Memory        | `core/memory.ts`, `contextPack.ts`, `trace.ts`, knowledge events (`continuity.ts`), labels                                             | Facts carry provenance, but there is no time axis                                          |
| Labs          | Experiments (mSPRT, SRM, guardrails, Flagsmith), continuity, rooms, proofs, flag debt                                                  | —                                                                                          |
| UI            | React Custom UI, lazy views, sandbox that runs the real core in the browser                                                            | Same core runs in the browser and in Forge                                                 |
| Quality gates | 361 tests, benchmark gates (precision 1.000, FPR 0), lint/format/typecheck                                                             | New work must not move the gates                                                           |

**Missing architecture** (what makes the existing pieces a set of features
rather than one system):

1. There is no shared run or event model. An analysis, a remediation and an
   experiment each log audit events, but nothing ties intent → steps →
   outcome together.
2. There is no agent identity. Rovo agents act as "the user", and nothing
   limits a given agent role to given tools.
3. There is no runtime policy decision point. Separation of duties is coded
   per feature, not declared once.
4. There is no time axis on facts. Supersession is detected per analysis, but
   "what was true on 1 Nov?" cannot be asked.
5. There is no durable multi-step execution. Every resolver is one shot, and a
   failure mid-way leaves no resumable state.
6. Nothing measures agent behavior. Benchmarks measure the engine, not
   workflows.

## 2. The loop

```
INTENT → CONTEXT → PLAN → AUTHORIZE → EXECUTE → VERIFY → PRESENT → LEARN
```

Every stage writes one kind of record to one event stream per **run**. A run
is the unit the user sees, the agents act within, the gateway authorizes
against, the trace measures, and the evaluator scores.

| Stage     | Module (`src/os/`)                                                                                  | Reuses                                                           |
| --------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| INTENT    | `intent.ts`: validated intent schema (text parse or structured, e.g. from Rovo)                     | zod                                                              |
| CONTEXT   | `kg.ts`: temporal knowledge graph, GraphRAG retrieval                                               | normalizer, knowledge events, supersession                       |
| PLAN      | `planner.ts`: intent → step DAG from versioned skills (procedural memory)                           | —                                                                |
| AUTHORIZE | `identity.ts`, `policy.ts`, `gateway.ts`: two gates (exposure, then per-call decision)              | approvals' separation of duties                                  |
| EXECUTE   | `workflow.ts`: durable DAG engine with checkpoints                                                  | KVS, execution lock pattern                                      |
| VERIFY    | verification steps are ordinary skills (`verify.*`)                                                 | certificates, `verifyExecutionOutcome`, audit-chain verification |
| PRESENT   | `views.ts`: view spec validated against a component registry; UI renders only registered components | existing views                                                   |
| LEARN     | `telemetry.ts`, `evaluation.ts`, `capabilities.ts`                                                  | labels, flag-style rollout                                       |

All of it is Forge-free TypeScript over `KvsLike`. The same code runs in Forge
resolvers and in the browser sandbox, which is the pattern the project already
uses.

## 3. Track decisions

| #   | Track                                    | Decision                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | Temporal KG + memory + GraphRAG          | **Adopt (core).** Bi-temporal facts (`validFrom`/`validTo` in the world, `recordedAt`/`expiredAt` in the system), as in Graphiti/Zep. **Deliberate difference:** Graphiti invalidates the older of two contradicting edges. Here a contradiction is a conflict to resolve, and only an explicit supersession closes a fact's validity. Extraction is the deterministic normalizer, so there is no per-write model cost. |
| 02  | Multi-agent workforce + orchestration    | **Adopt.** Eight specialist roles as identities with fixed tool sets, structured step messages, and a DAG with parallel ready-steps, checkpoint/resume, retry, dead letter, cancellation and approval checkpoints. A2A is not adopted: Rovo agents call our actions; there is no second agent runtime to talk to.                                                                                                       |
| 03  | Secure agent OS + MCP governance         | **Adopt (core).** Gateway with exposure gate plus per-call policy decision with input constraints, single-use stored authorizations, budgets, timeouts, kill switch, untrusted-output wrapping (sanitize + PII), audit chain. Credentials are Forge's; agents never hold them.                                                                                                                                          |
| 04  | Self-healing web acquisition             | **Partial, by fit.** No scraping (Forge egress is allow-listed; Jira/Confluence APIs are the sources). Adopted: per-source **acquisition quality**: completeness, duplicates, freshness, and schema drift of what we read.                                                                                                                                                                                              |
| 05  | Data fabric + metadata governance        | **Adopt.** Lineage from evidence → fact → finding → step → run, data-quality score per source, PII classification (exists), and retention via `forget`.                                                                                                                                                                                                                                                                 |
| 06  | Observability + evaluation               | **Adopt (core).** Run events become OTel-shaped spans (`invoke_agent`, `execute_tool`, `gen_ai.*`; the convention is still Development status) and can be exported as OTLP/JSON. Metrics, trajectory evaluation, regression vs baseline, failure → test case.                                                                                                                                                           |
| 07  | Generative UI                            | **Adopt, constrained.** Intent → view spec of registered components only; actions inside go through the gateway. No generated code.                                                                                                                                                                                                                                                                                     |
| 08  | Multilingual voice + multimodal          | **Defer.** Mic access inside a Forge Custom UI iframe is unverified, and multilingual normalization needs its own precision benchmark first. Voice and text would share the same intent endpoint, so adding voice later is a front-end change only.                                                                                                                                                                     |
| 09  | Feature intelligence + experimentation   | **Adopt.** Capabilities (skills, agent roles) roll out by user/team/percentage, with a kill switch, and **auto-rollback when the evaluation suite regresses**. This joins tracks 06 and 09.                                                                                                                                                                                                                             |
| 10  | Environmental systems                    | **Out of scope.** No connection to decision governance; adding it would be a second product.                                                                                                                                                                                                                                                                                                                            |
| 11  | Personal + enterprise automation         | **Partial.** Tenant isolation exists; personal email or calendar is outside Jira/Confluence scopes.                                                                                                                                                                                                                                                                                                                     |
| 12  | Collaboration                            | **Adopt (runs).** Comments, assignment and approvals on runs are persisted events, so the timeline is shared. Live presence needs a push channel Forge Custom UI does not offer.                                                                                                                                                                                                                                        |
| 13  | Cloud-native backend                     | **Adopt the guarantees, not the infrastructure.** Idempotent steps, retries, dead letter, checkpoints and health come from the engine over KVS. No Kubernetes: Forge is the runtime.                                                                                                                                                                                                                                    |
| 14  | Reusable skills + developer intelligence | **Adopt.** Skills are versioned with input/output schemas, permissions, timeouts and evaluation cases; the evaluator compares a capability on and off.                                                                                                                                                                                                                                                                  |
| 15  | Multimodal research                      | **Out of scope now.** Sources are text; every inference already stays labeled as inference (certificates, potential versus verified).                                                                                                                                                                                                                                                                                   |

## 4. Sources consulted (2026)

- Graphiti / Zep: bi-temporal edges `valid_at` / `invalid_at` / `expired_at`
  ([repo](https://github.com/getzep/graphiti),
  [paper](https://arxiv.org/html/2501.13956),
  [Thoughtworks Radar, Trial, Apr 2026](https://www.thoughtworks.com/en-sg/radar/platforms/graphiti),
  [independent review](https://zby.github.io/commonplace/agent-memory-systems/reviews/graphiti/)).
  The review notes that point-in-time queries must be supplied by the caller,
  which is why `asOf` is part of the KG API here. Thoughtworks flags per-write
  LLM extraction cost, which is why extraction here is deterministic.
- OpenTelemetry GenAI agent spans
  ([spec](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/index.md),
  [Dash0 summary](https://www.dash0.com/knowledge/opentelemetry-genai-semantic-conventions-explained)).
  The spec is still marked Development.
- MCP tool authorization: exposure as a privilege grant plus a runtime policy
  decision point, with identity, delegation and audit left to implementers
  ([CSA](https://cloudsecurityalliance.org/articles/mcp-tool-exposure-is-a-privilege-grant-a-two-gate-authorization-model-for-agentic-ai),
  [WorkOS per-tool scopes](https://workos.com/blog/mcp-authorization-patterns-per-tool-scopes),
  [The New Stack](https://thenewstack.io/mcp-security-permissions-overhaul/)).
  These are vendor and industry commentary, not the normative spec text.

## 5. Implementation status (2026-12-03)

| Piece                                                                                                                                                                 | Where                                                                 | Status                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bi-temporal knowledge graph (ingest, as-of, conflicts, supersession, correct, forget + tombstone, permission-filtered retrieval)                                      | `src/os/kg.ts`                                                        | VERIFIED LOCALLY                                                                                                                                             |
| Agent identities, two-gate policy (exposure, then per-call decision with input constraints, default deny)                                                             | `src/os/governance.ts`                                                | VERIFIED LOCALLY                                                                                                                                             |
| Versioned skills over the product's existing functions                                                                                                                | `src/os/skills.ts`                                                    | VERIFIED LOCALLY                                                                                                                                             |
| Intent parser and plan templates                                                                                                                                      | `src/os/planner.ts`                                                   | VERIFIED LOCALLY                                                                                                                                             |
| Durable engine: checkpoints, resume, retries, dead letter, blocked cascade, digest-bound approvals, kill switch, budget, idempotent writes, untrusted-output boundary | `src/os/engine.ts`                                                    | VERIFIED LOCALLY                                                                                                                                             |
| OTel GenAI-shaped spans, OTLP/JSON export, metrics, SLO and error budget                                                                                              | `src/os/telemetry.ts`                                                 | VERIFIED LOCALLY                                                                                                                                             |
| Evaluation suite, failure → test case, capability rollout with auto-rollback                                                                                          | `src/os/evaluation.ts`                                                | VERIFIED LOCALLY                                                                                                                                             |
| View specs of registered components                                                                                                                                   | `src/os/views.ts`                                                     | VERIFIED LOCALLY                                                                                                                                             |
| Resolver surface (validated payloads, admin gating, isolated evaluation store)                                                                                        | `src/os/service.ts`                                                   | VERIFIED LOCALLY (`os-service.test.ts`)                                                                                                                      |
| Forge resolvers: reads `asUser`, readability checks per issue/page, Jira ADMINISTER for governance                                                                    | `src/resolvers/os.ts`                                                 | IMPLEMENTED — UNVERIFIED LIVE (needs the deployment)                                                                                                         |
| Operate view + browser sandbox (persisted across reloads)                                                                                                             | `src/frontend/views/Operate.tsx`, `src/frontend/sandbox/osSandbox.ts` | VERIFIED LOCALLY (Playwright: full run with self-approval refused, second-person approval, as-of timeline, admin refusal, evaluation, reload; 0 page errors) |

Known limits: runs advance inside the resolver call that starts or resumes
them (no `@forge/events` queue is installed), so a run interrupted by a
function timeout continues when someone presses Resume; the engine's
checkpoints make that safe. Approvals are refreshed by polling, not pushed.
