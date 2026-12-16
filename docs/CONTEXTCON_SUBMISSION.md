# ContextCon submission: ContextCourt on Meko

ContextCon 2026–27 ("Remember Everything"), presented by Yugabyte on HackerEarth.
Submissions close **17 January 2027, 11:59 PM PT**. Submit: a demo video under 5 minutes, this public
repository with setup instructions, and (optional) documentation: this file and
[contextcon/AUDIT_REPORT.md](contextcon/AUDIT_REPORT.md).

**Theme:** 07, Best auditability: _Show Your Work_. **Also eligible for:** Best use of shared memory.

## The one-line pitch

Coding agents ask ContextCourt before they build, "does this plan break something the team decided?",
and every answer, with the record it rests on, lives in one Meko datapack that every agent shares and
anyone can audit in two minutes.

## What is real and what is not yet

| Claim                                           | Status                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The plan check engine (`src/core/planCheck.ts`) | The production engine, unchanged; 284 labelled plan checks, 0 broken plans cleared (`npm run bench:plan`)                                                                                                                                                                                            |
| The Meko court, client and report (`src/meko/`) | Written and tested: 32 tests in `tests/unit/meko-court.test.ts` and `tests/unit/meko-preflight.test.ts`, 815 / 815 in all                                                                                                                                                                            |
| The numbers in this file                        | From `npm run meko` on the **in-memory stand-in**, which answers with Meko's documented reply shapes and refuses what Meko refuses, but searches by keyword overlap, not Meko's hybrid search                                                                                                        |
| A run against a live Meko datapack              | **Not yet done.** Needs a Meko Cloud key or a local `meko start`. Check first with `npm run meko:check`, which writes nothing, then do this before recording the video (below)                                                                                                                       |
| Tool arguments                                  | Checked against each tool's "Typical inputs" in [Meko's MCP reference](https://docs.mekodata.ai/reference/mcp-server/). Meko Cloud refuses an argument it does not know, and so does the stand-in. `npm run meko:check` compares every call with Meko's live tool schemas before anything is written |
| The MCP connection                              | Streamable HTTP with the full handshake (`initialize`, then `notifications/initialized`). Later requests carry the negotiated protocol version and session id, and an expired session gets one fresh handshake. Tested against a fake server, not yet against Meko                                   |
| Running twice on one datapack                   | Nothing is stored twice: the datapack is found by name before one is made, the record is added only when its manifest artifact is missing, conversations are reconnected by `session_id`, and every turn has a `seed`. Tested on the stand-in                                                        |
| Jira and Confluence on Forge                    | Unchanged from the Codegeist build; not needed for ContextCon                                                                                                                                                                                                                                        |

## Run it

```bash
npm ci
npm run meko                       # in-memory stand-in, no account
```

Live, on Meko Cloud (create a free account at https://cloud.mekodata.ai/signup, then an API key under
Settings > API Keys):

```bash
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key>
npm run meko:check                 # read-only: does Meko take every call the court makes?
npm run meko
```

Or on a local Meko (`curl -fsSL https://mekodata.ai/install.sh | sh`, then `meko start`):

```bash
export MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token)
npm run meko:check && npm run meko
```

Run `npm run meko:check` before the first live run. It runs the court on the stand-in to collect every
call the court makes, then asks Meko for its tools (`tools/list`) and fails if Meko does not offer one,
a tool does not take an argument the court sends (Meko Cloud refuses those), a required argument is
left out, or a value has a type the tool does not take. It also looks the datapack up by name
(`datapack_list`). It writes nothing and uses none of the Free tier's limits, and it is worth it: a
live run that stops partway can leave part of the record in the datapack, and the next run would add
that part again.

Each run writes `docs/contextcon/AUDIT_REPORT.md` and `docs/contextcon/run.json`, and exits non-zero
if a labelled contradiction is cleared or a decision does not replay to the same receipt. If Meko
refuses a call, the run stops with Meko's error, except promoting a ruling or storing a receipt: those
are written into the trace and the run goes on. `MEKO_DATAPACK` names the datapack (default
`contextcourt-decisions`).

Running again on the same datapack is safe, and worth showing: the second run finds the record on file,
adds no memory, and recognizes every STOP and REVIEW as a repeat of the first run's ruling (on the
stand-in; confirm live).

**Meko's Free tier is a one-time allowance** for the life of the account: 1,000 conversation turns and
1,000 context searches, and every datapack ever made counts. A run sends 43 turns (one for the clerk,
three per plan) and 14 searches, so plan on about 20 runs in all and keep one datapack name. A run past a
limit stops with Meko's `free_tier_limit_reached` error.

