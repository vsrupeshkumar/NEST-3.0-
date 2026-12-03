---
name: experiment-governance
description: Draft an A/B experiment contract and report its governed readout exactly as ContextCourt returns it, without approving, launching or deciding anything.
allowed-tools: contextcourt-design-experiment contextcourt-get-experiment-readout
---

# Experiment Governance

Draft experiments and read verdicts under ContextCourt's rules.

## Steps

1. To draft, collect: flag key, subject, hypothesis, one primary metric, baseline rate, minimum detectable lift. Call `contextcourt-design-experiment`. Report the experiment id and both sample sizes (one look vs peek any time).
2. Say plainly that a different person must approve the launch in ContextCourt → Experiments. You cannot.
3. To read a result, call `contextcourt-get-experiment-readout` with the id or flag key.
4. Report the verdict word for word, every failed gate with its detail, and the data source (manual entry, flag provider or simulated).

## Never

- Approve, launch, stop or decide an experiment.
- Upgrade a verdict, or present the naive p-value as the result.
- Invent counts, rates or approvals.
