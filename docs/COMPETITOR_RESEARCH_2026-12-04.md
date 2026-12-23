# Competitor and Adjacent-Product Research (2026-12-04)

Scope: source-backed scan of products that overlap with ContextCourt AI (contradiction detection between decisions and later work, governed remediation, audit ledger, bi-temporal graph, context packs) and with the planned Context Passport / Context Relay (portable, human-reviewed, digest-sealed, optionally encrypted DECISION -> REASON -> EVIDENCE -> TIMELINE -> CURRENT STATE -> NEXT ACTION package).

Access date for every URL in this document: 2026-12-04, unless a different date is stated.

## Method and evidence rules

- Sources: Atlassian Marketplace listings, vendor docs and changelogs, GitHub READMEs, IETF datatracker, specification sites. Secondary press is used only where noted.
- "Vendor claim" means the statement comes from the vendor's own listing, docs, blog or press release and was not independently verified here.
- "Not established from public evidence" means a search was attempted and nothing reliable was found. It does not mean the capability is absent.
- Limits of this pass: Devpost pages returned HTTP 403 to direct fetches, so the "Precedent" entries rely on search-engine summaries of those pages. GitHub API metadata (stars, last commit) could not be queried from this environment; star counts quoted come from the rendered GitHub page where available. Marketplace install counts are point-in-time and small numbers fluctuate between cached copies.
- No benchmark numbers from any vendor (including ContextCourt's own 74% token reduction) were independently reproduced.

## Column key for each product block

1. What it does
2. Customer problem
3. UX strength
4. Engineering strength
5. Better than ContextCourt
6. Not established publicly
7. Idea worth learning
8. Threat level (direct / adjacent / substitute / reference)

---

## A. Atlassian ecosystem and decision intelligence

### A1. Anchorr (Atlassian Marketplace, Jira Cloud)

1. Vendor describes it as "a Product Decision Intelligence tool for Jira" that "analyzes new Jira issues in real time" against documented past decisions, policies and architectural guidelines and flags conflicts, risks and open questions before work starts. Free; version 6.0.0 dated 2026-07-21; 1-4 installs depending on cached copy; listing text alternates between "Anchor" and "Anchorr". [L1]
2. New work silently contradicting earlier product decisions.
3. Check happens at issue creation (shift-left), before work starts.
4. Not established from public evidence (matching method not described).
5. Earlier intervention point (on issue creation) than a post-hoc contradiction scan. Free.
6. Detection method, evidence citation, human approval, audit, export, Rovo usage, data residency. Listing says Atlassian's privacy policy does not apply and points to a partner policy. [L1]
7. Run the contradiction check as an on-create gate, not only as a batch scan.
8. Direct threat on positioning (same "decision intelligence for Jira" phrase, same core job). Low adoption evidence.

### A2. EthicGuard AI: Acceptance Criteria Review and Gate (Jira Cloud)

1. Grades each story's acceptance criteria for ambiguity, missing edge cases, untestable wording and "contradictions with linked tickets"; adds a verdict label; re-runs when acceptance criteria change; enforces Definition of Ready by moving failing stories back to the backlog; dashboards and a "3D map" of cross-team acceptance-criteria conflicts; bring-your-own model key (Claude, OpenAI, Gemini). Paid via Atlassian; 1 install; version 5.32.0 dated 2026-10-26. [L2]
2. Requirements defects reaching code.
3. Verdict label on the issue itself; automatic gate tied to sprint entry.
4. Event-driven re-evaluation on field change; BYO-key model routing ("No new AI vendor to clear in security review", vendor claim). [L2]
5. Enforces a gate automatically (moves issues) where ContextCourt requires a second human approver; BYO-key is a simpler security-review story.
6. Audit trail, evidence citation, export, accuracy. "Zero Data Retention" heading has no supporting text on the listing. [L2]
7. BYO-model-key option for enterprise security review; verdict surfaced as a label visible in standard Jira views.
8. Direct on the "contradiction between linked tickets" sub-feature; adjacent overall (QA focus).

### A3. Slack Agent+ for Jira (Apps+, Rovo agent)

1. Free third-party Rovo agent that answers natural-language questions about Slack channels, threads, files and "decisions tied to Jira work", including "comparing Slack decisions with Jira requirements". Read-only ("No posts, edits, uploads, or deletes"). 17 installs; version 2.5.0 dated 2026-10-11; vendor Apps+ (Sydney, Gold partner). [L3]
2. Decisions made in Slack never reach the Jira issue.
3. Lives inside Rovo chat; explicit read-only promise.
4. Packaged as a Rovo agent, so it inherits Rovo's chat surface.
5. Covers Slack as an evidence source, which ContextCourt (Jira + Confluence) does not.
6. Exact Slack/Jira scopes, data handling, retention, accuracy. [L3]
7. Strong, plain read-only statement as a trust signal; Slack as a decision source.
8. Adjacent; would become direct if it added contradiction verification.

Related: Atlassian's own Jira Cloud for Slack app lets users @Jira in Slack to create and update work items and hand work to agents (requires Rovo activation). [L4]

### A4. Dependency Exceptions: Link Audit for Jira (Kannagi Apps)

1. Forge app that scans a project's issue links and queues dependency problems (wrong link type, unavailable linked issues, cross-project policy exceptions) for an explicit human "dependency governance decision". Version 2.7.0 dated 2026-10-07. [L5]
2. Stale or wrong dependency links.
3. Single focused review queue; "Findings are review signals, not automatic cleanup instructions." [L5]
4. Runs with "the current user's Jira permissions"; "zero automatic edits". [L5]
5. Extremely clear safety contract (read-only, current-user permissions) stated on the listing.
6. Audit log, approvals, export. Install count not shown.
7. State the permission model and the no-auto-edit guarantee in one sentence on the listing.
8. Adjacent (governance of links, not decisions).

### A5. ConDec for Jira (academic, cures-hub)

1. Jira plug-in "to capture and explore decision knowledge": decision problems, alternatives, decisions, pro/con arguments, documented in Jira issues, descriptions/comments, commit messages and code comments; definition-of-done check and "rationale backlog"; link recommendation; duplicate recognition; knowledge export; release notes with decision knowledge; interactive knowledge graph; git extraction. MIT license; about 1,827 commits, 18 stars on the rendered page. [A1]
2. Undocumented design rationale.
3. Indented outline plus node-link graph of decision knowledge.
4. Formal decision-knowledge model; git integration (decisions in commit messages posted back to Jira).
5. Richer decision ontology (alternatives, pro/con arguments) and code/commit integration; decades of related academic work.
6. Last commit date, Jira Cloud (Forge) compatibility, Confluence support (README does not mention Confluence). [A1]
7. Alternatives and pro/con arguments as first-class fields in the REASON section of a handoff package.
8. Reference / adjacent (not a commercial competitor).

### A6. Atlassian Rovo (agents, Rovo Chat, Rovo Studio, Rovo MCP server)

1. Atlassian's AI layer. Team '26 (May 2026): Rovo Studio GA (no-code agent builder with roles, approvals, versioning); agentic automations; "Max mode" planning with "review and approve" (announced as coming soon in early access); admin audit logs and an org-wide agent inventory. [R1] Agents in Jira: assign work to Rovo and third-party agents, with Atlassian stating agent actions are logged (secondary coverage). [R2] Rovo Chat (Sept 2026): memory view, @mention agents, shareable chats that are "permissions-aware so teammates only see what they already have permission to see". [R3] Shared chats are a view-only snapshot "up to the moment" of sharing, with "Continue in a new chat". [R4] Rovo MCP server is GA, OAuth 2.1 by default, API tokens optional, admin domain and IP allowlists, actions limited to what the user can already do; docs point to a v2 endpoint. [R5][R6]
2. Cross-tool search, chat and agent automation across Atlassian data.
3. Native in every Jira/Confluence surface; no install friction for Atlassian customers.
4. Runs on Teamwork Graph; first-party permission enforcement; MCP endpoint usable from Claude, ChatGPT and others.
5. Distribution, permission-aware sharing of chats inside the tenant, first-party audit logs, MCP access for external AI assistants without any export step.
6. Whether any Rovo feature verifies contradictions with evidence on both sides; whether shared chats carry integrity guarantees; whether any Rovo output is exportable as a portable, sealed artifact. Not established from public evidence.
7. "Share chat" semantics (frozen snapshot, view-only, permission-aware, continue-as-copy) are a well-understood UX pattern to align with.
8. Direct platform threat and also the host platform. The Rovo MCP server is a substitute for "export an AI-ready prompt" whenever the receiving AI user has Atlassian access.

### A7. Atlassian Teamwork Graph

1. Graph of Jira, Confluence, Loom, Goals, Teams and external artifacts. Forge GraphQL API with Cypher-style traversal, in Preview (older docs say EAP), scopes `read:graph:jira` / `read:graph:confluence`, design may change before GA with one month notice. [G1][G2][G3] Team '26: Forge connectors GA; Teamwork Graph CLI (page says both "Open Beta" and "now GA"); Teamwork Graph tools in the Rovo MCP server (open beta); "decision trails" highlighting upstream/downstream dependencies; connector data "enters the graph with its access controls intact"; benchmark claim of "44% more accurate results" with 48% fewer tokens (vendor claim, no methodology). [G4]
2. Agents lacking organizational context.
3. One context layer across apps; CLI for coding agents (Claude Code, Codex, Cursor named). [G4]
4. Permission-preserving connectors; write-back from agents.
5. Breadth of data and first-party permission model; a published token-efficiency claim that competes with ContextCourt's context-pack claim.
6. Bi-temporal semantics (valid time vs record time); contradiction detection; what "decision trails" contain beyond dependencies. Not established.
7. Build ContextCourt's graph as a consumer of Teamwork Graph where possible rather than a parallel graph; express Passport evidence as Teamwork Graph object references.
8. Direct platform threat for the graph and context-pack features; adjacent for verified contradictions.

### A8. Simple Decision Log: Decision Timeline and Register for Jira (Small Batch) [found during research]

1. Decision log linked to Jira issues, statuses Draft / Approved / Superseded, timeline view, DACI roles, impact tags, per-decision History tab, export to PDF, CSV or Markdown. 4 installs; version 2.7.0 dated 2026-01-18. [L6]
2. Decisions not recorded or not findable.
3. Timeline with week/month/quarter zoom; DACI accountability.
4. Not established beyond listing.
5. Already exports decisions to Markdown/PDF/CSV with a change history, which overlaps with a Passport export.
6. How supersession is linked; integrity of exports; AI features (none claimed).
7. DACI roles map cleanly onto Passport "who decided / who approved".
8. Adjacent (manual register, no contradiction detection).

---

## B. Engineering context and organizational memory

### B1. Unblocked (getunblocked.com)

1. "Context engine" across GitHub/GitLab, Jira, Linear, Confluence, Notion, Slack, Teams, Sentry, Datadog; semantic retrieval plus structured data plus knowledge graph; delivered via MCP, CLI and API into Claude Code, Cursor, Codex, Copilot. [U1] MCP GA and CLI announced April 2026. [U2]
2. Agents and engineers lack institutional knowledge behind a large codebase.
3. One ranked answer with citations, inside the developer's existing agent.
4. Conflict handling: weighs current code behavior, recency, domain expertise and task relevance; "When the conflict can't be cleanly resolved, it surfaces the disagreement instead of silently choosing a winner." Permissions inherited from source systems and enforced at retrieval; identity reconciliation across GitHub, Slack, Jira, SSO. [U1]
5. Code-aware, multi-source, already in developer tools; conflict surfacing is close to ContextCourt's contradiction detection; claims "a third of the tokens" vs Glean (self-authored comparison). [U2] Published pricing (about $29/user/month annual per a vendor document; may be stale). [U2]
6. How authority is decided; benchmark figures ("83% higher score", "62% lower cost") are self-reported; no audit, export or handoff of answers described. [U1]
7. Explain why one source outranks another when resolving a conflict; ship context through MCP + CLI + API.
8. Direct threat for engineering-context and conflict detection; does not offer governed remediation or sealed handoff (not established).

### B2. Glean

1. Enterprise search and assistant over an Enterprise Graph and per-user personal graph (Sept 2025); Feb 2026 assistant lets users view, edit and delete inferred personal-graph details; "Glean Enterprise Context" combines memory, connectors, indexes, graphs and governance; agents with their own identity, scoped credentials, permissions and audit trail; Agent Development Lifecycle (May 2026). [GL1][GL2][GL3] Chat sharing: Viewer recipients get a read-only copy; "Recipients will only see documents and citations that they can access"; "A chat link alone does not grant access to the agent"; links expire with the chat under admin retention. [GL4]
2. Finding and acting on company knowledge.
3. Permission-filtered shared chats with citations; team chat for co-prompting.
4. User-level permission enforcement including Purview and Drive sensitivity labels. [GL3]
5. Shared answers are already evidence-cited and permission-filtered per recipient at view time. This is the strongest counter-evidence to the "permission-filtered, evidence-cited handoff" part of the thesis.
6. Integrity sealing or portable export of shared chats; contradiction verification. Not established.
7. Per-recipient citation filtering at view time; retention-bound link expiry.
8. Adjacent (horizontal), substitute for internal context handoff.

### B3. Sourcegraph (Cody) and Amp

1. Sourcegraph ended Cody Free, Pro and Enterprise Starter plans as of July 2025; Cody Enterprise remains. [S1] Amp (coding agent; reported by third parties as spun out of Sourcegraph in December 2025 [S2]) has a Handoff feature: the user states a goal, Amp analyzes the current thread and drafts a starting prompt plus a list of relevant files for a new thread, which the user can edit before sending; it replaced compaction. [S3][S4] On 2026-06-02 Amp removed public discoverable thread sharing (workspace and unlisted remain) because "it has become too hard to review a thread for snippets of sensitive files". [S5]
2. Long agent threads lose focus; context must move between threads and people.
3. Goal-directed, editable handoff draft.
4. Threads as first-class context stores, referenced by mention.
5. Shipped, widely used human-reviewed context handoff between AI sessions.
6. Integrity sealing, evidence citations in handoff drafts, permission filtering. Not established.
7. Ask for the receiver's goal before generating the Passport; show the draft for edit before sealing. Amp's public-sharing retreat is direct evidence that portable context leaks sensitive content and needs review.
8. Adjacent / product-experience reference.

### B4. Onyx (formerly Danswer)

1. Open-source enterprise search and chat; MIT core plus Enterprise license; 40+ connectors; permission sync (Confluence, Jira, Slack, Google Drive and more) is an Enterprise feature, inherited from source and not editable in Onyx. [O1][O2][O3] Onyx announced it is joining Zoom; Zoom states it will remain open source and self-hostable; dates vary across secondary sources (Sept to Nov 2026). [O4][O5]
2. Self-hosted, data-sovereign enterprise search.
3. Self-hostable chat over company data.
4. Open code for connector and permission-sync patterns.
5. Self-hosting and open source.
6. Post-acquisition roadmap; contradiction or decision features (none found).
7. Study its Jira/Confluence permission-sync code as a reference for permission-filtered export.
8. Adjacent; technical reference.

### B5. Notion AI

1. Notion Agent, AI Meeting Notes, Enterprise Search (beta in one page variant) across workspace and connected apps (Slack, Google Drive); Custom Agents on triggers or schedules, billed in Notion credits; admin controls for agent creation (Enterprise) and disabling. [N1]
2. Knowledge work inside a doc/wiki workspace.
3. Meeting notes and agents inside the document surface.
4. Not established beyond marketing.
5. Meeting capture as a decision source; scheduled agents.
6. Decision tracking, contradiction checks, audit details. Not established.
7. Meeting notes as an evidence source for DECISION and REASON.
8. Adjacent.

### B6. Decispher

Not established from public evidence. Searches for "Decispher" returned only unrelated "DECIPHER" results (bioinformatics software). [D1] If the user has a URL, it should be checked directly.

### B7. Precedent (Devpost hackathon submissions; no commercial product found)

1. Per search-engine summaries of two Devpost pages (direct fetch returned 403): a Slack bot that turns team commitments into proposed decision records that a human confirms, edits or dismisses; each record holds decision, rationale and rejected alternatives; superseding decisions are linked with an old-to-new timeline; `/precedent why <topic>` returns current decision, history, timestamps, people, rejected alternatives and "clickable Slack receipts"; a second submission lists drift detection on GitHub, Jira and Linear (a PR that violates a ruling is flagged) and decision expiry reviews. [P1][P2] Another company named Precedent (Charlotte, NC) works on legal/insurance claims and is unrelated. [P3]
2. Decisions relitigated because the "why" is lost.
3. Human-confirmed capture from chat; receipts linking back to source messages.
4. Not established (could not read the pages).
5. Conceptually the closest match to the Passport's DECISION -> REASON -> EVIDENCE -> TIMELINE shape, plus drift detection close to ContextCourt's contradiction detection.
6. Availability, Jira integration depth, integrity, export, permissions. Everything here is low confidence.
7. "Rejected alternatives" and "decision expiry review" fields.
8. Direct conceptual overlap; not a commercial threat on current evidence. Possible hackathon peer.

### B8. Graphiti / Zep (temporal knowledge graph)

1. Open-source (Apache-2.0) Python framework for temporal context graphs; bi-temporal facts with validity windows; "When information changes, old facts are invalidated — not deleted"; every entity and edge links back to the source episodes; reference MCP server explicitly "not production-ready" (no auth); backends Neo4j, FalkorDB, Amazon Neptune, embedded option; about 33.3k stars on the rendered page. [Z1] Invalidation uses an LLM call per new edge with similar existing edges as context. [Z2] Zep's hosted platform uses the same temporal model. [Z2]
2. Agent memory that handles changing facts.
3. Point-in-time queries.
4. Bi-temporal edges plus episode-level provenance; LLM-assisted edge invalidation.
5. Mature, widely adopted open implementation of the same bi-temporal idea ContextCourt uses; large community.
6. Accuracy of LLM-based invalidation at scale; production security of the MCP server (explicitly not ready).
7. Episode provenance on every derived fact is exactly what the Passport EVIDENCE section needs; LLM-proposed invalidation is analogous to ContextCourt's supersession gate.
8. Technical reference; adjacent.

### B9. Other graph-based org memory found

- Atlassian Teamwork Graph (A7) is the most relevant in this ecosystem.
- CaviraOSS OpenMemory (distinct from mem0's OpenMemory) advertises a temporal graph and native MCP endpoint (secondary source only). [M3]

---

## C. Context sharing and voice/meeting capture

### C1. Claude shared chats and Projects

1. Shared chat link shows a frozen snapshot up to sharing time; later messages stay private unless the snapshot is updated; attached files are excluded and MCP tool-call raw data is hidden; Team/Enterprise users can share only inside the organization (admins may allow specific outside people); public links on Free/Pro/Max; links can be disabled, but saved copies are unaffected. Projects are shared separately with "Can view" / "Can edit" on Team/Enterprise. [C1][C2] Memory import/export from ChatGPT and other providers via a copy-paste prompt flow; imports can take up to 24 hours. [C3]
2. Sharing an AI conversation or workspace.
3. One-click snapshot; clear unshare.
4. Snapshot excludes files and raw tool data by default.
5. Distribution and familiarity; cross-assistant memory import is a working "portable context" path.
6. Integrity sealing, evidence citations to enterprise sources, per-recipient permission filtering on public links. Not established.
7. Exclude raw tool payloads and attachments by default; frozen snapshot semantics; explicit unshare caveat ("copies already saved are not affected").
8. Substitute for informal handoff; adjacent.

### C2. ChatGPT shared links and Projects

1. Personal shared link is a snapshot up to sharing; anyone with the link can view; links anonymous by default; Business/Enterprise/Edu workspace links open only for eligible members of the same workspace and, unlike personal snapshots, can include messages added after sharing; deleting the conversation deletes the link; scheduled tasks are shareable; one current help version says continuing from a shared link is deprecated (older version disagrees). [C4]
2. Sharing AI conversations.
3. Workspace-scoped live links vs personal snapshots.
4. Not established beyond help docs.
5. Workspace-restricted sharing out of the box.
6. Project-level sharing details were not established in this pass; integrity or citations to enterprise sources not established.
7. Distinguish "snapshot" from "live" share explicitly in the Passport UI.
8. Substitute; adjacent.

### C3. Google Gemini Gems sharing

1. Gems (custom assistants) shareable with people or by link from the web; editors can change instructions and files; shared Gems are stored in a "Gemini Gems" Drive folder; admins can disable sharing at domain/OU/group level; recipients may still need access to the Gem's underlying files; Workspace availability tied to Gemini add-ons. [C5][C6]
2. Reusing a configured assistant across a team.
3. Uses Drive sharing model people already know.
4. Drive-backed storage inherits Drive ACLs.
5. Recipient file access is enforced by Drive rather than by the sharer.
6. Integrity, provenance. Not established.
7. Store the Passport as a first-class object with platform ACLs (e.g., a Confluence page or attachment) rather than only a downloaded file.
8. Adjacent.

### C4. Loom (Atlassian) AI

1. AI workflows turn a recording into an SOP, step-by-step guide, PR description, QA steps, code docs, or a bug report (description, repro steps, link) sent to Jira or Linear with project/type/priority prefilled; requires linked Atlassian account and AI plan; no workflows for videos without speech. [C7][C8]
2. Async explanation and handoff by video.
3. Record once, generate structured artifacts.
4. Integrated into Jira and Teamwork Graph. [G1]
5. Voice/video capture of reasoning, which a text Passport lacks.
6. Whether Loom output carries citations to Jira/Confluence evidence. Not established.
7. Let a Passport embed or link a short Loom as the "REASON" narrative.
8. Adjacent.

### C5. Granola

1. AI meeting notes; shared team folders; shared links readable without an account; folder/space-level chat with inline citations and jump-to-source; MCP connector launched April 2026 for Claude, ChatGPT, Cursor (sources disagree on whether shared notes are reachable; MCP labeled beta in plan table per a third-party review). [C9][C10][C11]
2. Meeting knowledge that disappears after the call.
3. Citations that jump to the exact meeting moment.
4. MCP exposure of meeting notes.
5. Meeting decisions captured at the source with citations.
6. Integrity or permission-filtered export. Not established.
7. Jump-to-source citations for every EVIDENCE line.
8. Adjacent.

### C6. Other noteworthy: personal "AI passports"

- Egoist AI Passport (Egoist Machines, Product Hunt launch around 2026-11-07/10): a "permissioned, user-owned context layer" carrying personal preferences between assistants (ChatGPT, Claude), with "scoped, revocable permissions", time-limited access and isolation of sensitive categories. Single secondary source; no encryption or integrity details; individual not team use. [X1]
- ContextPassport (GitHub, Prbhvgaur): Chrome extension plus backend that captures, compresses (Claude-based) and restores chat context across six assistants; AES-256-GCM encryption before Firestore writes; 0 stars, 5 commits, no license listed. [X2]
- ServiceNow "AI Passport" (announced 2026-10-15): described in secondary coverage as a cryptographically signed credential that agents consult at runtime to verify authorized scope; unrelated to decision handoff but a name collision. [X3][X4]

---

## D. Experimentation and governance

### D1. Statsig

1. Experimentation platform; sequential testing uses mSPRT so results can be read early without inflating false positives; confidence intervals widen accordingly. [E1] Acquired by OpenAI (announced 2025-09-02, about $1.1B per Bloomberg/TechCrunch). [E2][E3]
2. Peeking at A/B results inflates false positives.
3. Adjusted intervals and p-values shown in the standard readout.
4. mSPRT implementation in production.
5. Mature, scaled experimentation stack; Atlassian is reported as a Statsig customer. [E2]
6. Post-acquisition availability for new customers. Not established.
7. Show the widened interval and the "safe to decide" moment explicitly.
8. Adjacent (ContextCourt's always-valid readout is a sub-feature).

### D2. GrowthBook

1. Open-source experimentation; sequential testing via Asymptotic Confidence Sequences (Waudby-Smith et al. 2023), tuning parameter N* default 5,000, Pro/Enterprise only, frequentist engine only. [E4]
2. Same as D1.
3. Per-experiment or org-default setting.
4. Published method and parameterization.
5. Open source, documented statistics.
6. Approval workflow details not established in this pass.
7. Expose the tuning parameter and warn against switching from fixed-horizon to sequential after peeking.
8. Adjacent; technical reference.

### D3. LaunchDarkly

1. Feature flags with approvals (anyone with `reviewApprovalRequest` can approve; required approvals per environment on Enterprise; approvals for flags, experiments, segments, AI/AgentControl configs; notifications via email, inbox, Slack/Teams); "change history" (formerly audit log) usable for rollback; guarded rollouts that auto-roll-back on regressions. [E5][E6][E7]
2. Risky production changes.
3. Approval requests embedded where people already work (Slack/Teams).
4. Rollback from change history; automatic guarded rollback.
5. Mature approve-then-apply-then-monitor loop with rollback, which ContextCourt's single remediation path does not claim.
6. Self-approval rules not established in this pass.
7. Pair the post-execution read-back with an explicit rollback path.
8. Adjacent (governance pattern reference).

### D4. Flagsmith

1. Change Requests: create, approve, publish cycle for flags and segments ("four-eyes"), Scale-Up/Enterprise plans; every admin action audit-logged, filterable, streamable via webhooks. [E8][E9]
2. Unreviewed flag changes.
3. GitHub-PR-like mental model.
4. Audit log streaming to external systems.
5. Audit stream export to customer systems (SIEM) out of the box.
6. Tamper-evidence of audit log. Not established.
7. Offer a webhook/stream export of the ContextCourt ledger.
8. Adjacent.

### D5. CodeScene

1. Behavioral code analysis; Knowledge Distribution (modules with 95%+ authored by one person are "Knowledge Islands"); Off-Boarding Simulation highlights code affected if selected developers leave; docs warn against using it for performance evaluation and allow admins to disable it. [E10][E11]
2. Bus factor and knowledge loss.
3. Visual "what if they leave" simulation.
4. Git-history-based ownership analysis.
5. Code-level knowledge-loss analysis, which ContextCourt's knowledge-continuity feature approximates from Jira/Confluence.
6. Not applicable.
7. The explicit ethics caveat and admin disable switch; trigger a Passport when the off-boarding simulation flags a knowledge island.
8. Adjacent.

---

## E. Agent interop, memory and human-in-the-loop

### E1. Model Context Protocol (MCP)

- 2025-11-25 revision: experimental Tasks, URL-mode elicitation, OAuth Client Credentials, Enterprise-Managed Authorization, Client ID Metadata Documents (CIMD), OpenID Connect discovery. [I1][I2]
- 2026-07-28 revision (current): protocol made stateless (no initialize handshake; version and capabilities in `_meta`); `server/discover`; `subscriptions/listen` replaces `resources/subscribe`; Tasks moved to an official extension; Multi Round-Trip Requests replace server-initiated elicitation/sampling; `ttlMs`/`cacheScope` on `resources/read` and list results; issuer (`iss`) validation; Dynamic Client Registration deprecated in favor of CIMD; Roots, Sampling, Logging deprecated. [I3]
- Relevance: a Passport could be exposed as an MCP resource (with cache scope `private`) and a tool; human review can be modeled with MRTR `input_required` results. ContextCourt's MCP tools should be checked against 2026-07-28 (stateless, discover, deprecated DCR).
- Threat: reference standard.

### E2. Google A2A (Agent2Agent)

- Linux Foundation project since June 2025 (Google donation); Agent Card JSON at `/.well-known/agent-card.json` (older guides use `agent.json`); Tasks with id, context id, state, history and artifacts; canonical definition in `specification/a2a.proto`; card signatures supported but a signature alone does not establish trust; reported to have joined the Agentic AI Foundation in Aug 2026 (secondary sources disagree). [I4][I5][I6]
- Relevance: a Passport is naturally an A2A Artifact attached to a Task; context id maps to the Passport lineage.
- Threat: reference standard.

### E3. Letta (MemGPT) Agent File (.af)

- Open format to export/import stateful agents (memory, tools, behavior) between Letta servers; secrets set to null on export; launched April 2025; a third-party doc says archival memory is not serialized. [I7][I8]
- Idea: null secrets on export by default; the Passport is the "decision" analogue of an agent file.
- Threat: reference.

### E4. mem0 / OpenMemory

- OpenMemory MCP: local-first memory server ("no cloud sync"), tools add/search/list; graph memory is a cloud/SDK option; cloud API has an async memory export job (from community README). [I9][I10]
- Idea: local-first storage for sensitive context.
- Threat: reference.

### E5. LangGraph human-in-the-loop

- `interrupt()` pauses a node; state persisted by a checkpointer with a thread id; resume with `Command(resume=...)`; node re-runs from the start on resume (avoid non-deterministic loops); multiple interrupts resumed by id map. [I11]
- Idea: model the second-human approval as a durable interrupt so restarts cannot double-execute; the re-run-on-resume gotcha maps directly to ContextCourt's "execute once" guarantee.
- Threat: reference.

### E6. Portable-context formats and standards

- AGENTS.md: contributed to the Agentic AI Foundation (Linux Foundation directed fund, launched 2025-12-09 by OpenAI, Anthropic, Block); OpenAI claims adoption by 60,000+ projects (vendor claim). [I12]
- llms.txt: proposal by Jeremy Howard, 2024-09-03, Markdown file with H1, blockquote summary and H2 link lists for agents. [I13]
- IETF individual drafts (not standards): ACIP (`draft-agarwal-acip-00`, Oct 2026, YAML agent context policy compatible with AGENTS.md); AAIF (`draft-schemacommons-aaif-00`, June 2026, portable agent definition with handoff fields). [I14][I15]
- IETF `draft-sharif-agent-audit-trail`: SHA-256 hash-chained agent records, optional ECDSA signatures, export to JSONL/Syslog/CSV preserving chain integrity, later revisions add ML-DSA-65. [I16] `draft-chueayen-attestation-receipts`: compact JSON receipts signed with Ed25519, verifiable offline with a pinned key, binding the decision to a hash of canonical arguments. [I17]
- Relevance: these drafts are the nearest public work on sealed, verifiable exports, but they cover agent actions, not human decision handoff.

---

## Summary rankings

### Strongest 5 direct competitors

1. Atlassian Rovo + Teamwork Graph (A6, A7): same platform, permission-aware shared chats, agents in Jira with audit, Rovo MCP for external AIs, "decision trails", token-efficiency claim. Biggest threat by distribution.
2. Unblocked (B1): multi-source context engine that surfaces conflicts between sources with citations and enforces source permissions; in developer tools via MCP/CLI.
3. Anchorr (A1): same "Product Decision Intelligence for Jira" positioning and job (flag new issues conflicting with past decisions). Weak adoption evidence.
4. EthicGuard AI (A2): contradiction-with-linked-tickets detection plus an automatic Definition-of-Ready gate.
5. Precedent (B7, hackathon only): decision + rationale + rejected alternatives + supersession timeline + receipts + Jira/GitHub drift detection. Conceptually closest to both ContextCourt and the Passport; low confidence and not commercial.

Near misses: Slack Agent+ for Jira (A3), Simple Decision Log (A8).

### 5 adjacent products

1. Glean (B2): permission-filtered, cited shared chats.
2. Amp (B3): human-reviewed, goal-directed handoff between AI threads.
3. Simple Decision Log (A8): decision register with Markdown/PDF/CSV export and history.
4. Granola (C5): cited meeting knowledge exposed via MCP.
5. CodeScene (D5): knowledge-loss / off-boarding simulation.

### 5 technical implementations worth studying

1. Graphiti bi-temporal edges with episode provenance and LLM-proposed invalidation (B8). [Z1][Z2]
2. IETF agent-audit-trail and attestation-receipts drafts: hash chain plus per-record signatures, canonical JSON, offline verification with pinned key (E6). [I16][I17]
3. MCP 2026-07-28: stateless requests, MRTR `input_required` for human input, CIMD, `cacheScope` on resources (E1). [I3]
4. LangGraph durable interrupts with checkpointer and resume semantics (E5). [I11]
5. Letta Agent File: portable state with secrets nulled on export (E3), plus GrowthBook's documented confidence-sequence parameterization (D2). [I7][E4]

### 5 product experiences worth studying

1. Amp Handoff: ask the goal, draft, let the human edit, then start a new thread (B3). [S3]
2. Rovo Chat / Glean chat sharing: frozen snapshot, view-only, permission-aware citations, "continue in a new chat" (A6, B2). [R3][R4][GL4]
3. Claude shared-chat defaults: attachments and raw MCP tool data excluded; explicit unshare caveat (C1). [C1]
4. Flagsmith / LaunchDarkly change requests: approve-then-publish with audit stream and rollback (D3, D4). [E5][E8]
5. Granola jump-to-source citations (C5) and CodeScene off-boarding simulation with an ethics caveat (D5). [C10][E10]

---

## Differentiation test: does any product already offer a portable, evidence-cited, permission-filtered, integrity-sealed decision handoff package?

Answer from public evidence: no single product found combines all five properties (portable outside the tenant, evidence-cited, permission-filtered, integrity-sealed, human-reviewed) for a decision handoff. However, every individual property already exists somewhere, and some combinations are close. Counter-evidence, by property:

| Product                                       | Portable outside tenant                    | Evidence-cited          | Permission-filtered                                                             | Integrity-sealed                                  | Human-reviewed before share | Decision-structured                                                     |
| --------------------------------------------- | ------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------- |
| Rovo Chat share [R3][R4]                      | No (in-org link)                           | Not established         | Yes (view time)                                                                 | Not established                                   | Sharer chooses              | No                                                                      |
| Glean chat share [GL4]                        | No (in-org link)                           | Yes                     | Yes, per recipient citations                                                    | Not established                                   | Sharer chooses              | No                                                                      |
| Claude shared chat [C1]                       | Yes (public link on consumer plans)        | No enterprise citations | No per-recipient filtering (anyone with link); files and raw tool data excluded | No                                                | Sharer chooses              | No                                                                      |
| ChatGPT shared link [C4]                      | Yes (personal) / workspace-only (business) | No                      | Workspace restriction only                                                      | No                                                | Sharer chooses              | No                                                                      |
| Amp Handoff [S3]                              | Within Amp                                 | Lists relevant files    | Not established                                                                 | No                                                | Yes (editable draft)        | No (task-oriented)                                                      |
| Simple Decision Log [L6]                      | Yes (Markdown/PDF/CSV)                     | Links to Jira issues    | Not established                                                                 | Not established                                   | Manual authoring            | Yes (status, DACI, history)                                             |
| Precedent (hackathon) [P1][P2]                | Not established                            | Yes (Slack receipts)    | Not established                                                                 | Not established                                   | Yes (confirm/edit/dismiss)  | Yes (decision, rationale, rejected alternatives, supersession timeline) |
| Egoist AI Passport [X1]                       | Yes (across assistants)                    | No                      | Yes (scoped, revocable, user-chosen)                                            | Not established                                   | Yes (user picks)            | No (personal preferences)                                               |
| ContextPassport GitHub [X2]                   | Yes (across assistants)                    | No                      | Per-user isolation only                                                         | Encrypted (AES-256-GCM), no integrity seal stated | Not established             | No                                                                      |
| IETF audit-trail / receipts drafts [I16][I17] | Yes (JSONL/CSV export)                     | Records, not citations  | No                                                                              | Yes (hash chain + signatures)                     | No                          | No (agent actions)                                                      |

Honest reading:

- The thesis holds only as the combination. "Permission-filtered and evidence-cited sharing" is already shipped by Glean and Rovo, and inside the tenant their view-time enforcement is stronger than any export-time filter, because a portable file cannot re-check the recipient's permissions after it leaves. ContextCourt's claim should be phrased as "filtered at export time to what the exporter is allowed to disclose", not as ongoing permission enforcement.
- For handing context to another AI assistant whose user already has Atlassian access, the Rovo MCP server (OAuth 2.1, user permissions, GA) and Teamwork Graph MCP tools are a direct substitute for an "AI-ready prompt" export. The Passport's distinct value is strongest for external collaborators and for AIs without Atlassian access, and for frozen, reviewable snapshots.
- "Decision-structured with supersession timeline and receipts" exists in Precedent (hackathon) and partially in Simple Decision Log and ConDec. The DECISION -> REASON -> EVIDENCE -> TIMELINE structure is not novel by itself.
- "Integrity-sealed" is the least-covered property among sharing products, but sealed exports are standard practice in the audit-trail drafts. A bare content digest proves integrity only if the recipient gets the digest through a trusted channel; the drafts add signatures (ECDSA or Ed25519) for authenticity. If the Passport uses only a digest, describe it as tamper-evident against accidental change, not as authenticated. (This is a design caveat; ContextCourt's actual implementation was not reviewed in this research.)
- Amp withdrew public thread sharing because reviewing shared context for sensitive file snippets became too hard. This supports ContextCourt's mandatory human review step, and also shows the risk of the feature.
- Naming: "Passport" is already used by ServiceNow (AI Passport, signed agent credential), Egoist (AI Passport, personal context) and a GitHub project (ContextPassport). "Context Relay" avoids those collisions.

---

## Sources

Atlassian Marketplace and Atlassian

- [L1] Anchorr: https://marketplace.atlassian.com/apps/3628381141/anchorr
- [L2] EthicGuard AI: https://marketplace.atlassian.com/apps/914032111/ethicguard ; vendor page https://marketplace.atlassian.com/vendors/566239256/ethicguard-ai
- [L3] Slack Agent+ for Jira: https://marketplace.atlassian.com/apps/1267677387/slack-agent-for-jira
- [L4] Mention Jira in Slack: https://support.atlassian.com/jira-software-cloud/docs/mention-jira-in-slack-to-manage-work/
- [L5] Dependency Exceptions: https://marketplace.atlassian.com/apps/4173391993/dependency-exceptions
- [L6] Simple Decision Log: https://marketplace.atlassian.com/apps/1962325789/simple-decision-log-decision-timeline-register-for-jira
- [A1] ConDec: https://github.com/cures-hub/cures-condec-jira
- [R1] Rovo at Team '26: https://www.atlassian.com/blog/company-news/rovo-team-26
- [R2] Secondary coverage of agents in Jira: https://heise.de/-11287380 ; https://community.atlassian.com/forums/Atlassian-AI-Rovo-articles/The-ultimate-TEAM-26-Rovo-announcement-overview-and-more/bc-p/3248033
- [R3] Rovo Chat Sept 2026: https://www.atlassian.com/blog/company-news/rovo-chat-new-features-september-2026
- [R4] Rovo Chat share details: https://community.atlassian.com/forums/discussion/3287609/new-in-rovo-chat-mention-agents-share-chats-more
- [R5] Rovo MCP GA: https://www.atlassian.com/blog/announcements/atlassian-rovo-mcp-ga ; https://community.atlassian.com/forums/Atlassian-Remote-MCP-Server/Announcing-GA-of-the-Atlassian-Rovo-MCP-server/ba-p/3186690
- [R6] Rovo MCP auth and tools: https://developer.atlassian.com/cloud/rovo-mcp/guides/authentication-and-authorization/ ; https://developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools/ ; https://support.atlassian.com/security-and-access-policies/docs/configure-atlassian-mcp-server-permissions/
- [G1] Teamwork Graph changelog: https://developer.atlassian.com/platform/teamwork-graph/changelog/
- [G2] Teamwork Graph API overview: https://developer.atlassian.com/platform/teamwork-graph/api-reference/overview/
- [G3] Limitations: https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/
- [G4] Teamwork Graph at Team '26: https://www.atlassian.com/blog/company-news/teamwork-graph-team-26

Engineering context / org memory

- [U1] Unblocked Context Engine: https://getunblocked.com/context-engine/index.md
- [U2] Unblocked blog and pages: https://getunblocked.com/blog/ ; https://getunblocked.com/blog/unblocked-vs-glean/ ; https://getunblocked.com/llms-full.txt
- [GL1] Glean Sept 2025 Enterprise Graph: https://www.glean.com/press/glean-introduces-third-generation-ai-assistant-new-enterprise-graph-to-enable-the-superintelligent-enterprise
- [GL2] Glean Feb 2026: https://www.businesswire.com/news/home/20260217973304/en/ ; https://glean.com/blog/live-spring-26-main
- [GL3] Glean Enterprise Context and agents: https://www.glean.com/press/glean-launches-the-work-ai-institute-unveils-autonomous-agents-built-on-glean-enterprise-context-to-operationalize-ai-at-work ; https://www.glean.com/press/glean-introduces-the-enterprise-agent-development-lifecycle-codifying-how-enterprises-build-govern-and-measure-ai-agents
- [GL4] Glean chat sharing: https://docs.glean.com/user-guide/assistant/chat-sharing
- [S1] Cody plan changes: https://sourcegraph.com/blog/changes-to-cody-free-pro-and-enterprise-starter-plans
- [S2] Amp spin-out (third party): https://research.contrary.com/report/quinn-slack-everything-downstream-of-the-coding-agent ; https://en.wikipedia.org/wiki/Sourcegraph
- [S3] Amp Handoff: https://ampcode.com/news/handoff ; https://ampcode.com/guides/context-management
- [S4] Amp threads: https://ampcode.com/docs/threads ; https://ampcode.com/news/stick-a-fork-in-it
- [S5] Amp end of public threads: https://ampcode.com/news/end-of-public-threads
- [O1] Onyx connectors: https://onyx.app/connectors
- [O2] Onyx permissioning: https://docs.onyx.app/enterprise_edition/permissioning
- [O3] Onyx background: https://www.techcrunch.com/2025/03/12/why-onyx-thinks-its-open-source-solution-will-win-enterprise-search/
- [O4] Onyx joining Zoom: https://onyx.app/blog/onyx-joins-zoom
- [O5] Secondary coverage: https://dealroom.co/news/156435-zoom-buys-ai-search-startup-onyx-to-win-data-sovereignty-customers/
- [N1] Notion AI: https://www.notion.com/product/ai
- [D1] Decispher search returned only: https://www.wikipedia.org/wiki/DECIPHER_(software)
- [P1] Precedent (Devpost, 403 on direct fetch): https://devpost.com/software/precedent-institutional-memory-enforced
- [P2] Precedent (Devpost, 403 on direct fetch): https://devpost.com/software/precedent-sw1x3j
- [P3] Unrelated Precedent company: https://www.cbinsights.com/company/precedent
- [Z1] Graphiti: https://github.com/getzep/graphiti
- [Z2] Zep blog and temporal model: https://blog.getzep.com/beyond-static-knowledge-graphs/ ; https://mintlify.com/getzep/graphiti/concepts/temporal-model
- [M3] CaviraOSS OpenMemory: https://raw.githubusercontent.com/CaviraOSS/OpenMemory/main/README.md

Context sharing

- [C1] Claude share and unshare chats: https://support.claude.com/en/articles/10593882-share-and-unshare-chats
- [C2] Claude project visibility and sharing: https://support.claude.com/en/articles/9519189-project-visibility-and-sharing
- [C3] Claude memory import/export: https://support.claude.com/en/articles/12123587-importing-and-exporting-your-memory-from-chatgpt-and-other-ai-providers
- [C4] ChatGPT shared links FAQ: https://help.openai.com/en/articles/7925741-chatgpt-shared-links-faq ; https://help.openai.com/en/articles/8474715
- [C5] Share a Gem: https://support.google.com/gemini/answer/16504957
- [C6] Gem sharing admin: https://workspaceupdates.googleblog.com/2025/09/gem-sharing-gemini-app-workspace.html
- [C7] Loom AI workflows: https://support.atlassian.com/loom/docs/use-ai-workflows/
- [C8] Loom bugs to Jira: https://www.atlassian.com/blog/loom/turn-meetings-and-bugs-into-action
- [C9] Granola MCP: https://docs.granola.ai/help-center/sharing/integrations/mcp ; https://www.granola.ai/blog/granola-mcp-claude-chatgpt-cursor
- [C10] Granola 2.0 shared folders and citations: https://www.granola.ai/blog/two-dot-zero ; https://techcrunch.com/2025/05/14/ai-note-taking-app-granola-raises-43m-at-250m-valuation-launches-collaborative-features
- [C11] Third-party Granola MCP review: https://tldv.io/blog/granola-mcp/
- [X1] Egoist AI Passport (secondary): https://aitoolly.com/ai-news/article/2026-11-10-egoist-ai-passport-launches-to-unify-personal-context-and-privacy-across-ai-assistants
- [X2] ContextPassport: https://github.com/Prbhvgaur/context-passport
- [X3] ServiceNow AI Passport: https://diginomica.com/servicenow-announces-ai-passport-bringing-authorization-business-context-and-kill-switch-together
- [X4] ServiceNow AI Passport (secondary): https://www.baytechconsulting.com/blog/how-servicenow-ai-passport-enforces-agent-scope-at-runtime

Experimentation / governance

- [E1] Statsig sequential testing: https://docs.statsig.com/experiments/advanced-setup/sequential-testing
- [E2] OpenAI acquires Statsig: https://techcrunch.com/2025/09/02/openai-acquires-product-testing-startup-statsig-and-shakes-up-its-leadership-team/
- [E3] OpenAI announcement: https://openai.com/index/vijaye-raji-to-become-cto-of-applications-with-acquisition-of-statsig/
- [E4] GrowthBook sequential: https://docs.growthbook.io/statistics/sequential
- [E5] LaunchDarkly approvals: https://launchdarkly.com/docs/home/releases/approvals
- [E6] LaunchDarkly change history: https://launchdarkly.com/docs/home/releases/change-history
- [E7] LaunchDarkly guarded releases: https://launchdarkly.com/docs/blog/dogfooding-guardian-edition ; https://launchdarkly.com/docs/home/changelog/archive
- [E8] Flagsmith change requests: https://docs.flagsmith.com/advanced-use/change-requests
- [E9] Flagsmith audit logs: https://docs.flagsmith.com/system-administration/audit-logs
- [E10] CodeScene off-boarding: https://codescene.io/docs/guides/simulations/offboarding-simulator.html
- [E11] CodeScene knowledge distribution: https://codescene.ta.philips.com/docs/guides/social/knowledge-distribution.html

Interop / memory / HITL / standards

- [I1] MCP 2025-11-25 changelog: https://modelcontextprotocol.io/specification/2025-11-25/changelog
- [I2] WorkOS summary: https://workos.com/blog/mcp-2025-11-25-spec-update
- [I3] MCP 2026-07-28 changelog: https://modelcontextprotocol.io/specification/2026-07-28/changelog
- [I4] A2A repo: https://github.com/a2aproject/A2A
- [I5] A2A to Linux Foundation: https://developers.googleblog.com/en/google-cloud-donates-a2a-to-linux-foundation/
- [I6] A2A v1.0 guide (AAIF): https://aaif.io/blog/a2a-v1-0-a-builder-s-guide-part-1-discovery-tasks-and-clients ; https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year
- [I7] Letta Agent File: https://github.com/letta-ai/agent-file ; https://docs.letta.com/guides/agents/agent-file
- [I8] Letta blog: https://letta.com/blog/agent-file
- [I9] OpenMemory MCP: https://mem0.ai/blog/introducing-openmemory-mcp
- [I10] mem0 MCP: https://github.com/mem0ai/mem0-mcp
- [I11] LangGraph interrupts: https://docs.langchain.com/oss/python/langgraph/interrupts ; https://docs.langchain.com/oss/python/langgraph/add-human-in-the-loop
- [I12] Agentic AI Foundation / AGENTS.md: https://openai.com/index/agentic-ai-foundation/
- [I13] llms.txt: https://llmstxt.org/
- [I14] ACIP draft: https://datatracker.ietf.org/doc/draft-agarwal-acip/
- [I15] AAIF draft: https://datatracker.ietf.org/doc/draft-schemacommons-aaif/
- [I16] Agent audit trail draft: https://datatracker.ietf.org/doc/html/draft-sharif-agent-audit-trail
- [I17] AI attestation receipts draft: https://www.ietf.org/ietf-ftp/internet-drafts/draft-chueayen-attestation-receipts-05.html
