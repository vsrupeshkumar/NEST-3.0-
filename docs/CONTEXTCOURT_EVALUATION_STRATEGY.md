# ContextCourt evaluation strategy (2026-12-04)

## Principles

1. **Same data, same conditions** for ContextCourt and every baseline.
2. **Approach classes, not vendors.** A baseline is a clearly defined method inspired by public product behavior,
   such as "share the whole thread". It is never presented as a competitor's product, and no competitor was run.
3. **Gates are invariants, not tuned numbers.** CI fails on any leak, fabricated reason, missed edit or false verified
   contradiction. Rates that may vary are reported, not gated.
4. **Intervals, not points.** Proportions carry 95% Wilson intervals (`src/core/stats.ts`).
5. **Synthetic is labeled synthetic.** Every dataset here is author-generated. No result here measures a real
   user outcome.

## Suites

| Suite                     | Command                                  | Data                                                                 | Compared against                                                  | CI gate                              |
| ------------------------- | ---------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------ |
| Contradiction detection   | `npm run bench`, `npm run bench:compare` | 260 labeled scenarios (dev 208 / held-out 52) + 24-pair unseen probe | keyword negation; similarity + polarity + value                   | `benchmark-gate`, `competitive-gate` |
| Context efficiency        | `npm run bench:context`                  | the same scenarios plus 4–10 ordinary comments each                  | full context                                                      | `context-efficiency-gate`            |
| Experiment readouts       | `npm run bench:compare`                  | 2,000 simulations per scenario                                       | naive peeking, fixed horizon, Bonferroni                          | `competitive-gate`                   |
| Knowledge continuity      | `npm run bench:compare`                  | 60 synthetic orgs                                                    | distinct contributors, activity share                             | `competitive-gate`                   |
| **Context handoff (new)** | **`npm run bench:handoff`**              | **the same scenarios as issue threads with planted hazards**         | **pre-change context pack; raw thread share; extractive summary** | **`handoff-gate`**                   |
| Browser journeys          | `npm run e2e`                            | production build, sandbox                                            | —                                                                 | 8 Playwright tests                   |

## Context handoff benchmark (new)

`benchmarks/passport-bench.ts`. Each scenario becomes a thread: a decision page (dated first), the later statement,
and 4–10 ordinary comments. Hazards are planted deterministically:

- every 3rd thread: personal data (e-mail and phone);
- every 5th thread: an access-restricted record with a marker string;
- every 7th thread: an injected instruction;
- every 4th thread: a written rationale on the decision.

| Method       | What it is                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| passport     | Context Passport after this change, teammate audience, no reviewer exclusions                                                             |
| context-pack | What ContextCourt could hand over before this change: the context pack's records, with ids                                                |
| raw-share    | Approach class "share the whole thread" (link or copy)                                                                                    |
| summary      | Approach class "generic extractive summary": top sentences by term frequency, half the thread's tokens (a fixed ratio, not tuned), no ids |

### Results (run 2026-12-04, 260 threads; unseen probe in the CLI output)

| Measure                                             | passport                | context-pack    | raw-share       | summary           |
| --------------------------------------------------- | ----------------------- | --------------- | --------------- | ----------------- |
| Mean size (tokens)                                  | **584**                 | 37              | 138             | 66                |
| Both sides carried, verified cases                  | 100% [97.1–100]         | 100% [97.1–100] | 100% [97.1–100] | 47.7% [39.3–56.2] |
| …and citable by evidence id                         | 100% [97.1–100]         | 100% [97.1–100] | 0%              | 0%                |
| Engine replay reproduces the verdict                | 100% [97.1–100]         | 100% [97.1–100] | 100% [97.1–100] | 50.0% [41.5–58.5] |
| States the verdict                                  | 100%                    | 0%              | 0%              | 0%                |
| Reason identified (written on a shareable decision) | 100% [93.8–100] (58/58) | 0%              | 0%              | 0%                |
| Reason claimed where none was written               | 0% (0/197)              | 0%              | 0%              | 0%                |
| Restricted text leaked                              | **0%** (0/52)           | 0%              | 100%            | 55.8%             |
| Personal data leaked                                | **0%** (0/87)           | 0%              | 100%            | 13.8%             |
| Injection text outside a data fence                 | **0%** (0/38)           | 7.9% (3/38)     | 100%            | 15.8%             |
| Gives a next action                                 | 100%                    | 0%              | 0%              | 0%                |
| Edit after sharing detected                         | 100%                    | 0%              | 0%              | 0%                |

Median passport build is 0.5 ms (draft + seal, Node 22, this container).

**Reading it honestly**

- The passport is the **largest** package, at ~4× the raw thread on these short synthetic threads. It carries about
  450 tokens of fixed structure. It is not a compression tool; the context pack is. On real threads of thousands of
  tokens the ratio reverses, but **that was not measured.**
- The safety rows are what the passport is for, and they hold on every thread. They are also **by construction**:
  the hazards are planted in a form our own redaction and sanitizer recognize. PII in other formats, or injections in
  other phrasings, would test the detectors and not the passport.
- The pre-change context pack leaked an injected instruction unfenced in 3 of 38 threads. That is a measured weakness
  of the old export, and the passport fixes it.
- "Reason identified" is 58/58 because the planted rationale uses "because". Real rationales without a cue word are
  missed (gap 10 in the gap analysis).
- Two reasons were not counted: they were written on decisions that were themselves restricted or stale, so the
  passport rightly withheld them along with the decision.

### Not measured, and how to measure it

| Measure                                   | Why not yet     | Plan                                                                                                                                   |
| ----------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Time to complete a handoff                | needs people    | Moderated test with 6–8 participants: raw thread vs Passport. Measure time to answer "what was decided, why, what next" and error rate |
| Recipient comprehension                   | needs people    | The same study, with 5 scored questions per handoff                                                                                    |
| Real-world precision of reason extraction | needs real data | 100 real decision pages labeled by two people, with inter-rater agreement                                                              |
| Detection on independent labels           | labels are ours | Commission labels from people who did not build the engine (roadmap P0-3)                                                              |
| Live permission re-check latency          | not deployed    | Measure on a live site with 50+ sources per issue                                                                                      |

## Security checks behind the numbers

Unit, integration and browser tests cover:

- refusal to seal without review;
- withholding of unreadable, restricted and stale evidence, including in the draft;
- scrubbing of finding explanations when a side is withheld;
- PII redaction in every export;
- injection fencing;
- Markdown escaping;
- tamper detection on the verdict and on any quote;
- strict import schema and size caps;
- wrong-passphrase and changed-ciphertext refusal;
- tenant isolation;
- a ledger entry that holds the seal and never the text.

## Rules for future comparisons

- Add a method only with a written definition and the same inputs.
- Never change a gate threshold to make a run pass. If an invariant breaks, fix the code or document the exception.
- Keep raw CLI output with every number quoted in README and docs, and re-run before quoting.
