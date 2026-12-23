# Closed-loop resolution ("re-hearing") — design

Date: 2026-12-08 · Status: approved for build (owner asked for autonomous, maximum-effort work) · Target release: 0.10.0

## 1. Why

The 2026-12 review of 62 public Codegeist repositories found that ContextCourt's detection, two-person
approval and audit ledger are at or above the field, but its loop stops one step short. Today:

```
detect → propose → approve → write a comment / create an issue → read back that the write landed
```

The read-back proves the _write_ happened. It does not prove the _disagreement_ is gone. A competitor
that "resolves" a conflict by posting a comment would report the same green tick. The reviewers' bar is:

> Show the disagreement, get the responsible owner's decision, update the approved source, and prove
> whether the original conflict is resolved. Creating a follow-up issue or successfully posting a comment
> should not be presented as proof that the original conflict is resolved.

The closest competitors each own one piece of that loop: HandoffIQ (a clear path to an agreed
resolution), Tether (current vs superseded decisions, scope), the Precedent projects (exceptions,
enforcement), SpecFence (repeatable checks traced to rules), TraceGate (evidence changing after approval,
fresh check before applying), Groundcheck/AssureLoop (honest handling of missing or inaccessible
information). This package makes ContextCourt the one product that closes the whole loop, and measures it.

## 2. Goals

1. **Ruling.** For a finding, state which claim is current and why (explicit supersession, decision-record
   authority, requirement over chatter, recency), let a person choose, and record the choice as a ruling:
   uphold one side, or grant a time-boxed exception.
2. **Responsible approval bound to evidence.** The ruling is approved by a second person. The approval is
   bound to the exact change (existing payload digest) **and** to the evidence it was made on (new evidence
   fingerprint). Before anything is written, the cited sources are re-read; if they changed since approval,
   execution is refused ("stale approval").
3. **Apply the change to the approved source.** Two concrete writes:
   - `correct_requirement`: edit the Jira issue description so the requirement states the ruled decision
     (text replaced in the ADF; refused when the sentence cannot be replaced safely);
   - `record_ruling`: post an authenticated ruling notice that supersedes overruled _historical_ claims
     (comments). A notice never "fixes" a living document (description, decision page).
4. **Re-hearing (resolution proof).** After the write, re-read every source, rebuild evidence, re-run the
   real engine with authenticated rulings applied, and decide — per the original _question_, not per write —
   whether the disagreement is gone. Verdicts:
   - `RESOLVED` — mode `source_corrected`, `superseded_by_ruling` or `exception_in_force`;
   - `ORDER_PENDING` — a living source (e.g. the decision page) still states the overruled claim; the
     correction is ordered, not done;
   - `STILL_CONFLICTING` — the disagreement is still there;
   - `REOPENED` — it was resolved (or pending) at an earlier hearing and now is not: a new comment re-asserts
     the overruled claim, the ruled decision changed in its source, an overruled comment was edited, or an
     exception expired;
   - `CANNOT_CONFIRM` — a source the ruling rests on cannot be read, or the ruled decision is no longer stated
     anywhere readable. Unreadable is never counted as resolved.
     The write read-back stays and is shown separately: _write landed_ ≠ _conflict resolved_.
5. **Reopen on change.** The existing Jira comment/update trigger marks rulings on that issue "re-hearing
   due". The next hearing (opening the case, the button, or the sandbox simulation) can move a resolved
   case to `REOPENED`.
6. **Hard cases in detection.** Legitimate exceptions (named grantor; honoured until expiry; an exception
   with no grantor or an expired one is a _potential_ conflict, never silently excused), disjoint
   environment scope ("in staging" vs "in production" is not a conflict), hedged wording ("I think",
   "probably") never verifies.
7. **Measure it.** A labelled hard-case resolution benchmark run on the real code, against the method
   classes competitors use (action-success, naive re-run, unbound approval), enforced in CI:
   ContextCourt false-resolved = 0.

## 3. Non-goals and anti-goals

- No Confluence writes. The app keeps read-only Confluence scope; a ruling against a decision page becomes
  an `ORDER_PENDING` correction order for the page owner, and the re-hearing proves when it is done.
