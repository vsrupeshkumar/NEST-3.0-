# Hidden errors in safety cases: what was measured

`npm run verify:safety` works out every figure here again from the files in this folder and fails if one differs from [results.json](results.json).

## The whole swarm, on published case reports

80 abstracts of real case reports, published under CC BY, with their text unchanged. Each case names its source. AI coders filled in the fields by
[one guide](CODING_REAL_REPORTS.md) and then hid an error in half of them. They never saw the detector. Every case passes the standard field checks.

| On the 80 held-out reports                | Errors caught (of 40) | Correct cases raised (of 40) | Findings that were right |
| ----------------------------------------- | --------------------- | ---------------------------- | ------------------------ |
| Standard field checks                     | 0                     | 0                            |                          |
| 0.22.0, the last release                  | 29                    | 27                           | 47 of 125                |
| Rules, challenger and judge               | 23                    | 20                           | 30 of 76                 |
| **Whole swarm, with the language reader** | **29**                | **16**                       | **36 of 66**             |
| Whole swarm, only what it says to stop    | 25                    | 5                            | 28 of 35                 |

The 95% interval for errors caught by the whole swarm is 57% to 84%, and for false alarms 26% to 55%.

## On made-up cases

AI writers wrote these, following [another guide](WRITING_CASES.md), in many styles: letters, call notes, forms, translations.

| On the 60 held-out cases                  | Errors caught (of 30) | Correct cases raised (of 30) |
| ----------------------------------------- | --------------------- | ---------------------------- |
| 0.22.0, the last release                  | 10                    | 13                           |
| Rules, challenger and judge               | 11                    | 12                           |
| **Whole swarm, with the language reader** | **12**                | **8**                        |
| Whole swarm, only what it says to stop    | 8                     | 3                            |

This is weak: it misses more than half.

## How the held-out cases were used

The files were locked by hash ([frozen.json](frozen.json)) before anything was run on them. They were then used **twice**:

1. With the new rules. They had looked much better on the cases they were written against (33 to 35 of 40), and did no better than 0.22.0 here.
   Only totals were looked at, also by kind of error. That result is why a language reader was added.
2. With the language reader. Its model, its questions and its weights were fixed and [committed](https://github.com/vsrupeshkumar/NEST-3.0-/commit/3ddb1f5) before its answers on these cases were scored.
   Nothing was changed afterwards.

So the second figure is a fair test of the reader, but not a first look. A third use would need new cases.

| Set                                      | Cases | Used for                                                                        |
| ---------------------------------------- | ----- | ------------------------------------------------------------------------------- |
| `blind/tuning-*`, `training-*`           | 340   | Writing the rules and training the judge. Four of the sets teach the reader too |
| `blind/heldout-c`, `heldout-d`           | 60    | The test of 0.22.0. The reader's weights learned from them since                |
| `blind/heldout-real-3`, `heldout-real-4` | 80    | The published reports above                                                     |
| `blind/heldout-j`, `heldout-k`           | 60    | The made-up cases above                                                         |

## The language reader

An open model, [Qwen3.5 2B](https://huggingface.co/onnx-community/Qwen3.5-2B-ONNX), is asked one thing about each field: is this statement true according to the report?
It writes no text, so it cannot make anything up. How far it leans to yes or no is weighed together with the rules' finding on the same field.
Its answers are kept in [readings](readings), so that anyone can check the figures without running the model. They were made on a processor, with the
4-bit build. A browser with a graphics card may use another 4-bit build of the same model, whose answers can differ a little. **That build was not measured.**
In a browser it has been seen to download and load. It has not been timed on a real graphics card.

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

- **The published reports are abstracts, not reports to a drug company.** They are tidy, written by doctors, and in English.
- The writers and coders of all the sets are AI and share two guides, so real cases may differ more. The writers of `training-e` and `training-g` could also
  see a helper file of `tuning-b`. No held-out writer could.
- The labels rest on each writer's own reading. No safety professional has checked them.
- It is weakest on wrong or missing drugs: 1 of 5 on the published reports and 2 of 4 on the made-up cases. It found none of the 4 wrong outcomes in the made-up cases.
- The standard checks score 0 because every case was written to pass them. The figure shows what they cannot see, not how often they fail.
- Planted errors are simpler than real ones. FAERS reports are unverified, some describe the same case twice, and one company's habits can make
  seriousness easier to predict. The FDA does not endorse this.
- The event list is about 250 events, and is not MedDRA.

## Do it again

```bash
npm run verify:safety
```

```bash
npx vite-node scripts/safety/train-judge.ts benchmarks/safety/blind/t*.json
```

```bash
npx vite-node scripts/safety/train-reader.ts
```

To let the model read the cases again (some 20 seconds a case without a graphics card): `npx vite-node scripts/safety/read-cases.ts heldout-real-3`.

To train the peer model again, unzip the two FAERS quarters from the FDA and run `scripts/safety/train-peers.ts` on the two folders.
