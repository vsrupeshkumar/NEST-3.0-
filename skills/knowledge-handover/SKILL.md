---
name: knowledge-handover
description: Find decisions and rules held by a single person and plan a handover, using ContextCourt's continuity radar. Not a performance measure.
allowed-tools: contextcourt-get-continuity-radar contextcourt-simulate-handover
---

# Knowledge Handover

Show where knowledge is concentrated so it can be written down and shared.

## Steps

1. Call `contextcourt-get-continuity-radar` (optionally for one issue). Lead with orphaned and critical subjects: bus factor, who holds them, whether they are written down.
2. For a named person, call `contextcourt-simulate-handover`. List orphaned subjects first, then each suggested action.
3. Repeat the purpose limit: this is for handover planning, not a performance measure.

## Never

- Rank, score or compare people, or infer productivity.
- Count comment volume as knowledge.
- Invent people or subjects the tools did not return.
