# 14 — Product roadmap (to 2026-12-22 and beyond)

Back to [00](00_MASTER_CONTEXT.md). Every item names the user problem and how
success is measured. Owner's request (2026-12-03): "10× better, mutual
features, an A/B-testing tool, everything built around one tool and connected
to Atlassian." Interpretation used here: **Jira is the hub**; every new
capability lives in the Jira issue panel / global page / Rovo agent and reads
or writes Atlassian data. Nothing is added that has no measurable user value.

## Phase P0 — make it real (days 1–3) — blocks everything
1. Fix B-05, B-01, B-02, B-03, B-04 ([11](11_KNOWN_BUGS_AND_LIMITATIONS.md)).
2. **Contract tests mirroring real SDK shapes**: non-thenable KVS fake built
   from `@forge/kvs` `KvsQueryBuilder`; Rovo handlers called as `(payload, context)`;
   a test that `manifest.yml` passes `@forge/manifest validate()`; a test that
   no source imports top-level `requestJira`.
3. `npm audit fix` (B-08); add `forge lint`-equivalent validation to CI.
4. `scripts/seed-jira.ts` — creates the six demo issues on a dev site (run by
   the user with their own `forge`/API credentials; never in CI).
5. Deploy to the user's dev site; smoke-test analyze → prepare → approve (second
   account) → execute → verify → audit; capture `forge logs`.
*Metric:* end-to-end loop succeeds on a real site; `forge lint` 0 errors.

## Phase P1 — cross-source evidence ("decisions vs reality") (days 4–9)
6. **Linked-issue evidence:** the adapter already fetches `issuelinks`; add the
   linked issues' description/comments as evidence (bounded: depth 1, ≤10 issues),
   with provenance and permission checks (asUser). *Problem:* the decision is in
   the epic/parent, the drift is in the child. *Metric:* detection of seeded
   cross-issue contradictions; benchmark extended with cross-issue templates; FPR stays 0.
7. **Confluence decision pages:** read pages linked from the issue (remote links /
   page URLs in text) via `api.asUser().requestConfluence` + scope
   `read:confluence-content.all` [UNKNOWN exact scope name — check docs]; treat
   "Decision"/status sections as decision evidence. *Metric:* same as 6.
8. **Rovo agent live** (fixed in P0) + MCP smoke test from an MCP client.
   *Metric:* the six conversation starters return cited answers.
9. **Continuous watch:** Forge `trigger` on `avi:jira:updated:issue` /
   `avi:jira:commented:issue` → re-analyze (rate-limited), store verdict as an
   issue property, show a badge in the issue panel. *Problem:* drift happens
   after someone looked. *Metric:* minutes from contradicting comment to verdict.

## Phase P2 — "Decision Experiments" (the requested A/B-testing tool) (days 8–14)
Design principle: A/B testing must serve the core trust problem — *is this
alert system right for **my** team?* — not be a generic experimentation platform.

**10. Shadow A/B evaluation of the engine on the team's own Jira data**
- Two engine variants (A = current rules, B = candidate: e.g. synonym lexicon
  "sign-off ⇒ approval", different confidence threshold). Variants are
  versioned config objects in `src/core/` (no code forks).
- Every analysis runs **A live, B in shadow**; disagreements go to a
  **Disputes** list (global page tab "Experiments").
- Humans label findings from the issue panel: ✓ correct · ✗ false alarm ·
  ⚑ missed (one click; stored `label:{cloudId}:{findingId}` with labeler accountId).
- Per-variant labeled precision / recall / false-alarm rate with Wilson
  confidence intervals; "Promote B" allowed only if B's precision ≥ A's and its
  FPR CI does not exceed A's — the same rule as the CI benchmark gate, applied
  to live labels. Promotion is an audited, approval-bound action (reuse the
  approval loop: a second human approves the switch).
- *Problem:* teams can't tune or trust detectors. *Metric:* labeled precision on
  customer data; % disputes resolved; promotion decisions in the audit ledger.

**11. Remediation A/B (second arm, optional)**
- Randomly assign approved remediation style per case (decision-reference
  comment vs follow-up issue) and measure time until re-analysis returns
  CONSISTENT (needs item 9). Report as directional only (small samples).

**12. Experiments as decisions (detector, optional)**
- Jira issues labelled `experiment` with a stated result ("variant B won")
  become decision evidence; later work shipping the losing variant raises a
  `decision_supersession_conflict`. Connects product experimentation back to the
  core engine.

## Phase P3 — submission (days 14–19)
13. Demo video < 5 min (film intro + live Jira footage), Devpost text, screenshots.
14. Production deploy + install link; README judge path.
15. Teamwork Graph wiring for related work items (bonus) — only if P1 done;
    note community report that `requestTeamworkGraph` can fail inside Rovo actions.

## Later (post-hackathon)
Marketplace listing (privacy/security review, uninstall data deletion),
JSM approvals, Bitbucket PR evidence, i18n, LLM-assisted extraction behind the
existing `ExtractionMethod='llm_assisted'` flag with the benchmark as a gate.

## Explicitly not recommended
Blockchain ledgers, autonomous agent execution, generic dashboards, adding
products (Bitbucket/JSM) before the Jira loop works live.