## How it uses Meko

```mermaid
flowchart LR
  subgraph Agents
    CL[contextcourt-clerk]
    A1[claude-code] --- A2[cursor] --- A3[codex]
    JU[contextcourt-judge]
    AU[contextcourt-auditor]
  end
  subgraph Meko["Meko datapack (YugabyteDB)"]
    MEM[Memory: decisions on record, rulings]
    KB[Knowledge base: promoted STOP rulings]
    CONV[Conversations + decision traces]
    ART[Artifacts: record manifest, pc_ receipts]
  end
  CL -- memory_add --> MEM
  CL -- artifact_get, artifact_put --> ART
  A1 & A2 & A3 -- conversation_add_message --> CONV
  JU -- context_search --> MEM
  JU -- context_search --> KB
  JU -- conversation_add_message: reasoning, plan, evidence ids --> CONV
  AU -- memory_add --> MEM
  AU -- memory_promote --> KB
  AU -- artifact_put --> ART
```

| Meko feature                | How ContextCourt uses it                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datapack                    | One governed workspace for the team's record, rulings and traces, found by name or made once (`datapack_list`, `datapack_create`)                                                                                   |
| Memory                      | Each decision on record, verbatim, with its source and freshness (`memory_add`), added once per record                                                                                                              |
| `context_search`            | The judge reads only the slice of the record a plan touches, and earlier rulings in the same call, from memory and the knowledge base                                                                               |
| Learning → shared knowledge | A STOP ruling is promoted (`memory_promote`): Meko moves it into the datapack's knowledge base and Collective Memory, where every agent's search finds it. One-way, as a ruling should be                           |
| Conversations               | One per agent and purpose: each coding agent's plans, each plan check, each audit; reconnected by `session_id`                                                                                                      |
| Decision traces             | Each turn carries its reasoning (what the judge searched, what it read, why it ruled), its plan as a list of actions, and metadata: receipt, decision and memory ids, earlier rulings, Meko's match quality, tokens |
| Artifacts                   | The record's manifest, and every `pc_` receipt as JSON (`artifact_put`), named by its content and fetchable whole                                                                                                   |
| Many agents, one context    | Six agents (three of them coding agents) read and write the same datapack                                                                                                                                           |

Two rules keep the shared memory honest:

- **Provenance.** Only the clerk's memories count as decisions, and only the auditor's as rulings. A
  memory from any other agent that carries a decision or ruling tag is ignored and counted in the report
  (tested by planting such memories: no verdict moves).
