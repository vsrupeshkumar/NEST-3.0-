# Codegeist 2026 competitor research (2026-12-11)

Who else is building decision-memory and drift apps for Codegeist 2026 (Apps for Software Teams), what they
built, and where ContextCourt stands. Supersedes the repository part of
[COMPETITOR_RESEARCH_2026-12-04.md](COMPETITOR_RESEARCH_2026-12-04.md).

**How to read this.** _Measured_ = counted by us from a shallow clone on 2026-12-11. _README_ = what the
project says about itself; not run or verified by us. _Inference_ = our reading, marked as such.

## Method and limits

- GitHub search API (`search/repositories`): `codegeist 2026` returned 678 repositories, `codegeist` 845.
  Filtered by name, description and README to the decision drift / decision memory / contradiction / handoff
  space: about 40. The 30 below were cloned (shallow, read-only: files were counted and searched, nothing was
  installed or run).
- Measured columns: source lines (`.ts/.tsx/.js/.jsx/.mjs`, excluding tests, `node_modules`, `dist`, `build`),
  test files (`*.test.*`, `*.spec.*`), test cases (lines starting `it(` / `test(`, so `it.each` rows count once).
  Feature columns are markers, not proof that a feature works: a `manifest.yml` module (`rovo:agent`,
  `rovo:mcp`, `rovo:skill`, `scheduledTrigger`), a Teamwork Graph scope or call (`read:graph`,
  `graph:connector`, `requestTeamworkGraph`), the `@forge/llm` package, or a README link to an install page or
  a video.
- Devpost, X, LinkedIn, Reddit and YouTube were not reachable from this environment; only search-engine
  excerpts were. Repositories that never mention "codegeist" are missed.

## A. Confirmed public repositories (30, plus ours)

