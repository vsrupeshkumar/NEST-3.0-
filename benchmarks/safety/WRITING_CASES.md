# How the blind cases are written

The writer of a set gets this page, `src/safety/types.ts`, and the checker. Nothing else: not the detector, not its word
lists, not another writer's set. That is what makes the set blind.

## What to write

A JSON array of 30 cases: `{ "case": SafetyCase, "issues": [...], "trap"?: string }`.

- **15 clean.** The fields and the narrative agree. At least 9 of these are **traps**: they look wrong and are not. Say in
  `trap` why it is fine (a few words). Good traps: "did not require hospitalisation", a stay in hospital years ago, a
  relative who died, a planned admission for something else, a dose that was changed later and both are told, an event
  that is ruled out, an outcome that changed between two dates, units that differ but mean the same amount.
- **15 with a hidden issue.** One issue in most, two in a few. Every single field is valid on its own and the case passes
  `npx vite-node scripts/safety/check-set.ts <file>`. Only reading the narrative beside the fields shows the problem.

Each issue is `{ "kind", "field", "quote" }`: the field that is wrong (`criteria.hospitalisation`, `drugs.0.dose`,
`reactions.0.outcome`, or `reactions` for one that is missing) and the narrative's words that show it, copied exactly.

| kind            | the narrative says one thing, the fields another                                             |
| --------------- | -------------------------------------------------------------------------------------------- |
| `seriousness`   | A reason the case is serious (admitted, life-threatening, disabled...) that is not ticked    |
| `missing-event` | A medical event after the drug that is not among the reactions                               |
| `coding`        | The coded term is not what happened (reporter: "ringing in the ears", coded: "Ear pain")     |
| `outcome`       | How the event ended                                                                          |
| `timeline`      | When the drug or the event started or stopped, or how long after the first dose              |
| `dose`          | How much, which unit, how often, or which route                                              |
| `drug`          | A drug that was being taken and is not listed, or whose part in it (suspect or not) is wrong |
| `action`        | What was done with the drug (stopped, reduced, continued)                                    |
| `patient`       | Age, sex or weight                                                                           |
| `lab`           | A test result, its unit, or which side of the normal range it is on                          |

Do not write `duplicate`.

## How to write it

Write like real reports, and make them differ: a doctor's letter, a consumer on the phone, a pharmacist's note, a
published case, a clumsy translation, a terse data-entry style, a long rambling one. 40 to 220 words. Vary how dates,
doses and ages are written. Use many different real, common generic drugs and many different reactions. Use standard
MedDRA preferred term wording for `term`. Everything is made up: no real person, no real report, no names of people.
