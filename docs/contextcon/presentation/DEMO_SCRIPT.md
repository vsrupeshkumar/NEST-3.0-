# ContextCourt on Meko: demo video script (4:45)

ContextCon 2026–27, theme 07 **Show Your Work**. Hard limit: under 5:00. The test the video has to pass: a
viewer can explain one decision from its trace in under two minutes. Shot 3 does that on camera.

The numbers come from `docs/contextcon/AUDIT_REPORT.md`, made on a **local Meko server**. If you record on Meko
Cloud, run `npm run meko` there first and read out that report's numbers instead. Do not mix the two.

## Before you record

1. Start Meko, set `MEKO_MCP_URL`, `MEKO_TOKEN` and a fresh `MEKO_DATAPACK`, then run `npm run meko:check` and
   `npm run meko`.
2. `npm run preview`, and open http://localhost:4173/#/app/meko at 1920×1080, zoom 125%.
3. Terminal at 120 columns, 18 pt or larger. Make sure the token is not on screen.
4. Connect the MCP server or the hook to your coding agent ([GATE.md](../../GATE.md)) and try shot 2 once.

## Shots

| Time | On screen | Say |
| --- | --- | --- |
| 0:00–0:25 | A coding agent's plan: "The approval threshold for refund is $25,000." Beside it, DEC-102: "$5,000." | "This agent's plan is about to break something the team already decided. It never saw the decision. Usually a person finds out in review, or in production." |
| 0:25–1:05 | Your coding agent submits that plan. The hook denies it, with both sides quoted. | "ContextCourt checks the plan before any code is written. The team's decisions live in a Meko datapack. The judge asks Meko for the part that matters, and a deterministic engine rules. No model decides." |
| 1:05–2:25 | The Meko Court page. Open plan_13: the plan, what Meko returned, the conflict, the repeat, the receipt. Click **Replay it now**. | "Why was this one stopped? Codex said this payout needs no extra approval. The judge searched Meko and read eight decisions. DEC-101 says the controller must approve it. That is the whole reason. It is marked a repeat because Claude Code was stopped on the same plan, and that ruling is shared memory. Replay it, and the receipt matches." |
| 2:25–2:55 | Terminal: `npm run meko:audit` | "Do not take the page's word for it. This is a new process that knows only the datapack. It rebuilds every ruling from Meko and tries it again. Fourteen of fourteen." |
| 2:55–3:20 | Terminal: start a check and kill it. `contextcourt audit` lists it as unfinished. `contextcourt -- resume --now` finishes it, then `contextcourt why last`. | "Agents crash. This check died halfway. Everything needed is in the trace, so another process finishes it from the last step that was done. And here is the answer to why, in plain words." |
| 3:20–4:05 | The page: **Change a decision**, **Add one**, **See what flips**: plan_12 goes from Not checked to Stop. | "Now the team decides something new. Which past plans does it break? Searching the traces finds none, because nobody can read a decision that does not exist yet. Recall tries every plan again and finds this one." |
| 4:05–4:25 | The Planck constant timeline in the science run | "Answers can be right, then wrong. This one was clear from 2015 to 2019, and is stopped today, with the citation." |
| 4:25–4:45 | The numbers slide, then the repository link | "The judge read 73 percent less than the whole record and ruled the same. It is weak on loosely worded plans: it says not checked, and never waves one through. Run it, and check our work." |

Never cut shots 3, 5 and 6.

## Facts check before publishing

| Spoken claim | Source |
| --- | --- |
| Eight decisions read for plan_13; a repeat of plan_01 | AUDIT_REPORT.md, `### plan_13` |
| 73 percent less, same verdict 14 / 14 | AUDIT_REPORT.md, Summary |
| 14 of 14 rebuilt | The terminal output of `npm run meko:audit` |
| A dead check is finished from the trace | The terminal; `npm run bench:recovery -- --live` for every way to die |
| plan_12 flips | The page, live |
| Clear from 2015 to 2019 | SCIENCE_REPORT.md, first answer |
| Weak on loose wording, none waved through | `npm run bench:natural`: 5 of 40 stopped, 0 cleared |
