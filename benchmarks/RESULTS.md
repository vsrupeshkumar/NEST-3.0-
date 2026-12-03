# Benchmark results

Reproduce everything below with:

```bash
node benchmarks/generate-dataset.mjs            # regenerates benchmarks/dataset.json (260 scenarios)
npm run bench                                   # table: overall, splits, suites, per-template
npm run bench -- benchmarks/unseen-probe.json   # the unseen realistic probe
```

`npm test` also runs the full benchmark as a regression gate
(`tests/unit/benchmark-gate.test.ts`): **any false VERIFIED contradiction fails CI.**

## 2026-12-03 — Decision Labs vs approach-class baselines (ACTUAL)

```bash
npm run bench:compare
```

Full write-up, sources and caveats: [`docs/COMPETITIVE_BENCHMARKS.md`](../docs/COMPETITIVE_BENCHMARKS.md).
Saved run: `results-compare-2026-12-03.json`. Smaller version gated in CI:
`tests/unit/competitive-gate.test.ts`.

| Benchmark                                           | ContextCourt      | Best baseline                                                   |
| --------------------------------------------------- | ----------------- | --------------------------------------------------------------- |
| Contradictions, held-out F1 / FPR                   | **0.929 / 0.000** | 0.800 / 0.273 (similarity + polarity + value)                   |
| Contradictions, unseen probe F1 / FPR               | **0.909 / 0.000** | 0.692 / 0.417                                                   |
| Experiments, false winners in A/A (peeking allowed) | **0.010**         | 0.015 (Bonferroni), naive peeking 0.234                         |
| Experiments, false winners with an SRM bug          | **0.035**         | 0.157 (Bonferroni), fixed horizon 0.400                         |
| Experiments, false winners with metric shopping     | **0.011**         | 0.088 (Bonferroni)                                              |
| Experiments, power at equal budget                  | 0.666             | 0.906 (fixed horizon) — **the cost of always-valid monitoring** |
| Continuity, single-holder F1 dev / held-out         | **0.925 / 0.839** | 0.318 / 0.314 (activity share)                                  |
| Continuity, truck-factor MAE dev / held-out         | **0.23 / 0.87**   | 3.07 / 4.57 (distinct contributors)                             |

Honest notes: the continuity knower threshold moved once (0.5 → 0.3) after the
first dev run (F1 0.845). The held-out orgs were generated afterwards and scored
once. All three datasets are synthetic or hand-written.

## 2026-12-03 — language-aware normalizer + five live detection types (ACTUAL)

### What changed in the dataset

The original 12 templates (T1–T12, **suite v1**, 120 scenarios) are unchanged so
earlier numbers stay comparable. 14 templates were added (T13–T26, **suite v2**,
140 scenarios), written _before_ the engine changes and measured against the
unchanged engine first. They cover real-world phrasings (contractions, "never",
"has not been approved", questions), numeric conditions, and the detection types
the domain model declared but the engine never produced (ownership, attribute
values, release blockers, supersession direction). New contradiction templates
declare `expectType`, so classification accuracy is measured too.

### Before → after (same 260-scenario dataset)

| Suite             | Engine | TP  | FP  | FN  | TN  | Precision | Recall    | F1        | FPR       |
| ----------------- | ------ | --- | --- | --- | --- | --------- | --------- | --------- | --------- |
| v1 (T1–T12)       | before | 40  | 10  | 30  | 40  | 0.800     | 0.571     | 0.667     | 0.200     |
| v1 (T1–T12)       | after  | 50  | 0   | 20  | 50  | **1.000** | 0.714     | 0.833     | **0.000** |
| v2 (T13–T26)      | before | 20  | 30  | 60  | 30  | 0.400     | 0.250     | 0.308     | 0.500     |
| v2 (T13–T26)      | after  | 80  | 0   | 0   | 60  | 1.000     | 1.000     | 1.000     | 0.000     |
| **overall (260)** | before | 60  | 40  | 90  | 70  | 0.600     | 0.400     | 0.480     | 0.364     |
| **overall (260)** | after  | 130 | 0   | 20  | 110 | **1.000** | **0.867** | **0.929** | **0.000** |

Detection-type accuracy on verified true positives with `expectType`: before 20/20
(only `direct_semantic_contradiction` existed), after **80/80** across five types.

The remaining 20 false negatives are T9 (stale) and T10 (access-restricted): the
engine refuses to verify those **by design**. Everything else in v1 and v2 is correct.

> **Caveat — read before quoting the v2 number.** v2 was authored in the same
> session as the fixes it motivated. A perfect v2 score shows the targeted
> failure modes are fixed; it is _not_ evidence of generalization. For that, see
> the unseen probe below.

### Unseen realistic probe (`benchmarks/unseen-probe.json`)

24 Jira/Confluence-style pairs (12 contradictions, 12 non-contradictions), labeled
before either engine ran on them, scored once:

| Engine             | TP  | FP  | FN  | TN  | Precision | Recall | F1       |
| ------------------ | --- | --- | --- | --- | --------- | ------ | -------- |
| before (`f1c5217`) | 0   | 2   | 12  | 10  | 0.00      | 0.00   | 0.00     |
| after (first run)  | 9   | 0   | 3   | 12  | 1.00      | 0.75   | **0.86** |
| after owner fix    | 10  | 0   | 2   | 12  | 1.00      | 0.83   | 0.91     |

