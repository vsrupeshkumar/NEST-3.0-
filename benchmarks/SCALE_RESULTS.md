# Scale benchmark: large issues

`npm run bench:scale` · gate: `tests/unit/scale-gate.test.ts`

Real issues are not two-comment examples. A long-running Jira issue collects hundreds of comments,
linked pages and restatements of the same decision. Before 0.11.0 the engine compared every claim
with every other claim and did per-record text work once per _pair_, so a 2,000-comment issue took
about 24 seconds to analyze, long past a Forge function's time limit.

## What changed (0.11.0)

All three changes are pure speed changes. The answers are the same.

1. **Compare only claims that can conflict.** Claims are grouped by predicate; each claim is compared
   with the later claims of its own group. Pairs are still visited in the same order, so the
   candidate list is identical to the all-pairs scan. Subject tokens are computed once per subject.
2. **Per-record work once per record.** Supersession parsing and text folding depend only on the
   record, so verification shares one memo across all pairs (also in re-hearing).
3. **No quadratic bookkeeping.** Finding-id collision checks, duplicate exceptions and evidence
   timestamps use sets and maps instead of scanning the findings list for every new finding.

## Results

Same machine, same inputs, median of timed runs after a warm-up. "Before" is the 0.10.0 engine.

| Workload | Records | Claims | Findings | Before (ms) | After (ms) | Speed-up  |
| -------- | ------- | ------ | -------- | ----------- | ---------- | --------- |
| thread   | 100     | 100    | 125      | 5.1         | 1.4        | 3.7×      |
| thread   | 400     | 400    | 1,982    | 85.0        | 11.0       | 7.7×      |
| thread   | 800     | 800    | 7,875    | 575.6       | 51.5       | **11.2×** |
| thread   | 2,000   | 2,000  | 49,018   | 24,150.6    | 355.6      | **67.9×** |
| mixed    | 284     | 294    | 1,916    | 54.7        | 12.0       | 4.5×      |
| mixed    | 568     | 574    | 5,694    | 213.9       | 26.4       | 8.1×      |
| mixed    | 1,136   | 1,148  | 22,188   | 4,714.5     | 151.3      | **31.2×** |

- **thread**: one issue whose comments restate ten decisions; every 7th comment contradicts one. The
  worst case for pairwise verification, because almost every pair shares a predicate.
- **mixed**: every labelled benchmark scenario (dev, held-out, unseen probe) pooled into one evidence
  set, so supersession, exceptions, hedging, environments, conditions, stale and restricted evidence
  all meet each other.

Finding counts above are as recorded for 0.11.0. Subjects that share only a generic head noun
("search service" and "refund policy service") are no longer paired, so the mixed pool now yields
5,194 findings at 568 records and 20,188 at 1,136. Every finding removed was a POTENTIAL pairing of
two different scenarios' subjects; no VERIFIED finding changed, and the thread workload is unaffected.

The gain grows with size because the old cost was quadratic in findings as well as in claims. Small
issues were already fast and stay fast.

## Storing the result

Analysis time was not the whole cost. After analysis the resolver wrote every finding with its own
KVS call, certified and stored a proof certificate for every finding, and put every finding id into one
case record. For large issues that could not work on Forge:

| Workload             | Findings | Case record before  | KVS calls before | Case record after | KVS calls after |
| -------------------- | -------- | ------------------- | ---------------- | ----------------- | --------------- |
| 800-comment thread   | 7,875    | 192 KiB             | 15,752           | 12.5 KiB          | 52              |
| 1,136 mixed records  | 22,188   | 542 KiB (too big)   | 41,508           | 12.5 KiB          | 52              |
| 2,000-comment thread | 49,018   | 1,197 KiB (too big) | 98,038           | 12.5 KiB          | 52              |

Forge KVS rejects values above 240 KiB, so the two larger cases failed outright. "KVS calls before"
counts one write per finding, one per certificate and two for the case; "after" counts batch calls.

Since 0.11.0:

- **A case keeps the 500 most important findings** (`CASE_FINDING_CAP`): verified before potential,
  then most severe, then most confident. The rest are counted in the case (`findingCount`,
  `omittedFindings`) and the case view says so. The case title and severity still reflect every finding.
- **Certificates only for stored findings**, with claim lookup indexed instead of a linear scan.
- **Batched writes and reads** (`src/storage/batch.ts`): 20 keys per `batchSet` / `batchGet`; keys a
  batch reports as failed are retried one by one; clients without batching fall back to single calls.
- Fixed while here: case severity was always stored as `LOW` (the comparison picked the least severe).

Gate: `tests/integration/persistence-scale.test.ts` (2,000-comment case fits under 240 KiB in 27 storage
calls, kept findings outrank dropped ones, batch failure fallback, severity).

## Same answers

- Candidate generation is checked against the plain all-pairs scan on both workloads.
- `analyze()` output on three large workloads is checked byte for byte (SHA-256 of the JSON result)
  against digests recorded from the 0.10.0 engine.
- The detection benchmark is unchanged: precision 1.000, recall 0.867, F1 0.929, FPR 0.000 on 260
  labelled cases, zero false verified contradictions.

## Limits

- Timings are from one container; the CI gate uses generous budgets (2,000-comment thread under 5 s,
  1,136 mixed records under 2.5 s) so slow, coverage-instrumented runners do not flake.
- The number of findings is unchanged by design: a thread that restates a decision 300 times and
  contradicts it 30 times still yields one finding per contradicting pair. Grouping them for display
  is a separate, output-changing decision and is not part of this release.
- Fetching evidence from Jira and Confluence (network) is not measured here; this is engine time.
- KVS calls are counted against an in-memory store with Forge-style batching, not timed on a live
  Forge site.
- Findings beyond the 500 kept are not stored, so they cannot be opened or drafted against; re-run the
  analysis after resolving the top ones.
