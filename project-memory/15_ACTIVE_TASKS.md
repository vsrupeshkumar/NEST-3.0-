# 15 — Active tasks

Back to [00](00_MASTER_CONTEXT.md). Update this file at the end of every session.
Deadline: **2026-12-22 12:00 PM PST** (unverified, see [13](13_CODEGEIST_REQUIREMENTS.md)).

## ▶ Exact next task
**CC-P0-1 — Fix the five deploy/runtime blockers with contract tests.**
Order: B-01 (audit `.getMany()` + non-thenable fake) → B-04 (viewerId) →
B-02 (`api.asUser().requestJira` + `route`) → B-03 (Rovo `(payload, context)`)
→ B-05 (manifest + SKILL.md). Then run every command in [00 §5](00_MASTER_CONTEXT.md)
and the manifest validator (expect 0 errors). Update [04](04_FEATURE_REGISTRY.md),
[11](11_KNOWN_BUGS_AND_LIMITATIONS.md), [16](16_DEVELOPMENT_SESSION_LOG.md).

## Backlog (priority order)
| ID | Task | Depends on | Blocked by user? |
|---|---|---|---|
| CC-P0-1 | Blockers B-01…B-05 + contract tests | — | no |
| CC-P0-2 | `npm audit fix`, CI manifest validation step | P0-1 | no |
| CC-P0-3 | `scripts/seed-jira.ts` for the six demo issues | P0-1 | no (runs later with user creds) |
| CC-P0-4 | Deploy + install on user's dev site; live smoke test; log Rovo payload shape | P0-1..3 | **yes — Atlassian account, `forge login`** |
| CC-P1-1 | Linked-issue evidence (depth 1, ≤10) + benchmark templates | P0-1 | no |
| CC-P1-2 | Confluence linked-page evidence | P1-1 | scope check on live site |
| CC-P1-3 | Continuous watch trigger + issue-panel badge | P0-4 | live test needs site |
| CC-P2-1 | Decision Experiments: labels + shadow A/B + Experiments tab | P0-1 | no |
| CC-P2-2 | Remediation A/B arm | P1-3, P2-1 | no |
| CC-P3-1 | Demo video, Devpost text, production install link | P0-4 | **yes** |
| CC-P3-2 | Teamwork Graph wiring (bonus) | P0-4 | scopes on live site |
| CC-H-1 | Hygiene: B-06 replay lock, B-07 execute rate limit, B-09 audit tail pointer, B-10, B-11 | P0-1 | no |

## User actions needed (parallel)
1. Create Atlassian account + developer site with Jira (and Confluence) — see [07 §How to connect](07_ATLASSIAN_INTEGRATIONS.md).
2. Create a second Atlassian user on the site (separation of duties demo needs two humans).
3. Enable Rovo on the site if available.
4. Decide the Codegeist category (Software Teams recommended).
5. Confirm Devpost rules in a browser (deadline, eligibility of code started 2026-10-27).
