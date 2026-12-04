# Plan — Context Passport (Context Relay) vertical slice, 2026-12-04

## Status: steps 1–7 done (see implementation-report.md)

## Audit result (start of session)
- Branch `claude/epic-planck-uvlb7j` == `main` (3e72ac9). Working tree clean.
- typecheck / lint / format: clean. Tests: 403/404 — `forge-contract` fails on a fresh
  clone because the manifest references `src/frontend/dist` (CI builds first). Passes after `npm run build`.
- Benchmarks reproduce README numbers (P 1.000, R 0.867, FPR 0; context pack -74.3%, 260/260 verdicts preserved).
- NOT present despite the brief: Context Relay / Context Passport code, CONTEXT_RELAY_* docs,
  COMPETITOR_RESEARCH, COMPETITIVE_ROADMAP, `.agent/`. The direction must be built, not finished.

## Flagship: Context Passport
One sealed, permission-filtered, human-reviewed package built from what the engine already
stores (decision trace snapshot + findings + proposals + drift):
DECISION → REASON → EVIDENCE → TIMELINE → CURRENT STATE → NEXT ACTION (+ open questions).

Reuse: `DecisionTrace.snapshot` (sanitized evidence), findings, proposal states, drift marks,
`redactPii`, `sanitizeUntrusted`, `sha256Hex`, `canRead` (OS permission re-check), `wilsonInterval`.

### Steps
1. [x] Audit + baseline.
2. [x] `src/core/passport.ts`: build draft → human review (exclude evidence, note) → seal (SHA-256),
       verify, exports (Markdown, JSON, AI prompt with untrusted-data fencing), narration script,
       optional AES-256-GCM + PBKDF2 passphrase envelope, strict zod parse for imports.
3. [x] Live resolver `buildPassport` (re-checks requester's read access per source, fails closed)
       + sandbox path + audit event `passport_sealed` (no content in the ledger).
4. [x] UI: "Handoff" view — Create (review checklist, exclude, audience, export, listen) and
       Open (paste/upload, decrypt, verify seal, read). Entry point from Courtroom + Case detail.
5. [x] Benchmark `bench:passport` vs approach-class baselines (raw thread share, extractive summary)
       + CI gate test. Documented handoff fixture for PII / injection / restricted / supersession.
6. [x] Fix fresh-clone test failure.
7. [x] Docs: gap analysis, positioning, evaluation strategy, roadmap, README, project memory,
       `.agent/findings.md`, `.agent/implementation-report.md`.

## Security boundaries
- A passport is a copy, never an access grant; not revocable; review-by date advisory only.
- No content in URLs. Nothing leaves the browser unless the person downloads/copies it.
- External audience: no Jira URLs, no account ids (pseudonyms), PII redacted, reviewer must tick review.
- Imported passports are untrusted: strict schema, size cap, rendered as text, seal verified.
