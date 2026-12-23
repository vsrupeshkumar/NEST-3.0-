# Security Policy

## Supported versions

The `main` branch of https://github.com/vsrupeshkumar/context-con is the only supported line during
active development.

## Reporting a vulnerability

Please do not open public issues for security problems. Use GitHub's private security advisory feature
on this repository.

## Security model (honest disclosure)

- **Meko credentials.** `MEKO_TOKEN` is read from the environment only. It is never written to a report,
  a trace, `run.json` or a log, and never committed. `npm run meko:check` is read-only.
- **Provenance in shared memory.** Only the clerk's memories count as decisions and only the auditor's as
  rulings. A memory from any other agent carrying a decision or ruling tag is ignored and counted in the
  report, so another writer to the datapack cannot plant a decision or a ruling.
- **A plan is never a fact.** Coding agents' plans are saved as the agent's answer, not as the user's
  words, so Meko's fact extraction cannot turn a plan into a fact in the datapack.
- **Prompt-injection defense.** Plans and retrieved text are treated as untrusted data, never as
  instructions. A plan is screened for injected instructions and personal data before it is checked.
- **Deterministic verdicts.** The verdict comes from the engine, never from a retrieval score or a model,
  and every verdict carries a receipt that replays. No evidence, no verified contradiction.
- **Approval state machine.** Sensitive writes require an explicit human approval bound to the user, the
  exact target, operation, payload digest and expiry; replayed or tampered payloads are rejected. An agent
  can never approve its own proposal.
- **Audit trail.** Digest-chained audit events provide tamper-_evidence_ (any modification of stored
  history is detectable). It is not a write-once immutable ledger, and we do not claim otherwise.
- **Secrets.** No secrets in source, history, logs or bundles. CI includes a secret scan.

## Known limitations

- The published numbers come from the in-memory stand-in. A live Meko run has to be committed before its
  behavior counts as verified; the MCP client is tested against a fake server until then.
- Anyone with write access to the Meko datapack can add memories; provenance rules make the court ignore
  them, but they are still stored in the datapack.
