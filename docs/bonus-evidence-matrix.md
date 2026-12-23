# Bonus prize evidence matrix (updated 2026-10-28)

The official rules (checked 2026-12-11) allow one Grand Prize and one Bonus
Prize per submission, and more than one bonus category can be selected. Claim
A and B once they answer on the live site; do not claim C or D. See
[CODEGEIST_SUBMISSION.md](CODEGEIST_SUBMISSION.md).

## A — Best Agents (Rovo)

| Requirement                                       | Status                                                 |
| ------------------------------------------------- | ------------------------------------------------------ |
| Deployed `rovo:agent` (ContextCourt Investigator) | IMPLEMENTED — UNVERIFIED (manifest + prompt + actions) |
| Reusable Forge `action` modules (6)               | IMPLEMENTED — UNVERIFIED                               |
| `rovo:skill` modules (2, real SKILL.md)           | IMPLEMENTED — UNVERIFIED                               |
| Live invocation in an Atlassian tenant            | BLOCKED — EXTERNAL ACTION REQUIRED                     |

## B — Best App with Atlassian MCP

| Requirement                                                                                                      | Status                             |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Valid `rovo:mcp` module (≤50 tools, real action keys)                                                            | IMPLEMENTED — UNVERIFIED           |
| Tool contracts (get-case, investigate-issue, get-evidence, get-impact, prepare-remediation, get-approval-status) | IMPLEMENTED — UNVERIFIED           |
| Live tool call by a Rovo Studio agent                                                                            | BLOCKED — EXTERNAL ACTION REQUIRED |

## C — Best Teamwork Graph Integration

| Requirement                                            | Status                             |
| ------------------------------------------------------ | ---------------------------------- |
| `TeamworkGraphAdapter` with documented curated queries | VERIFIED LOCALLY (fixture tests)   |
| Granular scopes + permission-aware errors              | IMPLEMENTED — UNVERIFIED           |
| Live authorized graph request                          | BLOCKED — EXTERNAL ACTION REQUIRED |

## D — Best Marketplace Published App

| Requirement                               | Status                           |
| ----------------------------------------- | -------------------------------- |
| Marketplace listing                       | NOT STARTED                      |
| Developer/partner account, listing assets | NOT STARTED                      |
| Installable production app                | BLOCKED (needs Forge deployment) |
