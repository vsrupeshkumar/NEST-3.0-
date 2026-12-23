# Competitive gap analysis (2026-12-04)

Sources: [COMPETITOR_RESEARCH_2026-12-04.md](COMPETITOR_RESEARCH_2026-12-04.md) (about 35 products, cited and dated)
and this repository at commit `e118296`. Product facts come from public pages. Vendor claims are marked as claims.
ContextCourt facts were checked against code and test runs in this session.

**Confidence:** **H** = verified in code or official docs · **M** = vendor documentation, not independently checked ·
**L** = search summaries or a single secondary source.

## 1. Position by dimension (1 = absent, 5 = best in class)

Comparison set: **Rovo + Teamwork Graph** (Atlassian's own platform), **Unblocked**, **Glean**,
**Anchorr / EthicGuard** (Jira decision apps; scored together because both are thinly documented).

| Dimension               | ContextCourt | Rovo + TWG | Unblocked | Glean | Anchorr / EthicGuard | Why ContextCourt scores this (confidence)                                                                                                                                                                                                                          |
| ----------------------- | ------------ | ---------- | --------- | ----- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Context intelligence    | 3            | 4          | 4         | 4     | 2                    | Reads the issue, parent epic, linked issues and Confluence pages. Does not read Slack, code or meetings. The others cover far more sources. (H)                                                                                                                    |
| Decision memory         | 3            | 3          | 3         | 2     | 3                    | Decision traces, precedents and a bi-temporal knowledge graph. There is no decision register people write into, unlike Simple Decision Log or ConDec. (H)                                                                                                          |
| Contradiction detection | 4            | 1          | 3         | 1     | 3                    | Five detectors and eight gates that can only downgrade a verdict. Precision 1.000, recall 0.867 and FPR 0 on the **author-generated** set; no independent labels. Unblocked surfaces conflicts between sources; how well is not public. (H for ours, M for others) |
| Evidence                | 5            | 3          | 4         | 4     | 2                    | Every finding cites evidence ids, certificates verify offline, and the Passport carries quote digests. (H)                                                                                                                                                         |
| Temporal reasoning      | 4            | 2          | 2         | 2     | 1                    | Supersession, staleness, a bi-temporal graph and drift marks. Graphiti/Zep is stronger as a general temporal graph. (H / M)                                                                                                                                        |
| Knowledge graph         | 3            | 5          | 3         | 4     | 1                    | Our own graph, per tenant. Teamwork Graph is first-party and spans many apps, but it is in Preview. (H / M)                                                                                                                                                        |
| Context retrieval       | 3            | 4          | 4         | 5     | 1                    | Context pack is 74% smaller with 260/260 verdicts preserved. That is synthetic; Atlassian claims 48% (vendor claim). (H / M)                                                                                                                                       |
| Context sharing         | 4            | 4          | 2         | 4     | 1                    | **New:** a sealed, reviewed, permission-filtered Passport. Rovo and Glean share chats inside the org and re-check permissions on every view, which is stronger inside the tenant. (H / M)                                                                          |
| AI portability          | 3            | 4          | 4         | 3     | 1                    | **New:** an AI-ready prompt with quotes fenced as data. We also declare MCP tools, unverified live. The Rovo MCP server is GA with OAuth 2.1 and lets AIs whose users have Atlassian access reach the data directly. (H / M)                                       |
| Voice                   | 2            | 2          | 1         | 1     | 1                    | **New:** browser narration of a Passport and optional dictation of the sender's note. No transcription pipeline; Granola and Loom are far ahead. (H)                                                                                                               |
| Collaboration           | 3            | 4          | 2         | 3     | 2                    | Case rooms (cite-or-reject), two-person approval and handoff. No real-time co-editing or comments. (H)                                                                                                                                                             |
| Agent intelligence      | 3            | 4          | 3         | 4     | 2                    | Specialist room agents, a planner and versioned skills. Rovo Studio's agent builder is GA. (H / M)                                                                                                                                                                 |
| Governance              | 5            | 4          | 2         | 3     | 2                    | Approval bound to a digest, separation of duties, single use, read-back, chained ledger, and a human review gate before any Passport. (H)                                                                                                                          |
| Security                | 4            | 4          | 3         | 4     | 2                    | asUser reads, tenant-scoped keys, injection sanitizer, PII redaction, fail-closed read budget. Never pen-tested; not deployed. (H)                                                                                                                                 |
| Integrations            | 2            | 5          | 4         | 5     | 2                    | Jira and Confluence live paths, Flagsmith read path. Teamwork Graph adapter not wired. (H)                                                                                                                                                                         |
| User experience         | 3            | 4          | 4         | 4     | 3                    | Many tabs and expert vocabulary. The Handoff journey is new and tested in a browser; not tested with users. (H)                                                                                                                                                    |
| Developer ecosystem     | 2            | 4          | 3         | 4     | 1                    | Passport JSON schema v1 with a strict importer. No public API, SDK or MCP verified live. (H)                                                                                                                                                                       |
| Reliability             | 3            | 5          | 4         | 5     | 2                    | 438 tests, coverage gates, 5 Playwright tests, determinism tests. **Never run on a live site.** (H)                                                                                                                                                                |
| Enterprise readiness    | 2            | 5          | 4         | 5     | 2                    | Privacy guide and retention purge. No deployment, residency proof, SSO admin or usage metering. (H)                                                                                                                                                                |

Do not read this as an overall score. ContextCourt leads on **evidence, governance and contradiction verification**.
It trails badly on **integrations, enterprise readiness and ecosystem**.

## 2. Strongest competitors and references (detail in the research file)

- **Direct:** Rovo + Teamwork Graph · Unblocked · Anchorr · EthicGuard AI · Precedent (hackathon only, low confidence).
- **Adjacent:** Glean (permission-aware cited chat sharing) · Amp Handoff · Simple Decision Log · Granola · CodeScene.
- **Technical implementations to study:** Graphiti bi-temporal edges · IETF audit-trail / attestation-receipt drafts (signed hash chains) ·
  MCP 2026-07-28 (`input_required`, resource scoping) · LangGraph durable interrupts · Letta Agent File (secrets nulled on export).
- **Product experiences to study:** Amp Handoff (goal → draft → human edits) · Rovo/Glean share (frozen, view-only, continue-as-copy) ·
  Claude shared-chat defaults (attachments and tool data excluded) · Flagsmith/LaunchDarkly change requests · Granola jump-to-source.

## 3. Top ten gaps in ContextCourt

| #   | Gap                                                                                        | Evidence                                            |
| --- | ------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| 1   | Never deployed or run on a live Atlassian site                                             | project-memory 00 §2; the site has 0 Jira projects  |
| 2   | Only Jira and Confluence: no Slack, meetings or code                                       | `src/integrations/`                                 |
| 3   | Not built on Teamwork Graph, so we run a parallel graph                                    | the adapter in `teamworkGraph.ts` is not wired      |
| 4   | Passport seal is a digest, not a signature: it proves integrity, not authorship            | `src/core/passport.ts` (stated in the product text) |
| 5   | No independently labeled benchmark; all detection and handoff numbers are author-generated | `benchmarks/dataset.json`                           |
| 6   | The Passport carries ~450 tokens of fixed structure; it is larger than short threads       | `npm run bench:handoff` (584 vs 138 tokens)         |
| 7   | Decision capture is passive (mined from text); no register people write into               | no decision-authoring UI                            |
| 8   | Eleven tabs and expert words (findings, certificates, gates)                               | `App.tsx` navigation                                |
| 9   | No public API or SDK, and MCP is unverified live                                           | manifest declared, not exercised                    |
| 10  | Reason extraction is a keyword pattern; reasons phrased without a cue word are missed      | `REASON_RE` in `passport.ts`                        |

## 4. Top ten opportunities

| #   | Opportunity                                                                    | Why we can win it                                                                                                  |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 1   | **Sealed, reviewed handoff to people outside the tenant** (built this session) | Glean and Rovo share only inside the org; no product found combines portable, cited, filtered, sealed and reviewed |
| 2   | Verified-contradiction gate in front of other AI tools                         | Nobody else publishes "downgrade-only" verification with evidence on both sides                                    |
| 3   | Signed Passports (Ed25519, key from the site)                                  | Turns tamper-evident into authenticated; the IETF drafts show the pattern                                          |
| 4   | Passport evidence as Teamwork Graph object references                          | Rides the platform instead of competing with it                                                                    |
| 5   | "Missing reason" as a first-class gap                                          | The passport already reports it; few tools say "the why was never written"                                         |
| 6   | Decision register with DACI fields that feeds detection                        | Closes gap 7, using Simple Decision Log's proven fields                                                            |
| 7   | Rovo agent action that returns a Passport                                      | Rovo users get the handoff without leaving Rovo                                                                    |
| 8   | Handoff on off-boarding, driven by Knowledge Continuity's at-risk list         | Combines our bus-factor analysis with Relay; CodeScene simulates loss but does not hand over                       |
| 9   | Recipient's AI replays the verdict from the Passport alone                     | Measured: 100% replay agreement on verified cases                                                                  |
| 10  | An independently labeled public benchmark                                      | Credibility no competitor offers for drift detection                                                               |
