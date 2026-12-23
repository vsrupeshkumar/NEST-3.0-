<div align="center">

# ContextCourt

### Coding agents ask before they build. Every answer shows its work.

**A court for agent decisions, built on [Meko](https://mekodata.ai), the context layer from YugabyteDB.**

Claude Code, Cursor and Codex each submit a plan before they write code. ContextCourt checks the plan
against what the team decided, rules **STOP**, **REVIEW**, **CLEAR** or **UNCHECKED**, quotes both
sides, and keeps the record, every ruling and every decision trace in one shared Meko datapack. A plan
one agent was stopped on is recognized the moment another agent submits it. When a decision changes,
**recall** finds the past plans that no longer hold, including those let through because nobody had
decided anything yet. A check that dies partway is
finished from its trace, and one command answers _"why did the agent do that?"_ in plain words.

**Fundamental invariant: NO EVIDENCE → NO VERIFIED CONTRADICTION.**

`913 / 913 tests` · `73% less context read, same verdict 14 / 14` · `34 / 34 rulings rebuilt from Meko by a separate process` · `0 labelled contradictions cleared`

_Measured on a local Meko server, on plans and decisions we wrote ourselves. On loosely worded plans the engine
mostly answers UNCHECKED: see [the weak spot](#the-weak-spot)._

Entered in **ContextCon 2026–27** (Meko + YugabyteDB), theme 07 _Show Your Work_.
Repository: [github.com/vsrupeshkumar/context-con](https://github.com/vsrupeshkumar/context-con) ·
Submission: [docs/contextcon/SUBMISSION.md](docs/contextcon/SUBMISSION.md) ·
Architecture: [docs/contextcon/ARCHITECTURE.md](docs/contextcon/ARCHITECTURE.md)

[![Meko context](https://raw.githubusercontent.com/yugabyte/meko/main/assets/badges/meko-context.svg)](https://mekodata.ai)

</div>

---

## Contents

- [The pitch](#the-pitch)
- [What it does](#what-it-does)
- [Quickstart: 60 seconds](#quickstart-60-seconds)
- [Architecture](#architecture)
- [How ContextCourt uses Meko](#how-contextcourt-uses-meko)
- [Recall: when a decision changes](#recall-when-a-decision-changes)
- [Measured numbers](#measured-numbers)
- [The weak spot](#the-weak-spot)
- [Answers that changed over time: the science history](#answers-that-changed-over-time-the-science-history)
- [Explain this decision](#explain-this-decision)
- [Plan check: the engine underneath](#plan-check-the-engine-underneath)
- [How it decides: the math](#how-it-decides-the-math)
- [Check it yourself](#check-it-yourself)
- [Against the judging criteria](#against-the-judging-criteria)
- [Run it and check it](#run-it-and-check-it)
- [Status: what is real and what is not yet](#status-what-is-real-and-what-is-not-yet)
- [Releases](#releases)
- [License](#license)

---

## The pitch

Coding agents break team decisions they never saw. A refund threshold agreed in a meeting, an owner
named in a design doc, an approval rule from last quarter: none of it is in the agent's prompt, so the
agent builds against it and a person finds out in review, or in production.

ContextCourt puts a court in front of the work. Before an agent builds, it files its plan. A **clerk**
has put the team's decisions on record in Meko; a **judge** asks Meko for only the slice of the record
the plan touches and runs a deterministic check over it; an **auditor** remembers the ruling as shared
memory, promotes a STOP to the datapack's collective knowledge, and stores a receipt. The next agent
that tries the same plan is stopped by the first agent's ruling, without ever having seen it.

Theme 07 asks for agents that _show their work_. Here every ruling is a trace you can read top to
bottom, an audit report written from the traces alone, and a receipt that replays: run the same plan
against the same decisions and you get the same receipt, or the replay says what changed. A separate
process that knows only the datapack can rebuild every ruling and try it again.

## What it does

| Step            | Who                                | What happens                                                                                                               |
| --------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1. **Record**   | `contextcourt-clerk`               | Puts each team decision on record in Meko, verbatim, with its source, the date it took effect and the date it was replaced |
| 2. **Submit**   | `claude-code` / `cursor` / `codex` | Files a plan before writing code, as a turn in its own Meko conversation                                                   |
| 3. **Search**   | `contextcourt-judge`               | `context_search` returns the slice of the record the plan touches, and earlier rulings, from memory and shared knowledge   |
| 4. **Rule**     | `contextcourt-judge`               | The deterministic plan check rules STOP, REVIEW, CLEAR or UNCHECKED, quoting the plan and the decision side by side        |
| 5. **Remember** | `contextcourt-auditor`             | Saves each STOP or REVIEW as a ruling (`memory_add`) and promotes a STOP to collective memory (`memory_promote`)           |
| 6. **Prove**    | `contextcourt-auditor`             | Stores a `pc_…` receipt as an artifact; the trace records reasoning, plan, decision ids and tokens                         |
| 7. **Audit**    | anyone                             | `npm run meko:audit` rebuilds every ruling from Meko in a new process, tries it again and reports what does not add up     |
| 8. **Resume**   | auditor                            | A check that died partway is finished from the trace alone, from the last step that was done                               |
| 9. **Explain**  | anyone                             | `contextcourt why` tells one ruling in plain words from Meko: plan, evidence, rule, outcome, and what would change it      |
| 10. **Recall**  | clerk and auditor                  | A changed decision becomes a new version of the record; every past plan it flips gets a new ruling and a recall notice     |

| Verdict       | Meaning                                                                                                   | Next                                  |
| ------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| **STOP**      | A recorded decision is verifiably contradicted. Both sides quoted verbatim, the decision with its source. | Change the plan, or ask the owner     |
| **REVIEW**    | A possible conflict: hedged wording, a different scope, a superseded rule, or a record that disagrees.    | A person decides                      |
| **CLEAR**     | Every sentence of the plan was read and states what the record states, and nothing conflicts.             | Proceed                               |
| **UNCHECKED** | The engine could not check all of the plan.                                                               | Not a pass: no evidence, no clearance |

Meko decides what the judge reads. The verdict comes from ContextCourt's deterministic engine
(`src/core/planCheck.ts`), never from a retrieval score or a model.

## Quickstart: 60 seconds

Requirements: Node 22.12.0 or newer. No account is needed for the first two commands.

```bash
git clone https://github.com/vsrupeshkumar/context-con.git && cd context-con
npm ci && npm run meko        # the court on an in-memory stand-in, not Meko: rewrites docs/contextcon/AUDIT_REPORT.md
npm run meko:science          # maths and physics with dated history: writes docs/contextcon/SCIENCE_REPORT.md
```

Live, on Meko Cloud (create a free account at https://cloud.mekodata.ai/signup, then an API key under
Settings > API Keys):

```bash
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key>
npm run meko:check            # read-only: does Meko take every call the court makes? Writes nothing.
npm run meko                  # a live datapack: 43 of the Free plan's 1,000 conversation turns
npm run meko:science          # a second live datapack, contextcourt-science
```

Or on a local Meko (`curl -fsSL https://mekodata.ai/install.sh | sh`, then `meko start`):

```bash
export MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token)
npm run meko:check && npm run meko
```

The UI, including the **Meko Court** view of `docs/contextcon/run.json` and `science-run.json` with a
plain-words "why" panel for every ruling and a history timeline for every answer:

```bash
npm run preview               # then open http://localhost:4173
```

Hosted build of the same UI: [vsrupeshkumar.github.io/context-con](https://vsrupeshkumar.github.io/context-con/)
(published by `.github/workflows/pages.yml`).

What each run writes: `docs/contextcon/AUDIT_REPORT.md` and `run.json` (`npm run meko`),
`docs/contextcon/SCIENCE_REPORT.md` and `science-run.json` (`npm run meko:science`). A run exits
non-zero if a labelled contradiction is cleared or a decision does not replay to the same receipt.
`MEKO_DATAPACK` names the datapack (defaults `contextcourt-decisions` and `contextcourt-science`).
Running again on the same datapack is safe: the record is found by its manifest, nothing is stored
twice, and every earlier STOP or REVIEW is recognized as a repeat.

**Meko's Free tier is a one-time allowance** for the life of the account: 1,000 conversation turns
and 1,000 context searches. A run sends 43 turns (one for the clerk, three per plan) and 14 searches,
so plan on about 20 runs in all, keep one datapack name, and run `npm run meko:check` first.

### Put it in front of a coding agent

```bash
npm run -s contextcourt record decisions.json      # [{ "id": "ADR-7", "text": "...", "source": "manual" }]
npm run -s contextcourt check plan.md              # exit 2 on STOP, 3 on REVIEW, 4 on UNCHECKED
npm run -s contextcourt why last                   # why it was ruled that way, from Meko alone
npm run -s contextcourt resume                     # finish the checks that died partway
claude mcp add contextcourt -- npm run -s contextcourt mcp
```

There is also a Claude Code hook that denies a plan at the moment it is handed over. It can stop a plan;
it never approves one. Setup for both: [docs/GATE.md](docs/GATE.md).

## Architecture

```mermaid
flowchart LR
  subgraph Agents
    CL[contextcourt-clerk]
    A1[claude-code] --- A2[cursor] --- A3[codex]
    JU[contextcourt-judge]
    AU[contextcourt-auditor]
  end
  subgraph Engine["Deterministic engine  src/core"]
    PC[planCheck: STOP / REVIEW / CLEAR / UNCHECKED]
    RC[receipt: digest of plan + record + verdict]
  end
  subgraph Meko["Meko datapack"]
    MEM[Memory: decisions on record, rulings]
    KB[Knowledge base: promoted STOP rulings]
    CONV[Conversations + decision traces]
    ART[Artifacts: record manifest, pc_ receipts]
  end
  CL -- memory_add --> MEM
  CL -- artifact_get / artifact_put --> ART
  A1 & A2 & A3 -- conversation_add_message --> CONV
  JU -- context_search --> MEM & KB
  JU --> PC --> RC
  JU -- conversation_add_message: reasoning, plan, evidence ids --> CONV
  AU -- memory_add --> MEM
  AU -- memory_promote --> KB
  AU -- artifact_put --> ART
  CONV & ART & MEM -. read only .-> RP[audit: rebuild and try every ruling again]
  MEM -. a decision changes .-> RC2[recall: which past plans flip?] --> AU
```

| Layer              | Where                                 | What it is                                                                                                                      |
| ------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Meko court         | `src/meko/court.ts`                   | The clerk, judge and auditor; as-of-date rulings, ruling history, `replayDecision`                                              |
| Record             | `src/meko/clerk.ts`, `record.ts`      | Numbered versions of the record; `change` ends a decision and starts a new one, it never edits one                              |
| Cold audit         | `src/meko/docket.ts`                  | Rebuilds every ruling from a datapack id alone, and only reads                                                                  |
| Recall             | `src/meko/retrial.ts`, `retry.ts`     | Tries past plans again on what they read plus everything that changed since                                                     |
| Gate               | `src/meko/gate.ts`, `mcpServer.ts`    | One plan checked from the command line, a Claude Code hook or any MCP client                                                    |
| MCP client         | `src/meko/client.ts`                  | Dependency-free Streamable HTTP client: `initialize`, `notifications/initialized`, session id, one fresh handshake on expiry    |
| In-memory stand-in | `src/meko/inMemory.ts`                | Answers with Meko's documented reply shapes and refuses what Meko refuses; searches by keyword overlap, a floor for Meko        |
| Preflight          | `src/meko/preflight.ts`, `meko:check` | Compares every call the court makes with Meko's live `tools/list` schemas before anything is written                            |
| Report             | `src/meko/report.ts`                  | The audit report and science report, generated only from the run's trace data                                                   |
| Decision engine    | `src/core/`                           | Normalizer, contradiction detectors, plan check, conditions and quantities, science vocabulary, receipts, digest-chained ledger |
| Security           | `src/security/`                       | Injection sanitizer and PII redaction: a plan is screened before it is checked, and its text is never treated as instructions   |
| UI                 | `src/frontend/`                       | React + Vite; the Meko Court view, the self-check and the plan-check sandbox, all running the real engine in the browser        |

The full diagram, with the trace and replay path step by step:
[docs/contextcon/ARCHITECTURE.md](docs/contextcon/ARCHITECTURE.md).

## How ContextCourt uses Meko

| Meko feature                 | How ContextCourt uses it                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Datapacks**                | One governed workspace for the record, rulings and traces, found by name or made once (`datapack_list`, `datapack_create`); a second one for the science record |
| **`memory_add`**             | Each decision on record, verbatim, with source and freshness, added once per record; each STOP or REVIEW saved as a ruling                                      |
| **`memory_promote`**         | A STOP ruling moves into the datapack's knowledge base and collective memory, so every agent's search finds it. One-way, as a ruling should be                  |
| **`context_search`**         | The judge reads only the slice the plan touches, and earlier rulings, from memory and the knowledge base in one call                                            |
| **Conversations**            | One per agent and purpose: each coding agent's plans, each plan check, each audit; reconnected by `session_id` on a re-run, every turn with a `seed`            |
| **Artifacts**                | The record's manifest and every `pc_` receipt as JSON (`artifact_put`, `artifact_get`), named by content and fetchable whole                                    |
| **Decision traces**          | Each judge turn carries its reasoning (what it searched, what it read, why it ruled), its plan as actions, and receipt, decision and memory ids, tokens         |
| **Audit from Meko alone**    | `conversation_list`, `conversation_get`, `artifact_get`, `memory_get_by_id` and `memory_get_all` rebuild every ruling in a separate process                     |
| **`memory_update`**          | When a decision ends, its memory says so in place, so a search no longer returns it as current                                                                  |
| **Many agents, one context** | Six agents (three of them coding agents) read and write the same datapack                                                                                       |

Two rules keep the shared memory honest:

- **Provenance.** Only the clerk's memories count as decisions and only the auditor's as rulings. A
  memory from any other agent carrying a decision or ruling tag is ignored and counted in the report.
- **A plan is never a fact.** Meko extracts facts from saved user turns, so a coding agent's plan is
  saved as the agent's answer, not as the user's words. A plan about to be stopped never becomes a fact.

One limit to know: Meko's `agent_id` is a label the caller sends. Anyone holding the datapack's key could
write as any of the three court agents. A judge's turn that was edited or is gone, and a shared ruling that is
gone, show up, because the auditor signs for the judge's turn. It does not catch a forger who holds the key and
rewrites both.

## Recall: when a decision changes

A plan can pass because nothing was on record. No trace of that ruling names the decision written a month
later, so searching the traces for it finds nothing. ContextCourt tries every past plan again on what it read
**plus everything that changed since**, and lists the ones whose verdict flips:

```text
$ npm run -s contextcourt preview add DEC-140 "loyalty points migration must be additionally approved by the controller."
14 past rulings tried again; 1 would flip. 0 of them had read a changed decision; 1 had not, because it was not there.
- plan_12 (codex): UNCHECKED -> STOP, because of DEC-140. ...
```

A flip to a weaker verdict is held against every decision in force first, so withdrawing one rule never lifts a STOP
that another rule still needs. A decision that starts or ends by its own date counts as changed.

`preview` writes nothing. `change` files the new version of the record, a new ruling for each plan that
flipped, and a recall notice beside any promoted STOP that no longer stands (Meko's promotion is one-way, so
the notice is how the next agent learns). `tests/unit/meko-retrial.test.ts` checks recall against a full
re-run of the court for every decision on the record, removed and added.

## Measured numbers

From `npm run meko` on a **local Meko server** (Meko's own search; it stores in SQLite, while Meko Cloud
runs on YugabyteDB) with the fictional Northwind record: 31 decisions and 14 plans, all written by us. Source:
[docs/contextcon/AUDIT_REPORT.md](docs/contextcon/AUDIT_REPORT.md).

| Measure                                              | Northwind                                 | Science (36 dated decisions, 20 answers)            |
| ---------------------------------------------------- | ----------------------------------------- | --------------------------------------------------- |
| Verdicts                                             | STOP 9 · REVIEW 1 · CLEAR 3 · UNCHECKED 1 | STOP 10 · REVIEW 1 · CLEAR 9 · UNCHECKED 0          |
| Tokens the judge read vs stuffing the whole record   | 1,768 vs 6,581 (73.1% fewer)              | 2,957 vs 9,123 (67.6% fewer)                        |
| Same verdict as reading the whole record             | 14 / 14                                   | 20 / 20                                             |
| Matches the reviewer's answer                        | 13 / 14 (the miss is a REVIEW)            | 19 / 20 (the miss, the abc conjecture, is a REVIEW) |
| Labelled contradictions let through as CLEAR         | 0                                         | 0                                                   |
| Rulings remembered / promoted to shared knowledge    | 8 / 7                                     | 11 / 10                                             |
| Repeats recognized from another agent's ruling       | 2 / 2                                     | none in this set                                    |
| Rulings rebuilt from Meko alone, in a second process | 14 / 14                                   | 20 / 20                                             |
| Killed checks finished from the trace                | 57 / 57, over 113 ways to die             | not run                                             |

Tokens are estimated at 4 characters each, the same rule for both arms, and count only the context the judge
is given. The judge is a deterministic engine, so no model tokens are spent or saved by the check itself.

## The weak spot

The engine reads plain rules: who approves, who owns, what the limit is, what is prohibited. People and agents
often write otherwise. `npm run bench:natural` runs plans and decisions worded naturally, written by a language
model asked to break the engine:

| Set                             | Plans           | STOP | REVIEW | CLEAR | UNCHECKED |
| ------------------------------- | --------------- | ---: | -----: | ----: | --------: |
| natural                         | in conflict     |    5 |      0 |     0 |        35 |
| natural                         | not in conflict |    0 |      3 |     0 |       117 |
| natural, plus one true sentence | in conflict     |    5 |      0 |     0 |        35 |
| natural, plus one true sentence | not in conflict |    0 |      3 |     0 |       117 |
| targeted                        | in conflict     |    3 |      0 |     0 |        15 |
| targeted                        | not in conflict |    0 |      9 |     3 |        10 |
| holdout                         | in conflict     |    8 |      0 |     0 |         8 |
| holdout                         | not in conflict |    0 |      4 |     5 |         3 |

It stops few of these conflicts, and it clears none. It also clears few harmless plans: a sentence that says anything
the decision does not mention is not cleared, whatever words it uses. So UNCHECKED is not a dead end: the gate hands the coding
agent the decisions Meko thought relevant, word for word, to read before it builds. It says plainly that this
is not a pass.

## Answers that changed over time: the science history

`npm run meko:science` puts a dated, cited record of real maths and physics answers into a second
datapack: the Planck constant from the CODATA 1986 set to the exact 2019 value, the SI definitions of
the kilogram and metre, Pluto, the count of known Mersenne primes, Fermat's Last Theorem, the four
colour theorem, the Poincaré and abc conjectures, the continuum and Riemann hypotheses.

Each agent answer is ruled against the record **in force on the run date**, and every ruling carries
its **history**: the verdict the same answer would have got in each earlier era, with the citation that
decided it. Values are compared at the precision they were stated in, so `6.626e-34 J s` agrees with the
exact value in every era, while the CODATA 2014 value `6.626070040e-34 J s` was CLEAR from 2015-06-25 to
2019-05-20 and is STOP now:

| From       | Until      | Verdict for "6.626070040e-34 J s" | On record                                   |
| ---------- | ---------- | --------------------------------- | ------------------------------------------- |
| 2011-06-02 | 2015-06-25 | STOP                              | 6.62606957e-34 J s (CODATA 2010 set)        |
| 2015-06-25 | 2019-05-20 | CLEAR                             | 6.626070040e-34 J s (CODATA 2014 set)       |
| 2019-05-20 | now        | STOP                              | 6.62607015e-34 J s, exact (26th CGPM, 2018) |

The full tables, one per answer, are in [docs/contextcon/SCIENCE_REPORT.md](docs/contextcon/SCIENCE_REPORT.md);
the Meko Court view draws them as timelines. A disputed record is shown as disputed: since March 2021 the
record holds both "the abc conjecture is open" and Mochizuki's claimed proof, so "the abc conjecture was
proved" is REVIEW, not CLEAR.

## Explain this decision

Every decision in the audit report reads top to bottom for a non-technical reader. From plan_01:

> **Plan** from `claude-code`: "This merchant payout does not require additional approval."
>
> 1. **claude-code** submitted a plan.
> 2. **contextcourt-judge** searched Meko (`context_search`): 8 decisions, among them DEC-101.
> 3. **contextcourt-judge** ruled STOP. The plan says "This merchant payout does not require additional
>    approval." but decision DEC-101 says "merchant payout must be additionally approved by the controller."
> 4. **contextcourt-auditor** remembered the ruling (`memory_add`), receipt `pc_f4e1bbced95709e5`.
> 5. **contextcourt-auditor** promoted it to the datapack's shared knowledge (`memory_promote`).
> 6. **contextcourt-auditor** stored the receipt (`artifact_put`).
>
> Read 128 tokens instead of 471 · whole-record verdict: STOP (same) · replay: same receipt

Later, plan_13 from `codex` submits the same plan. Codex never saw the ruling, but `context_search` finds
it in the datapack's shared knowledge: STOP (repeat), the same receipt `pc_f4e1bbced95709e5`.

## Plan check: the engine underneath

The judge runs the same plan check as the rest of ContextCourt: every claim in a plan is checked against
the record it is given.

- A plan is never stopped on a decision the record itself disputes; that is REVIEW.
- A claim only follows a decision whose range covers it: "below \$500" follows "below \$1,000"; "above
  \$10,000" does not, and a stopped claim is never listed as followed.
- The plan is screened for injected instructions and personal data before it is checked, and every
  result carries a receipt (`pc_…`) over the plan, the record and the verdict.
- Coding agents get the same check through the [MCP server and hook](docs/GATE.md): stop on STOP, never read
  REVIEW or UNCHECKED as a pass.

`npm run bench:plan` runs the production path on 260 labelled scenarios and a 24-scenario unseen probe,
beside two approach-class baselines tuned on the dev split:

|                                              | plan check                    | keyword negation      | similarity + polarity |
| -------------------------------------------- | ----------------------------- | --------------------- | --------------------- |
| STOP precision (dev / held-out / unseen)     | **1.000 / 1.000 / 1.000**     | 0.769 / 0.769 / 0.700 | 0.800 / 0.800 / 0.643 |
| Provable contradictions stopped              | **130 / 130**; unseen 10 / 12 | 90 / 130; 7 / 12      | 110 / 130; 9 / 12     |
| Contradictions cleared, all splits           | **0**                         | 55                    | 33                    |
| Plans with nothing to check against, cleared | **0**                         | 20                    | 20                    |
| Consistent plans cleared (dev)               | 0.444                         | 0.667                 | 0.667                 |

The baselines clear more consistent plans because they clear everything they do not flag; the plan check
leaves the rest UNCHECKED or sends them to a person, and never stops them. Synthetic, author-generated
scenarios, worded the way the engine reads best (compare [the weak spot](#the-weak-spot)); approach classes, not
vendor products. Full table:
[benchmarks/PLAN_CHECK_RESULTS.md](benchmarks/PLAN_CHECK_RESULTS.md), gated in CI by
`tests/unit/plan-check-gate.test.ts`.

The contradiction detectors underneath are measured on their own benchmark (`npm run bench`, 260
scenarios): precision **1.000**, recall **0.867**, F1 **0.929**, false-positive rate **0.000**. CI fails
the build on any false verified contradiction (`tests/unit/benchmark-gate.test.ts`); details in
[benchmarks/RESULTS.md](benchmarks/RESULTS.md).

## How it decides: the math

Every number below is the one in the code (`src/core/`), not a description of it.

**A verified contradiction is a conjunction of gates.** For two claims $a$ and $b$ backed by evidence
records $e_a$ and $e_b$:

```math
\begin{aligned}
\text{VERIFIED}(a,b) \iff\;
& \underbrace{e_a, e_b \text{ exist}}_{\text{availability}}
\;\wedge\; \underbrace{\neg\,\text{restricted}(e_a, e_b)}_{\text{permission}}
\;\wedge\; \underbrace{\neg\,\text{stale}(e_a, e_b)}_{\text{temporal}} \\
\wedge\; & \underbrace{\neg\,\text{superseded}(a, b)}_{\text{supersession}}
\;\wedge\; \underbrace{\text{explicit}(a) \wedge \text{explicit}(b)}_{\text{claims}}
\;\wedge\; \underbrace{\text{subj}(a) = \text{subj}(b)}_{\text{scope}} \\
\wedge\; & \underbrace{C_a \cap C_b \neq \varnothing}_{\text{conditions}}
\;\wedge\; \underbrace{e_a \neq e_b}_{\text{two sides}}
\end{aligned}
```

A failed gate can only **downgrade** the verdict, never upgrade it (`src/core/contradiction.ts`).
Each claim carries an amount interval $C$: for "transfers above \$10,000 need approval" and "transfers
below \$1,000 do not", $C_a \cap C_b = \varnothing$, so the two are consistent (`src/core/conditions.ts`).

**A decision is read only while it is in force.** The judge rules as of a date $t$; a decision with
validity $[v_{from}, v_{to})$ is read iff $v_{from} \le t < v_{to}$. The history re-runs the check once
per era between consecutive validity boundaries (`src/meko/court.ts`).

**A receipt is a digest, and replay compares digests.**

```math
\text{receipt} = \texttt{pc\_} \Vert \operatorname{SHA\text{-}256}\big(\operatorname{JSON}\{\delta_{\text{plan}},\ \operatorname{sort}(\delta_{\text{record}}),\ \text{verdict},\ \text{conflicts}\}\big)_{[0,16)},
\qquad \text{replay holds} \iff \text{receipt}' = \text{receipt} \wedge \text{no traced id missing}
```

The replay re-reads the decisions by the ids the trace recorded, applies the same as-of filter, and
re-runs the check (`replayDecision` in `src/meko/caseFile.ts`, `planCheckReceipt` in `src/core/planCheck.ts`).

**The audit ledger is a hash chain.** $\delta_i = \operatorname{SHA\text{-}256}(\operatorname{JSON}(E_{i-1}))$,
valid iff every event's preceding digest equals $\delta_i$; editing any stored event breaks every link
after it (`src/audit/auditLog.ts`).

## Check it yourself

`#/verify` in the UI, no sign-in. One button runs 12 claims through the real engine in the tab: zero
false alarms on the full benchmark, no evidence no verdict, both sides cited, agents only draft, no
self-approval, no write before yes, your call (it waits for you), runs what you decided, read back from
source, one approval one run, audit chain intact, tampering caught. **Download report** saves the
results as JSON. Tests: `self-check.test.ts`, `e2e/verify.spec.ts`.

## Against the judging criteria

| Criterion (weight)        | Where to look                                                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use of Meko (30%)         | Datapacks, `memory_add`, `memory_promote`, `context_search` across memory and the knowledge base, conversations, artifacts, decision traces with reasoning and plan, an audit rebuilt from the datapack alone; six agents share one datapack ([how](#how-contextcourt-uses-meko)) |
| Impact (25%)              | Coding agents break decisions they never saw. The check runs before the work, quotes both sides, and a second agent is stopped by the first agent's ruling ([pitch](#the-pitch))                                                                                                  |
| Technical execution (20%) | Dependency-free MCP client, a stand-in that refuses what Meko refuses, a read-only preflight against live schemas, 913 / 913 tests, safe re-runs, receipts that replay ([architecture](#architecture))                                                                            |
| Innovation (15%)          | Absence-aware [recall](#recall-when-a-decision-changes): a changed decision finds the plans it breaks even when their rulings never read it; dated history shows how the same answer was ruled in every era ([science](#answers-that-changed-over-time-the-science-history))      |
| Presentation (10%)        | This README, the [audit report](docs/contextcon/AUDIT_REPORT.md), the [science report](docs/contextcon/SCIENCE_REPORT.md), the Meko Court view, the [submission](docs/contextcon/SUBMISSION.md) with the demo script                                                              |

Theme 07's expected outcomes: a multi-agent system that makes real decisions (14 plan checks by six
agents per run); traces for 10 or more decisions (14 per run); an "explain this decision" walkthrough
for a non-technical reader (every decision in the report); an audit report generated from trace data
(`AUDIT_REPORT.md`, rewritten by every run); replaying from a trace (every decision, every run); resuming a failed
check from its trace (`npm run bench:recovery`, 57 of 57 on a live local Meko).

## Run it and check it

Requirements: Node 22.12.0 or newer. (`.nvmrc` pins the version CI uses.)

```bash
npm ci
npm run meko && npm run meko:science      # the court, no account
npm run preview                           # the UI at http://localhost:4173
```

```bash
npm run typecheck && npm run lint && npm run format:check
npm test                                  # unit tests, including the benchmark and plan-check gates
npm run e2e                               # Playwright, in the browser
npm run bench && npm run bench:plan       # the detection and plan-check benchmarks
```

| Check                 | Result                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Unit tests            | **913 / 913** (97 files) · coverage thresholds in CI                                                        |
| Browser               | 27 Playwright tests in CI, 0 page errors                                                                    |
| Meko court            | `tests/unit/meko-court.test.ts`, `tests/unit/meko-preflight.test.ts`: stand-in, re-runs, provenance, replay |
| Plan check, 284 plans | STOP precision 1.000 on every split; 0 contradictions cleared                                               |
| Supply chain          | `npm audit`: 0 high or critical                                                                             |

**Five-minute judge check:** `npm ci && npm test && npm run meko && npm run preview` gives
913 / 913 tests including the benchmark gates, a fresh audit report, and the clickable UI.

## Status: what is real and what is not yet

| Claim                                     | Status                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The plan check engine                     | The production engine. Strong on plainly worded rules, weak on loose wording ([measured](#the-weak-spot))      |
| The court, audit, recall and gate on Meko | Run live against a **local Meko server**; that run is what the reports and the UI show                         |
| Meko Cloud                                | **Not run yet**: it needs an account key. `npm run meko:check` compares every call with the live schemas first |
| The Claude Code hook                      | Tested with the hook's documented input and output, not yet inside a live Claude Code session                  |
| Whether it makes coding agents better     | **Not measured.** No trial with real agents has been run                                                       |
| The plans, decisions and labels           | Fictional and written by us                                                                                    |

## Releases

Current: **v0.17.0**. Every release and what changed: [`CHANGELOG.md`](CHANGELOG.md).

| Version | Date       | Headline                                                                              |
| ------- | ---------- | ------------------------------------------------------------------------------------- |
| 0.17.0  | 2026-12-23 | Finish dead checks from the trace, `why` in plain words, a checked way through a STOP |
| 0.16.0  | 2026-12-23 | Recall, a cold audit from Meko alone, and a real gate for agents                      |
| 0.15.0  | 2026-12-23 | Maths and physics: dated, cited answers with ruling history                           |
| 0.14.0  | 2026-12-15 | ContextCon: the record, rulings and traces on Meko                                    |
| 0.13.0  | 2026-12-11 | Plan check: a plan checked against the record before work                             |
| 0.12.0  | 2026-12-09 | Conflicts: findings grouped by disagreement                                           |
| 0.11.0  | 2026-12-09 | Large records: 11–68× faster analysis                                                 |
| 0.10.0  | 2026-12-09 | Close the loop: rulings, evidence-bound approval, re-hearing                          |
| 0.9.0   | 2026-12-05 | Landing → sign-in → dashboard; Check it yourself; hosted demo                         |
| 0.8.0   | 2026-12-05 | People web, Contrast lens, command palette                                            |
| 0.7.0   | 2026-12-05 | Live layer, design-system look, short copy, icons                                     |
| 0.6.0   | 2026-12-04 | Context Relay: sealed Context Passports                                               |
| 0.5.0   | 2026-12-03 | Proofs, the operating loop, hardening                                                 |
| 0.4.0   | 2026-12-03 | Decision Labs                                                                         |
| 0.3.0   | 2026-12-03 | Five detectors, landing page and film, cross-source evidence                          |
| 0.2.0   | 2026-10-31 | Human approval loop, read-back verification, browser sandbox                          |
| 0.1.0   | 2026-10-28 | Engine, adapters, audit ledger, benchmark                                             |

To cut a release: bump the version (`npm version minor --no-git-tag-version`), add its section at the
top of `CHANGELOG.md`, commit, then tag and push the tag (`git tag -a vX.Y.Z -m vX.Y.Z`). The
[release workflow](.github/workflows/release.yml) checks that the tag, `package.json`, the lockfile and
the changelog agree, runs the checks, and publishes the release with the built site attached.
`npm run release:notes -- vX.Y.Z` prints the notes locally.

## License

MIT — see [LICENSE](LICENSE).
