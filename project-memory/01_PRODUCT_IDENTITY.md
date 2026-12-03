# 01 — Product identity

Back to [00_MASTER_CONTEXT](00_MASTER_CONTEXT.md).

## Name, tagline, positioning

- **Product name:** ContextCourt (package name `contextcourt-ai`, Forge global page title "ContextCourt AI" — `manifest.yml:5`). [FACT]
- **Tagline (UI):** "Evidence-driven decision intelligence for Jira" / "no evidence, no verdict" — `src/frontend/views/Home.tsx`, `src/frontend/film/Film.tsx`. [FACT]
- **Hero copy:** "Your team decided. _We notice when reality disagrees._" [FACT]
- **Hackathon theme fit:** Codegeist 2026's theme is reported as "Build with context. Ship with confidence." (secondary sources; Devpost blocked automated fetch) — ContextCourt is literally about context drift. [INFERENCE, high]

## The problem

Teams record decisions and requirements in one place (issue description,
policy text, a Confluence decision page) and later make statements that silently
contradict them (a comment saying "this doesn't need approval", a ticket marked
release-ready while a blocker is open, two owners named for one service, two
different thresholds for one rule, work citing a superseded policy). Nobody
notices until an incident or audit. [INFERENCE — problem framing from code's
detector set and fixtures in `src/frontend/sandbox/sandboxEngine.ts`; no user
research exists in the repo — [UNKNOWN] whether real customers confirm it.]

## Who has it

- Engineering / delivery leads in Jira who own release readiness. [INFERENCE]
- Finance / payments / compliance teams where approval rules live in tickets (fixtures are payments-flavoured: PAY-142, FIN-300). [INFERENCE]
- Atlassian admins who must keep an audit trail of automated changes. [INFERENCE]

## Promise (what is actually implemented, see [04](04_FEATURE_REGISTRY.md))

1. Detect five kinds of drift inside one Jira issue's text — direct
   contradiction, release-readiness discrepancy, ownership inconsistency,
   incompatible requirement values, decision supersession — and **stay
   quiet** when conditions do not overlap (e.g. `> $10k` vs `< $1k`). [FACT]
2. Cite both sides by evidence id with provenance. [FACT]
3. One-target, one-operation remediation proposal, digest-bound. [FACT]
4. Separation of duties: the author can never approve; only the approver executes; approval expires after 1 h (`src/core/approval.ts:113`). [FACT]
5. Read-back verification after execution (VERIFIED / MISMATCH / UNVERIFIED). [FACT]
6. Digest-chained audit ledger with on-demand chain verification. [FACT, logic only — live store broken, see [11](11_KNOWN_BUGS_AND_LIMITATIONS.md)]
7. Rovo agent "ContextCourt Investigator" + MCP exposure of the same actions. [FACT in manifest; BROKEN at runtime]

## What it is NOT (keep it honest)

- Not an LLM product: detection is deterministic pattern + condition logic (`ExtractionMethod` allows `llm_assisted`, but nothing uses it — `src/core/types.ts:11`). [FACT]
- Not cross-source yet: Confluence, Bitbucket, linked issues and Teamwork Graph are **not** read by the live analysis. [FACT]
- Not deployed anywhere. [FACT]

## Differentiators (verified against the code)

- "Measured, not claimed": a CI-gated benchmark — any false VERIFIED contradiction fails `npm test` (`tests/unit/benchmark-gate.test.ts`). [FACT]
- Verdicts can only be downgraded by verification steps (subject scope, condition compatibility, staleness, access) — `src/core/contradiction.ts`. [FACT]
- Human-in-the-loop with cryptographic binding (payload digest, tenant, approver, expiry, replay registry). [FACT]
- The whole product runs credential-free in the browser for judges (sandbox). [FACT]

Competitive context: [12_COMPETITIVE_INTELLIGENCE.md](12_COMPETITIVE_INTELLIGENCE.md).