- **A plan is never a fact.** Meko extracts facts from each saved user turn, so a coding agent's plan is
  saved as the agent's answer, not as the user's words. A plan that is about to be stopped does not
  become a fact in the datapack (tested: no saved user turn carries a plan's text).

What Meko decides and what it does not: Meko chooses what the judge reads. The verdict comes from
ContextCourt's deterministic engine, never from a retrieval score or a model. If Meko returns nothing
the plan touches, the verdict is UNCHECKED, which is not a pass: _no evidence, no verified
contradiction_.

## Against the judging criteria

| Criterion (weight)        | Evidence                                                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use of Meko (30%)         | Memory, `context_search` across memory and the knowledge base, promotion to shared knowledge, conversations, decision traces with reasoning and plan, artifacts; six agents share one datapack. Not yet used: uploading documents to the knowledge base (see next steps)        |
| Impact & usefulness (25%) | Coding agents break team decisions they never saw. The check runs before the work, quotes both sides, and a second agent is stopped by the first agent's ruling                                                                                                                 |
| Technical execution (20%) | Dependency-free MCP client with the full handshake and session handling, an in-memory stand-in that refuses what Meko refuses, a read-only check against Meko's live tool schemas, 815 / 815 tests, safe re-runs, receipts that replay, a report generated only from trace data |
| Innovation (15%)          | Shared memory as a _court record_: rulings are memories, so a decision is made once and recognized everywhere; a changed record breaks the replay instead of silently changing the answer                                                                                       |
| Presentation (10%)        | This file, [the audit report](contextcon/AUDIT_REPORT.md), the demo script below                                                                                                                                                                                                |

Theme 07's expected outcomes, one by one:

- _A multi-agent system that makes real decisions_: plan checks (STOP, REVIEW, CLEAR, UNCHECKED) by six agents.
- _Traces for 10 or more decisions_: 14 per run.
- _An "explain this decision" walkthrough for a non-technical reader_: every decision in the report reads top to bottom: plan, what the judge looked up, what the record says, what was remembered.
- _An audit report generated from trace data_: `docs/contextcon/AUDIT_REPORT.md`, rewritten by every run.
- _Replaying or resuming from a trace_ (encouraged): every decision is replayed from the decision ids its trace recorded, and a decision edited since the ruling gives a different receipt (tested). A second run on the same datapack resumes from what Meko already holds and stores nothing twice.

## Results (in-memory stand-in, 15 December 2026)

From `npm run meko` on the Northwind record (fictional; `benchmarks/meko-set.ts`): 31 decisions, 14 plans
from Claude Code, Cursor and Codex.

| Measure                                            | Value                                     |
| -------------------------------------------------- | ----------------------------------------- |
| Verdicts                                           | STOP 9 · REVIEW 2 · CLEAR 2 · UNCHECKED 1 |
| Tokens the judge read vs stuffing the whole record | 940 vs 6,581 (85.7% fewer)                |
| Same verdict as reading the whole record           | 14 / 14                                   |
| Matches the reviewer's answer                      | 12 / 14 (both misses are REVIEW)          |
| Labelled contradictions cleared                    | 0                                         |
| Repeats recognized from another agent's ruling     | 2 / 2                                     |
| Rulings remembered / promoted to shared knowledge  | 9 / 7                                     |
| Tagged memories from other agents, ignored         | 0                                         |
| Decisions replayed from their trace                | 14 / 14                                   |

Tokens are estimated at 4 characters each for both arms. The record is small (31 decisions, about
6,600 tokens across 14 plans), so the reduction will grow with a larger record, but that is not yet
measured. The two misses are REVIEWs, never wrong clearances: "checkout service" and "ledger service"
share the word "service", so the engine asks a person; and a decision marked superseded is held for a
person, since the conflict may be temporal.

## Demo video script (under 5 minutes)

| Time      | Show                                                                                         | Say                                                                                                                |
| --------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 0:00–0:25 | The README pitch                                                                             | "Coding agents break decisions they never saw. ContextCourt checks the plan first, on Meko."                       |
| 0:25–1:05 | Meko web UI: the `contextcourt-decisions` datapack, its memories                             | "The clerk put 31 decisions on record. Every agent reads this one datapack."                                       |
| 1:05–2:00 | Terminal: `npm run meko` against the live datapack                                           | "Three coding agents, 14 plans. The judge reads only what Meko returns: [live figure] fewer tokens, same verdict." |
| 2:00–2:55 | Meko: the judge's conversation for plan_01, its decision trace (reasoning, plan, memory ids) | "Why did the agent stop this plan? The trace answers it: what it searched, what it read, both quotes."             |
| 2:55–3:35 | plan_13: Codex submits the plan Claude Code was stopped on                                   | "Codex never saw that ruling, but it is in the datapack's shared knowledge. Recognized, same receipt."             |
| 3:35–4:05 | Terminal: `npm run meko` again                                                               | "Run it again: the record is already on file, nothing is stored twice, every ruling is recognized."                |
| 4:05–4:35 | `docs/contextcon/AUDIT_REPORT.md`, "Explain this decision"                                   | "The audit report is written from the traces alone. Every decision replays to the same receipt."                   |
| 4:35–4:50 | Summary table                                                                                | "Zero contradictions cleared. Meko decides what the judge reads; the engine decides what it means."                |

## Before you submit

1. Create the Meko account and key, run `npm run meko:check`, then run `npm run meko` live. Check that the report header names the
   live endpoint; that Meko's web UI shows the judge's turns with their reasoning and plan; and that the
   datapack's memories hold the 31 decisions and the rulings, and no plan as a fact. Meko's Context Gaps
   tab may list plan_12's search, the plan the record does not speak to: if so, it is worth a shot in the
   video.
2. Commit the first live run's `docs/contextcon/AUDIT_REPORT.md` and update the results table above from
   it. A second run rewrites the report as a re-run, so copy the first one before you record a re-run.
3. Record the video from the live runs; put its link at the top of the README.
4. Register on HackerEarth (name, email, company, LinkedIn, GitHub) and submit the video, this repository and this file.

## Next steps, if there is time

- Upload the Confluence pages behind each decision to the datapack's knowledge base
  (`knowledgebase_upload_document`), so `context_search` can cite the page as well as the decision.
- Add a run with ten times the record to measure how the reduction scales.
- Let the Forge app call the same court, so a Jira issue's own record goes into the datapack.
