# Hidden errors in safety cases: what was measured

`npm run verify:safety` works out every figure here again from the files in this folder and fails if one differs from [results.json](results.json).

## The whole swarm, on made-up cases

Real case narratives are private, so AI writers wrote these, following [one guide](WRITING_CASES.md). Every case passes the standard field checks.
Half hide an error. Most of the correct ones contain a trap, such as a death in the family.

| Set                            | Cases | Used for                                       |
| ------------------------------ | ----- | ---------------------------------------------- |
| `blind/tuning-*`, `training-*` | 260   | Writing the rules and training the judge       |
| `blind/heldout-c`, `heldout-d` | 60    | One measurement, after everything was finished |

The held-out files were locked by hash ([frozen.json](frozen.json)) before the swarm was run on them.

| On the 60 held-out cases        | Errors caught (of 30) | Correct cases raised (of 30) | Findings that were right |
| ------------------------------- | --------------------- | ---------------------------- | ------------------------ |
| Standard field checks           | 0                     | 0                            |                          |
| Specialists alone               | 21                    | 22                           | 35%                      |
| With the challenger             | 20                    | 12                           | 54%                      |
| **Whole swarm, with the judge** | **19**                | **9**                        | **59%**                  |

The 95% interval for errors caught is 46% to 78%, and for false alarms 17% to 48%.

**The rules look much better on cases they were written against.** On two new sets of 40 the first run caught 19 of 40 and raised 18 correct cases.
After the general faults were fixed, the finished swarm gives 27 of 40 and 4 on the same sets. That second figure is not evidence, and neither is any other from the tuning
or training sets. Only the held-out figures are.

## The peer model, on real FDA reports

It learned from 385,288 reports of 2025 Q4 (FDA FAERS, public domain) and was tested on 30,000 reports of 2026 Q2 whose case numbers were not in
the first file. These reports have coded fields and no narrative, so errors were planted in them.

| Planted error                                    | Caught | Raised when left alone |
| ------------------------------------------------ | ------ | ---------------------- |
| Serious report marked as not serious             | 58.3%  | 1.3%                   |
| Dose ten times too large                         | 58.2%  | 0.7%                   |
| Dose a thousand times too large                  | 90.2%  | 0.7%                   |
| Sex switched, where the event belongs to one sex | 99.1%  | 0.9%                   |

Telling serious from not serious by drug, event and age: AUC 0.951, Brier score 0.084 (0.2485 for always guessing the average).

## Limits

- **No real narrative has been read by it.** The held-out cases are invented, English, and only 60.
- The writers of all the sets are AI and share one guide, so real cases may differ more. The writers of `training-e` and `training-g` could also
  see a helper file of `tuning-b`. No held-out writer could.
- The labels rest on each writer's own reading. No safety professional has checked them.
- It is weakest on outcomes and on wrong or missing drugs: it found 1 of 4 of each.
- The standard checks score 0 because every case was written to pass them. The figure shows what they cannot see, not how often they fail.
- Planted errors are simpler than real ones. FAERS reports are unverified, some describe the same case twice, and one company's habits can make
  seriousness easier to predict. The FDA does not endorse this.
- The event list is about 150 events, and is not MedDRA.

## Do it again

```bash
npm run verify:safety
```

```bash
npx vite-node scripts/safety/train-judge.ts benchmarks/safety/blind/t*.json
```

To train the peer model again, unzip the two FAERS quarters from the FDA and run `scripts/safety/train-peers.ts` on the two folders.