- No new LLM in the verdict path. Ruling recommendations, notices and re-hearings are deterministic.
- Anti-goal: ever reporting `RESOLVED` because a write succeeded, because a source disappeared, or because a
  marker appeared in text. Each of these is a benchmark case that must not be counted as resolved.
- Anti-goal: an agent ruling. Rovo gets a read-only `contextcourt-get-resolution-proof` action; drafting a
  ruling is a UI action by a person, approval and execution stay human and separate.
- Anti-goal: rewriting other people's comments. Historical comments are superseded, never edited.

## 4. Approaches considered

| Approach                                                       | What it is                                                                                                                                                                                                                                                                             | Trade-off                                                                                                                                                                  | Verdict                                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A. Re-run analysis after the write; "resolved" when no finding | Cheap, reuses the engine                                                                                                                                                                                                                                                               | A source that became unreadable looks resolved; a ruling comment that quotes both claims looks like a new conflict; cannot tell "pending correction" from "still disputed" | Rejected — this is the "naive re-run" baseline in the benchmark |
| B. Trust the write: resolved when the write is read back       | What most competitors ship                                                                                                                                                                                                                                                             | Exactly what reviewers called out                                                                                                                                          | Rejected — "action-success" baseline                            |
| C. **Question-level re-hearing with authenticated rulings**    | Rulings are stored with the approved proposal; notices are authenticated by stored proposal **and** text digest; re-hearing re-reads, applies valid rulings, re-runs the engine and judges the original question, separating living from historical sources and unreadable from absent | More code (ruling store, authentication, verdict rules)                                                                                                                    | **Chosen**                                                      |

## 5. Design

### 5.1 Questions and claims (`src/core/ruling.ts`)

A _question_ is what is being disagreed about: `predicate + subject + condition + environment`. Two claims
are on the same question when predicates match, subjects are compatible, conditions overlap and
environments are not disjoint (the same rules candidate generation uses). A claim's _answer_ is its object
(`true`/`false`, a value, an owner). A claim is recovered from a finding's quoted statement by normalizing
that one sentence (deterministic; the same sentence always yields the same proposition).

### 5.2 Which decision is current (`src/core/authority.ts`)

`assessAuthority(sides)` scores each side of a finding: explicit supersession (decisive), a decision record
(Confluence page or linked issue titled decision/policy/ADR/standard/RFC) over a requirement over a
comment, recency only as a tie-breaker between sources of the same kind. Output: recommended side or
`null` ("needs the decision owner"), with the reasons. Advisory only — the person rules.

### 5.3 Rulings

```
Ruling { id, tenantId, issueKey, caseId, findingId, kind: 'uphold'|'exception',
         question, ruled: ClaimRef, overruled: ClaimRef[], expiresAt?, rationale,
         recommendation: {side, followed}, createdAt }
ClaimRef { statement, answer, evidenceId, sourceObjectId, sourceSystem,
           sourceKind: 'requirement'|'comment'|'decision_record'|'linked_issue'|'other',
           living: boolean, textDigest }
```

