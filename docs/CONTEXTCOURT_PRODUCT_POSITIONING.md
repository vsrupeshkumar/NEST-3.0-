# ContextCourt product positioning (2026-12-04)

## Identity

**ContextCourt keeps a team's decisions tied to their evidence while the work changes, and hands them on intact.**

The product preserves the relationship between a decision, the evidence behind it, what changed afterwards, and
the people or agents who must act on it. It does not try to be the search engine, the meeting recorder, the code
assistant or the project tracker. It is the part that says whether a decision still holds, proves it, and passes
it on without losing the proof.

## Does the thesis survive the competitor evidence?

Partly, and only as a combination. The research ([COMPETITOR_RESEARCH_2026-12-04.md](COMPETITOR_RESEARCH_2026-12-04.md)) found:

- **Every ingredient ships somewhere.** Glean and Rovo share cited, permission-aware chats. Amp hands context between
  AI threads with human edits. Simple Decision Log exports decisions. The IETF drafts seal audit trails.
- **No product found combines them** into one portable package that is evidence-cited, permission-filtered,
  integrity-sealed and human-reviewed, tied to a verified contradiction verdict.
- **Inside the tenant, Rovo and Glean are stronger.** They enforce permissions every time a share is viewed.
  A file cannot do that, so we claim only "filtered at export to what the sender may read".
- **For an AI whose user already has Atlassian access, the Rovo MCP server replaces our AI prompt export.**

**Revised position:** ContextCourt competes on **trust at the boundaries**. A decision crosses from Confluence to a
Jira comment, from one person to the next, from the team to an outside collaborator or another AI assistant.
At each crossing ContextCourt checks evidence on both sides, keeps a person in the loop and leaves proof.

## Ideal users

| User                                                | Job to be done                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------- |
| Engineering or product lead                         | "Is the decision we made still what the work is doing?"                           |
| New team member                                     | "Why is it like this, and what do I do next?" Answered without reading the thread |
| External collaborator (vendor, auditor, contractor) | Receives the decision, the evidence and the expected action, with no Jira access  |
| Compliance and risk owner                           | Proof of who decided, who approved and what was written                           |
| AI assistant acting for any of the above            | Context with citations, fenced as data, with an honest "not in the passport"      |

## Customer problems

1. Decisions drift silently. A comment overrides a policy page and nobody notices.
2. Handoffs lose the why. The next person gets a link to 200 messages, or a summary that drops a side.
3. Sharing context leaks. Raw threads carry personal data, restricted notes and injected instructions.
4. AI assistants make things up. They invent reasons and upgrade guesses into facts.
5. Nobody can prove what happened.

## Core workflow

`CAPTURE → UNDERSTAND → CONNECT → VERIFY → DECIDE → SHARE → ACT → AUDIT → LEARN`

| Stage      | In the product today                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| Capture    | Read the issue, epic, linked issues and Confluence pages as the user (`src/integrations`)            |
| Understand | Normalize claims into propositions (`core/normalizer`)                                               |
| Connect    | Context pack and bi-temporal knowledge graph (`core/contextPack`, `os/kg`)                           |
| Verify     | Downgrade-only gates and certificates (`core/contradiction`, `core/certificate`)                     |
| Decide     | One remediation, approved by a second person (`core/approval`)                                       |
| **Share**  | **Context Passport: reviewed, filtered, sealed (`core/passport`, Handoff view)**                     |
| Act        | Execute exactly the approved payload once, then read it back (`core/execution`, `core/verification`) |
| Audit      | Digest-chained ledger; the Passport seal is logged without its text                                  |
| Learn      | Precedents, recall and drift marks (`memory/`)                                                       |

## Competitive advantage and technical moat

1. **Downgrade-only verification.** No evidence, no verified contradiction. Measured FPR 0 on 284 labeled scenarios.
   The scenarios are author-generated.
2. **Governed writes.** Approval is bound to a digest, the approver differs from the requester, it is used once and
   the result is read back. Agents can draft but never approve.
3. **Evidence that travels.** Certificates and Passports verify offline. A recipient can re-run the engine on the
   Passport alone: 100% replay agreement on verified cases.
4. **One code path, sandbox and live.** The same service runs in the browser sandbox and the Forge resolvers, so
   demos are the real engine.

The moat is the combination and the discipline: test gates on invariants (zero leaks, zero fabricated reasons),
not on tuned numbers. Any single feature can be copied.

## Differentiators, one line each

- It says "verified", "potential", "insufficient", "stale" or "restricted", and never rounds up.
- It reports a missing reason as missing.
- It shares only what the sender may read, after a person has reviewed it, and can show that nothing changed since.
- It hands over the next action, not only the history.

## What we will deliberately not build

- A general enterprise search or chat assistant (Glean and Rovo own this).
- Meeting recording or transcription (Granola and Loom).
- Code intelligence (Sourcegraph and Unblocked).
- A feature-flag platform (we read Flagsmith; we do not replace it).
- Autonomous execution without a second person, in any mode.
- Server-side "revocable" or "expiring" Passports, until a trusted service exists to enforce them.

## Longer-term direction

1. **Deploy and verify live** (P0). Nothing else matters until the product runs on a real site.
2. **Ride the platform.** Express evidence as Teamwork Graph references and offer the Passport as a Rovo action.
3. **Signed Passports.** Use a site key and verify against a published key; the seal then proves authorship as well as integrity.
4. **Decision register.** Let people write decisions (DACI fields) that detection then defends.
5. **Independent benchmark.** Use labels from people who did not build the engine.

On the naming: "Passport" is already used by ServiceNow, Egoist and a GitHub project. The feature is called
**Context Relay** in the product, and a Passport is the file it produces. Rename the file type if this goes to market.