| Repository                                   | Says it is (README)                                              | Src lines | Test files | Test cases | Rovo agent | MCP |       TWG marker       | Forge LLM | Scheduled | Install link | Video |
| -------------------------------------------- | ---------------------------------------------------------------- | --------: | ---------: | ---------: | :--------: | :-: | :--------------------: | :-------: | :-------: | :----------: | :---: |
| **ContextCourt (ours, before this session)** | Evidence-driven decision intelligence for Jira and Confluence    |    38,604 |         83 |        540 |     Y      |  Y  | Y (adapter, not wired) |     —     |     —     |      —       |   —   |
| kketchup777-cpu/specfence                    | Invariants gate for AI coding agents; "2:30 live demo"           |    13,947 |         15 |        206 |     Y      |  Y  |           Y            |     —     |     —     |      Y       |   Y   |
| guyuezheng33-ai/mandate-decision-debt        | Mandate · Handover Pack (decision debt), CI + GitHub Pages site  |    10,769 |         47 |        365 |     Y      |  Y  |           Y            |     —     |     —     |      Y       |   —   |
| ZNLong2203/Accord-codegeist-2026             | "Keep the why with the work."                                    |     6,888 |         11 |         82 |     Y      |  Y  |           Y            |     Y     |     —     |      Y       |   —   |
| ahmedalsharqwi2-gif/decision-dna             | Decision-drift detection for Jira and Confluence                 |     6,111 |         31 |        202 |     Y      |  —  |           Y            |     —     |     Y     |      —       |   —   |
| demonjd2026-afk/precedent                    | "Decision memory for Jira."                                      |     5,209 |          8 |         62 |     Y      |  Y  |           Y            |     Y     |     Y     |      Y       |   Y   |
| Purav04/precedent                            | Decision memory for Jira and Confluence; warns on drift          |     4,697 |          4 |         26 |     Y      |  Y  |           Y            |     Y     |     —     |      Y       |   —   |
| SAIRISHIR/groundcheck                        | Fact-check AI answers claim by claim against company sources     |     4,284 |          2 |         39 |     Y      |  Y  |           Y            |     Y     |     Y     |      —       |   —   |
| yayguru/precedent                            | Flags Jira work that drifts from decisions, with the exact quote |     3,873 |          9 |         53 |     Y      |  Y  |           Y            |     —     |     —     |      —       |   —   |
| thebigheadlab/countersign                    | Guarded Jira writes for AI agents, with receipts                 |     3,789 |          1 |         44 |     Y      |  Y  |           —            |     —     |     Y     |      —       |   —   |
| sohaibzahid197/tripwire                      | Decisions that warn when their assumptions stop being true       |     3,590 |          9 |        143 |     Y      |  Y  |           Y            |     —     |     Y     |      Y       |   —   |
| LL4wliet/decision-tripwire                   | "Decisions that tell you when they stop being true."             |     3,580 |          6 |         55 |     Y      |  Y  |           Y            |     —     |     Y     |      Y       |   —   |
| afei8732-hub/baton                           | Handoff briefs for Jira: the reasoning, not just the ticket      |     3,545 |          3 |         23 |     Y      |  Y  |           —            |     —     |     —     |      Y       |   Y   |
| softkleenex/precedent                        | Makes sure people and coding agents remember decisions           |     3,181 |          2 |         51 |     Y      |  Y  |           —            |     Y     |     —     |      Y       |   Y   |
| Ruwiysis/decision-ledger                     | (README is the Forge "Hello World" template)                     |     2,823 |          9 |         68 |     Y      |  Y  |           Y            |     —     |     Y     |      —       |   —   |
| martinbotassistant/decision-catch            | Catch decisions in Jira comments; block contradicting work       |     2,777 |          4 |        120 |     Y      |  —  |           —            |     —     |     —     |      —       |   —   |
| agebreakco-prog/decision-ledger              | Decision memory; warns when new work contradicts it              |     2,676 |          4 |         40 |     Y      |  Y  |           Y            |     —     |     —     |      Y       |   —   |
| didrod205/decision-drift-guard               | Drift against Confluence ADRs / DACI decisions                   |     2,188 |          0 |          0 |     Y      |  —  |           —            |     —     |     —     |      —       |   —   |
| zekejgr31/baton                              | Hand-offs for humans and AI agents                               |     2,185 |          3 |         23 |     Y      |  Y  |           Y            |     —     |     Y     |      —       |   Y   |
| eonnie-lanaa/decision-ledger                 | Decision Ledger (Apps for Software Teams)                        |     2,156 |          3 |         55 |     Y      |  —  |           Y            |     —     |     —     |      —       |   —   |
| PegBitStudio/decision-drift-radar            | Catch active work that drifts (Software Teams + Best Agents)     |     2,155 |          5 |         34 |     Y      |  —  |           —            |     —     |     —     |      Y       |   —   |
| harshkumarsingh12/precedent                  | Decisions agents cannot ignore: tracked, checked, enforced       |     2,000 |         13 |         32 |     Y      |  Y  |           —            |     Y     |     —     |      —       |   —   |
| DarkModeGirl22/driftcheck                    | Confluence says one thing, Jira another; fixes the page          |     1,745 |          0 |          0 |     Y      |  —  |           Y            |     Y     |     —     |      Y       |   Y   |
| tekun/whyline-codegeist                      | "Why did we decide that?" with source and history                |     1,678 |          2 |         33 |     Y      |  Y  |           Y            |     —     |     —     |      Y       |   —   |
| jr11ikhsan/decision-debt                     | "Decisions rot." Finds the rotten ones first                     |     1,651 |          7 |         58 |     Y      |  —  |           Y            |     —     |     Y     |      Y       |   —   |
| utsxvrai/says-who                            | Checks facts in AI-written Jira text against the record          |     1,190 |          5 |         43 |     Y      |  Y  |           —            |     —     |     —     |      —       |   Y   |
| 98665IDW/Decisio                             | The team's decision memory                                       |     1,028 |          2 |         17 |     Y      |  Y  |           —            |     —     |     —     |      —       |   Y   |
| frog81341/decision-trail                     | "Stop re-arguing what your team already decided."                |       828 |          2 |         13 |     Y      |  Y  |           —            |     —     |     —     |      —       |   —   |
| currymatician/baton                          | Hand work over without dropping context                          |       707 |          1 |         11 |     Y      |  Y  |           Y            |     —     |     —     |      —       |   —   |
| DesignMaster-Solutions/handoff-brief         | Handoff briefs when someone leaves or changes role               |       707 |          5 |         20 |     Y      |  —  |           Y            |     —     |     —     |      Y       |   Y   |
| ItzAditya43/decision-guard                   | Stops teams quietly undoing their own decisions                  |       324 |          1 |          6 |     Y      |  —  |           —            |     —     |     —     |      Y       |   —   |

After this session ContextCourt has 671 unit and integration tests (vitest count, `it.each` rows expanded) and
20 Playwright tests.

## B. Public pages and posts found

| What                                                   | Where                                                                                                                  | Status                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Devpost project page, Precedent                        | devpost.com/software/precedent-k4ruoc                                                                                  | Search excerpt; linked to softkleenex/precedent   |
| Devpost project page, "codegeist decision mcp"         | devpost.com/software/codegeist-decision-mcp                                                                            | Search excerpt only; repository not located       |
| Demo videos linked from READMEs                        | specfence (2:30), demonjd2026-afk/precedent (about 3 min), softkleenex/precedent (2:54), and links in 6 more (table A) | README links; not watched                         |
| A LinkedIn post announcing a Codegeist 2026 submission | linkedin.com                                                                                                           | Search excerpt; content and project not retrieved |

## C. Implementation analysis: the closest eight