`overruled` holds every claim on the question that opposes the ruled answer at drafting time (not just
the finding's pair). The ruling is part of the proposal payload, so the payload digest binds it.

**Notices.** `record_ruling` posts a deterministic notice carrying `[contextcourt:<proposalId>]`. After the
read-back, the digest of the notice _as evidence_ (sanitized, redacted) is stored on the proposal. A record
is an authenticated notice only if (a) its marker names a stored, executed proposal with a ruling in this
tenant and (b) its evidence text digest equals the stored one. Authenticated notices are excluded from
claim extraction. A forged or edited notice is ordinary untrusted text.

**Applying rulings** (`applyRulings`, used by every analysis and every re-hearing): a ruling is _valid_
while its ruled source still states the ruled answer, and (for `exception`) before `expiresAt`. A valid
ruling removes overruled claims from **historical** sources whose text digest is unchanged. Living sources
are never excused — they must be corrected. Suspended rulings are reported with the reason. Verification
still only downgrades: applying a ruling can only remove candidates.

### 5.4 Evidence-bound approval

`Finding.provenance[]` gains the content digest of each side. A ruling proposal carries an
`evidenceFingerprint` (digest over the cited sources' digests). Approval copies it into the binding.
Before executing, the resolver re-reads the case's sources and recomputes the fingerprint; on mismatch the
core refuses (`EVIDENCE_CHANGED`), the proposal records which sources changed, and the audit ledger gets
`proposal_evidence_changed`. Older proposals without a fingerprint behave as before.

### 5.5 Re-hearing (`src/core/rehearing.ts`)

```
rehear({ ruling, evidence, propositions, unreadable, rulings, previous, now }) → ResolutionCertificate
```

1. Authenticate notices, normalize, apply valid rulings, run `analyze`.
2. Findings (verified or potential) on the ruling's question → conflict remains. If every remaining
   conflict involves only overruled claims still standing in their original, unchanged _living_ sources →
   `ORDER_PENDING`; otherwise `STILL_CONFLICTING`, or `REOPENED` when the previous certificate was
   `RESOLVED`/`ORDER_PENDING`.
3. Ruling suspended (ruled decision changed, overruled comment edited, exception expired) → `REOPENED`.
4. Any ruled/overruled source unreadable → `CANNOT_CONFIRM`.
5. Ruled answer not stated by any readable source → `CANNOT_CONFIRM`.
6. Otherwise `RESOLVED` with the mode and, per source, _before/after_ digest and _still states its claim?_.

The certificate is sealed with a digest over its canonical content and stored in history
(`resolution:{tenant}:{proposalId}`), linked from the case, audited (`resolution_rehearing`) and added to
the decision trace (`rehear` step).

### 5.6 Surfaces

- Resolvers: `getRulingOptions`, `prepareRuling`, `rehearCase`, `getResolution`; `executeProposal` runs the
  fresh-evidence check before the write and the re-hearing after it.
- Trigger: marks rulings on the issue `rehearingDue`.
- Rovo + MCP: `contextcourt-get-resolution-proof` (read-only).
- UI: Case detail gets a **Resolution** panel per finding — the two claims, the recommendation and why,
  "uphold" buttons, the action (correct requirement / record ruling / time-boxed exception), and a
  resolution timeline: detected → ruled → approved (evidence bound) → applied (write read back) → re-heard
  → resolved / pending / reopened, with the certificate. Review queue shows the ruling and the
  re-hearing verdict next to the write read-back.
- Sandbox: issues become a mutable in-memory world; writes change it; re-hearing reads it. Demo issue
  `DOC-9` (requirement vs decision page) plays detect → rule → approve → correct → re-hear → resolved →
  "a teammate re-asserts the old rule" → reopened, plus a stale-approval demo.

### 5.7 Measurement

`benchmarks/resolution-bench.ts`: labelled cases (truth: resolved / not resolved / cannot be known) across
superseded decisions, granted/expired/ungranted exceptions, inaccessible sources, hedged re-assertions,
stale approvals, forged and edited notices, partial corrections, decision-page changes and environment
scope. Methods: ContextCourt re-hearing (real code), _action-success_, _naive re-run_, _unbound approval_.
Metrics: false-resolved, missed resolutions, reopen detection, stale writes. Gate:
`tests/unit/resolution-gate.test.ts` — ContextCourt false-resolved = 0 and zero stale writes; each baseline
shows its failure mode. `npm run bench:resolution` writes `benchmarks/RESOLUTION_RESULTS.md`.

## 6. Constraints honoured

Every rule in `project-memory/17_DO_NOT_BREAK.md`: no evidence → no verified contradiction; verification
only downgrades; zero false verified on the detection benchmark; agents never approve or execute; authors
never approve their own proposals; read-back ≠ execution (now also ≠ resolution); append-only chained
audit; tenant-scoped keys; untrusted text stays untrusted (forged markers prove nothing); no static
`@forge/bridge` import; the sandbox runs the real core; resolver inputs validated with zod; docs only claim
what was executed. All new fields are optional, so stored records from 0.9.0 stay valid.

## 7. Left to the builder

Exact wording of notices and UI copy; KVS key names beyond those above; the closed lists of hedge words,
environment names and decision-record title words (kept small and tested).
