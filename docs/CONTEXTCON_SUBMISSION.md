# ContextCon submission: moved

The ContextCon submission now lives in [contextcon/SUBMISSION.md](contextcon/SUBMISSION.md): the HackerEarth
form fields, how Meko is used, the metrics, setup, the judging-criteria map and the demo script. The
architecture, with the agent and Meko flow and the trace and replay path, is in
[contextcon/ARCHITECTURE.md](contextcon/ARCHITECTURE.md).

Quick start against a live Meko:

```bash
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key>
npm run meko:check                 # read-only: does Meko take every call the court makes?
npm run meko && npm run meko:science
```

Or on a local Meko (`curl -fsSL https://mekodata.ai/install.sh | sh`, then `meko start`):

```bash
export MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token)
npm run meko:check && npm run meko
```
