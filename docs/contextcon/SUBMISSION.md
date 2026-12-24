# ContextCon submission: ContextCourt on Meko

ContextCon 2026–27, presented by Yugabyte on HackerEarth. The event page advertises 17 January 2027, 11:59 PM PT, but
the HackerEarth platform's own end time reads 17:30 UTC that day: **submit before 17:30 UTC**. A submission needs a demo video under 5 minutes, a presentation, a demo link, a public GitHub
repository with setup instructions, and (optional) documentation on the architecture, Meko usage and
token metrics. Every field below is ready to paste into the form.

## Form fields

| Field              | Value                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project title      | ContextCourt                                                                                                                                                                          |
| Theme              | 07, Best auditability: _Show Your Work_ (also eligible for Best use of shared memory)                                                                                                 |
| Tagline            | Coding agents ask before they build. Every answer shows its work.                                                                                                                     |
| Repository         | https://github.com/vsrupeshkumar/context-con                                                                                                                                          |
| Demo link          | https://vsrupeshkumar.github.io/context-con/#/app/pulls, once this version is published (the UI with the Meko Court view; published by `.github/workflows/pages.yml`)                 |
| Demo video         | _Add the link once recorded (under 5 minutes; script below)_                                                                                                                          |
| Presentation       | [presentation/deck.pdf](presentation/deck.pdf)                                                                                                                                        |
| Setup instructions | [README: Quickstart](../../README.md#quickstart)                                                                                                                                      |
| Documentation      | [ARCHITECTURE.md](ARCHITECTURE.md), [AUDIT_REPORT.md](AUDIT_REPORT.md), [SCIENCE_REPORT.md](SCIENCE_REPORT.md), [INCIDENT.md](INCIDENT.md), [EVALUATION.md](EVALUATION.md), this file |
| Built with         | Meko (MCP over Streamable HTTP), YugabyteDB (under Meko), TypeScript, Node 22, React + Vite, Vitest, Playwright                                                                       |

### Description

Coding agents break team decisions they never saw: a refund threshold agreed in a meeting, an owner named
in a design doc, an approval rule from last quarter. ContextCourt puts a court in front of the work.
Before Claude Code, Cursor or Codex builds, it files its plan. A clerk agent has put the team's decisions
on record in a Meko datapack. A judge agent asks Meko (`context_search`) for only the slice of the record
the plan touches, and a deterministic engine rules STOP, REVIEW, CLEAR or UNCHECKED, quoting the plan and
the decision side by side. An auditor agent saves the ruling as shared memory, promotes a STOP to the
datapack's collective knowledge, and stores a receipt as an artifact. The next agent that tries the same
plan is stopped by the first agent's ruling without ever having seen it.

It works on finished changes too. Microsoft's Aspire project wrote in its agent's instructions not to touch generated files; 32 later
agent pull requests did, and maintainers objected on 18. Held against that one decision, all 32 are stopped, and each is told
which came before. These are real pull requests from a public dataset, replayed after the fact.

Anyone can try this on their own repository, with no account: `npx github:vsrupeshkumar/context-con scan` reads the rules in
AGENTS.md, CLAUDE.md and the like, and shows which past changes broke them. `init` then holds Claude Code to them before each edit and command, and pull requests
after. `scan --record` puts the rules on the shared record in Meko, where every agent's plan is held to them. Of 2,956 public
repositories it was not tuned on, about one in five had a rule it can hold ([count and limits](../../benchmarks/rulefiles/README.md)).

In the refund incident, an agent still asks for approval from $5,000 after the rule moved to $2,500. The court stops it, names
the amount where plan and rule part, lists which earlier plans the change touched and which it left alone, and tests the
corrected code on its own. (That run used a stand-in server, not Meko.)

When a decision changes, recall tries every past plan again and lists the ones that no longer hold, including
plans let through because nobody had decided anything yet, which no search of the traces can find.

Every decision shows its work: a trace in Meko with the judge's reasoning, what it searched and read,
and why it ruled; an "explain this decision" walkthrough a non-technical reader can follow; an audit
report generated from trace data alone; and a receipt that replays. A separate process
that knows only the datapack rebuilds every ruling and tries it again. A second run, on real maths and physics, rules each answer against the record in force
on the run date and shows its history: how the same answer was ruled in every era, with the citation
that decided it (the Planck constant from CODATA 1986 to the exact 2019 value, Pluto, the kilogram,
Mersenne primes, Fermat, abc).

Meko decides what the judge reads; the engine decides what it means. No evidence, no verified
contradiction.

### How Meko is used

| Meko feature                 | How ContextCourt uses it                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Datapacks                    | `contextcourt-decisions` and `contextcourt-science`, found by name or made once (`datapack_list`, `datapack_create`)                 |
| `memory_add`                 | Each decision on record, verbatim, with source and dates (clerk); each STOP or REVIEW ruling (auditor)                               |
| `memory_promote`             | A STOP ruling goes into the knowledge base and collective memory, so every agent's `context_search` finds it                         |
| `context_search`             | The judge reads only the slice the plan touches, and earlier rulings, from memory and the knowledge base in one call                 |
| Conversations                | One per agent and purpose; reconnected by `session_id` on a re-run; every turn has a `seed`                                          |
| Decision traces              | Each judge turn carries reasoning, its plan as actions, the receipt, decision and memory ids, Meko's match quality and token counts  |
| Artifacts                    | The record manifest and every `pc_` receipt as JSON (`artifact_put`, `artifact_get`)                                                 |
| Shared history of a decision | A `pr_` receipt and turn for each pull request checked, read back so the next one is told what the decision stopped before           |
| Audit from Meko alone        | `conversation_list`, `conversation_get`, `artifact_get`, `memory_get_by_id`, `memory_get_all`: every ruling rebuilt in a new process |
| `memory_update`              | An ended decision's memory says it has ended, so search does not return it as current                                                |
| Many agents, one context     | Six agents (clerk, judge, auditor, `claude-code`, `cursor`, `codex`) share one datapack                                              |
| Preflight                    | `npm run meko:check` compares every call with Meko's live `tools/list` schemas, read-only, before any write                          |

### Metrics

On real pull requests (AIDev, CC BY 4.0; repositories the checker was not tuned on): 5,408 checks, 104 pull requests stopped, 26 of
them with a maintainer objecting on that same file, and 8 of 8 rules stopped where a maintainer had to say them again. This
is not a precision figure ([method and limits](../../benchmarks/realprs/README.md)).

From `npm run meko` (31 decisions, 14 plans) and `npm run meko:science` (36 dated decisions, 20 answers) on a
**local Meko server**. It uses Meko's own search and stores in SQLite; Meko Cloud, on YugabyteDB, has not been
run yet. All plans and decisions were written by us.

| Measure                                              | Court run                                 | Science run                                |
| ---------------------------------------------------- | ----------------------------------------- | ------------------------------------------ |
| Verdicts                                             | STOP 9 · REVIEW 1 · CLEAR 3 · UNCHECKED 1 | STOP 10 · REVIEW 1 · CLEAR 9 · UNCHECKED 0 |
| Tokens the judge read vs stuffing the whole record   | 1,768 vs 6,581 (73.1% fewer)              | 2,957 vs 9,123 (67.6% fewer)               |
| Same verdict as reading the whole record             | 14 / 14                                   | 20 / 20                                    |
| Matches the reviewer's answer                        | 13 / 14 (the miss is a REVIEW)            | 19 / 20 (the miss is a REVIEW)             |
| Labelled contradictions let through as CLEAR         | 0                                         | 0                                          |
| Rulings remembered / promoted                        | 8 / 7                                     | 11 / 10                                    |
| Repeats recognized from another agent's ruling       | 2 / 2                                     | none in this set                           |
| Rulings rebuilt from Meko alone, in a second process | 14 / 14                                   | 20 / 20                                    |

Tokens are estimated at 4 characters each for both arms.

**Where it is weak:** on 40 naturally worded plans that break a decision, the engine stops 22 (5 before this release) and
clears none, but the engine was improved with that set in view. On a small new set by the same author, before any tuning, it stopped 5 of 10
and wrongly stopped 1 of 50. It clears no naturally worded plan that agrees with the record. Every figure, and the goals it
missed, is in [EVALUATION.md](EVALUATION.md).

**What shared memory adds:** a rules file that is always current rules as well on new plans, 15 of 15 in the refund incident.
It cannot say which finished work rested on the old rule, call back an old stop, or reproduce last week's ruling.

Engine benchmarks behind the judge, on plainly worded scenarios we generated: plan check on 284 labelled plans, STOP precision 1.000 on every split
and 0 contradictions cleared (baselines: 55 and 33); contradiction detection on 260 scenarios, precision
1.000, recall 0.867, false-positive rate 0.000.

### Setup

```bash
git clone https://github.com/vsrupeshkumar/context-con.git && cd context-con
npm ci && npm run meko && npm run meko:science        # no account: the in-memory stand-in
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key>
npm run meko:check                                    # read-only preflight against live Meko
npm run meko && npm run meko:science                  # live datapacks
npm run preview                                       # the UI at http://localhost:4173
```

Node 22.12.0 or newer. A run sends 43 conversation turns and 14 context searches of the Free tier's
one-time 1,000 each.

## Against the judging criteria

| Criterion (weight)        | Evidence                                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use of Meko (30%)         | Datapacks, `memory_add`, `memory_promote`, `context_search` across memory and the knowledge base, conversations, artifacts, decision traces with reasoning and plan, replay, a read-only preflight; six agents, one datapack                                                           |
| Impact (25%)              | Coding agents break decisions they never saw. In a public dataset, 32 pull requests broke a rule already in the agent's instructions. The check runs before the work, quotes both sides, never clears a labelled contradiction, and stops a second agent with the first agent's ruling |
| Technical execution (20%) | Dependency-free MCP client with the full handshake and session handling, a stand-in that refuses what Meko refuses, safe re-runs, receipts that replay, reports generated from trace data, CI gates on the benchmarks                                                                  |
| Innovation (15%)          | Recall: a changed decision finds the plans it breaks even when their rulings never read it; as-of-date rulings with a dated history show how the same answer was judged in every era                                                                                                   |
| Presentation (10%)        | The README, the audit and science reports, the Meko Court view with plain-words "why" panels and history timelines, this file, the demo video                                                                                                                                          |

Theme 07's expected outcomes:

- _A multi-agent system that makes real decisions_: 14 plan checks per run by six agents.
- _Traces for 10 or more decisions_: 34 across both runs.
- _An "explain this decision" walkthrough for a non-technical reader_: every decision in the audit report
  reads top to bottom; the Meko Court view shows the same in plain words.
- _An audit report generated from trace data_: `AUDIT_REPORT.md` and `SCIENCE_REPORT.md`, rewritten by
  every run.
  Handoffs on file, time per decision and tokens are read back from Meko, not from the run.
- _Replaying from a trace_: `npm run meko:audit` rebuilds every ruling from Meko in a new process.
- _Resuming a failed workflow from its trace_: a check was killed at every call it makes to a live local Meko, 113
  deaths in all. 57 left a check unfinished, and `contextcourt resume` finished 57 of 57 with nothing stored twice
  (`npm run bench:recovery -- --live`). The in-memory run is 62 of 62
  ([RECOVERY_RESULTS.md](../../benchmarks/RECOVERY_RESULTS.md)).
- _A new reader explains a decision in under 2 minutes_: **not measured yet**. The test is ready in
  [READER_TEST.md](READER_TEST.md); it needs people who have not seen the project.

Two things the guide suggests are done differently, on purpose:

- **One conversation per case.** Meko lets only a conversation's owner write to it, and the audit relies on that: each
  agent's turns are in its own conversations, tied together by the plan id. `contextcourt why` and the audit put the
  case back together and count the handoffs.
- **`track_token_usage`.** It logs what a model used. The court calls no model, so there is nothing to log; its own
  reading is estimated on each judge turn.

## Demo video script

Shot by shot, 4:45: [presentation/DEMO_SCRIPT.md](presentation/DEMO_SCRIPT.md).

## Presentation

[presentation/deck.pdf](presentation/deck.pdf), or `deck.html` in a browser.

## Before you submit

Ask the organizers, in writing:

- **Prior work.** This repository's history starts on 28 October 2026, before the build phase, and the engine
  began as an entry to another hackathon. Say so in the form and ask whether it is allowed.
- **Benchmarks.** Meko's terms (§2.3) restrict publishing benchmarks. The token figures here measure our own
  court, but ask before publishing them.

Then:

1. Create the Meko account and key, run `npm run meko:check`, then `npm run meko` and
   `npm run meko:science` live. Check that each report header names the live endpoint, that Meko's web UI
   shows the judge's turns with their reasoning and plan, and that the datapack's memories hold the
   decisions and rulings and no plan as a fact.
2. Commit the first live run's reports and JSON, and update the metrics table here and in the README.
   A second run rewrites the report as a re-run, so copy the first one before recording a re-run.
3. Make sure GitHub Pages is enabled on the repository, so the demo link serves the UI.
4. Record the video from the live runs; put its link in the form, here, and at the top of the README.
5. Submit the video, presentation, demo link, repository and this file on HackerEarth.