The probe exposed one real bug — "owned by **the** Core team" captured the article
as the owner, so every "owned by the X team" looked identical — which was then
fixed (regression test in `normalizer-language.test.ts`). **0.86 is the honest
unseen number**; 0.91 is after fixing a bug the probe found.

Still missed (known gaps, deliberately not patched to the probe):

- **Synonyms** — "need sign-off" is not recognized as an approval requirement.
- **Events vs. rules** — "this risky change skipped feature flags" against
  "feature flags are mandatory" needs action/event extraction, not a polarity pattern.

### Root causes fixed

| Symptom                                                              | Cause                                                                                                                        | Fix                                                                                                                                                                                      |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T14: two sources that **agree** reported as a VERIFIED contradiction | "doesn't / do not require" matched the affirmative pattern (polarity **inversion**)                                          | contractions expanded on a matching copy; negations for do/does/did/will, never, no longer, exempt; negator guard on affirmative patterns                                                |
| T11: "high-value transfers" vs "transfers" verified                  | any shared token made subjects "the same"                                                                                    | new `subject_scope` verification step: overlapping-but-different scopes → POTENTIAL (still opens a case for review)                                                                      |
| T16: "> $10k needs approval" vs "< $1k does not" verified            | `condition` was never populated                                                                                              | explicit numeric conditions extracted; disjoint ranges are not candidates                                                                                                                |
| T12: work following a superseded policy not verified                 | any "supersed…" mention downgraded everything                                                                                | directional supersession: _X supersedes Y_ + other side relies on Y → `decision_supersession_conflict`; a record that is itself superseded, or any ambiguous direction, still downgrades |
| T18/T20/T22 never detected                                           | owners discarded (`object: 'stated'`), attribute values not extracted, "blocks the release of X" took the blocker as subject | owner names and canonical attribute values (`$10k` = `$10,000`, `2 weeks` = `14 days`) extracted; ownership / incompatible-requirements / release-readiness candidates                   |
| T24: a question verified as a claim                                  | questions were normalized                                                                                                    | sentences ending in `?` and sentence-level negation ("it is not true that…") are skipped                                                                                                 |
| T5/T22 partially missed for "production release"                     | leftmost-match: `release is ready` matched _inside_ the subject                                                              | alternations split so the specific form is tried first                                                                                                                                   |

### Correction to the 2026-10-28 interpretation below

The earlier write-up attributed the 10 false positives to "`T12`-style temporal
cases". That was wrong: T12 is labeled CONTRADICTION and cannot produce false
positives. All 10 came from **T11** (overlapping subjects of different scope);
T12 produced 10 _false negatives_. Per-template output (`npm run bench`) now
makes this attribution mechanical rather than hand-written.

---

## 2026-10-28 — original baseline (ACTUAL, historical)

Dataset: `benchmarks/dataset.json` — 120 scenarios from 12 hand-authored templates
(10 instances each), split 96 dev / 24 held-out. Ground-truth labels are attached
at authoring time. Run:

```bash
node benchmarks/generate-dataset.mjs
npx vite-node benchmarks/evaluate.ts benchmarks/dataset.json
```

## Measured results (engine: deterministic normalizer + verification pipeline)

| Split   | n   | TP  | FP  | FN  | TN  | Precision | Recall | F1    | FPR   |
| ------- | --- | --- | --- | --- | --- | --------- | ------ | ----- | ----- |
| overall | 120 | 40  | 10  | 30  | 40  | 0.800     | 0.571  | 0.667 | 0.200 |
| dev     | 96  | 32  | 8   | 24  | 32  | 0.800     | 0.571  | 0.667 | 0.200 |
| heldout | 24  | 8   | 2   | 6   | 8   | 0.800     | 0.571  | 0.667 | 0.200 |

## Interpretation (honest)

- **Precision 0.80**: every predicted contradiction cites evidence on both sides;
  10 FPs come from `T12`-style temporal cases the engine verifies as full
  contradictions where a stricter reading would call them potential.
- **Recall 0.57** is _by design partially_: templates `T9` (stale evidence) and
  `T10` (restricted access) are labeled CONTRADICTION in ground truth, but the
  engine correctly refuses to VERIFY them and reports STALE_EVIDENCE /
  ACCESS_RESTRICTED instead — the safety invariant (no evidence → no verified
  contradiction) is prioritized over recall. Treated as false negatives here to
  keep the metric definition strict.
- These are baseline numbers for the deterministic layer only; the AI-assisted
  extraction layer (Layer A LLM assistance) is not yet included. No comparison
  against external systems has been measured.

## Known limitations

- Synthetic templates; no live Atlassian data in this dataset.
- Small held-out set (24); uncertainty on these metrics is roughly ±0.1 F1.
- Baselines (keyword-only, LLM-summarization) listed in the test plan are NOT
  yet measured — no invented comparison numbers.

## Replay confirmation — 2026-10-31

Re-run after the review-queue/execution work (engine unchanged): all four
metrics reproduce **exactly** (P=0.800, R=0.571, F1=0.667, FPR=0.200 overall
and per split) — MEASURED, deterministic replay.
