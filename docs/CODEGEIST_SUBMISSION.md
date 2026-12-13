# Codegeist 2026 submission pack

Everything needed to submit ContextCourt AI to Atlassian Codegeist 2026 on
Devpost: what the rules ask for, where the entry stands, the exact commands for
the steps that need an Atlassian account, the judge instructions, a demo video
script and shot list, and the Devpost text.

Checked against the official rules and the Devpost overview page on
2026-12-11. Re-read the rules page once more before you press Submit.

## Deadline

| What                     | When                                                       |
| ------------------------ | ---------------------------------------------------------- |
| Submission period closes | **Tue 22 Dec 2026, 12:00 PM PT** (Wed 23 Dec, 1:30 AM IST) |
| Judging                  | early January to early February 2027                       |

Devpost lets you edit a submission until the deadline, so submit a complete
draft early and update it.

## Requirements and where ContextCourt stands

| #   | Requirement (official rules)                                                                                         | Status                         | Notes                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 1   | Built on Forge and integrates at least one Atlassian product                                                         | Met in code                    | Forge app: Jira global page, issue panel, dashboard gadget, Jira and Confluence triggers, 3 Rovo agents, MCP server. |
| 2   | Existing projects must be significantly updated or rebuilt in Forge after the submission period opened (27 Oct 2026) | Met                            | Repo created 27 Oct 2026, active through 11 Dec 2026 (v0.13.0).                                                      |
| 3   | Installation link, created with "Start sharing your app" in the developer console                                    | **Missing**                    | Needs `forge deploy -e production` and the Sharing setting. See [Step 2](#step-2-create-the-installation-link).      |
| 4   | Detailed configuration instructions so judges can install and test                                                   | Ready to paste                 | [Judge instructions](#judge-instructions-paste-into-devpost) below.                                                  |
| 5   | Demo video under 5 minutes, public on YouTube, shows the app working                                                 | **Script ready, not recorded** | [Demo video](#demo-video-script-and-shot-list) below. Needs the live deployment for the Jira footage.                |
| 6   | No third-party trademarks or copyrighted music in the video without permission                                       | Plan                           | Use the repo's own film and royalty-free or no music.                                                                |
| 7   | Text description of features and functionality                                                                       | Ready to paste                 | [Devpost text](#devpost-text) below.                                                                                 |
| 8   | Explain how the project meets the main technical requirement (Forge)                                                 | Ready to paste                 | "How we built it" in the Devpost text.                                                                               |
| 9   | Select one category                                                                                                  | Decision for you               | Recommended: **Apps for Software Teams**.                                                                            |
| 10  | Bonus prizes: select and add a short write-up                                                                        | Ready to paste                 | Recommended: **Best Rovo agents** and **Best app with Atlassian MCP**. Live check needed first.                      |
| 11  | English, original work, open-source licences respected                                                               | Met                            | MIT licence; dependencies are open source.                                                                           |
| 12  | Working as described in the video and text                                                                           | **Not yet verified live**      | 783 / 783 tests pass locally (11 Dec 2026). Nothing has run on a live Atlassian site yet.                            |

### Bonus prizes: which to claim

The rules allow one Grand Prize **and** one Bonus Prize per submission, and you
can select more than one bonus category.

| Bonus                           | Claim?                | Why                                                                                                             |
| ------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------- |
| Best Rovo agents                | Yes, after live check | 3 `rovo:agent` modules, 14 reusable action modules other agents can call, 5 `rovo:skill` modules with SKILL.md. |
| Best app with Atlassian MCP     | Yes, after live check | `rovo:mcp` module exposing 14 tools, plus open-source skills in `skills/*/SKILL.md`.                            |
| Best Teamwork Graph integration | No                    | The adapter is fixture-tested only and not wired into any live path.                                            |
| Best Marketplace app            | No                    | No Marketplace listing or review ticket.                                                                        |

Only claim a bonus once you have seen the feature answer on your live site.

## Step 1: deploy to production

All of this needs your own Atlassian account, so it runs on your computer.

```bash
npm install -g @forge/cli@latest
```

```bash
forge login
```

```bash
git clone https://github.com/victrvondoom/ContextCourt--Atlassian-teams.git
cd ContextCourt--Atlassian-teams
npm ci
npm run build
```

```bash
forge lint
```

```bash
forge deploy --environment production
```

If `forge deploy` says the app id in `manifest.yml` is not yours, run
`forge register`. It writes a new app id into `manifest.yml`. Commit that
change, then deploy again.

Get the free Codegeist development site. Devpost asked every entrant on
11 Dec 2026 to use it instead of a normal Cloud trial, because Rovo may be
missing on trials. It comes with Jira, Confluence, Jira Service Management,
Rovo Enterprise and Studio, and lasts 90 days. Log in with an API token from
https://id.atlassian.com/manage/api-tokens when `forge login` asks.

```bash
forge site provision
```

Run it again any time to see the site URL. Then install the app there:

```bash
forge install --environment production --demo-site
```

```bash
forge install list
```

`forge install list` should show the production environment on the
development site. If you use another site instead, install with
`--site YOUR-SITE.atlassian.net --product jira` and again with
`--product confluence`.

## Step 2: create the installation link

The installation link only works for the production environment.

1. Open https://developer.atlassian.com/console/myapps/ and pick ContextCourt AI.
2. Open **Distribution** in the left menu and press **Edit**.
3. Choose **Sharing**. Do not choose "within your organization": judges install
   from their own sites.
4. Fill in the app details: name, vendor, privacy and security answers. The app
   stores Atlassian account IDs of the people who rule and approve, plus case
   and audit records, in Forge storage. Answer the personal data questions
   yourself, based on that.
5. Select **Jira** and **Confluence** as the Atlassian apps.
6. Save, then copy the **Installation link**.
7. Test it: open the link while signed in as another account on a second site
   and check the install works. Regenerating the link disables the old one, so
   paste the final link into Devpost only once.

Do not add a `licensing` section to `manifest.yml`. A paid app cannot be
shared with an installation link.

## Step 3: finish the demo site

The 9 demo issues (KAN-1 to KAN-9, label `contextcourt-demo`) were seeded on
an older site without Confluence or Rovo. Recreate them on the Codegeist
development site from the table in `scripts/seed-site.md`, then:

1. Confluence is already on the development site, at `/wiki`.
2. Create the page "Refund policy 2026 (decision record)" with the body
   "Refunds over $500 require finance approval."
3. Create the page "Payments approval policy" with the body
   "High-value transfers require approval from the controller."
4. Add a remote link from the "Vendor refund flow" issue to "Refund policy 2026".
5. Add a second user to the site. Separation of duties needs one person to
   draft the fix and another to approve it.
6. Check that Rovo Chat opens on the site. The agents need it.

Copy the text exactly. The normalizer is pattern based, so a reworded
sentence can change a verdict.

## Step 4: check it live before you record

| Check                                                                                              | Expected                                               |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Open "High-value transfer to new vendor", then the **ContextCourt** issue panel, and run the check | VERIFIED contradiction, both sides quoted              |
| Open "Small-transfer fast path"                                                                    | CONSISTENT, no false alarm                             |
| Open "Vendor refund flow" after the remote link exists                                             | VERIFIED, Jira and Confluence quoted                   |
| Prepare a fix as user A, approve as user B, apply                                                  | Comment lands, read-back VERIFIED, audit chained       |
| Approve your own fix as user A                                                                     | Refused (separation of duties)                         |
| Apps menu, **ContextCourt AI** global page                                                         | Dashboard with the open cases                          |
| Rovo chat, agent **ContextCourt Investigator**, "Investigate" plus the high-value transfer key     | Answer cites the description and the comment           |
| Rovo Studio, new agent, add the **ContextCourt MCP** tools, ask for a plan check                   | Tool runs and returns STOP, REVIEW, CLEAR or UNCHECKED |

Anything that fails here should not be in the video or the bonus write-up.

## Judge instructions (paste into Devpost)

> **Install**
>
> 1. Open the installation link and choose a site that has Jira and
>    Confluence. You need to be a site admin.
> 2. Approve the requested permissions (read Jira work, comment on issues only
>    after a second person approves, read linked Confluence pages, app storage).
>
> **Set up test data (5 minutes)**
>
> 3. Create a Confluence page with the body: "Refunds over $500 require finance
>    approval."
> 4. Create a Jira task "Vendor refund flow" with the description "Implement the
>    vendor refund flow. Decision: see the linked Confluence page." and add a
>    web link to that page.
> 5. Add this comment to the task: "Clarification from the team: refunds over
>    $500 do not require finance approval."
> 6. Optional: a second task with the description "High-value transfers require
>    approval from the controller before release." and the comment
>    "Clarification from the team: this high-value transfer does not require
>    additional approval."
>
> **Test**
>
> 7. Open the task and the **ContextCourt** panel. Press **Run check**. You get
>    a verified contradiction with both sides quoted and where each came from.
> 8. Press **Resolve**, rule on it, and prepare the fix. Ask a second user to
>    approve it; your own approval is refused on purpose. Apply it and watch
>    the read-back confirm the change.
> 9. Open **Apps > ContextCourt AI** for the dashboard and **Plan check**.
> 10. In Rovo chat, pick **ContextCourt Investigator** and ask "Investigate
>     ISSUE-KEY". In Rovo Studio, the **ContextCourt MCP** server exposes 14
>     tools to any agent.
>
> **No site?** The same engine runs in the browser over fictional data:
> https://victrvondoom.github.io/ContextCourt--Atlassian-teams/ (no account,
> nothing sent anywhere).

## Demo video: script and shot list

Target 3:00, hard limit under 5:00. Record at 1080p, browser zoom 110 %,
two browser profiles (user A and user B) signed in to the same site. Upload to
YouTube as **Public**. Use the repo's own film or no music.

| Time      | Shot                                                                                     | Voice-over                                                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:15 | The film's opening (`npm run preview`, Film view) or the landing page                    | "Your team decided something. Three weeks later the work says the opposite, and nobody notices. ContextCourt notices."                         |
| 0:15–0:30 | Confluence page "Refund policy 2026": "Refunds over $500 require finance approval."      | "Here is the decision, on record in Confluence."                                                                                               |
| 0:30–0:55 | Jira "Vendor refund flow", the comment, then the ContextCourt panel, **Run check**       | "And here is the work. ContextCourt reads both, as you, and finds a verified contradiction. Both sides are quoted, with where each came from." |
| 0:55–1:10 | Expand the evidence and the certificate                                                  | "No evidence, no verdict. Every claim it makes points back to text you can check."                                                             |
| 1:10–1:40 | **Resolve**: rule, prepare the fix as user A. Switch to user B, **Approve**, **Apply**   | "A person rules. A second person approves the change and the evidence it rests on. Only then does it write, and it reads the issue back."      |
| 1:40–1:55 | User A tries to approve their own fix: refused                                           | "The same person can't draft and approve. Agents can't approve at all."                                                                        |
| 1:55–2:10 | Teammate re-asserts the old claim, case shows **Reopened**                               | "If the drift comes back, the case reopens. A posted comment is never called resolved."                                                        |
| 2:10–2:30 | Apps > ContextCourt AI > **Plan check**, paste a plan that breaks the rule: **STOP**     | "Before work starts, Plan check tells a person or a coding agent whether a plan breaks a decision on record."                                  |
| 2:30–2:50 | Rovo chat, **ContextCourt Investigator**, "Investigate" plus the high-value transfer key | "The same engine is a Rovo agent, and an MCP server with 14 tools any agent can call."                                                         |
| 2:50–3:00 | Dashboard, then the README stats line                                                    | "Built on Forge: Custom UI, Jira and Confluence triggers, user-scoped reads, Forge storage. 783 tests, benchmark precision 1.000."             |

Shots to capture before editing: the Confluence page, "Vendor refund flow" before and after,
the panel verdict, the two-user approval, the refusal, the reopen, Plan check
STOP, the Rovo answer, the dashboard. Keep each shot short and cut the waiting.

## Devpost text

**Tagline:** Your team decided. ContextCourt notices when the work drifts.

**Inspiration**
Teams decide things in Confluence pages, epics and comments. Weeks later the
work quietly says the opposite: a comment waives an approval, a requirement
changes owner, a threshold moves. Nobody is lying; the context just drifted.
We wanted Jira to notice, show both sides, and let the right people fix it
without an AI writing anything on its own.

**What it does**

- Weighs what the team decided (description, parent epic, linked issues,
  linked Confluence pages) against what the work now says, and reports a
  verified contradiction only when both sides are quoted. No evidence, no
  verdict.
- Close the loop: a person rules, a second person approves the change and the
  evidence it rests on, ContextCourt applies it, reads the issue back, and
  reopens the case if the old claim returns.
- Plan check: before work starts, a person or a coding agent can ask whether a
  plan breaks a decision on record: STOP, REVIEW, CLEAR or UNCHECKED.
- Context Relay hands a decision to the next owner without leaking what they
  should not see.
- Scales to long threads: a 2,000-comment issue in 0.36 s, thousands of
  pairwise findings folded into the few questions people actually disagree on.

**How we built it**
ContextCourt is a Forge app (Node 24 runtime) with a Custom UI built in React
and Vite. Modules: a Jira global page, an issue panel and a dashboard gadget;
triggers on Jira comments and issue updates and on Confluence page edits;
three Rovo agents backed by 14 Forge actions and five Rovo skills; and a
`rovo:mcp` server that exposes the same 14 tools. All reads run as the user,
so a page someone cannot see is never used as evidence. Writes need
`write:jira-work` only to apply a fix that a second human approved, bound to a
digest of the change and spent once. Cases, approvals and a hash-chained audit
ledger live in Forge storage. The engine is plain TypeScript, so the same code
runs in the browser sandbox for anyone without a site.

**Rovo agents bonus**
ContextCourt Investigator, Experiments and Continuity are `rovo:agent`
modules. Their actions (check a plan, investigate an issue, get evidence,
prepare a fix, search team memory, and more) are reusable `action` modules
any Rovo agent can use, and five `rovo:skill` modules ship real SKILL.md
files. Agents can investigate and prepare; only people approve.

**Atlassian MCP bonus**
The `rovo:mcp` module "ContextCourt MCP" exposes 14 tools, from
`contextcourt-check-plan` to `contextcourt-get-resolution-proof`, so a coding
agent can check its plan against the team's decisions before it writes code.
The open-source skills in `skills/` show agents how to use them.

**Challenges**
Being strict about evidence without missing real conflicts; keeping an AI
from ever writing without two humans; and long Jira threads where every pair
of comments can disagree.

**Accomplishments**
783 automated tests; a 260-scenario benchmark with precision 1.000 and a
false-positive rate of 0.000; zero false "resolved" in 11 hard cases; 284 plan
checks with no broken plan cleared.

**What's next**
Teamwork Graph reads for wider evidence, scheduled re-checks of past rulings,
and a Marketplace listing.

**Built with:** Atlassian Forge, Jira, Confluence, Rovo, TypeScript, React,
Vite, Vitest, Playwright.

## Before you press Submit

- [ ] Production deploy done and installed on your site (Step 1)
- [ ] Installation link copied and tested from a second site (Step 2)
- [ ] Every row in Step 4 seen working live
- [ ] Video under 5 minutes, public on YouTube, link pasted
- [ ] Category and bonus prizes selected, write-ups pasted
- [ ] Judge instructions and installation link pasted
- [ ] Repo link: https://github.com/victrvondoom/ContextCourt--Atlassian-teams
- [ ] Submitted before Tue 22 Dec 2026, 12:00 PM PT (Wed 23 Dec, 1:30 AM IST)
