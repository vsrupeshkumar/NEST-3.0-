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

## Done 2026-12-11

Plan check (0.13.0): core, resolver, Rovo action + MCP tool + skill, tab, sandbox, benchmark + gate, e2e.
Competitor research: [docs/COMPETITOR_RESEARCH_2026-12-11.md](../docs/COMPETITOR_RESEARCH_2026-12-11.md).

## Done 2026-12-04

Context Relay (Context Passports): core, service, Forge resolvers, sandbox, Handoff UI, benchmark + gate, e2e.
The full roadmap is in [docs/COMPETITIVE_ROADMAP.md](../docs/COMPETITIVE_ROADMAP.md). Next after deploy: P1-1 signed
passports, P1-2 Rovo "hand off" action, P1-4 navigation grouping.

## Backlog (priority order)

1. Demo video under 5 minutes (needs the deployed app; required deliverable).
2. Wire Teamwork Graph reads (`integrations/teamworkGraph.ts` + `read:graph:*` scopes) for the TWG bonus prize.
3. Run the plan check on Jira issue create/update (trigger) and comment the verdict for the reporter.
4. Scheduled re-check of rulings and decisions (`scheduledTrigger`).

## User actions needed (parallel)

1. Create Atlassian account + developer site with Jira (and Confluence) — see [07 §How to connect](07_ATLASSIAN_INTEGRATIONS.md).
2. Create a second Atlassian user on the site (separation of duties demo needs two humans).
3. Enable Rovo on the site if available.
4. Decide the Codegeist category (Software Teams recommended).
5. Confirm Devpost rules in a browser (deadline, eligibility of code started 2026-10-27).