| Project                               | What it does (README)                                                                                                                                                                 | Where ContextCourt stands                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kketchup777-cpu/specfence             | Deterministic invariants gate for AI coding agents; 4 MCP tools; Rovo agent and skill; install link; 2:30 demo; Teamwork Graph scopes; a no-egress build check                        | The 0.13.0 plan check is the same moment (before the work), grounded in the issue's record with verbatim quotes and measured precision. They have an install link and a video; we do not yet |
| guyuezheng33-ai/mandate-decision-debt | Decision debt and a "Handover Pack"; CI; GitHub Pages site; the largest test suite after ours                                                                                         | Our Context Passports cover the handover with sealing and permission re-checks, and are benchmarked (0 leaks in 260)                                                                         |
| ahmedalsharqwi2-gif/decision-dna      | Nine drift rules, a risk model, manager approval, a hash-chained audit; Forge LLM                                                                                                     | Same audit idea (ours: digest-chained ledger, verified in tests); our approval is bound to a digest of the change and its evidence                                                           |
| ZNLong2203/Accord-codegeist-2026      | Forge LLM drafts commitments that must quote the source verbatim; a what-if lab                                                                                                       | We extract claims deterministically, with no model; Decision Labs covers what-if                                                                                                             |
| demonjd2026-afk/precedent             | Teamwork Graph Cypher reads and a `graph:connector`; Forge LLM; about 3-minute demo; install doc; Marketplace submission                                                              | **Ahead of us on Teamwork Graph**: their reads are wired, our adapter is not. Also ahead on install and video                                                                                |
| softkleenex/precedent                 | Checks new Jira issues on create; an MCP `check-plan` tool returning STOP / REVIEW for coding agents; a paraphrase knowledge base; frozen held-out eval sets; 2:54 demo; Devpost page | The closest match for the plan check. Ours adds CLEAR and UNCHECKED, never stops on a disputed record, compares ranges, and gates precision in CI                                            |
| LL4wliet/decision-tripwire            | Metric, JQL and field tripwires on decisions; hourly checks                                                                                                                           | We re-hear a ruling when a trigger fires; there is no scheduled re-check yet (gap)                                                                                                           |
| sohaibzahid197/tripwire               | Assumption checks with hourly runs and "Revisit" items                                                                                                                                | Same gap: scheduled re-check                                                                                                                                                                 |

_Inference:_ the field converged on "decision memory plus drift warning". Plans and coding agents are the next
front (specfence, softkleenex/precedent, harshkumarsingh12/precedent, thebigheadlab/countersign).

## D. Competitors without a located repository

- devpost.com/software/codegeist-decision-mcp: a project page seen in a search excerpt; no repository found.
- The LinkedIn submission post above: project not identified.

## E. Discovery confidence

| Channel             | Reached                   | Coverage                                                             | Confidence |
| ------------------- | ------------------------- | -------------------------------------------------------------------- | ---------- |
| GitHub search API   | Yes                       | Public repositories that mention "codegeist"; 30 cloned and measured | High       |
| Repository READMEs  | Yes (from clones)         | Self-descriptions, not verified by running anything                  | Medium     |
| Devpost gallery     | No (search excerpts only) | Two project pages                                                    | Low        |
| X, LinkedIn, Reddit | No (search excerpts only) | One post, content not retrieved                                      | Low        |
| YouTube             | No                        | Video links taken from READMEs only                                  | Low        |

## Competitive analysis

**Where ContextCourt leads (measured):** the largest codebase and test suite in the field (38.6k source lines; 671
tests against the next largest at 365 test cases), the only benchmark gates run against approach-class baselines
in CI (detection, handoff, resolution, scale, and now the plan check), closed-loop resolution that re-hears a
conflict instead of trusting a posted comment, and sealed, permission-filtered handoffs.

**Closed this session:** a pre-work plan gate. Competitors that have one (softkleenex/precedent, specfence) report
two outcomes; ours reports four and measures them: STOP precision 1.000 on every split, 0 broken plans cleared
in 284 checks, against 55 and 33 for the approach-class baselines.

**Where ContextCourt trails:**

1. **An installation link and a demo video under 5 minutes**, both required deliverables. specfence,
   demonjd2026-afk/precedent and softkleenex/precedent have both. This needs the owner's Forge credentials
   (CC-P0-4).
2. **Teamwork Graph actually wired**, for the Teamwork Graph bonus prize. demonjd2026-afk/precedent reads through
   Cypher; our adapter exists but is not called and the manifest has no `read:graph` scopes.
3. **Scheduled re-checks** (`scheduledTrigger`), which nine of the 30 declare.
4. **Forge LLM**, which seven declare. ContextCourt has no language-model dependency (none in `package.json` or
   `src/`): every verdict is deterministic and reproducible. A positioning choice, not a defect.
