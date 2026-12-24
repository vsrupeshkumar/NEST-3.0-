# ContextCourt: demo video script (4:35)

ContextCon 2026–27, theme 07 **Show Your Work**. Hard limit: under 5:00. **Nothing has been recorded yet.** The test the video has
to pass: by 1:40, a viewer can say why the plan was stopped.

## Before you record

1. Start Meko, set `MEKO_MCP_URL` and `MEKO_TOKEN`, and run `npm run meko:check`, then `npm run demo:judge`. The page then says
   it was recorded on Meko. Without this it says "stand-in server (not Meko)": **leave that line in the shot.**
2. `npm run preview`, and open http://localhost:4173/#/app/incident at 1920×1080, zoom 125%.
3. Terminal at 120 columns, 18 pt or larger. Make sure the token is not on screen.
4. For shot 3, try it in Claude Code first: `npm run trial:agent -- --prepare DIR`. If you have not done that, show the command
   line instead and say so.

## Shots

| Time | On screen | Say |
| --- | --- | --- |
| 0:00–0:15 | The headline and the line from $2,500 to $5,000 | "The agent followed the rule it had. That rule changed yesterday. This three thousand dollar refund would have gone out without a second approval." |
| 0:15–0:40 | **Yesterday / Today** | "Yesterday this plan was right, and here is the ruling. Then the limit was lowered. Before anything was written, a preview listed every ruling the change would touch." |
| 0:40–1:10 | Claude Code, or the terminal, submits the $5,000 plan. It is denied. | "A different agent, a new process, no copy of the rules. It asks the court, the court asks Meko, and the plan is stopped before any code is written." |
| 1:10–1:40 | **Show the evidence** | "Why? The plan says five thousand. The rule says two thousand five hundred. From there on they disagree. No model decided this." |
| 1:40–2:10 | **View recorded test** | "Now the plan is fixed. Is the code? The old code fails four of seven amounts. This one passes review and still misses exactly two thousand five hundred. This one passes. The court checks plans; only a test checks code." |
| 2:10–2:40 | **Why didn't the other plan change?** | "One plan flipped. This one did not, because nobody touched its rule. And this one still passes, for a different reason. Most tools would never tell you that." |
| 2:40–3:10 | Terminal: start a check and kill it, `contextcourt -- resume --now`, `contextcourt why last` | "Agents crash. We killed a check after every call it makes, and a new process finished each one, with the ruling filed once." |
| 3:10–3:45 | EVALUATION.md | "On loosely worded plans it used to stop 5 of 40 conflicts. Now it stops 22. That set was in view, so here is the fairer number: 5 of 10 on new text, with one wrong stop, since fixed. A rules file that is always current rules just as well on new plans. What it cannot do is tell you which old work is now wrong." |
| 3:45–4:10 | `#/app/study` | "Can you explain a ruling in two minutes? Try one. Nobody has taken this test yet, so there is no result to show." |
| 4:10–4:35 | Back to the incident page, then the repository link | "You can see the rule the agent used, the work that changed, and the test that checked the fix. No account needed: clone it, and open the incident." |

## Facts check before publishing

| Spoken claim | Source |
| --- | --- |
| Four of seven, one of seven, all seven | `incident.json`, shown under View recorded test |
| Killed after every call, filed once | `npm run demo:judge` |
| 5 to 22 of 40; 5 of 10; one wrong stop | [EVALUATION.md](../EVALUATION.md) |
| The current rules file does as well | EVALUATION.md, What shared context is worth |
