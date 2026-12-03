# 13 — Codegeist 2026 requirements

Back to [00](00_MASTER_CONTEXT.md).

**Source quality warning:** the official Devpost page
(codegeist2026.devpost.com) returned HTTP 403 to automated fetch on
2026-12-03. Everything below comes from search-result summaries of Devpost and
secondary sites (launchpanda.dev, reconscribe.com, dapp.ing,
devgrantsdaily.com, hack123). **[INFERENCE — verify on Devpost in a browser
before submitting.]**

| Item                                | Reported value                                                                                                                    | Our status                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Theme                               | "Build with context. Ship with confidence."                                                                                       | Strong fit                                                                                                              |
| Deadline                            | **2026-12-22, 12:00 PM PST (20:00 UTC)** (one source says Dec 23)                                                                 | 19 days from 2026-12-03                                                                                                 |
| Platform                            | Must be a **Forge app** integrating ≥1 of Jira, Confluence, JSM, Bitbucket, Teamwork Graph, Rovo                                  | Forge app, Jira + Rovo — but **not deployable yet** (B-05)                                                              |
| Deliverables                        | **Installation link** + public **demo video < 5 min** (+ Devpost description, repo presumably)                                    | No install link; film (36 s) exists, needs live footage                                                                 |
| Categories                          | Apps for Software Teams · Apps for Business Teams · Apps for Specialized Industries ($15k/$8k/$5k each)                           | Recommend **Software Teams** (release readiness, ownership) — or Business Teams (approvals/finance) [decision for user] |
| Bonus prizes (6 × $1.5k each group) | Best app with Atlassian MCP; Best apps with Teamwork Graph integration; Rovo/agents; Marketplace-published (names vary by source) | MCP + Rovo declared but broken; TWG not wired; no Marketplace listing                                                   |
| Judging (20% each)                  | Technological implementation ("genuine, working, non-trivial"), Design, Potential impact, Originality/Idea, Presentation          | Tech: strong core, but **must work live**; Design: strong (new UI + film); Presentation: film + landing                 |
| Judging period                      | 2027-01-05 → 2027-02-03; winners ~2027-02-15                                                                                      | —                                                                                                                       |

## Submission checklist (derived)

- [ ] P0 blockers fixed, `forge lint` clean ([15](15_ACTIVE_TASKS.md))
- [ ] Deployed to production environment and installable; distribution/sharing link generated (`forge deploy -e production`, Developer Console → Distribution) [UNKNOWN exact link type Devpost wants]
- [ ] Seeded demo site with the six scenarios
- [ ] Rovo agent answering live (for agent/MCP bonus)
- [ ] Teamwork Graph used in a real path (for TWG bonus) — optional
- [ ] Demo video < 5 min: problem (film) → live Jira issue panel → Rovo agent → approve/execute/verify → audit chain → benchmark
- [ ] README "Try it" section + judge instructions
- [ ] Eligibility rules on pre-existing code — [UNKNOWN]; repo created 2026-10-27, first commit 10-28.
