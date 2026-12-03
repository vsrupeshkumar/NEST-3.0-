# Competitive benchmarks: Decision Labs vs the alternatives

Date: 2026-12-03. Reproduce every number here:

```bash
npm run bench:compare
```

```bash
npm run bench:compare -- --json
```

The full run takes about 8 seconds. `tests/unit/competitive-gate.test.ts` runs a
smaller version in `npm test` and fails CI if ContextCourt stops beating the
baselines. The saved run is `benchmarks/results-compare-2026-12-03.json`.

## Read this first: what "beating a competitor" means here

We cannot run competitors' code: their apps are closed, need their accounts, and
their terms forbid benchmarking. So each benchmark compares ContextCourt against
an **approach-class baseline**: a faithful implementation of the _method_ a
category of product uses, built from that product's public docs. A baseline is
not the vendor's product, and a win over it is a claim about methods, not about
any company. Competitor capabilities below come from public listings and docs
and are **not independently verified**.

Every baseline is tuned on the dev split. Its settings are then frozen and it is
scored on held-out data it never saw. ContextCourt gets no extra tuning.

## The landscape

| Product (source)                                                                                            | What it says it does                                                        | Method class we benchmark                            |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| [Anchorr](https://marketplace.atlassian.com/apps/3628381141/anchorr)                                        | Checks new Jira issues against stored product knowledge and flags conflicts | Similarity-based retrieval + conflict check          |
| [EthicGuard AI](https://marketplace.atlassian.com/apps/914032111/ethicguard)                                | Grades acceptance criteria, including contradictions with linked tickets    | Keyword / rule checks                                |
| [Slack Agent+ for Jira](https://marketplace.atlassian.com/apps/1267677387/slack-agent-for-jira)             | Rovo agent that compares Slack decisions with Jira requirements             | Similarity + LLM judgment                            |
| [Governix for Jira](https://marketplace.atlassian.com/apps/1221932/governix-for-jira)                       | Configuration governance: workflow drift, risks, duplicates                 | Different problem (configuration, not decisions)     |
| [Statsig](https://docs.statsig.com/experiments/advanced-setup/sequential-testing)                           | Sequential testing so teams can check results early                         | Already sequential: **parity, not a win**            |
| [GrowthBook](https://docs.growthbook.io/statistics/sequential)                                              | Sequential testing in the frequentist engine (Pro/Enterprise)               | Already sequential: **parity, not a win**            |
| [LaunchDarkly for Jira](https://marketplace.atlassian.com/apps/1219142/launchdarkly-for-jira)               | Links feature flags to Jira issues                                          | Flag status shown in Jira; no readout governance     |
| [Flagsmith Jira integration](https://www.flagsmith.com/blog/announcing-the-flagsmith-jira-integration)      | Links Flagsmith flags to Jira issues                                        | Same                                                 |
| [CodeScene off-boarding simulator](https://codescene.io/docs/guides/simulations/offboarding-simulator.html) | Bus factor and off-boarding risk from **code** authorship                   | Activity / authorship share (in code, not decisions) |
| [Unblocked](https://getunblocked.com/blog/inside-the-unblocked-context-engine/)                             | Context engine that picks what an agent needs to know                       | Retrieval for answers, not verdicts                  |

Where ContextCourt is different by design, not by benchmark:

- A contradiction is never called **verified** without cited evidence on both sides.
- No agent can approve, launch, apply a flag, decide or execute. Every write
  needs a second person, and approval is bound to a digest.
- An experiment's decision becomes **evidence**: a later comment that ships the
  losing variant is flagged as a verified contradiction on the linked issue.

## 1. Contradiction detection

Data: 260 labeled scenarios (dev 208, held-out 52) plus the 24-pair unseen
probe. The probe was labeled before any engine ran on it. Baselines:

- **Keyword negation**: two statements on the same subject, one with a negation
  word. This is the EthicGuard-style rule check.
- **Similarity + polarity + value**: token similarity above τ plus opposite
  polarity or different values. This is the Anchorr / Slack Agent+ retrieval
  style. τ = 0.15 was chosen on dev.

Both baselines are permission-aware: they skip restricted evidence just as the
engine does.

| Method                        | Split             | Precision | Recall    | F1        | False-positive rate |
| ----------------------------- | ----------------- | --------- | --------- | --------- | ------------------- |
| **ContextCourt**              | held-out (52)     | **1.000** | 0.867     | **0.929** | **0.000**           |
| Keyword negation              | held-out          | 0.769     | 0.667     | 0.714     | 0.273               |
| Similarity + polarity + value | held-out          | 0.800     | 0.800     | 0.800     | 0.273               |
| **ContextCourt**              | unseen probe (24) | **1.000** | **0.833** | **0.909** | **0.000**           |
| Keyword negation              | unseen probe      | 0.700     | 0.583     | 0.636     | 0.250               |
| Similarity + polarity + value | unseen probe      | 0.643     | 0.750     | 0.692     | 0.417               |

**Why it wins:** the baselines cannot tell "> $10k needs approval" from
"< $1k does not". They also cannot tell a stale or superseded statement from a
current one, so they raise false alarms on about 1 in 4 consistent pairs. The
engine's gates can only downgrade a verdict, so its false-positive rate is 0.

**Caveat:** both datasets are small and synthetic or hand-written. The 4 held-out
misses are stale or access-restricted cases, which the engine refuses to verify
by design.

## 2. Experiment readouts

2000 simulated experiments per scenario. Baseline rate 0.10, true effect +10 %
relative. Equal budget: 20 looks of 1000 per arm. Policies:

- **naive-peeking**: a dashboard that stops at the first p < 0.05.
- **fixed-horizon**: one z-test at the end.
- **bonferroni**: alpha split across the 20 looks.
- **ContextCourt**: the production `readExperiment`, with all gates.

| Policy           | False winners, A/A | Power, equal budget | Mean n/arm at stop | False winners, SRM bug | False winners, metric shopping |
| ---------------- | ------------------ | ------------------- | ------------------ | ---------------------- | ------------------------------ |
| naive-peeking    | 0.234              | 0.942               | 7,313              | 0.590                  | 0.755                          |
| fixed-horizon    | 0.049              | 0.906               | 20,000             | 0.400                  | 0.224                          |
| bonferroni       | 0.015              | 0.678               | 14,117             | 0.157                  | 0.088                          |
| **ContextCourt** | **0.010**          | 0.666               | 14,525             | **0.035**              | **0.011**                      |

Power at each policy's own plan: fixed-horizon 0.805 at 15,000 per arm;
ContextCourt 0.867 at 29,000 per arm. The planner needs 14,751 per arm for one
fixed look and 28,246 per arm for always-valid monitoring.

**Why it wins:**

- Peeking at a normal dashboard declares a false winner 23 % of the time. The
  always-valid test (mSPRT) keeps that at 1 %, however often you look.
- A traffic-assignment bug (sample ratio mismatch) fools a correct fixed-horizon
  test 40 % of the time. The SRM gate blocks the readout.
- Switching the primary metric after launch ("metric shopping") fools fixed
  horizon 22 % of the time. The contract digest blocks it.

**The honest cost:** always-valid monitoring needs about 1.9× the sample for the
same power. At an equal budget it has less power than a single fixed look
(0.666 vs 0.906). We report this rather than hide it.

**Parity, not a win:** Statsig and GrowthBook already offer sequential testing,
so we claim no statistical edge over them. ContextCourt's edge there is
governance:

- a sealed contract;
- a second-person launch approval;
- SRM, guardrail and spec gates;
- the decision becoming Jira evidence that the drift engine checks.

## 3. Knowledge continuity

Synthetic organizations with known ground truth. Each has:

- people and subjects;
- "hub" people who comment everywhere without stating rules;
- echo comments that repeat a rule without being its holder.

The task is to find the subjects held by a single person, plan a handover, and
estimate the truck factor. Baselines:

- **distinct-contributors**: anyone who wrote on the subject counts as a holder.
- **activity-share**: holders are the top contributors by message share. This
  is the code-authorship method CodeScene applies to source code, applied to
  decisions.

| Method                | Dev F1    | Held-out F1 | Handover F1 (dev) | Truck-factor error, dev / held-out |
| --------------------- | --------- | ----------- | ----------------- | ---------------------------------- |
| distinct-contributors | 0.270     | 0.219       | 0.270             | 3.07 / 4.57                        |
| activity-share        | 0.318     | 0.314       | 0.196             | 5.73 / 7.80                        |
| **ContextCourt**      | **0.925** | **0.839**   | **0.925**         | **0.23 / 0.87**                    |

Precision on the at-risk subjects is 1.000 for ContextCourt.

**Why it wins:** it counts **stated decisions and rules**, weighted and decayed
with age, not message volume. A frequent commenter is never mistaken for the
person who knows. Activity share rewards exactly that person.

**Honest notes:**

- The knower threshold was changed once, from 0.5 to 0.3 (half a claim's
  weight), after the first dev run. That run scored F1 0.845. The held-out
  orgs were generated afterwards, with a different seed and a higher echo rate,
  and scored once: F1 0.839.
- The data is synthetic. Real orgs will be noisier.
- The radar is labeled everywhere as **not a performance measure**.

## 4. Case rooms

There is no number to benchmark here, so the rules are tested instead
(`tests/unit/room.test.ts`, `tests/integration/decision-labs.test.ts`):

- An uncited agent claim is rejected or posted as a gap.
- A citation must resolve to something the room can read.
- Agents cannot rule on motions, and a motion's sponsor cannot rule on it.
- Text flagged as a possible injection is never routed to an agent.
- The log is digest-chained and verifies.

## What we do not claim

- No result on competitors' real products. These are method-class baselines.
- No live-site numbers yet: the Forge deployment is still blocked on the user's
  Atlassian credentials.
- The Flagsmith write path is **implemented but unverified live**. Read access
  was checked against a real Flagsmith response, and the fixture is redacted.
