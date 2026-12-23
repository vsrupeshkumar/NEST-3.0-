# ContextCourt on Meko: architecture

ContextCourt is a court for coding-agent plans. Three court agents (clerk, judge, auditor) and three
coding agents (`claude-code`, `cursor`, `codex`) share one [Meko](https://mekodata.ai) datapack. Meko
holds the record, the rulings, the conversations, the decision traces and the receipts. A deterministic
engine decides what the record means. This page shows how a plan flows through the court, and how any
decision is traced and replayed afterwards.

Code: `src/meko/court.ts` (the court), `src/meko/client.ts` (MCP client), `src/meko/inMemory.ts` (the
stand-in), `src/meko/preflight.ts` (`npm run meko:check`), `src/meko/report.ts` (the reports), `src/meko/auditor.ts` (filing a ruling),
`src/core/planCheck.ts` (the engine and receipts). Entry points: `scripts/meko-court.ts` (`npm run meko`),
`scripts/meko-science.ts` (`npm run meko:science`), `scripts/meko-check.ts` (`npm run meko:check`), `scripts/contextcourt.ts` (the
gate, audit and recall; see [GATE.md](../GATE.md)).

## Agents and Meko

```mermaid
flowchart LR
  subgraph Agents
    CL[contextcourt-clerk]
    A1[claude-code] --- A2[cursor] --- A3[codex]
    JU[contextcourt-judge]
    AU[contextcourt-auditor]
  end
  subgraph Engine["Deterministic engine (src/core)"]
    SAN[Sanitizer + PII redaction]
    PC[planCheck]
    RC[planCheckReceipt]
  end
  subgraph Meko["Meko datapack"]
    DP[(datapack_list / datapack_create)]
    MEM[Memory: decisions on record, rulings]
    KB[Knowledge base + collective memory: promoted STOP rulings]
    CONV[Conversations: one per agent and purpose]
    TR[Decision traces: reasoning, plan, ids, tokens]
    ART[Artifacts: record manifest, pc_ receipts]
  end
  CL -- find or create --> DP
  CL -- artifact_get manifest --> ART
  CL -- memory_add each decision, once --> MEM
  CL -- artifact_put manifest --> ART
  A1 & A2 & A3 -- conversation_add_message: the plan --> CONV
  JU -- context_search --> MEM
  JU -- context_search --> KB
  JU --> SAN --> PC --> RC
  JU -- conversation_add_message: ruling --> TR
  TR --- CONV
  AU -- memory_add ruling --> MEM
  AU -- memory_promote STOP --> KB
  AU -- artifact_put receipt --> ART
```

## One plan, step by step

```mermaid
sequenceDiagram
  participant A as Coding agent (claude-code / cursor / codex)
  participant J as contextcourt-judge
  participant M as Meko datapack
  participant E as Engine (src/core)
  participant U as contextcourt-auditor
  A->>M: conversation_add_message (plan, saved as the agent's answer, never as a fact)
  J->>M: context_search (plan text)
  M-->>J: decisions from memory, earlier rulings from memory and the knowledge base
  J->>J: keep only clerk decisions and auditor rulings (provenance); keep decisions in force on the run date
  J->>E: checkPlan(plan, record slice)
  E-->>J: STOP / REVIEW / CLEAR / UNCHECKED, quotes, followed claims
  J->>E: planCheckReceipt -> pc_ receipt
  J->>J: an earlier ruling with the same verdict for the same reason? then it is a repeat
  J->>M: conversation_add_message (reasoning, plan as actions, receipt, decision and memory ids, tokens)
  alt STOP or REVIEW, not a repeat
    U->>M: memory_add (the ruling)
    U->>M: memory_promote (STOP only: into shared knowledge)
  end
  U->>M: artifact_put (receipt JSON)
```

What Meko decides and what it does not: Meko chooses what the judge reads. The verdict comes from the
engine, never from a retrieval score. If Meko returns nothing the plan touches, the verdict is
UNCHECKED, which is not a pass.

## The trace and replay path

Every decision leaves a trace: the judge's conversation turn in Meko, and the same steps in
`docs/contextcon/run.json` (`steps`, `retrieved`, `priorRulings`, `conversations`, `rulingMemoryId`,
`receipt`). The audit report is written from that trace data alone, and every decision is replayed
from it.

```mermaid
flowchart TB
  RUN[npm run meko / meko:science] --> TRACE[Trace per decision: plan text, author, decision ids read, receipt]
  TRACE --> MK[(Meko: judge and auditor conversations, ruling memory, receipt artifact)]
  TRACE --> JSON[docs/contextcon/run.json, science-run.json]
  JSON --> REPLAY[replayDecision]
  REC[(Decisions on record, by id)] --> REPLAY
  REPLAY --> F[Same as-of filter: only decisions in force on the run date]
  F --> CHK[checkPlan again] --> RCPT[planCheckReceipt again]
  RCPT --> CMP{receipt equal and no traced id missing?}
  CMP -- yes --> SAME[replay: same receipt]
  CMP -- no --> DIFF[replay fails: the record or the engine changed; the run exits non-zero]
  SAME & DIFF --> REPORT[AUDIT_REPORT.md / SCIENCE_REPORT.md: Explain this decision, Meko trace ids]
  REPORT --> UI[Meko Court view: why panel, history timeline]
```

- **Cold audit** (`npm run meko:audit`, `src/meko/docket.ts`): from a datapack id alone, in a new process, it lists
  the conversations, reads the court's turns, opens each case file by its hash, and compares it with the
  judge's turn, the record version it names and the memories it cites. Then it tries the case again. It
  calls no tool that writes.
- **Recall** (`src/meko/retrial.ts`): a changed decision makes a new version of the record. Each past plan is
  tried again on what it read plus every decision that changed since its own version, so a decision that did
  not exist at the time is included. A flip is filed as a new case; a promoted STOP that no longer stands gets
  a promoted recall notice, since Meko's promotion is one-way.
- **Replay** (`replayDecision`): the same plan against the same decisions, read by the ids the trace
  recorded, in code-point order, with the same as-of filter, must give the same receipt. An edited
  decision gives a different receipt (tested), so a changed record cannot silently change an answer.
- **Resume** (`contextcourt resume`, `src/meko/resume.ts`): a check that died is finished from its trace by any
  process. A plan nobody ruled on is ruled on now, on today's record. A ruling the auditor never filed is not made
  again: it is put together from the plan's turn and the version of the record the judge named, must come to the
  judge's receipt, and is then filed. If the record has moved on since, it is filed but not shared, and recall says
  whether it still holds. Checks younger than two minutes are left alone.
- **Why** (`contextcourt why`, `src/meko/why.ts`): one ruling in plain words, from the audit of the datapack: plan,
  evidence, rule, outcome, handoffs, time and tokens, and whether it still adds up. What would change it is found by
  trying: the plan without a decision (`src/core/causation.ts`), and the plan with the decision's words in place of
  the sentence that broke it (`src/core/wayThrough.ts`).
- **Running again**: a second run on the same datapack finds it by name, finds the record by its manifest
  artifact and adds no memory, reconnects conversations by `session_id`, and recognizes every earlier
  STOP or REVIEW as a repeat. Every turn carries a `seed`.
- **History** (science run): when the decisions a plan touches carry dates, the check is re-run once per
  era between consecutive validity boundaries, giving the verdict the same answer got in each era and
  the dated, cited decision that decided it.

## The connection

`src/meko/client.ts` is a dependency-free MCP client over Streamable HTTP: `initialize`, then
`notifications/initialized`; later requests carry the negotiated protocol version and session id, and an
expired session gets one fresh handshake. With no `MEKO_MCP_URL`, the court runs on `src/meko/inMemory.ts`,
which answers with Meko's documented reply shapes and refuses arguments Meko refuses, but searches by
keyword overlap rather than Meko's hybrid search.

`npm run meko:check` runs the court on the stand-in to collect every call it makes, then asks the live
Meko for its tools (`tools/list`) and fails if a tool is missing, an argument is unknown, a required
argument is left out, or a value has the wrong type. It writes nothing.

## Trust rules

- **Provenance.** Only `contextcourt-clerk` memories count as decisions and only `contextcourt-auditor`
  memories as rulings; tagged memories from anyone else are ignored and counted in the report.
- **A plan is never a fact.** Plans are saved as the agent's answer, so Meko's fact extraction never turns
  a plan into a fact in the datapack.
- **Untrusted text.** A plan is screened for injected instructions and personal data before it is
  checked (`src/security/`).
- **Attribution, not proof of identity.** `agent_id` is a label the caller sends. Anyone with the datapack's key
  could write as any agent. The audit catches an edited trace, a missing turn and a missing shared ruling, because the
  auditor signs for the judge's turn. It does not catch a forger who holds the key and rewrites both.
- **No evidence, no verified contradiction.** A failed evidence gate only downgrades a verdict.
