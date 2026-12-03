# Seed plan: live demo data for a Codegeist judge site

Run through the Atlassian MCP connector (or by hand) **after** the site has:

1. a Jira space with key `CC` (Scrum or Kanban, any template), and
2. Confluence added to the site.

Every issue mirrors a sandbox scenario in `src/frontend/sandbox/sandboxEngine.ts`,
so the live result should match the sandbox result. Text is copied verbatim
because the normalizer is pattern-based. A reworded sentence can move a
VERIFIED verdict to INSUFFICIENT_EVIDENCE.

## Confluence (space `CC`, "ContextCourt decisions")

| Page title | Body (storage, one `<p>` per sentence) |
|---|---|
| Refund policy 2026 (decision record) | `<h2>Decision</h2><p>Refunds over $500 require finance approval.</p>` |
| Payments approval policy | `<p>High-value transfers require approval from the controller.</p>` |

## Jira (space `CC`)

| # | Type | Summary | Description | Comment | Links | Expected |
|---|---|---|---|---|---|---|
| 1 | Task | High-value transfer to new vendor | High-value transfers require approval from the controller before release. | Clarification from the team: this high-value transfer does not require additional approval. | — | VERIFIED_CONTRADICTION (direct) |
| 2 | Task | Ship the checkout redesign | The checkout redesign is ready for release. | Heads up: an open critical defect blocks the release of the checkout redesign. | — | VERIFIED (release readiness) |
| 3 | Task | Payments service on-call rotation | The payments service is owned by @alice. | After the re-org, owner of the payments service is @bob. | — | VERIFIED (ownership) |
| 4 | Task | Vendor payment approvals | The approval threshold for vendor payments is $10,000. | Per the finance sync, the approval threshold for vendor payments is $25k. | — | VERIFIED (incompatible requirements) |
| 5 | Task | Refund approval flow | Refunds must be additionally approved by finance. This policy supersedes the 2024 refund policy. | Refunds follow the 2024 refund policy and do not require additional approval. | — | VERIFIED (supersession) |
| 6 | Task | Small-transfer fast path | Transfers above $10,000 must be additionally approved by the controller. | Transfers below $1,000 do not require additional approval. | — | CONSISTENT (no false alarm) |
| 7 | Task | Vendor refund flow | Implement the vendor refund flow. Decision: see the linked Confluence page. | Clarification from the team: refunds over $500 do not require finance approval. | remote link → "Refund policy 2026" page | VERIFIED, cross-source (Jira + Confluence) |
| 8 | Epic | Payments controls epic | High-value transfers require approval from the controller. | — | — | — |
| 9 | Task (child of #8) | Ship the transfer screen | Ship the transfer screen for the payments epic. | This high-value transfer does not require approval. | parent = #8 | VERIFIED, cross-issue |

MCP operations: `createJiraIssue` (with `parent` for #9), `addOrEditJiraIssueComment`,
`createConfluenceContent`, `createJiraIssueRemoteIssueLink` (for #7).

## Two users

Separation of duties needs a second Atlassian user on the site: one drafts the
remediation and the other approves it.

## Seeded on 2026-12-03 (space `KAN`, "My Kanban Space")

The site already had space `KAN`, so the issues went there instead of `CC`.
All carry the label `contextcourt-demo`.

| Key | Row above | Engine result on the live text |
|---|---|---|
| KAN-1 | #8 epic | (decision source for KAN-9) |
| KAN-2 | #1 | VERIFIED, direct contradiction |
| KAN-3 | #2 | VERIFIED, release readiness |
| KAN-4 | #3 | VERIFIED, ownership |
| KAN-5 | #4 | VERIFIED, incompatible requirements |
| KAN-6 | #5 | VERIFIED, supersession |
| KAN-7 | #6 | CONSISTENT |
| KAN-8 | #7 | CONSISTENT until the Confluence page and remote link exist |
| KAN-9 | #9, parent KAN-1 | VERIFIED, cross-issue (weighed KAN-1) |

Still to do: the Confluence pages and the KAN-8 remote link, once Confluence is on the site.
