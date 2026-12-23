# Context Relay: Context Passport v1 specification and security model

Code: `src/core/passport.ts` (format, review, seal, exports, encryption) · `src/memory/passport.ts` (shared service) ·
`src/resolvers/passport.ts` (Forge) · `src/frontend/views/Handoff.tsx` (UI) · tests in `tests/unit/passport.test.ts`,
`tests/integration/passport-live.test.ts`, `tests/unit/handoff-gate.test.ts`, `e2e/handoff.spec.ts`.

## Flow

```mermaid
sequenceDiagram
  actor S as Sender
  participant R as draftPassport / sealPassport (server)
  participant J as Jira / Confluence (asUser)
  participant K as Audit ledger
  actor X as Recipient (person or AI)
  S->>R: draft PAY-142
  R->>R: latest trace + findings + proposals + drift (stored)
  R->>J: can the SENDER read each source now?
  J-->>R: readable set (failures withhold)
  R-->>S: draft (withheld sides scrubbed)
  S->>S: review: exclude, audience, note, confirm
  S->>R: seal (review only, no body)
  R->>R: re-draft from storage, apply review, SHA-256 seal
  R->>K: passport_sealed (ids + seal, no text)
  R-->>S: sealed passport
  S->>X: file / Markdown / AI prompt (optional AES-256-GCM)
  X->>X: parse (strict schema), decrypt, verify seal, read
```

## Format (`kind: contextcourt.context-passport`, `version: 1`)

| Section         | Content                                                                                                            | Rule                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decision`      | statements, each with an `evidenceId`, or a `gap`                                                                  | Taken from findings (the more authoritative side: decision page, then issue body, then linked work, then comment); otherwise the most authoritative statement |
| `reason`        | sentences that state a reason, each with an `evidenceId`, or a `gap`                                               | Only sentences with a reason cue ("because", "so that", "rationale", …). Never inferred                                                                       |
| `evidence`      | id, role (decision / drift / supporting), source, quote (≤ 600 chars), `quoteDigest`, `injectionFlagged`           | Sanitized and PII-redacted at this boundary, even though ingestion already did both                                                                           |
| `withheld`      | id and reason                                                                                                      | not readable for the requester · access restricted at source · stale at source · excluded by reviewer · not relevant (context pack)                           |
| `timeline`      | stated / contradicted / superseded / analyzed / proposed / decided / executed / verified / context-changed         | Built from evidence dates and trace steps                                                                                                                     |
| `currentState`  | verdict (copied from the engine, never upgraded), plain label, resolution, findings, `contextChangedAfterAnalysis` | Resolution comes from proposal states                                                                                                                         |
| `nextAction`    | who, action, why                                                                                                   | Deterministic from state and audience                                                                                                                         |
| `openQuestions` | what the evidence cannot answer                                                                                    | e.g. missing reason, withheld side, context changed                                                                                                           |
| `provenance`    | generated and reviewed by and when, trace id, snapshot digest, engine                                              | External audience: person ids become `person-xxxxxx`                                                                                                          |
| `seal`          | `{ alg: "SHA-256", digest }` over the canonical body                                                               | Each quote also carries its own digest                                                                                                                        |

Exports: JSON (canonical), Markdown (markup escaped), an AI prompt (quotes fenced as data, rules to cite ids and say
"Not in the passport"), and a narration script of about a minute.

## Security model

| Threat                                   | Control                                                                                                        | Test                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Requester sees more than they may        | Every source re-checked as the requester; checks run against the tenant read budget and fail closed            | `passport-live` "re-checks every source"                   |
| Withheld side leaks through derived text | `scrubWithheld` replaces claim text **and** the finding explanation, in the draft and in the seal              | `passport` "never quotes a side the requester cannot read" |
| Sharing without looking                  | Seal refused unless `confirmed: true`; the server re-drafts and applies only the review                        | unit + live "refuses without review"                       |
| Client forges a body to be sealed        | The seal API accepts review fields only; the body comes from storage                                           | `sealPassportFor`                                          |
| PII in quotes or notes                   | `redactPii` at the passport boundary; note limited to 1,000 chars and redacted                                 | unit "redacts personal data in every export"               |
| Prompt injection via quotes              | Hidden characters stripped; quotes fenced in the AI prompt; flagged in the UI                                  | unit + `handoff-gate`                                      |
| Edit after sharing                       | Seal over the canonical body plus per-quote digests                                                            | unit "detects any edit"; gate 100%                         |
| Malicious import                         | zod schema with length caps, 512 KiB / 1 MiB limits, no evaluation, rendered as React text                     | unit "rejects anything that is not a passport"             |
| Interception in transit                  | Optional AES-256-GCM, key from PBKDF2-SHA256 (600,000 iterations), random salt and IV, passphrase of 12+ chars | unit "encrypts…"; e2e "only the right passphrase"          |
| Audit ledger becoming a data store       | Ledger holds `passport_sealed`, the issue, ids and a fingerprint of the seal; never text                       | live "ledger records the seal, not the text"               |
| Tenant crossing                          | All reads keyed by tenant; the site appears only as a hash prefix (`siteRef`)                                  | live "tenant-isolated"                                     |

## What it does not do (stated in the product text too)

- **No authorship proof.** A digest shows edits, not who sealed it. Confirm the seal with the sender over a separate
  channel. Signing is roadmap P1-1.
- **No revocation or expiry.** Once sent, a copy is a copy. `reviewBy` is advisory.
- **No ongoing permission enforcement.** The file was filtered to what the sender could read when it was made.
  Nothing re-checks the reader.
- **Not an access grant or authorization token.** It is never accepted as input to any write path.
- **Dictation privacy.** Browser speech recognition may send audio to the browser vendor's service. The UI says so,
  and the text is editable before sealing.
- **Nothing leaves the browser** unless the person downloads or copies it. There is no upload, no link and nothing in a URL.
