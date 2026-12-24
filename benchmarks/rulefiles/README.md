# Real instruction files

How many repositories have written a rule that ContextCourt can hold an agent to? This counts it on instruction files as people
really wrote them.

**Source.** [AGENTS.md and CLAUDE.md census, 2026](https://huggingface.co/datasets/pzarzycki/agents-claude-md-github-census-2026),
revision `7928665c9556a5274f7ca56bf3f96c259aed736b`, `files.parquet` with sha256
`706fc939d234c7bca5b7c80d6fa6b867d5d46ff8f9327728a90d3899cb53bc91`, described in [arXiv 2610.31715](https://arxiv.org/abs/2610.31715).
Each file keeps its own repository's licence, so none of their text is here: only counts, and the place of each rule that was judged. The
repositories named did not use ContextCourt and do not endorse it.

## Result

Repositories were split in two by a hash of their name. The reader was tuned on one half. This is the other.

|                                           | 0.20.0 | 0.21.0          |
| ----------------------------------------- | ------ | --------------- |
| Repositories                              | 2,956  | 2,956           |
| with at least one rule it can hold        | 119    | **560** (18.9%) |
| Rules read                                | 163    | 795             |
| Share of all sentences that give an order | 0.3%   | **1.1%**        |

Of the 795 rules, 337 are settled by the files in a change, 366 by its commits, and 92 only as an agent acts. `results.json` has them by kind.

## The bar it missed

Before counting, [office hours](../../docs/OFFICE_HOURS.md) set a bar: read over one in five of a team's written rules, and "under one in ten, the
idea is too narrow". **It reads about one in a hundred orders, so it failed.** Most of what people write is advice about design, style or
process, which no fixed check can settle. What did rise is the share of repositories with something to enforce, now about one in five. That
is a different question from the one the bar asked, and we do not count it as passing.

## Is what it reads right?

Two hundred rules from the held-out half were drawn at random, and each was read beside its file.

| Round                                                         | Right     |
| ------------------------------------------------------------- | --------- |
| First                                                         | 187 / 200 |
| After fixing what the first round showed, on 200 unseen rules | 192 / 200 |

- **The judge was the AI that wrote the reader**, not an independent person. Every judgement is in `judged.json`, with the repository, file
  and line, so it can be checked.
- The first round led to fixes, so the held-out half was not untouched when the second round and the counts above were made.
- The second round led to three more changes (a name cut short, `main` or `master` read as two rules, and "outside of" read again). They are in the
  counts, but **no new sample was judged after them**.
- This says a rule was understood. It does not say how often a stop is right in use: that is not measured.

## Do it again

```bash
pip install pyarrow
python -I benchmarks/rulefiles/extract.py <folder with files.parquet>
npx vite-node benchmarks/rulefiles/study.ts <the same folder>      # about ten seconds; writes results.json
```
