# Findings — 2026-12-04 session

## Repository (verified)
- Branch `claude/epic-planck-uvlb7j` equals `main` (3e72ac9) at start; tree clean.
- Baseline: typecheck/lint/format clean; 403/404 tests. `forge-contract` failed on a fresh clone
  because the manifest references `src/frontend/dist` (CI builds first). Fixed: tolerated locally only, strict in CI.
- The brief's prior artifacts did not exist: no Context Relay / Passport code, no CONTEXT_RELAY_* docs, no
  competitor research, no `.agent/`. Built from scratch on existing primitives.
- The decision trace (`core/trace.ts`) already stores the sanitized evidence snapshot per analysis, which is the right
  substrate for a handoff. It needed only a server-side accessor (`MemoryService.passportInputs`).
- The operating loop's per-user readability check was inline in `forgeOsDeps`. It was extracted as
  `readableSourceIds` and reused (behaviour unchanged; OS tests 36/36).

## Bugs found while building (all fixed, all pinned by tests)
1. **Leak:** a finding's `explanation` quotes both sides, so withheld evidence survived through it.
   The same leak hit the draft when the requester could not read a side. Fix: `scrubWithheld`.
2. Benchmark bug in my own bench: a rationale "hazard" was counted on threads with no policy. Fixed the denominator.
3. Benchmark bug: the "equal-budget" summary got a budget larger than the thread, so it became the raw share.
   Fixed: a fixed 50% ratio, stated.
4. UX: after sealing, the page got shorter but kept its scroll position, leaving a blank screen. Fix: focus moves to
   each new step.
5. The pre-change export (context pack) leaks injected instructions unfenced in 3/38 threads. Measured; the Passport fixes it.

## Competitor research that changed the build
- Digest ≠ signature → the product text says the seal shows edits, not authorship (`notice`, SealBadge).
- Glean/Rovo enforce permissions at view time → we claim only "filtered at export to what the sender could read".
- Amp dropped public thread sharing because sensitive-snippet review was too hard → the human review gate is mandatory.
- The "Passport" name collides with ServiceNow, Egoist and a GitHub project → the feature is "Context Relay" in the UI.
- The Rovo MCP server substitutes for the AI-prompt export when the AI's user has Atlassian access → our edge is external recipients.

## Honest negatives
- Passport is ~584 tokens vs 138 for the raw synthetic thread (fixed structure). Not a compression tool.
- Reason extraction is cue-word based.
- Nothing here has run on a live Atlassian site.
