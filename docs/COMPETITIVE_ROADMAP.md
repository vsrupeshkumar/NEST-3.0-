# Competitive roadmap (2026-12-04)

Effort: S ≤ 1 day · M 2–5 days · L 1–3 weeks. Every exit condition must be shown by a command or a recorded live run.

## P0 · Core reliability

| Item                                            | User problem                                   | Approach                                                                                                   | Effort | Risk                                               | Exit condition                                                                        |
| ----------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| P0-1 Deploy and verify live                     | Nothing has run on a real site                 | Create Jira space `CC` and Confluence, then `forge deploy` + `install`, then seed (`scripts/seed-site.md`) | M      | Forge credentials and site setup are with the user | All 6 demo scenarios reproduced on the live site; the Passport built as a second user |
| P0-2 Live permission re-check for Passports     | Requesters may read less than whoever analyzed | Already implemented (`readableSourceIds`); verify with a restricted project                                | S      | Rate limits on issues with many sources            | A user without access gets only withheld ids; budget exhaustion fails closed (logged) |
| P0-3 Independently labeled benchmark            | Our numbers are self-labeled                   | 300 pairs labeled by two outside people, with kappa reported                                               | M      | Cost; label disagreement                           | Published dataset; P/R/FPR with intervals in README                                   |
| P0-4 Storage migration for Passport-era records | Schema changes break stored traces             | Versioned trace records with a migration test                                                              | S      | Low                                                | Old trace fixtures still draft passports                                              |

## P1 · Competitive parity

| Item                                      | User problem                                    | Approach                                                                                                  | Effort | Risk                                 | Exit condition                                                                      |
| ----------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------ | ----------------------------------------------------------------------------------- |
| P1-1 Signed Passports                     | A digest seal proves integrity, not who made it | Ed25519 site key held server-side; public key published in the app; `verifyPassport` checks the signature | M      | Key management and rotation on Forge | A forged passport with a recomputed digest fails verification                       |
| P1-2 Rovo action "hand off this decision" | Rovo users should not have to switch surfaces   | A read-only action calling `draftPassportFor`; sealing still in the UI                                    | S      | Rovo actions unverified live         | The Rovo agent returns a draft summary; `injection-governance` pins the action list |
| P1-3 Teamwork Graph references            | We run a parallel graph                         | Passport evidence carries Teamwork Graph ARIs when available                                              | M      | The API is in Preview                | Passport v2 schema with optional ARIs; sandbox unchanged                            |
| P1-4 Navigation simplification            | Eleven tabs                                     | Group into Decide (Courtroom, Review, Cases) · Share (Handoff) · Prove (Audit, Proofs) · Labs             | S      | Breaking deep links                  | Playwright journeys pass; first-time task under 3 clicks                            |
| P1-5 Approval notifications               | Second approvers miss pending work              | Jira comment mention or Forge notification on PENDING_APPROVAL                                            | S      | Notification noise                   | The approver sees the pending item without opening the app                          |

## P2 · Product differentiation

| Item                          | User problem                            | Approach                                                                                       | Effort | Risk                                | Exit condition                                                                              |
| ----------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| P2-1 Decision register (DACI) | Decisions are only mined, never written | Form for decision, reason, owner and approver, stored as evidence and defended by detection    | M      | Overlap with Simple Decision Log    | A written decision drives a verified finding when contradicted                              |
| P2-2 Off-boarding handoff     | Knowledge leaves with people            | Continuity's at-risk subjects → batch draft passports for the leaver to review                 | M      | Privacy of HR-adjacent data         | One click builds drafts for every single-holder decision                                    |
| P2-3 Better reason extraction | Reasons without a cue word are missed   | Propositional cue list plus optional LLM proposal that a human must accept (never auto-sealed) | M      | Hallucinated reasons                | Precision ≥ 0.9 on 100 labeled real pages, and 0 fabricated reasons sealed without approval |
| P2-4 Recipient replay         | Recipients cannot re-check a verdict    | "Re-check" button that re-runs the engine on the passport's quotes in the browser              | S      | Confusing when evidence is withheld | Replay agreement shown in the reader                                                        |
| P2-5 Handoff user study       | Benefit is unmeasured                   | Moderated study: raw thread vs Passport                                                        | M      | Recruiting                          | Time-to-answer and error rate with intervals                                                |

## P3 · Ecosystem and expansion

| Item                           | User problem                                       | Approach                                                                               | Effort | Risk                   | Exit condition                                                  |
| ------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------- | ------ | ---------------------- | --------------------------------------------------------------- |
| P3-1 Published Passport schema | Third parties cannot read passports                | JSON Schema from the zod definition, versioned, with an `npx` verifier                 | S      | Lock-in to v1 mistakes | Schema in the repo; external verifier passes the fixtures       |
| P3-2 Read-only MCP resource    | External AIs need passports without copy and paste | MCP resource returning sealed passports the user produced; no write tools              | M      | Overlaps Rovo MCP      | Claude or another MCP client lists and reads a passport         |
| P3-3 Slack and Teams evidence  | Decisions also drift in chat                       | Read-only connectors behind the same sanitizer and PII path                            | L      | Permissions and scale  | Cross-source finding Slack ↔ Confluence in the sandbox and live |
| P3-4 Signed transparency log   | Proving a passport existed at a time               | Append the seal digest to the tenant ledger (done) plus an optional external timestamp | M      | External dependency    | Offline proof of existence verifiable without ContextCourt      |

## Done this session (2026-12-04)

- Context Relay: Passport core, service, Forge resolvers, sandbox, Handoff UI, encryption, narration, dictation.
- Handoff benchmark with an invariant CI gate; 3 Playwright journeys.
- Fixed: a withheld side could leak through a finding's explanation (caught by a test before release).
- Fixed: the manifest contract test failed on a fresh clone.
