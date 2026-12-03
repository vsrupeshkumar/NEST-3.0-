# Privacy, data and retention

Authoritative for what ContextCourt stores, where, for how long, and how it
is erased. Verified against the code on 2026-12-03.

## Where data lives

All data is stored in **Forge storage (KVS) of the installing site**, under
keys prefixed by the site's cloud id. Data residency follows Atlassian's
Forge hosted-storage residency for that site; ContextCourt runs no servers of
its own and sends no data outside Atlassian, except to Flagsmith when (and
only when) an administrator configures it for experiment launches.

## What is stored

| Record                                             | Contains source text?                                              | Personal data                             |
| -------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| Findings, certificates, cases, proposals           | Yes: the two quoted statements (after PII redaction)               | Author display names on knowledge records |
| Knowledge graph facts (`kgf:`), entities (`kge:`)  | Yes: the statement (redacted)                                      | Stated-by display name                    |
| Operating-loop runs and events (`osrun:`, `osev:`) | Step outputs can quote statements                                  | Requester / approver account ids          |
| Audit ledger (`audit:`)                            | **No.** Actor account id, action, target id, evidence ids, digests | Atlassian account ids                     |

Emails, phone numbers, card numbers, IBANs, Aadhaar and PAN numbers, and
secrets are redacted before anything is stored (`src/security/pii.ts`).
Personal **names are not redacted**.

## Erasure

An administrator can forget a Jira issue, comment or Confluence page (Operate
→ Governance → Forget a source). This removes every derived record that quotes
the source or one of its evidence ids: graph facts, findings, certificates,
proposals, precedents, decision traces, knowledge records, runs and events;
cases lose the erased findings (`src/os/erasure.ts`, tested in
`os-service.test.ts`: no derived record still contains the source text). A
tombstone records who, when, why and a digest of what was removed.

**Limitation:** the audit ledger is a hash chain and is not rewritten; that
would break tamper evidence. It holds no source text, but it does hold account
ids, target ids (issue keys) and evidence ids. Fully erasing a person's
account id from the ledger is not supported; the defensible position is that
the ledger is a security log kept under legitimate interest, which the
installing organization must confirm for its jurisdiction.

## Retention

- Finished operating-loop runs and their events: an administrator can delete
  those older than N days (Operate → Governance → Storage and retention).
  Running and waiting runs are never purged. This is manual; there is no
  scheduled purge yet.
- Execution locks expire through a storage TTL (120 s).
- Everything else is kept until erased or the app is uninstalled (Forge
  removes app storage on uninstall).

## Not done yet (marketplace)

Data-residency migration support, a published privacy policy URL, a security
questionnaire (CAIQ-lite), support SLAs and storage schema migrations are not
in place. See `docs/HARDENING_REPORT.md`.
