# 15 — Active tasks

Back to [00](00_MASTER_CONTEXT.md). Update this file at the end of every session.
Deadline: **2026-12-22 12:00 PM PST** (unverified, see [13](13_CODEGEIST_REQUIREMENTS.md)).

## ▶ Exact next task

**CC-P0-4: deploy and install on `ruphexstores.atlassian.net`, then seed it.**
Blocked on the user: create a Jira space with key `CC` (software, company- or
team-managed), add Confluence to the site, and provide Forge credentials
(email + API token) through the secure credential form, never in chat.
The seed plan is in `scripts/seed-site.md`. P0-1, P0-2, P1-1 and P1-2 are done
(commits `e2ec42f`, `53f295b`).

## Backlog (priority order)

| ID      | Task                                                                                                         | Depends on | Blocked by user?                           |
| ------- | ------------------------------------------------------------------------------------------------------------ | ---------- | ------------------------------------------ |
| CC-P0-1 | ✅ DONE `e2ec42f` Blockers B-01…B-05 + contract tests                                                        | —          | no                                         |
| CC-P0-2 | ✅ DONE `e2ec42f` `npm audit fix`; manifest validated in the contract test                                   | P0-1       | no                                         |
| CC-P0-3 | Seed plan `scripts/seed-site.md` (run through the Atlassian MCP connector)                                   | P0-1       | **yes: needs space `CC` + Confluence**     |
| CC-P0-4 | Deploy + install on user's dev site; live smoke test; log Rovo payload shape                                 | P0-1..3    | **yes — Atlassian account, `forge login`** |
| CC-P1-1 | ✅ DONE `53f295b` Linked-issue + parent evidence (depth 1, ≤10)                                              | P0-1       | no                                         |
| CC-P1-2 | ✅ DONE `53f295b` Confluence linked-page evidence (≤5 pages, `read:page:confluence`)                         | P1-1       | live check pending                         |
| CC-P1-3 | Continuous watch trigger + issue-panel badge                                                                 | P0-4       | live test needs site                       |
| CC-P2-1 | ✅ DONE (Dec 3) Decision Experiments tab + governed readout; **remaining:** engine shadow A/B on live labels | P0-1       | no                                         |
| CC-L-1  | ✅ DONE (Dec 3) Knowledge Continuity + Case Rooms + `bench:compare`                                          | —          | no                                         |
| CC-L-2  | Live check of Labs resolvers + 4 new Rovo actions; Flagsmith write (optional)                                | P0-4       | **yes**                                    |
| CC-P2-2 | Remediation A/B arm                                                                                          | P1-3, P2-1 | no                                         |
| CC-P3-1 | Demo video, Devpost text, production install link                                                            | P0-4       | **yes**                                    |
| CC-P3-2 | Teamwork Graph wiring (bonus)                                                                                | P0-4       | scopes on live site                        |
| CC-H-1  | Hygiene: B-06 replay lock, B-09 audit tail pointer, B-10, B-11                                               | P0-1       | no                                         |

## User actions needed (parallel)

1. Create Atlassian account + developer site with Jira (and Confluence) — see [07 §How to connect](07_ATLASSIAN_INTEGRATIONS.md).
2. Create a second Atlassian user on the site (separation of duties demo needs two humans).
3. Enable Rovo on the site if available.
4. Decide the Codegeist category (Software Teams recommended).
5. Confirm Devpost rules in a browser (deadline, eligibility of code started 2026-10-27).
