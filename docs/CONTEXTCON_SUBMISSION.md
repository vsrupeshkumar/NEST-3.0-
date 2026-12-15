# ContextCon submission: ContextCourt on Meko

ContextCon 2026–27 ("Remember Everything"), presented by Yugabyte on HackerEarth.
Submissions close **17 January 2027, 11:59 PM PT**. Submit: a demo video under 5 minutes, this public
repository with setup instructions, and (optional) documentation: this file and
[contextcon/AUDIT_REPORT.md](contextcon/AUDIT_REPORT.md).

**Theme:** 07, Best auditability: *Show Your Work*. **Also eligible for:** Best use of shared memory.

## The one-line pitch

Coding agents ask ContextCourt before they build, "does this plan break something the team decided?",
and every answer, with the record it rests on, lives in one Meko datapack that every agent shares and
anyone can audit in two minutes.

## What is real and what is not yet

| Claim                                                              | Status                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The plan check engine (`src/core/planCheck.ts`)                    | The production engine, unchanged; 284 labelled plan checks, 0 broken plans cleared (`npm run bench:plan`)                                                    |
| The Meko court, client and report (`src/meko/`)                    | Written and tested: 11 tests in `tests/unit/meko-court.test.ts`, 794 / 794 in all                                                                            |
| The numbers in this file                                           | From `npm run meko` on the **in-memory stand-in**, which answers with Meko's documented reply shapes but searches by keyword overlap, not Meko's hybrid search |
| A run against a live Meko datapack                                 | **Not yet done.** Needs a Meko Cloud key or a local `meko start`. Do this before recording the video (below)                                                 |
| `conversation_add_message` argument names (`input`, `output`, `reasoning`, `plan`, `metadata`) | Taken from Meko's export format and Kode's client; confirm on the first live run                                                  |
| Jira and Confluence on Forge                                       | Unchanged from the Codegeist build; not needed for ContextCon                                                                                                |

## Run it

```bash
npm ci
npm run meko                       # in-memory stand-in, no account
```

