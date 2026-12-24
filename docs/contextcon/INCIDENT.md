# The refund incident

One plan, one rule change, and everything that change touched. Open it at `#/app/incident`; no sign-in.

The recorded run used a **stand-in server, not Meko**. The stand-in speaks Meko's HTTP protocol and refuses what Meko
refuses, but its search is keyword overlap and nothing it holds outlives it. To run it on a real Meko:

```bash
MEKO_MCP_URL=... MEKO_TOKEN=... npm run demo:judge
```

That makes new datapacks named `contextcon-incident-…`, one for the story and about twenty small ones for the recovery test,
and rewrites `incident.json`. The page then says it was recorded on Meko.

## What happens

1. The rule asks for a second approval from $5,000. Eleven plans are checked, each by its own process.
2. The rule changes to $2,500. Three more changes follow: a rewording, a raised limit and a rule nobody had written before.
   Each is previewed first; the run checks that the preview wrote nothing and matched what then happened.
3. Another agent, in a process that has never seen the record, submits the $5,000 plan. It is stopped.
4. A reviewer process, knowing only the server's address, reads every ruling back and tries it again.
5. The code is tested apart from the plan, in its own process, against amounts written down by hand from the policy.
6. A check is killed (`SIGKILL`) after each call it makes, and finished by another process.

## Three outcomes, not one

| Plan | Before | After | Why |
| --- | --- | --- | --- |
| Approval from $5,000 | CLEAR | STOP | The rule it rested on was replaced |
| The ledger is owned by @mei | CLEAR | CLEAR | Nothing it rests on changed |
| Records are kept for 7 years | CLEAR | CLEAR | Same ruling, but it now rests on different words |

A gate that lists only changed verdicts would miss the third.

## What it does not show

- **No coding agent took part.** The names on the plans are labels on processes this script started.
- **Two checks of one plan at the same moment agree, but leave two copies of the ruling in memory.** Meko's `memory_add` has
  no way to say "only once", and neither process can see the other's in time. Checks that die and are resumed leave one.
- **The code test covers one function.** It says nothing about other code.
- **One expectation was corrected after the first run.** Work under an expired exception was written down as STOP; the gate
  gives it to a person (REVIEW), as it did before this incident existed. The fixture says so under `revised`.
- **One gap was found by the run and fixed.** "Raise the batch limit to 200" came back UNCHECKED once the limit was 200, and is
  now CLEAR.
