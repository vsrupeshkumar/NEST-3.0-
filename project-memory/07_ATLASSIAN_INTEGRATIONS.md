# 07 — Atlassian integrations (truth table + how to connect a site)

Back to [00](00_MASTER_CONTEXT.md).

## Truth table

| Integration                                                       | In repo?       | SDK / API                                          | Auth                                                                 | Scopes                             | Runs today?                                      | Tested?            |
| ----------------------------------------------------------------- | -------------- | -------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------ | ------------------ |
| Forge app (Custom UI global page + issue panel)                   | yes            | `manifest.yml`, `@forge/resolver`, `@forge/bridge` | Forge platform                                                       | —                                  | **No — manifest invalid (11 errors)**            | build only         |
| Jira REST v3 reads                                                | yes            | `@forge/api` top-level `requestJira`               | **`provider:'none'`** (anonymous) — code comments wrongly say asUser | `read:jira-work`, `read:jira-user` | No                                               | with fake fetcher  |
| Jira REST v3 writes (comment / issue)                             | yes            | same                                               | same (anonymous)                                                     | `write:jira-work`                  | No                                               | with fake fetcher  |
| Forge KVS                                                         | yes            | `@forge/kvs`                                       | app                                                                  | `storage:app`                      | cases/proposals: code correct; **audit: broken** | with thenable fake |
| Rovo agent + 6 actions                                            | yes            | `rovo:agent`, `action`                             | `(payload, context)`                                                 | —                                  | **No** (handler shape + key length)              | logic only         |
| Rovo MCP (`rovo:mcp`)                                             | yes            | manifest                                           | —                                                                    | —                                  | No (same functions)                              | no                 |
| Rovo skills                                                       | yes            | `skills/*/SKILL.md`                                | —                                                                    | —                                  | No (`allowed-tools` format)                      | no                 |
| Teamwork Graph                                                    | adapter only   | intended `api.asUser().requestTeamworkGraph`       | user                                                                 | not declared                       | **Not wired**                                    | adapter w/ fake    |
| Confluence                                                        | no (type only) | —                                                  | —                                                                    | —                                  | —                                                | —                  |
| Bitbucket, JSM, webhooks/triggers, OAuth 2.0 3LO, Atlaskit/UI Kit | no             | —                                                  | —                                                                    | —                                  | —                                                | —                  |
| Marketplace packaging                                             | no             | —                                                  | —                                                                    | —                                  | —                                                | —                  |

## Confirmed blockers (with evidence)

### B-05 Manifest fails Forge validation [FACT]

Command (mirrors `forge lint`): see [00 §5](00_MASTER_CONTEXT.md). Output:

1. `The function key exceeds 23 characters: 'agent-prepare-remediation'` and `'agent-get-approval-status'`.
2. 7× `function handler property 'src/…' cannot find associated file` — Forge resolves handlers **relative to `src/`**; must be `resolvers/index.handler`, `rovo/index.getCaseHandler`, ….
3. 2× `Skill … frontmatter field 'allowed-tools' does not match manifest dependencies.tools` — the value must be **space-delimited** (`skills/*/SKILL.md` line 4 uses a comma).
   Verified fix: a scratch copy with (handler prefix removed, keys shortened to ≤23
   chars, space-delimited `allowed-tools`) validates with **0 errors** and 1 warning
   ("SKILL.md should document how it uses each tool").
   `docs/ENGINEERING_COMPLETION_REPORT.md:264` ("ET-317 Forge lint guidance — app-id note only") is **wrong**.

### B-02 Anonymous Jira requests [FACT for SDK behaviour; runtime INFERENCE high]

`src/resolvers/index.ts:9` imports top-level `requestJira`;
`node_modules/@forge/api/out/api/fetch.js:193` defines it as
`__fetchProduct({ provider: 'none', remote: 'jira' })`, while `asUser()` uses
`provider: 'user'` (`:197`) and `asApp()` `provider: 'app'` (`:208`).
Fix: `import api, { route } from '@forge/api'` → `api.asUser().requestJira(route\`/rest/api/3/issue/${key}\`)`
for user-scoped reads (product promise: permission-scoped evidence) and
decide explicitly whether writes run asUser (approver identity in Jira history;
recommended) or asApp.

### B-03 Rovo handler argument shape [FACT from official docs]

Docs (developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/):
handler is `fn(payload, context)`; action **inputs are top-level keys of
`payload`**; `payload.context` holds `cloudId`, `moduleKey`, and `jira.{issueKey,
projectKey,…}`; "The `context` contains the user's `accountId`" (exact path not
shown — [UNKNOWN], community reports `payload.context.accountId`; log it on first deploy).
Current code: `investigateIssueHandler = async (req) => investigateIssue({ payload: req.payload, context: req.context })`
and `tenantContext` reads `context.context.cloudId` → always `UNAUTHENTICATED`.

### B-01 Audit store query (affects every write path) — see [11](11_KNOWN_BUGS_AND_LIMITATIONS.md).

### B-04 Live Execute never enabled — see [11](11_KNOWN_BUGS_AND_LIMITATIONS.md).

## Atlassian-native value proposition (recommendation)

The strongest native story is **Jira-first**: the issue panel shows a verdict
for the issue you are looking at; the Rovo agent explains it; approved
remediation is written back into Jira with a trace marker; and — the missing
piece — **decisions stored in Confluence pages and linked Jira issues become
evidence** (that is where "the team decided"). Teamwork Graph is the
hackathon-bonus-aligned way to discover those related objects. Do not add
Bitbucket/JSM until the Jira+Confluence loop works live.

## How to connect the user's Atlassian site (do this AFTER P0 fixes)

1. Create an Atlassian account and a free **developer site** (go.atlassian.com/cloud-dev) with Jira (and Confluence for P1).
2. Create an API token at id.atlassian.com → Security → API tokens (used only by the CLI; never commit it).
3. `npm install -g @forge/cli` then `forge login` (email + API token).
4. In the repo: `forge register` — **creates a new app id** and rewrites `app.id` in `manifest.yml`. The current id `c4afe958-…` belongs to an unknown account [UNKNOWN]; registering under the user's account is expected.
5. `npm ci && npm run build` (dist is gitignored and must exist before deploy).
6. `forge lint` → must be clean. `forge deploy -e development`.
7. `forge install -e development --site <your-site>.atlassian.net --product jira` (and accept scopes).
8. Seed issues PAY-142 / REL-88 / OPS-12 / FIN-300 / POL-24 / PAY-150 with the fixture texts from `src/frontend/sandbox/sandboxEngine.ts` (a `scripts/seed-jira` helper is planned — [15](15_ACTIVE_TASKS.md)).
9. `forge tunnel` for live debugging; `forge logs -e development` to confirm Rovo payload shape and accountId path.
10. Rovo must be enabled on the site for the agent; Teamwork Graph needs its scopes declared (P1).

In this cloud session the CLI can be run only if the user supplies credentials
through the environment's secret mechanism — never paste tokens in chat.