Live, on Meko Cloud (create a free account at https://cloud.mekodata.ai/signup, then an API key):

```bash
MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key> npm run meko
```

Or on a local Meko (`curl -fsSL https://mekodata.ai/install.sh | sh`, then `meko start`):

```bash
MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token) npm run meko
```

Each run writes `docs/contextcon/AUDIT_REPORT.md` and `docs/contextcon/run.json`, and exits non-zero
if a labelled contradiction is cleared or a decision does not replay to the same receipt.
`MEKO_DATAPACK` names the datapack (default `contextcourt-decisions`).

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
    MEM[Memory: decisions on record]
    COL[Collective memory: promoted rulings]
    CONV[Conversations + decision traces]
    ART[Artifacts: pc_ receipts]
  end
  CL -- memory_add --> MEM
  A1 & A2 & A3 -- conversation_add_message --> CONV
  JU -- context_search --> MEM
  JU -- context_search --> COL
  JU -- conversation_add_message: reasoning, plan, evidence ids --> CONV
  AU -- memory_add + memory_promote --> COL
  AU -- artifact_put --> ART
```

| Meko feature                 | How ContextCourt uses it                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Datapack                     | One governed workspace for the team's record, rulings and traces (`datapack_create`)                                                            |
| Memory                       | Each decision on record, verbatim, with its source and freshness (`memory_add`)                                                                 |
| `context_search`             | The judge reads only the slice of the record a plan touches, and sees earlier rulings in the same call                                          |
| Learning → collective memory | A STOP ruling is promoted (`memory_promote`), so every agent on the datapack finds it                                                           |
| Conversations                | One per agent: each coding agent's plans, each plan check, each audit                                                                            |
| Decision traces              | Each judge turn carries its reasoning (what it searched, what it read, why it ruled), its plan and metadata: receipt, decision and memory ids, tokens |
| Artifacts                    | Every `pc_` receipt as JSON (`artifact_put`), fetchable whole                                                                                    |
| Many agents, one context     | Six agents (three of them coding agents) read and write the same datapack                                                                       |

What Meko decides and what it does not: Meko chooses what the judge reads. The verdict comes from
ContextCourt's deterministic engine, never from a retrieval score or a model. If Meko returns nothing
the plan touches, the verdict is UNCHECKED, which is not a pass: *no evidence, no verified
contradiction*.

## Against the judging criteria

| Criterion (weight)              | Evidence                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Use of Meko (30%)               | Memory, collective memory (promotion), `context_search`, conversations, decision traces with reasoning and plan, artifacts; six agents share one datapack. Not yet used: the knowledge base (see next steps) |
| Impact & usefulness (25%)       | Coding agents break team decisions they never saw. The check runs before the work, quotes both sides, and a second agent is stopped by the first agent's ruling                                   |
| Technical execution (20%)       | Dependency-free MCP client, an in-memory stand-in with Meko's reply shapes, 794 / 794 tests, receipts that replay, a report generated only from trace data                                      |
| Innovation (15%)                | Shared memory as a *court record*: rulings are memories, so a decision is made once and recognized everywhere; a changed record breaks the replay instead of silently changing the answer        |
| Presentation (10%)              | This file, [the audit report](contextcon/AUDIT_REPORT.md), the demo script below                                                                                                                 |

Theme 07's expected outcomes, one by one:

- *A multi-agent system that makes real decisions*: plan checks (STOP, REVIEW, CLEAR, UNCHECKED) by six agents.
- *Traces for 10 or more decisions*: 14 per run.
- *An "explain this decision" walkthrough for a non-technical reader*: every decision in the report reads top to bottom: plan, what the judge looked up, what the record says, what was remembered.
- *An audit report generated from trace data*: `docs/contextcon/AUDIT_REPORT.md`, rewritten by every run.
- *Replaying or resuming from a trace* (encouraged): every decision is replayed from the decision ids its trace recorded; a decision edited since the ruling gives a different receipt (tested).

## Results (in-memory stand-in, 15 December 2026)

From `npm run meko` on the Northwind record (fictional; `benchmarks/meko-set.ts`): 31 decisions, 14 plans
from Claude Code, Cursor and Codex.

| Measure                                              | Value                                |
| ---------------------------------------------------- | ------------------------------------ |
| Verdicts                                             | STOP 9 · REVIEW 2 · CLEAR 2 · UNCHECKED 1 |
| Tokens the judge read vs stuffing the whole record   | 940 vs 6,581 (85.7% fewer)           |
| Same verdict as reading the whole record             | 14 / 14                              |
| Matches the reviewer's answer                        | 12 / 14 (both misses are REVIEW)     |
| Labelled contradictions cleared                      | 0                                    |
| Repeats recognized from another agent's ruling       | 2 / 2                                |
| Rulings remembered / promoted to collective memory   | 9 / 7                                |
| Decisions replayed from their trace                  | 14 / 14                              |

Tokens are estimated at 4 characters each for both arms. The record is small (31 decisions, about
6,600 tokens across 14 plans), so the reduction will grow with a larger record, but that is not yet
measured. The two misses are REVIEWs, never wrong clearances: "checkout service" and "ledger service"
share the word "service", so the engine asks a person; and a decision marked superseded is held for a
person, since the conflict may be temporal.

## Demo video script (under 5 minutes)

| Time      | Show                                                                                     | Say                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 0:00–0:30 | The README pitch                                                                         | "Coding agents break decisions they never saw. ContextCourt checks the plan first, on Meko."         |
| 0:30–1:15 | Meko web UI: the `contextcourt-decisions` datapack, its memories                         | "The clerk put 31 decisions on record. Every agent reads this one datapack."                          |
| 1:15–2:15 | Terminal: `npm run meko` against the live datapack                                       | "Three coding agents, 14 plans. The judge reads only what Meko returns: 86% fewer tokens, same verdict." |
| 2:15–3:15 | Meko: the judge's conversation for plan_01, its decision trace (reasoning, plan, memory ids) | "Why did the agent stop this plan? The trace answers it: what it searched, what it read, both quotes." |
| 3:15–4:00 | plan_13: Codex submits the plan Claude Code was stopped on                               | "Codex never saw that ruling, but Meko's collective memory did. Recognized, same receipt."            |
| 4:00–4:40 | `docs/contextcon/AUDIT_REPORT.md`, "Explain this decision"                               | "The audit report is written from the traces alone. Every decision replays to the same receipt."      |
| 4:40–5:00 | Summary table                                                                            | "Zero contradictions cleared. Meko decides what the judge reads; the engine decides what it means."   |

## Before you submit

1. Create the Meko account and key, run `npm run meko` live, and check the report header names the live
   endpoint. Confirm in Meko's web UI that the judge's turns show their reasoning and plan.
2. Commit the live `docs/contextcon/AUDIT_REPORT.md` and update the results table above from it.
3. Record the video from the live run; put its link at the top of the README.
4. Register on HackerEarth (name, email, company, LinkedIn, GitHub) and submit the video, this repository and this file.

## Next steps, if there is time

- Upload the Confluence pages behind each decision to the datapack's knowledge base
  (`knowledgebase_upload_document`), so `context_search` can cite the page as well as the decision.
- Record token use per turn with Meko's trace fields once confirmed live, and add a run with ten times
  the record to measure how the reduction scales.
- Let the Forge app call the same court, so a Jira issue's own record goes into the datapack.
