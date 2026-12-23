# ContextCourt on Meko: demo video script (4:30)

ContextCon 2026–27, theme 07 **Show Your Work**. Target length 4:30, hard limit under 5:00.
The test the video has to pass: a judge picks one decision and explains it from its trace in
under two minutes. Shot 6 does exactly that, on camera, in 1:30.

Every number spoken below comes from `docs/contextcon/AUDIT_REPORT.md` (Northwind record, `npm run meko`)
or `docs/contextcon/SCIENCE_REPORT.md` / `science-run.json` (`npm run meko:science`). Both were made on the
**in-memory Meko stand-in**. If you re-record after a live run against a Meko datapack, read the new
report and replace the numbers; do not mix the two.

## Judging map at a glance

| Criterion | Weight | Where the video earns it |
| --- | --- | --- |
| Use of Meko | 30% | Shots 3, 4, 6, 7: one datapack holds the record, every ruling and every trace. `memory_add`, `context_search`, `conversation_add_message`, `memory_promote`, `artifact_put`, `artifact_get` on screen, by name |
| Impact | 25% | Shots 1, 5, 9: agents stopped before they build on a broken plan; a second agent's repeat caught from the first agent's ruling |
| Technical | 20% | Shots 4, 7, 9: deterministic engine, 14 / 14 replayed to the same receipt, 85.7% fewer tokens with the same verdict 14 / 14 |
| Innovation | 15% | Shot 8: a ruling carries its own dated history (the Planck constant through seven eras) |
| Presentation | 10% | One story, one plan followed end to end, a plain-words "why" panel, under 5:00 |

## Before you record

- Terminal at 120 columns, font 18 pt or larger, dark theme. Run each command once off camera so `node_modules` is warm.
- Meko Court UI open in a browser at 1920×1080, zoom 125%, on the plan table. Keep the "why" panel closed until shot 6.
- `docs/contextcon/AUDIT_REPORT.md` open in a second tab, scrolled to `### plan_13`, as a backup if the UI misbehaves.
- Record voice separately; aim for about 150 words a minute. The narration below is about 640 words.

## Shot list

### 1. The problem (0:00–0:20)

**On screen:** Title card "ContextCourt on Meko: show your work". Cut to a terminal where three agent names
appear one by one: `claude-code`, `cursor`, `codex`, each with a one-line plan. The plan
"The approval threshold for refund is $25,000." is highlighted.

**Narration:**
"Three coding agents work on the same codebase. Each one writes a plan before it writes code. None of
them has read what the team decided last quarter. This one says the refund threshold is twenty-five
thousand dollars. The team decided five thousand. Who notices, and how would you ever explain it later?"

### 2. The answer in one line (0:20–0:40)

**On screen:** Slide: "Agents ask the court before they build. Meko keeps the record, every ruling and every trace."
Four chips appear: STOP, REVIEW, CLEAR, UNCHECKED.

**Narration:**
"ContextCourt is a court for agent plans. Before an agent builds, it asks: does this plan break something we
decided? The answer is STOP, REVIEW, CLEAR or UNCHECKED, and UNCHECKED is never a pass. The team's record,
every ruling and every decision trace live in one shared Meko datapack."

### 3. Four agents, one datapack (0:40–1:00)

**On screen:** Architecture slide (deck slide 4). Highlight each agent box as it is named, with its Meko calls beside it.

**Narration:**
"The clerk puts each decision on record with `memory_add`. The coding agents submit plans as conversation
turns. The judge asks Meko for just the relevant slice with `context_search`, then a deterministic engine
decides. The auditor remembers each STOP or REVIEW as a ruling, promotes a STOP to the datapack's shared
memory, and stores the receipt as an artifact. Meko chooses what the judge reads. The engine decides what it means."

### 4. `npm run meko` (1:00–1:30)

**On screen:** Terminal. Type `npm run meko`. Let the output scroll:

```text
Datapack contextcourt-decisions (made by this run): 31 decisions put on record.
plan_01  claude-code STOP      read   46 of 471 tokens  2 decision(s)
plan_02  cursor      STOP      read   95 of 468 tokens  6 decision(s)
...
plan_13  codex       STOP      read   46 of 471 tokens  2 decision(s)  repeat of pc_79dda1f36acdeaf3 (plan_01)
plan_14  claude-code STOP      read   96 of 465 tokens  8 decision(s)  repeat of pc_0bb13a1d15054a3b (plan_03)

85.7% fewer tokens; 14/14 same verdict as the whole record; 0 contradictions cleared; 9 rulings remembered (7 collective); 2 repeats recognized; 14/14 replayed.
```

Freeze on the last line and underline "85.7%", "14/14 same verdict", "0 contradictions cleared", "14/14 replayed".

**Narration:**
"One command, no account needed: it runs on an in-memory stand-in that answers with Meko's documented reply
shapes. Thirty-one decisions go on record, fourteen plans from three agents are judged. The judge read 940
tokens instead of 6,581, and got the same verdict as reading the whole record in fourteen of fourteen.
No labelled contradiction got through as CLEAR."

### 5. The Meko Court view (1:30–1:50)

**On screen:** Browser, Meko Court UI. The plan table: plan, agent, verdict chip, decisions read, tokens.
Slowly scroll: nine red STOP chips, two amber REVIEW, two green CLEAR, one grey UNCHECKED. Hover plan_13 and
show its "repeat" marker.

