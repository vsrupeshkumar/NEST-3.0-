# The gate: check a coding agent's plan before it builds

Three ways in, one check behind them (`src/meko/gate.ts`). Each reads the team's decisions from a Meko
datapack, so every agent on the team is held to the same record.

```bash
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your key>   # or a local Meko
export MEKO_DATAPACK=my-team                                            # default: contextcourt-decisions
```

Keep the key in your shell or a secret manager, not in a committed file.

## 1. Put your decisions on record

```json
[
  { "id": "ADR-7", "text": "The approval threshold for refund is $5,000.", "source": "confluence" },
  { "id": "ADR-9", "text": "The ledger service is owned by @maria.", "source": "manual" }
]
```

```bash
npm run -s contextcourt record decisions.json
```

Filing the same file again adds nothing. A changed file becomes the next version of the record.

The engine reads plainly worded rules best: who must approve, who owns, what the limit is, what is prohibited.
See [the weak spot](../README.md#the-weak-spot).

## 2. Check a plan

```bash
npm run -s contextcourt check plan.md          # or pipe it in
```

| Verdict   | Exit code | What the agent is told                                                            |
| --------- | --------: | --------------------------------------------------------------------------------- |
| CLEAR     |         0 | Every sentence agrees with the record. A person still approves it.                |
| STOP      |         2 | Do not build this. Both sides are quoted.                                         |
| REVIEW    |         3 | Ask a person.                                                                     |
| UNCHECKED |         4 | Not a pass. The decisions Meko thought relevant are listed, word for word.        |

An error, such as Meko being out of reach, exits 1.

## 3. MCP server (Claude Code, Cursor, Codex, any MCP client)

```bash
claude mcp add contextcourt -- npm run -s --prefix /path/to/context-con contextcourt mcp
```

| Tool                          | What it does                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `contextcourt-check-plan`     | Checks a plan. Files the ruling in Meko.                                         |
| `contextcourt-preview-change` | Shows which past rulings a new, reworded or withdrawn decision would flip. Reads only. |
| `contextcourt-audit`          | Rebuilds every past ruling from Meko and tries it again. Reads only.             |

No tool changes a decision. That takes a person at the command line (`contextcourt change`).

## 4. Claude Code hook

An MCP tool runs when the agent chooses to call it. The hook runs every time Claude Code hands over a finished
plan. In `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "ExitPlanMode",
        "hooks": [
          {
            "type": "command",
            "command": "npm run -s --prefix /path/to/context-con contextcourt hook",
            "timeout": 30
          }
        ]
      }
    ]
  }
}
```

STOP denies the plan and tells Claude why. REVIEW asks you. CLEAR and UNCHECKED add what was found and leave
your usual approval as it is. If Meko cannot be reached the plan goes on, marked **NOT CHECKED**: the gate
fails open, so an outage does not stop work, and it says so.

The hook only covers plans made in plan mode. It is tested with the hook's documented input and output
(`tests/unit/meko-gate.test.ts`), not yet inside a live Claude Code session.

## When a decision changes

```bash
npm run -s contextcourt preview amend ADR-7 "The approval threshold for refund is $2,000."
npm run -s contextcourt change  amend ADR-7 "The approval threshold for refund is $2,000."
npm run -s contextcourt audit
```

`preview` lists the past plans that would flip and writes nothing. `change` files it. `audit` rebuilds every
ruling and exits 1 if one does not add up.