**Narration:**
"Here is the same run in the Meko Court view. Nine plans stopped, two held for a person, two cleared, one
that nothing on record speaks to. And look at plan thirteen: codex submitted a plan claude-code was
already stopped on. Let's find out why the agent was stopped, from the trace alone."

### 6. "Why did the agent do that?" in 1:30 (1:50–3:20)

**On screen:** Click plan_13. The "why" panel slides in. Advance one row at a time as each line is read.
A small stopwatch in the corner counts from 0:00 to 1:30.

| Panel row | What it shows |
| --- | --- |
| Plan | `codex`: "This merchant payout does not require additional approval." |
| Why, in plain words | "Stop: this plan contradicts 1 recorded decision. Both sides are quoted below." |
| What the judge read | `context_search` returned DEC-101, DEC-122 and 3 earlier rulings |
| The conflict | Plan: "does not require additional approval" vs DEC-101: "merchant payout must be additionally approved by the controller." Reason: opposing explicit claims from distinct sources |
| Repeat | Same ruling as `pc_79dda1f36acdeaf3`, made for plan_01 from `claude-code`, found in the datapack's shared knowledge |
| Cost | Read 46 tokens instead of 471. Whole-record verdict: STOP (same) |
| Receipt | `pc_79dda1f36acdeaf3` · replay: same receipt |
| Meko trace | judge conversation `d739bff19e4e497d9d8c569658b1fd10`, auditor conversation `cfe0df986b454d5691e8ff91b4676f28` |

**Narration:**
"Start at the top. What was asked: codex says this merchant payout needs no extra approval.
What did the judge look up? It searched Meko and got two decisions, DEC-101 and DEC-122, plus three earlier rulings.
What does the record say? DEC-101: a merchant payout must be additionally approved by the controller. The plan says
the opposite, and both sides are quoted word for word. That is the whole reason. No score, no model opinion.
Why does it say 'repeat'? Because claude-code submitted the same plan as plan one. The auditor remembered that ruling
and promoted it to the datapack's shared memory, so when a different agent tried the same thing, the court found
it straight away. How much did it read? Forty-six tokens instead of four hundred seventy-one, and it gets the same
answer as reading everything. And if you don't trust any of this, here is the receipt, and here are the Meko
conversation ids, so you can open the trace in Meko yourself. That is one decision, explained, in about ninety seconds."

### 7. Replay proof (3:20–3:40)

**On screen:** In the panel, click "Replay". Show the receipt being recomputed and the result
`pc_79dda1f36acdeaf3 = pc_79dda1f36acdeaf3 ✓ same receipt`. Then cut to the report's summary row
"Decisions replayed from their trace to the same receipt: 14 / 14".

**Narration:**
"Replay takes the plan and the exact decisions the trace recorded and runs the check again. Same inputs,
same receipt. All fourteen decisions replay to the same receipt. Edit a decision after the ruling and its
receipt no longer matches, so tampering shows."

### 8. Answers that changed over time: `npm run meko:science` (3:40–4:10)

**On screen:** Terminal, `npm run meko:science`: "Record: 28 dated decisions. Answers: 14." Cut to the
Meko Court history timeline for "The value of the Planck constant is 6.626070040e-34 J s." Seven dated
bands from 1987 to now; one green CLEAR band 2015-06-25 to 2019-05-20 (CODATA 2014), red STOP everywhere
else; the current band cites "26th CGPM (2018), Resolution 1, in force 2019-05-20".

**Narration:**
"Some answers are right, then wrong. A second datapack holds dated, cited maths and physics. An agent says the
Planck constant is 6.626070040 times ten to the minus thirty-four. Today that's a STOP, but the timeline
shows it was exactly right from 2015 to 2019, as the CODATA 2014 value, until the 2019 SI redefinition made the
constant exact. Every ruling carries its history and the citation that decided each era. Fourteen of fourteen
answers replay to the same receipt."

### 9. Close (4:10–4:30)

**On screen:** Numbers slide (deck slide 7), then the end card with the repo URL
`https://github.com/vsrupeshkumar/context-con` and the commands `npm ci && npm run meko`.

**Narration:**
"Meko decides what the judge reads. The engine decides what it means. And anyone can explain any decision from
its trace in under two minutes. Clone it, run `npm run meko`, and check our work."

## Cut-down options if you run long

- Drop the hover in shot 5 (saves 5 s).
- In shot 8, skip the terminal and go straight to the timeline (saves 8 s).
- Never cut shot 6 or shot 7: they are the theme.

## Facts check before publishing

| Spoken claim | Source |
| --- | --- |
| 31 decisions, 14 plans, 6 agents | AUDIT_REPORT.md, header |
| STOP 9 · REVIEW 2 · CLEAR 2 · UNCHECKED 1 | AUDIT_REPORT.md, Summary |
| 940 vs 6,581 tokens, 85.7% reduction | AUDIT_REPORT.md, Summary |
| Same verdict 14 / 14; 0 contradictions cleared | AUDIT_REPORT.md, Summary |
| 9 rulings remembered, 7 promoted; 2 repeats | AUDIT_REPORT.md, Summary |
| 14 / 14 replayed to the same receipt | AUDIT_REPORT.md, Summary |
| plan_13 trace, receipt, conversation ids | AUDIT_REPORT.md, `### plan_13` |
| 28 dated decisions, 14 answers, 14 / 14 replay | science-run.json `run.decisionsOnRecord`, `replays` |
| Planck eras and citations | SCIENCE_REPORT.md, first answer |
