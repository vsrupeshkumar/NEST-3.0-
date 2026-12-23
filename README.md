<div align="center">

# ContextCourt AI

### Your team _decided._ We notice when it drifts.

**Evidence-driven decision intelligence for Jira and Confluence, built on Atlassian Forge.**

ContextCourt weighs what your team decided against what the work now says.
It cites both sides, lets the right person rule, acts only after a second
person approves the change _and the evidence it rests on_, corrects the source,
then re-hears the original conflict to prove it is gone, and reopens it when the
evidence changes. A posted comment or a landed write is never called resolved.
It keeps up with long threads: a 2,000-comment issue is analyzed in 0.36 s, and
thousands of pairwise findings are folded into the handful of questions people
actually disagree on. Before work starts, **Plan check** tells a person or a coding
agent whether a plan breaks a decision on record: STOP, REVIEW, CLEAR or UNCHECKED.

**Fundamental invariant: NO EVIDENCE → NO VERIFIED CONTRADICTION.**

`873 / 873 tests` · `benchmark precision 1.000` · `false-positive rate 0.000` · `0 leaks in 260 handoffs` · `0 false "resolved" in 11 hard cases` · `2,000-comment issue in 0.36 s (68× faster)` · `49,018 findings → 10 conflicts` · `0 broken plans cleared in 284 plan checks` · `86% fewer tokens on the Meko stand-in, same verdict 14 / 14` · `6 / 6 demo scenarios`

Entered in **ContextCon 2026–27** (Meko + YugabyteDB), theme 07 _Show Your Work_: the record, the rulings and every decision trace live in one shared [Meko](https://mekodata.ai) datapack. See [ContextCon: ContextCourt on Meko](#contextcon-contextcourt-on-meko).

![ContextCourt landing page: "Your team decided. We notice when it drifts." with a glass scale of justice and a gold coin](docs/images/hero.webp)

</div>

---

## ContextCon: ContextCourt on Meko

[![Meko context](https://raw.githubusercontent.com/yugabyte/meko/main/assets/badges/meko-context.svg)](https://mekodata.ai)

**Theme 07, Best auditability: Show Your Work.** Coding agents (Claude Code, Cursor, Codex) ask
ContextCourt before they build: _does this plan break something the team decided?_ The team's record,
every ruling and every decision trace live in one [Meko](https://mekodata.ai) datapack, so a plan one
agent was stopped on is recognized the moment another agent submits it, and anyone can answer
"why did the agent do that?" from the trace in two minutes.

```bash
npm ci && npm run meko        # in-memory stand-in, no account: writes docs/contextcon/AUDIT_REPORT.md
export MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=<your Meko key>
npm run meko:check            # live and read-only: does Meko take every call the court makes?
npm run meko                  # a live datapack: 43 of the Free plan's 1,000 conversation turns
npm run meko:science          # maths and physics: dated, cited answers that changed over the years
```

**Answers that changed over time.** `npm run meko:science` puts a dated, cited record of real maths
and physics answers into a second datapack: the Planck constant from the CODATA 1986 set to the exact
2019 value, the SI definitions of the kilogram and metre, Pluto, the count of known Mersenne primes,
Fermat's Last Theorem, the four colour theorem, the Poincaré and abc conjectures, the continuum and
Riemann hypotheses. Each agent answer is ruled against what was in force on the run date, and every
ruling carries its history: the verdict the same answer got in each earlier era, with the citation
that decided it. Values are compared at the precision they were stated in, so 6.626e-34 J s agrees
with the exact value while the CODATA 2014 value does not. 14 / 14 answers ruled as expected and
replayed to the same receipt ([science report](docs/contextcon/SCIENCE_REPORT.md)).

| Agent                              | What it does in Meko                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contextcourt-clerk`               | Puts each decision on record: `memory_add`, verbatim, with its source and freshness                                                                    |
| `claude-code` / `cursor` / `codex` | Submit a plan before writing code: `conversation_add_message`                                                                                          |
| `contextcourt-judge`               | `context_search` for the relevant slice, runs the deterministic plan check over it, records its turn with reasoning, plan and evidence ids             |
| `contextcourt-auditor`             | Remembers each STOP or REVIEW as a ruling (`memory_add`), promotes a STOP to collective memory (`memory_promote`), stores the receipt (`artifact_put`) |

Measured on the in-memory stand-in with the Northwind record (31 decisions, 14 plans from three
coding agents, generated by `npm run meko` with no account, see
[the audit report](docs/contextcon/AUDIT_REPORT.md)): the judge read **86% fewer tokens** than
stuffing the whole record, with **the same verdict in 14 / 14**; **0** labelled contradictions
cleared; **2 / 2** repeats from a second agent recognized from the first agent's ruling; **14 / 14**
decisions replayed from their trace to the same receipt. A live run reads what Meko's own search
returns, so its numbers are its own, and the report names the endpoint it ran on. Meko decides what
the judge reads; the engine decides what it means. Submission notes, judging map and demo script:
[docs/CONTEXTCON_SUBMISSION.md](docs/CONTEXTCON_SUBMISSION.md).

## Judge it in 3 minutes

**No install:** [victrvondoom.github.io/ContextCourt--Atlassian-teams](https://victrvondoom.github.io/ContextCourt--Atlassian-teams/),
the real engine in your browser over fictional issues. No account, no Jira, nothing sent anywhere.
**Or locally** (Node 22.12.0 or newer): `npm ci && npm run preview`, then open http://localhost:4173.

| Minute | Click                                                                                                      | You see                                                                                                                                                                      |
| ------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | **Check it yourself** → **Run the check** → **Approve**                                                    | 12 claims, each checked by the real engine in your tab. You are the human who approves. Download the report.                                                                 |
| 2      | **Sign in** → **Analyst** → **PAY-142**                                                                    | A verified contradiction: both sides quoted, sealed certificate, a fix that waits for a person. The case opens with **Conflicts**: each question once, its Yes and No sides. |
| 3      | **Web** → **Map all**                                                                                      | Who said what. Red lines where people clash. The Contrast lens marks the exact words that differ.                                                                            |
| +1     | **Resolve** → **Hear the case** → rule → **Approve** → **Apply** → **A teammate re-asserts the old claim** | Ruling, second approval, the requirement corrected, the conflict re-heard: Resolved, then Reopened.                                                                          |
| +1     | **Plan check** → **Breaks the rule** → **Check plan**                                                      | STOP: the plan breaks a recorded decision, both sides quoted, with a receipt. **Follows the rule** gives CLEAR; **Not on record** gives UNCHECKED, which is not a pass.      |

What is real: the sandbox is the production engine (`src/core`) running over fictional Jira and Confluence
text. Live Jira needs the Forge install: see [Status](#status).

## Contents

- [ContextCon: ContextCourt on Meko](#contextcon-contextcourt-on-meko)
- [Judge it in 3 minutes](#judge-it-in-3-minutes)
- [Check it yourself](#check-it-yourself)
- [The system today](#the-system-today)
- [What it does](#what-it-does)
- [Close the loop: rule, approve, prove](#close-the-loop-rule-approve-prove)
- [Context Relay: hand off a decision](#context-relay-hand-off-a-decision)
- [Plan check: before the work](#plan-check-before-the-work)
- [See it](#see-it)
- [The film](#the-film)
- [How it decides: the math](#how-it-decides-the-math)
- [Decision Labs](#decision-labs)
- [Operate: the operating loop](#operate-the-operating-loop)
- [Measured, not claimed](#measured-not-claimed)
- [Architecture](#architecture)
- [Status](#status)
- [Run it](#run-it)
- [Deploying to Forge](#deploying-to-forge)
- [Design and 3D renders](#design-and-3d-renders)
- [Releases](#releases)
- [License](#license)

---

## The system today

Everything ContextCourt is now, in one place. Each layer below runs the same
code in Forge and in the browser sandbox.

### System architecture

```mermaid
flowchart TB
  subgraph UI["Custom UI (React + Vite)"]
    CR[Courtroom] --- HO[Handoff] --- OP[Operate] --- RV[Review] --- EX[Experiments]
    CO[Continuity] --- RM[Case Room] --- PR[Proofs] --- AU[Audit]
  end
  subgraph ROVO["Rovo"]
    AG[3 agents] --- AC[actions + MCP tools]
  end
  UI --> RES[Resolvers: zod-validated, tenant from context]
  ROVO --> RES
  subgraph LOOP["Operating loop  src/os"]
    PL[Planner] --> GV[Two-gate policy] --> EN[Durable engine]
    EN --> SK[Versioned skills] --> KG[Bi-temporal graph]
    EN --> TL[Telemetry + SLO] --> EV[Evaluation + rollout]
  end
  RES --> LOOP
  RES --> CORE
  SK --> CORE
  subgraph CORE["Decision engine  src/core"]
    NZ[Normalizer] --> CD[Contradiction detectors x5] --> CT[Certificates]
    CD --> GR[Conflict grouping: findings to questions]
    CD --> RP[Minimal repair] & SV[Survival] & QU[Review queue] & RMD[Remediation]
    XP[Experiments: always-valid stats] --- CN[Continuity] --- RO[Room: cite-or-reject] --- FD[Flag debt]
  end
  subgraph SEC["Trust boundaries  src/security"]
    INJ[Injection sanitizer] --- PII[PII redaction] --- RL[Rate limits]
  end
  CORE --- SEC
  CORE --> ST[(Forge KVS: cases, findings, proposals, certs, runs, facts<br/>batched writes, bounded case records)]
  CORE --> LED[(Digest-chained audit ledger)]
  RES -. asUser .-> JIRA[(Jira)] & CONF[(Confluence)]
  XP -. optional .-> FS[(Flagsmith)]
```

### One run, moment by moment

```mermaid
sequenceDiagram
  actor A as Requester
  actor B as Reviewer
  participant L as Operating loop
  participant P as Policy
  participant J as Jira / Confluence (asUser)
  participant G as Knowledge graph
  participant K as Audit ledger
  A->>L: "investigate PAY-142"
  L->>L: parse intent, fix plan investigate@1
  L->>P: policy, analyze (exposure + call decision)
  P-->>L: allow
  L->>J: read issue, comments, linked pages
  J-->>L: evidence (sanitized, PII redacted)
  L->>G: ingest dated facts
  par context, quality, certify, repair
    L->>G: retrieve (withhold unreadable)
    L->>L: certify verdicts, solve min repair
  end
  L->>P: draft (write)
  P-->>L: require approval
  L-->>A: waiting for a second person
  A->>L: approve
  L-->>A: refused: requester cannot approve
  B->>L: approve (bound to input digest)
  L->>L: draft remediation, confirm it exists
  L->>K: every step, chained
  L-->>B: SUCCEEDED + metrics, trace, procedure stats
```

### Run lifecycle

```mermaid
stateDiagram-v2
  [*] --> RUNNING
  RUNNING --> AWAITING_APPROVAL: write step needs a person
  AWAITING_APPROVAL --> RUNNING: approved (digest matches)
  AWAITING_APPROVAL --> FAILED: rejected
  RUNNING --> HALTED: kill switch
  HALTED --> RUNNING: released + resume
  RUNNING --> SUCCEEDED: all steps settled
  RUNNING --> FAILED: dead letter, dependents blocked
  RUNNING --> CANCELLED
  AWAITING_APPROVAL --> CANCELLED
```

### Max, min and the rest of the math

| What                                          | Equation                                                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Verified contradiction (conjunction of gates) | $V = \bigwedge_{i=1}^{6} g_i$ ; any failed gate only downgrades                                                                               |
| Severity                                      | $S = \sum_k w_k x_k$, kept separate from confidence                                                                                           |
| Review queue (max utility first)              | $\arg\max_p\; U(p) = \alpha\,S_p + \beta\,R_p + \gamma\,\log(1+\text{age}_p)$                                                                 |
| Minimal repair (min cost)                     | $\min_x \sum_v w_v x_v$ s.t. $x_u + x_v \ge 1\ \forall (u,v)\in E,\ x\in\{0,1\}$ ; bound $\max_y \sum_e y_e$ s.t. $\sum_{e\ni v} y_e \le w_v$ |
| Always-valid test (peeking safe)              | reject when $p_t = \min\!\big(1, 1/\Lambda_t\big) < \alpha$, $\Lambda_t$ mixture likelihood ratio                                             |
| Sample-ratio check                            | $\chi^2 = \sum_i (n_i - N\pi_i)^2/(N\pi_i)$, fail if $p < 0.001$                                                                              |
| Wilson interval                               | $\dfrac{\hat p + \frac{z^2}{2n} \pm z\sqrt{\frac{\hat p(1-\hat p)}{n} + \frac{z^2}{4n^2}}}{1+z^2/n}$                                          |
| Decision survival                             | $\hat S(t) = \prod_{t_i \le t} (1 - d_i/n_i)$, Greenwood $\widehat{\mathrm{Var}} = \hat S^2 \sum d_i/(n_i(n_i-d_i))$                          |
| Bus / truck factor                            | $\min                                                                                                                                         | P   | $ such that removing people $P$ leaves a decision with no remaining stater |
| Fact holds                                    | $v_{from} \le t < v_{to}\ \wedge\ r_{at} \le k < x_{at}$                                                                                      |
| Audit and event chains                        | $d_n = \mathrm{SHA256}(d_{n-1}\,\Vert\,e_n)$                                                                                                  |
| Approval                                      | valid iff $\mathrm{SHA256}(\text{input}) = d_{approved}$, approver $\ne$ requester, single use                                                |
| Rollout                                       | on iff $\mathrm{FNV1a}(key\Vert u) \bmod 100 < p$ ; roll back if any case regresses or $\bar s_{on} < \min(\bar s_{off}, s_{min})$            |
| Error budget                                  | $B = 1 - (1-a)/(1-0.95)$ ; latency $p_q = x_{(\lceil qn \rceil)}$                                                                             |

### Hardening (findings 11–37)

The latest round fixed the weaknesses found in a self-review. Full table, with
root cause, files, test and remaining limits for each: `docs/HARDENING_REPORT.md`.
Privacy, residency, retention and erasure: `docs/PRIVACY_AND_DATA.md`.

| Area               | What changed                                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Concurrency        | Execution lock and run lease use Forge's atomic create-if-absent with an expiry; 20 concurrent claimants → exactly 1 winner                          |
| Authorization      | Correcting a knowledge-graph fact needs a site administrator (server-side)                                                                           |
| Erasure            | Forgetting a source removes every derived record that quotes it; the audit ledger holds no source text                                               |
| Jira compatibility | Browser dialogs (blocked in the Forge iframe) replaced by an accessible inline confirmation in Review and Operate                                    |
| Reliability        | Tenant-wide read budget (fails closed), jittered backoff on 429/503, injected clocks, complete paged run history, retention purge and storage report |
| Supply chain       | 0 npm vulnerabilities (patched `glob` / `minimatch` via overrides)                                                                                   |
| Testing            | Coverage across loop, handlers, integrations and storage with CI thresholds; Playwright browser tests in CI                                          |
| Honesty            | Rovo agents and Teamwork Graph marked EXPERIMENTAL until verified on a live site                                                                     |

Not yet done: translations, plainer wording, onboarding, approval notifications,
an independently labeled benchmark, storage migrations and usage metering.

### Benchmarks and checks

| Measure                                           | Result                                                                                                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detection benchmark, 260 scenarios                | precision **1.000**, recall **0.867**, F1 **0.929**, FPR **0.000**                                                                                       |
| Detection-type accuracy (verified true positives) | 80 / 80                                                                                                                                                  |
| Competitive gate vs approach-class baselines      | passes in CI (`bench:compare`)                                                                                                                           |
| Minimal repair vs brute force                     | matches on 300 random graphs                                                                                                                             |
| Operating-loop evaluation suite                   | 4 / 4 cases pass; broken variant rolled back                                                                                                             |
| Tests                                             | **873 / 873** (88 files) · coverage thresholds in CI · 22 Playwright tests · `npm audit` 0 high or critical                                              |
| Browser (Playwright)                              | Operate flow, Handoff (seal, open, tamper, encrypt), case Conflicts, Plan check verdicts, 0 page errors                                                  |
| Context handoff, 260 threads (`bench:handoff`)    | 0 restricted / PII / unfenced-injection leaks; 100% both sides cited; 0 invented reasons                                                                 |
| Scale gate (`bench:scale`)                        | 2,000-comment issue in 0.36 s (was 24.2 s); stored in 52 KVS calls (was 98,038)                                                                          |
| Conflict grouping                                 | 49,018 findings → 10 conflicts; 22,188 → 91 on a mixed 1,136-record issue                                                                                |
| Plan check, 284 plans (`bench:plan`)              | STOP precision **1.000** on every split; 130 / 130 provable contradictions stopped (unseen 10 / 12); **0** contradictions cleared (baselines: 55 and 33) |

### What is in the box

| Layer           | Modules                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision engine | `core/`: normalizer, 5 detectors, conflict grouping, certificates, repair, survival, queue, remediation, execution + read-back verification, authority, rulings, re-hearing, experiments, continuity, room, flag debt |
| Operating loop  | `os/`: planner, governance, engine, skills, kg, telemetry, evaluation, views, service                                                                                                                                 |
| Memory          | `memory/`: context packs, precedents, decision traces                                                                                                                                                                 |
| Storage         | `storage/`: tenant-scoped repositories, batched KVS reads and writes (`batch.ts`), bounded case records                                                                                                               |
| Security        | `security/`: injection sanitizer, PII redaction; rate limits; tenant-scoped keys                                                                                                                                      |
| Integrations    | Jira + Confluence (asUser), Flagsmith (optional), Teamwork Graph adapter (not wired)                                                                                                                                  |
| Context Relay   | `core/passport`, `memory/passport`, `resolvers/passport`: reviewed, permission-filtered, sealed Context Passports                                                                                                     |
| Plan check      | `core/planCheck`, `resolvers/planCheck`, `resolvers/record`: a plan checked against the issue's record before work starts                                                                                             |
| Surfaces        | Custom UI (14 tabs + film), Rovo agents and actions, MCP tools, browser sandbox                                                                                                                                       |

---

## What it does

A refund policy says finance approves anything over \$500. Three weeks later a
Jira comment says it doesn't. Nobody lied; the context just drifted.

| Step            | What happens                                                                                                                   | Who          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| 1. **Evidence** | Reads the issue, its parent epic, linked issues and linked Confluence pages, sanitized and permission-scoped (it reads as you) | engine       |
| 2. **Detect**   | Normalizes each sentence into a claim and pairs claims that cannot both hold                                                   | engine       |
| 3. **Verify**   | Eight checks can only _downgrade_ a verdict; a verified contradiction needs evidence on both sides                             | engine       |
| 3b. **Group**   | Folds pairwise findings into one conflict per question, with every side's answer and how many records state it                 | engine       |
| 4. **Propose**  | Drafts one remediation: one target, one operation, digest-bound                                                                | agent (Rovo) |
| 5. **Approve**  | A second person approves; the drafter never can                                                                                | **human**    |
| 6. **Execute**  | Writes exactly what was approved, once                                                                                         | engine       |
| 7. **Prove**    | Reads back to verify it landed; every step is chained in a tamper-evident ledger                                               | engine       |
| 8. **Re-hear**  | Hears the original question again on fresh evidence: resolved, pending, still conflicting, reopened or cannot confirm          | engine       |

Five detection types run live, over a single issue or across sources:

| Demo key  | Detection                            | Example                                           |
| --------- | ------------------------------------ | ------------------------------------------------- |
| `PAY-142` | Direct contradiction                 | Policy needs approval, a comment says it does not |
| `REL-88`  | Release-readiness discrepancy        | Declared ready while a critical defect blocks it  |
| `OPS-12`  | Ownership inconsistency              | Two owners stated for one service                 |
| `FIN-300` | Incompatible requirements            | Threshold stated as \$10,000 and as \$25k         |
| `POL-24`  | Decision supersession                | Work follows a policy that a newer one supersedes |
| `DOC-7`   | **Cross-source** (Jira + Confluence) | Decision page vs. a Jira comment                  |
| `EPIC-3`  | **Cross-issue** (epic + child)       | The epic decided; the child issue drifted         |
| `PAY-150` | Correctly **no** conflict            | `> $10,000` needs approval, `< $1,000` does not   |

## Close the loop: rule, approve, prove

Finding a conflict is half the job. The other half is getting the responsible person's decision,
updating the source of record, and proving the original conflict is gone, not just that a
comment was posted.

| Step                 | What happens                                                                                                                                                  | Who        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **Both sides**       | Each claim with its source kind (decision record, requirement, linked issue, comment) and a recommended side, with reasons you can overrule                   | engine     |
| **Rule**             | Uphold one claim, or grant a time-boxed exception to it. Hedged claims cannot be upheld. Choose: post the ruling, or correct the requirement too              | **person** |
| **Approve**          | A second person approves the exact change and a fingerprint of every cited source                                                                             | **person** |
| **Fresh read**       | Before writing, every cited source is read again as the user. Changed or unreadable: nothing is written                                                       | engine     |
| **Apply**            | Rewrites the one overruled sentence (exactly one match, or refused), posts an authenticated notice, reads the write back                                      | engine     |
| **Re-hear**          | The original question, judged again by the same engine on fresh evidence; sealed certificate with reasons and what each source says now                       | engine     |
| **Reopen on change** | A Jira change, or an edit to a Confluence page it read, marks the ruling due; it is re-heard before it is shown as settled. An edited notice no longer counts | engine     |

Verdicts: **Resolved** (source corrected, superseded by the ruling, or exception in force) ·
**Order pending** (ruled, but a living source still states the overruled claim) · **Still conflicting** ·
**Reopened** (was resolved; the evidence changed) · **Cannot confirm** (a source is unreadable or unlinked:
unreadable is never counted as resolved).

Measured on 11 hard cases (`npm run bench:resolution`, gated in CI): superseded decisions, legitimate
exceptions, inaccessible sources, stale approvals, reverted fixes, a forged notice.

| Method                                         | Correct | False "resolved" | Writes on stale evidence |
| ---------------------------------------------- | ------- | ---------------- | ------------------------ |
| ContextCourt re-hearing                        | 11 / 11 | 0                | 0 / 2                    |
| Action succeeded (comment or follow-up posted) | 5 / 11  | 6                | n/a                      |
| Write read back                                | 5 / 11  | 6                | n/a                      |
| Re-run detection                               | 7 / 11  | 1                | n/a                      |
| Approval bound to the change only              | n/a     | n/a              | 2 / 2                    |

Approach classes, not vendor products; author-built scenarios on an in-memory site running the production
code path. Details and limits: [benchmarks/RESOLUTION_RESULTS.md](benchmarks/RESOLUTION_RESULTS.md).
Rovo can ask `contextcourt-get-resolution-proof`, which says "resolved" only for an intact, current
**Resolved** certificate; rulings are made by people in the app, never by an agent.

---

## Context Relay: hand off a decision

The next person (a new teammate, an outside collaborator, another AI assistant) needs the decision, not the
thread. **Handoff** builds a **Context Passport** from what the engine already stored:

**DECISION → REASON → EVIDENCE → TIMELINE → CURRENT STATE → NEXT ACTION**, plus the open questions.

| Rule                           | How                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Only what the evidence says    | Every statement cites an evidence id; a missing reason is reported as missing, never invented; the verdict is copied, never upgraded                                           |
| Only what the sender may share | Every source re-checked **as the requester** (fails closed); restricted, stale and excluded evidence travels as an id and a reason only, including inside finding explanations |
| A person looks first           | Sealing is refused until the sender confirms the review; they can untick evidence, choose the audience (teammate / external / AI) and add a note                               |
| Edits show                     | SHA-256 seal over the body plus a digest per quote; the recipient's view says "seal intact" or "seal broken"                                                                   |
| Portable                       | JSON, Markdown, an AI-ready prompt with quotes fenced as data, optional AES-256-GCM passphrase file, a one-minute spoken summary                                               |
| Honest limits                  | A copy, not an access grant; not revocable; the seal proves integrity, not authorship (signing is on the roadmap); nothing re-checks the reader                                |

Start it from **Courtroom → "Hand this decision off"**, from a case, or from the **Handoff** tab. Recipients use
**Open a passport I received**; they need no Jira access.

`npm run bench:handoff` compares it with the pre-change export and two approach-class baselines (raw thread share,
extractive summary) on the 260 labeled scenarios, with planted personal data, restricted notes and injections:

|                                                 | passport      | raw thread share      | extractive summary |
| ----------------------------------------------- | ------------- | --------------------- | ------------------ |
| Restricted text leaked                          | **0 / 52**    | 52 / 52               | 29 / 52            |
| Personal data leaked                            | **0 / 87**    | 87 / 87               | 12 / 87            |
| Injection outside a data fence                  | **0 / 38**    | 38 / 38               | 6 / 38             |
| Both sides of a verified contradiction, citable | **130 / 130** | 0 / 130 (not citable) | 0 / 130            |
| States verdict + next action                    | **260 / 260** | 0                     | 0                  |
| Mean size (tokens)                              | 584           | 138                   | 66                 |

The passport is **larger** than these short synthetic threads; it is built for safety and structure, not compression.
Synthetic data, approach classes rather than vendor products, and no human handoff time was measured. Details:
[docs/CONTEXT_RELAY_SPEC.md](docs/CONTEXT_RELAY_SPEC.md) · [docs/CONTEXTCOURT_EVALUATION_STRATEGY.md](docs/CONTEXTCOURT_EVALUATION_STRATEGY.md) ·
positioning and competitors: [docs/CONTEXTCOURT_PRODUCT_POSITIONING.md](docs/CONTEXTCOURT_PRODUCT_POSITIONING.md),
[docs/COMPETITIVE_GAP_ANALYSIS.md](docs/COMPETITIVE_GAP_ANALYSIS.md), [docs/COMPETITIVE_ROADMAP.md](docs/COMPETITIVE_ROADMAP.md).

---

## Plan check: before the work

Drift is cheapest to catch before anyone builds on it. **Plan check** takes a plan, a PR description, a ticket or
a coding agent's intended change, plus the Jira issue whose decisions apply, and checks every claim in the plan
against the same record an investigation reads: the issue, its comments, linked issues and linked Confluence pages.

| Verdict       | Meaning                                                                                                                     | Next                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **STOP**      | A recorded decision is verifiably contradicted. Both sides are quoted verbatim, the decision with its source.               | Change the plan, or ask the decision owner                    |
| **REVIEW**    | A possible conflict: hedged wording, a different scope, a superseded or stale rule, or a record that disagrees with itself. | A person decides                                              |
| **CLEAR**     | The plan states what the record states, inside the decision's range, and nothing conflicts.                                 | Proceed; `unchecked` lists claims nothing on record speaks to |
| **UNCHECKED** | Nothing on record to check against, nothing checkable in the plan, or no decision speaks to it.                             | Not a pass                                                    |

- A plan is never stopped on a decision the record itself disputes; that is REVIEW.
- A claim only follows a decision whose range covers it: "below \$500" follows "below \$1,000"; "above
  \$10,000" does not, and a stopped claim is never listed as followed.
- The plan is screened for injected instructions and personal data before it is checked, and its text is never
  stored: the audit ledger keeps a digest. Read-only, rate-limited, and every result carries a receipt (`pc_…`)
  over the plan, the record and the verdict.
- Coding agents get the same check as the Rovo action and MCP tool `contextcourt-check-plan` (`{ issueKey, plan }`)
  and the [`plan-check` skill](skills/plan-check/SKILL.md): stop on STOP, never read REVIEW or UNCHECKED as a pass.

`npm run bench:plan` runs the production path on the 260 labeled scenarios and the 24-scenario unseen probe (the
implementation is the plan, the policy is the record), beside two approach-class baselines tuned on the dev split:

|                                              | plan check                    | keyword negation      | similarity + polarity |
| -------------------------------------------- | ----------------------------- | --------------------- | --------------------- |
| STOP precision (dev / held-out / unseen)     | **1.000 / 1.000 / 1.000**     | 0.769 / 0.769 / 0.700 | 0.800 / 0.800 / 0.643 |
| Provable contradictions stopped              | **130 / 130**; unseen 10 / 12 | 90 / 130; 7 / 12      | 110 / 130; 9 / 12     |
| Contradictions cleared, all splits           | **0**                         | 55                    | 33                    |
| Plans with nothing to check against, cleared | **0**                         | 20                    | 20                    |
| Consistent plans cleared (dev)               | 0.444                         | 0.667                 | 0.667                 |

The baselines clear more consistent plans because they clear everything they do not flag; the plan check leaves
the rest UNCHECKED or sends them to a person, and never stops them. Synthetic, author-generated scenarios; approach
classes, not vendor products. Full table: [benchmarks/PLAN_CHECK_RESULTS.md](benchmarks/PLAN_CHECK_RESULTS.md),
gated in CI by `tests/unit/plan-check-gate.test.ts`.

---

## See it

<table>
<tr>
<td width="50%"><img src="docs/images/landing-cross-source.webp" alt="Decided in Confluence. Undone in a comment."></td>
<td width="50%"><img src="docs/images/landing-detectors.webp" alt="Seven kinds of drift, and when to stay quiet"></td>
</tr>
<tr>
<td><b>Cross-source evidence.</b> Reads the issue, its epic, linked issues and Confluence pages.</td>
<td><b>Every detector is one click</b> and runs the real engine.</td>
</tr>
<tr>
<td><img src="docs/images/courtroom-doc7.webp" alt="Courtroom showing a verified cross-source contradiction for DOC-7"></td>
<td><img src="docs/images/landing-agents.webp" alt="Agents draft. People decide."></td>
</tr>
<tr>
<td><b>Courtroom.</b> DOC-7: a verified contradiction with the Confluence decision page also weighed.</td>
<td><b>Agents draft. People decide.</b> Separation of duties is enforced by the engine.</td>
</tr>
<tr>
<td><img src="docs/images/review.webp" alt="Review queue"></td>
<td><img src="docs/images/audit.webp" alt="Audit ledger: every step, sealed"></td>
</tr>
<tr>
<td><b>Review queue,</b> ordered by a documented utility function.</td>
<td><b>Audit ledger,</b> digest-chained, with one-click chain verification.</td>
</tr>
</table>

<table>
<tr>
<td width="62%"><img src="docs/images/landing-loop.webp" alt="One loop, one human decision in it; measured, not claimed"></td>
<td width="38%" align="center"><img src="docs/images/mobile.webp" alt="Mobile view" width="260"></td>
</tr>
<tr>
<td><b>One loop, one human decision in it.</b> The metrics are the measured benchmark numbers.</td>
<td><b>Responsive</b> down to phone width.</td>
</tr>
</table>

---

## The film

**▶ Watch the film** on the landing page plays a ~41-second walkthrough of the
loop: Space pauses, ← / → step through scenes, Esc closes, and it respects
`prefers-reduced-motion`.

<table>
<tr>
<td width="33%"><img src="docs/images/film-hook.webp" alt="Your team decided."></td>
<td width="33%"><img src="docs/images/film-drift.webp" alt="Then the work drifted."></td>
<td width="33%"><img src="docs/images/film-cross.webp" alt="Decided in Confluence. Undone in Jira."></td>
</tr>
<tr>
<td><img src="docs/images/film-verdict.webp" alt="It cites. Both sides."></td>
<td><img src="docs/images/film-propose.webp" alt="Propose one safe fix."></td>
<td><img src="docs/images/film-approved.webp" alt="No agent acts alone."></td>
</tr>
</table>

---

## How it decides: the math

Every number below is the one in the code (`src/core/`), not a description of it.

### 1. A verified contradiction is a conjunction of gates

For two claims $a$ and $b$ backed by evidence records $e_a$ and $e_b$:

```math
\begin{aligned}
\text{VERIFIED}(a,b) \iff\;
& \underbrace{e_a, e_b \text{ exist}}_{\text{availability}}
\;\wedge\; \underbrace{\neg\,\text{restricted}(e_a, e_b)}_{\text{permission}}
\;\wedge\; \underbrace{\neg\,\text{stale}(e_a, e_b)}_{\text{temporal}} \\
\wedge\; & \underbrace{\neg\,\text{superseded}(a, b)}_{\text{supersession}}
\;\wedge\; \underbrace{\text{explicit}(a) \wedge \text{explicit}(b)}_{\text{claims}}
\;\wedge\; \underbrace{\text{subj}(a) = \text{subj}(b)}_{\text{scope}} \\
\wedge\; & \underbrace{C_a \cap C_b \neq \varnothing}_{\text{conditions}}
\;\wedge\; \underbrace{e_a \neq e_b}_{\text{two sides}}
\end{aligned}
```

A failed gate can only **downgrade** the verdict (to `STALE_EVIDENCE`,
`ACCESS_RESTRICTED`, `POTENTIAL_CONTRADICTION` or `INSUFFICIENT_EVIDENCE`),
never upgrade it (`src/core/contradiction.ts`).

**Conditions must overlap.** Each claim carries an amount interval $C$. For
"transfers above \$10,000 need approval" and "transfers below \$1,000 do not":

```math
C_a = (10\,000,\ \infty), \qquad C_b = (-\infty,\ 1\,000), \qquad C_a \cap C_b = \varnothing \;\Rightarrow\; \text{CONSISTENT}
```

so `PAY-150` correctly raises no alarm, and `$10k` normalizes to `$10,000`
(`src/core/conditions.ts`).

### 2. Severity is a weighted sum, kept apart from confidence

```math
s = 0.35\,w_{\text{type}} + 0.30\,e + 0.15\,\min\!\Big(1, \tfrac{\log_2(1+n)}{3}\Big) + 0.10\,\max\!\Big(0,\ 1 - \tfrac{a}{90}\Big) + 0.10\,d
```

| Symbol            | Meaning                                                                               |
| ----------------- | ------------------------------------------------------------------------------------- |
| $w_{\text{type}}$ | base weight of the detection type, e.g. direct contradiction $0.85$, ownership $0.40$ |
| $e \in [0,1]$     | evidence strength ($1$ for verified, $0.5$ for potential)                             |
| $n$               | number of affected work items                                                         |
| $a$               | age of the newest evidence in days (zero credit after 90)                             |
| $d \in \{0,1\}$   | a verified dependency exists                                                          |

```math
\text{severity}(s) =
\begin{cases}
\text{CRITICAL} & s \ge 0.8 \\
\text{HIGH} & 0.6 \le s < 0.8 \\
\text{MEDIUM} & 0.4 \le s < 0.6 \\
\text{LOW} & s < 0.4
\end{cases}
\qquad\qquad
\text{confidence} = e \quad (\text{never } s)
```

<img src="docs/images/chart-sev.png" alt="Severity factor weights: detection type 35%, evidence strength 30%, impact 15%, recency 10%, dependency 10%" width="720">

### 3. The review queue is ordered by a documented utility

```math
U(p) = S(p) + R(p) + \min(h_p,\ 90)
\qquad
S \in \{100, 200, 300, 400\}, \quad R \in \{0, 20, 40\}
```

$S$ is the severity class (LOW to CRITICAL), $R$ the operation risk
(low / medium / high) and $h_p$ the hours the proposal has waited. Because the
age term is capped at $90 \lt 100$, waiting alone can never lift a proposal over a
whole severity class. Ties break by proposal id, so the order is fully
deterministic (`src/core/queue.ts`, `tests/unit/queue-ordering.test.ts`).

### 4. The audit ledger is a hash chain

```math
\delta_i = \operatorname{SHA\text{-}256}\big(\operatorname{JSON}(E_{i-1})\big), \qquad
\text{valid} \iff \forall i > 0:\ E_i.\text{precedingDigest} = \delta_i
```

Editing any stored event changes its digest and breaks every link after it
(`src/audit/auditLog.ts`).

### 5. Approval is bound to a digest and spent once

```math
\begin{aligned}
\text{execute}(p) \iff\;
& \text{approver}(p) \neq \text{author}(p)
\;\wedge\; t - t_{\text{approved}} < 1\,\text{h} \\
\wedge\; & \operatorname{digest}(\text{payload}) = \operatorname{digest}_{\text{approved}}
\;\wedge\; \neg\,\text{spent}(\operatorname{digest})
\end{aligned}
```

An agent can draft but never approve or execute (`src/core/approval.ts`,
`src/core/execution.ts`).

---

## Check it yourself

`#/verify`, public, no sign-in. One button runs 12 claims through the real engine in the tab:

| #   | Claim                   | How it is checked                                                     |
| --- | ----------------------- | --------------------------------------------------------------------- |
| 1   | Zero false alarms       | The full benchmark runs in the browser; same floors as the CI gate    |
| 2   | No evidence, no verdict | PAY-150 (clean) gets no verified finding                              |
| 3   | Both sides cited        | PAY-142: two quotes from two sources and a sealed certificate         |
| 4   | Agents only draft       | The drafted fix is `PENDING_APPROVAL`                                 |
| 5   | No self-approval        | The core refuses the drafter as approver                              |
| 6   | No write before yes     | Executing before approval is refused, 0 writes attempted              |
| 7   | Your call               | **Waits for you.** Approve or reject; the check never decides for you |
| 8   | Runs what you decided   | Approved: executes once. Rejected: refused, 0 writes                  |
| 9   | Read back from source   | Independent read-back says `VERIFIED`                                 |
| 10  | One approval, one run   | A second run of the same approval is refused                          |
| 11  | Audit chain intact      | The hash chain over every step verifies                               |
| 12  | Tampering caught        | One byte changed in a copy of the ledger breaks the chain             |

The refusal checks use read-only probes (`probeSelfApproval`, `probeExecution`, `probeTamper` in
`sandbox/sandboxEngine.ts`): the real core rules, never saved, so the trail stays clean. The run leaves its
own steps in the audit ledger, and **Download report** saves the results as JSON. Tests:
`self-check.test.ts`, `e2e/verify.spec.ts`.

![Self-check: 12 of 12 claims held, run by the real engine in the browser](docs/screenshots/dashboards/00d-self-check-passed.png)

## Landing, sign-in, dashboard

Standalone (`npm run preview`), the app is three pages, not one:

1. **Landing** (`#/`): the story, a live analysis box and measured numbers. No dashboard navigation.
2. **Sign-in** (`#/sign-in`): take a seat as Analyst, Reviewer or Lead. Each card shows what is waiting for
   that seat right now. These are sandbox seats, not accounts: no password, kept for this tab only.
3. **Dashboard** (`#/app/<view>`): opens only with a seat. A dashboard link without one goes to sign-in and
   returns to the same view after. The seat is who acts in the engine; the engine still refuses self-approval.

Inside Jira there is no landing page or sign-in: Atlassian has already signed the user in.

## People web, Contrast lens, command palette

- **People web** (Web tab): who said what, about which subject, in which issue, and a red line wherever two
  people's statements clash. Built from the knowledge graph (`osGraph`), filtered to what the reader may open.
  Hover a person to light up their links, drag to pin, click for their statements in time order. The time slider
  asks the graph what held on each date; **Replay** shows the web forming and each clash appearing.
- **Contrast lens**: two clashing statements side by side, the differing words marked ("before release" vs
  "do not"), how many words they share and how many days apart they were said. In the Web panel and in each
  Handoff passport finding. Pure word-level LCS (`live/contrast.ts`), tested.
- **Command palette** (Ctrl/⌘ K, or the ⌘K button): go to any view, analyze any demo issue, map the web. It only
  navigates or starts what a button would; it cannot approve or execute.
- **Every dashboard, working:** [`docs/screenshots/dashboards/`](docs/screenshots/dashboards/), full-page
  captures of the landing page, sign-in, all 13 views and the palette, taken after driving the real sandbox engine (analyze, draft,
  approve, execute, investigate, seal, launch, simulate).

## Decision Labs

Three features that extend the same rules (cite evidence, a second person
approves, everything chained in the ledger) to the decisions around the work.

| Feature                  | What it does                                                                                                                                                                                                     | Rule it enforces                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Decision Experiments** | A/B tests with a sealed contract and a second-person launch. The readout is an always-valid sequential test (mSPRT) with sample-ratio, guardrail and spec-integrity gates. The decision is recorded as evidence. | A later claim that ships the losing variant is flagged as a **verified contradiction** on the linked issue.                                 |
| **Knowledge Continuity** | Shows who holds each decision or rule, the bus factor and truck factor, and simulates a handover.                                                                                                                | Counts stated decisions, not comment volume. Labeled **not a performance measure**.                                                         |
| **Case Rooms**           | People and three read-only agents (investigator, analyst, steward) work a case together.                                                                                                                         | Cite-or-reject: an uncited agent claim becomes a gap. Only a person who did not sponsor a motion can rule on it. The log is digest-chained. |

Rovo gets two more agents, **ContextCourt Experiments** and **ContextCourt
Continuity**, and four more actions; all are on the MCP server too. The only
CREATE action drafts an experiment, and a second person must approve its launch.

Flagsmith is optional: set `FLAGSMITH_API_KEY` and `FLAGSMITH_PROJECT_ID` as
Forge variables. Approving a launch then reads the flag and seals a plan, and
only the approver can apply it. The write path is implemented but not verified
live.

**Against the alternatives** ([full write-up and sources](docs/COMPETITIVE_BENCHMARKS.md)):

| Benchmark                                              | ContextCourt      | Best baseline                                      |
| ------------------------------------------------------ | ----------------- | -------------------------------------------------- |
| Contradictions, unseen probe: F1 / false-positive rate | **0.909 / 0.000** | 0.692 / 0.417                                      |
| Experiments: false winners when people peek            | **1.0 %**         | 1.5 % (Bonferroni); a naive dashboard gives 23.4 % |
| Experiments: false winners with an assignment bug      | **3.5 %**         | 15.7 %                                             |
| Continuity: single-holder F1 on held-out orgs          | **0.839**         | 0.314 (activity share)                             |

Two costs come with this. Always-valid monitoring needs about 1.9× the sample
for the same power. Statsig and GrowthBook already offer sequential testing, so
our edge there is governance, not statistics.

```bash
npm run bench:compare
```

---

## Operate: the operating loop

The **Operate** tab takes a sentence ("investigate PAY-142", "what did we know
about high-value transfers on 2026-11-20", "health check", "repair the
record") and runs it through one loop:
INTENT → CONTEXT → PLAN → AUTHORIZE → EXECUTE → VERIFY → PRESENT → LEARN.

- **Plan** from a versioned template; no step output can change the plan.
- **Authorize** each step twice: the agent must be exposed to the skill, then a
  policy decision checks the call and its input (default deny). Only the
  execution agent may write, and only after a person who did not start the run
  approves the exact input digest.
- **Execute** durably over Forge storage: checkpoints, retries, dead letters,
  resume after a crash, a kill switch, a call budget and idempotent writes.
  Source text is untrusted: it is redacted and cannot flow into another
  step's input.
- **Remember** in a bi-temporal knowledge graph: every fact keeps when it was
  true and when it was recorded. Contradictions stay open until a person
  corrects one or a later statement explicitly supersedes it. Facts you cannot
  read are withheld from you; an administrator can forget a source and leaves
  a tombstone.
- **Observe and learn**: OpenTelemetry GenAI-shaped spans (exportable as
  OTLP/JSON), success against a 95% objective, and an evaluation suite that
  compares a capability on and off and rolls it back on any regression.

Design and sources: `docs/OPERATING_LOOP_ARCHITECTURE.md`.

### Screenshots

![Operate: a run waiting for a second person's approval](docs/screenshots/operate-view.png)

![Operate: full page, run succeeded, metrics and governance](docs/screenshots/operate-full.png)

### Architecture

```mermaid
flowchart LR
  U[Person: sentence] --> I[INTENT parseIntent]
  I --> C[CONTEXT bi-temporal graph]
  C --> P[PLAN versioned template]
  P --> A{AUTHORIZE exposure + policy, default deny}
  A -- write --> H[Second-person approval bound to input digest]
  A -- read --> E[EXECUTE durable engine over KVS]
  H --> E
  E --> V[VERIFY certificates, draft read-back, audit chain]
  V --> R[PRESENT validated view spec]
  R --> L[LEARN metrics, SLO, eval suite, auto-rollback]
  L --> P
  E -. asUser .-> J[(Jira / Confluence)]
  E --> K[(Forge KVS: runs, events, facts, audit)]
```

### The math behind it

| Piece                       | Equation                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Fact validity (bi-temporal) | $\text{holds}(f,t,k) \iff v_{from}\le t < v_{to}\ \wedge\ r_{at}\le k < x_{at}$                                          |
| Conflict                    | $f_a,f_b$ same subject and predicate, incompatible objects, $[v^a_{from},v^a_{to})\cap[v^b_{from},v^b_{to})\ne\emptyset$ |
| Event chain                 | $d_n = \mathrm{SHA256}(d_{n-1}\,\Vert\,e_n)$, valid iff every link recomputes                                            |
| Approval binding            | approve$(s)$ valid iff $\mathrm{SHA256}(\text{input}_s)=d_{approved}$ and approver $\ne$ requester                       |
| Cheapest repair             | $\min \sum_v w_v x_v$ s.t. $x_u+x_v\ge 1\ \forall (u,v)\in E$ (exact vertex cover, LP-dual bound)                        |
| Rollout bucket              | $b(u)=\mathrm{FNV1a}(key\Vert u)\bmod 100$, on iff $b(u)<p$                                                              |
| Rollback                    | any case passing off and failing on, or $\bar s_{on}<\bar s_{off}$, or $\bar s_{on}<s_{min}$                             |
| Error budget                | $B = 1-\dfrac{1-a}{1-0.95}$, $a$ = succeeded / finished runs                                                             |
| Latency                     | $p_q = x_{(\lceil q n\rceil)}$ over step durations                                                                       |

### Benchmarks (unchanged by this work)

260 scenarios: precision 1.000, recall 0.867, F1 0.929, FPR 0.000; detection-type accuracy 80/80. Tests: 404/404.

### Scripts

`npm run typecheck` · `lint` · `format:check` · `test` · `build` · `bench` · `bench:compare` · `bench:context` · `bench:scale` · `preview` · `build:registers`

---

## Proofs: verdicts you can check, repairs you can trust

Three capabilities in the **Proofs** tab, all computed from stored findings by
the same core in the sandbox and in Forge:

- **Proof-carrying verdicts** (`src/core/certificate.ts`). Every verified
  contradiction gets a sealed certificate containing:
  - both exact quotes and their SHA-256 digests, plus a digest of each full
    source;
  - the claim each quote makes and the rule that makes the two claims
    incompatible.

  `verifyCertificate` re-derives the verdict from the certificate alone: it
  re-reads the quotes and applies its own copy of the rules, without the
  detector. It runs in your browser, and an exported certificate can be checked
  offline. Tests cover edited quotes, flipped claims, wrong rules, re-sealed
  forgeries and swapped sources.

- **Minimal consistency repair** (`src/core/repair.ts`). Verified
  contradictions form a graph between statements. The cheapest set of
  statements to correct so that the whole record is consistent is a
  minimum-weight vertex cover. Each component is solved exactly by
  branch-and-bound with an LP-dual bound. In tests, the result matched brute
  force on 300 random graphs. If the search budget runs out, the result is
  labeled not proven optimal and comes with a proven lower bound.
- **Decision survival** (`src/core/survival.ts`). Kaplan–Meier curves of how
  long a stated decision lasts until a later statement contradicts it, with
  Greenwood log-log 95% intervals and a log-rank test (documented vs
  comment-only). A statement that contradicted an earlier one when it was
  written counts as the drift itself, not as a decision.

What these do not prove: a certificate shows that the quotes say what is
certified and that the two claims conflict under the rule. It does not show that
a source still says this today, or that the normalizer read a sentence the way
a person would. Repair costs (comment 1, description 2, page 3, experiment
decision 5) are a stated policy, not a measurement.

---

## Measured, not claimed

```math
P = \frac{TP}{TP+FP} = \frac{130}{130} = 1.000, \quad
R = \frac{TP}{TP+FN} = \frac{130}{150} = 0.867, \quad
F_1 = \frac{2PR}{P+R} = 0.929, \quad
\text{FPR} = \frac{FP}{FP+TN} = \frac{0}{110} = 0.000
```

<img src="docs/images/chart-bench.png" alt="Benchmark precision, recall and F1 by split" width="820">

| Split    | n   | TP  | FP  | FN  | TN  | Precision | Recall | F1    | FPR   |
| -------- | --- | --- | --- | --- | --- | --------- | ------ | ----- | ----- |
| overall  | 260 | 130 | 0   | 20  | 110 | 1.000     | 0.867  | 0.929 | 0.000 |
| dev      | 208 | 104 | 0   | 16  | 88  | 1.000     | 0.867  | 0.929 | 0.000 |
| held-out | 52  | 26  | 0   | 4   | 22  | 1.000     | 0.867  | 0.929 | 0.000 |
| v1 suite | 120 | 50  | 0   | 20  | 50  | 1.000     | 0.714  | 0.833 | 0.000 |
| v2 suite | 140 | 80  | 0   | 0   | 60  | 1.000     | 1.000  | 1.000 | 0.000 |

The 20 misses are the stale-evidence and access-restricted templates: the
engine refuses to verify them by design. Detection-type accuracy on verified
true positives is 80 / 80. **CI fails the build on any false verified
contradiction** (`tests/unit/benchmark-gate.test.ts`).

<img src="docs/images/chart-probe.png" alt="Unseen probe F1: 0.00 before the rewrite, 0.86 on first run, 0.91 after the owner fix" width="560">

The unseen probe is 24 realistic Jira/Confluence pairs, labeled before either
engine ran on them. **0.86 is the honest unseen number**; 0.91 is after fixing
the one bug the probe found ("owned by _the_ Core team"). Details:
[`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

```bash
npm run bench
```

```bash
npm run bench -- benchmarks/unseen-probe.json
```

### Large issues

Long-running issues collect hundreds of comments. The engine compares only claims that can
conflict and does per-record work once, so answers stay identical while large issues get much
faster (same machine, median after warm-up):

| Workload                       | Before (0.10.0) | After (0.11.0) | Speed-up |
| ------------------------------ | --------------- | -------------- | -------- |
| 800-comment issue thread       | 576 ms          | 52 ms          | 11×      |
| 1,136 pooled benchmark records | 4.7 s           | 0.15 s         | 31×      |
| 2,000-comment issue thread     | 24.2 s          | 0.36 s         | 68×      |

CI checks that candidate generation equals the all-pairs scan, that `analyze()` output is byte-identical
to 0.10.0 on three large workloads, and that the 2,000-comment case stays under 5 s
(`tests/unit/scale-gate.test.ts`).

Storing the result was the other half. Before, a 2,000-comment issue needed ~98,000 single KVS calls and a
1.2 MB case record (Forge's limit is 240 KiB), so it could not be saved. Now a case keeps the 500 most
important findings (verified, then most severe) and counts the rest, certificates are made only for
stored findings, and storage is batched: **52 calls and a 12.5 KiB case record**
(`tests/integration/persistence-scale.test.ts`). Details and limits:
[benchmarks/SCALE_RESULTS.md](benchmarks/SCALE_RESULTS.md).

```bash
npm run bench:scale
```

### Conflicts, not pairs

The engine reports one finding per contradicting pair of statements, so a decision restated in 270
comments and contradicted in 30 is 8,100 findings about **one** disagreement. A case groups its
findings into conflicts: one per question ("Does "data exports" need additional approval?", "Who owns
"payments service"?"), with every answer given, an example statement for each, how many records state
it, and a **Draft fix** for the conflict. A pair across two thresholds ($500 / $1,000) is its own
question; three owners named for one component are one conflict with three answers.

| Workload                       | Findings | Conflicts |
| ------------------------------ | -------- | --------- |
| 800-comment issue thread       | 7,875    | 10        |
| 2,000-comment issue thread     | 49,018   | 10        |
| 1,136 pooled benchmark records | 22,188   | 91        |

Grouping is a view: it never changes a finding or a verdict, and every finding is in exactly one
conflict. When a case stores only 500 findings, every conflict keeps its most important finding first,
so a heavily restated conflict cannot crowd a different one out (`tests/unit/grouping.test.ts`).

---

## Architecture

```mermaid
flowchart TD
  subgraph Sources["Atlassian sources (read as the user)"]
    J[Jira issue<br/>description + comments]
    E[Parent epic +<br/>linked issues]
    C[Confluence pages<br/>linked from the issue]
  end
  J & E & C --> EV[Evidence layer<br/>sanitize · provenance · injection flags]
  EV --> N[Normalizer<br/>claims · polarity · conditions · subjects]
  N --> D[Detectors<br/>5 types]
  D --> V{8 verification gates<br/>downgrade only}
  V -->|VERIFIED| F[Finding + case]
  V -->|otherwise| Q[Potential / insufficient /<br/>stale / restricted]
  F --> P[Remediation proposal<br/>drafted by agent · digest-bound]
  P --> H{{Human approval<br/>approver ≠ author}}
  H -->|approved| X[Execute once<br/>Jira write]
  X --> RB[Independent read-back]
  EV & F & P & H & X & RB -.-> L[(Audit ledger<br/>SHA-256 chain)]
```

| Folder              | Contents                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`         | domain model, normalizer, contradiction engine, conflict grouping, severity, queue, approval state machine, execution, verification |
| `src/integrations/` | Jira adapter (user-scoped REST, ADF), linked-issue and Confluence evidence, Teamwork Graph (not wired)                              |
| `src/resolvers/`    | Forge resolvers (analysis, cases, proposals, decisions, execution, health)                                                          |
| `src/rovo/`         | Rovo agent actions and MCP tools: agents investigate and draft, **never approve or execute**                                        |
| `src/labs/`         | Decision Labs service and its Forge-free core (experiments, continuity, rooms); the sandbox runs the same core                      |
| `benchmarks/`       | contradiction benchmark, unseen probe, approach-class baselines (`bench:compare`), scale bench (`bench:scale`)                      |
| `src/storage/`      | tenant-isolated Forge KVS repositories, batched reads and writes                                                                    |
| `src/frontend/`     | Custom UI (React); the sandbox runs the real `src/core` engine in the browser                                                       |
| `tests/`            | unit, security, integration (full approval → execution loop), sandbox engine, contract tests                                        |

---

## Status

Statuses are used truthfully: `VERIFIED LOCALLY`, `IMPLEMENTED — UNVERIFIED`,
`BLOCKED — EXTERNAL ACTION REQUIRED`.

| Workstream                                                                        | Status                                                                                                          |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Core engine, Jira adapter, tests, CI                                              | VERIFIED LOCALLY (873 / 873 tests, coverage thresholds, 22 Playwright tests in CI)                              |
| Decision Labs: experiments, continuity, case rooms (core, resolvers, UI, sandbox) | VERIFIED LOCALLY (`experiments`, `continuity`, `room`, `decision-labs` tests; Playwright, 0 page errors)        |
| Operating loop: engine, policy, temporal graph, telemetry, evaluation, Operate UI | VERIFIED LOCALLY (`operating-loop`, `os-service` tests; Playwright, 0 page errors)                              |
| Operating loop in Forge (asUser reads, ADMINISTER gating)                         | IMPLEMENTED — UNVERIFIED (needs the live deployment)                                                            |
| Scale: 2,000-comment analysis in 0.36 s, batched storage, conflict grouping       | VERIFIED LOCALLY (`npm run bench:scale`, `scale-gate.test.ts`, `persistence-scale.test.ts`, `grouping.test.ts`) |
| Competitive benchmarks vs approach-class baselines + CI gate                      | VERIFIED LOCALLY (`npm run bench:compare`, `competitive-gate.test.ts`)                                          |
| Flagsmith launch plan / apply                                                     | IMPLEMENTED — UNVERIFIED LIVE (read shape checked against a real response)                                      |
| Five detection types + language-aware normalizer                                  | VERIFIED LOCALLY (`detectors.test.ts`, `normalizer-language.test.ts`)                                           |
| Cross-source evidence: parent epic, linked issues, Confluence pages               | VERIFIED LOCALLY (`cross-source-evidence.test.ts`, sandbox DOC-7 / EPIC-3)                                      |
| Benchmark: 260 scenarios, P 1.000, R 0.867, F1 0.929, FPR 0.000, CI gate          | VERIFIED LOCALLY (`npm run bench`)                                                                              |
| Human approval loop, replay-proof execution, separation of duties                 | VERIFIED LOCALLY                                                                                                |
| Independent post-execution read-back verification                                 | VERIFIED LOCALLY                                                                                                |
| Digest-chained audit ledger                                                       | VERIFIED LOCALLY                                                                                                |
| Documented queue ordering                                                         | VERIFIED LOCALLY (`queue-ordering.test.ts`)                                                                     |
| Forge manifest                                                                    | VERIFIED LOCALLY (`@forge/manifest` validate: 0 errors)                                                         |
| Custom UI + sandbox + film                                                        | VERIFIED LOCALLY (build, Playwright, 0 page errors)                                                             |
| Live demo data on a Jira site (9 issues, label `contextcourt-demo`)               | SEEDED; Confluence pages pending (Confluence not yet on the site)                                               |
| Live Forge deployment                                                             | BLOCKED — EXTERNAL ACTION REQUIRED (Atlassian API token)                                                        |
| Rovo agents (3) + actions (12) + MCP tools                                        | EXPERIMENTAL — never invoked; needs the live deployment                                                         |
| Teamwork Graph adapter                                                            | EXPERIMENTAL — not wired, not verified                                                                          |
| Marketplace listing                                                               | NOT STARTED                                                                                                     |

See `docs/` and `project-memory/` for the full verification trail.

---

## Run it

Requirements: Node 22.12.0 or newer. (`.nvmrc` pins 24.22.1, the Forge runtime, for CI and deploys.)

### Try it in your browser (no Atlassian account needed)

```bash
npm ci
```

```bash
npm run preview
```

Then open http://localhost:4173. Outside the Forge panel the app starts in
**sandbox mode**: the real engine (evidence → contradiction → proposal →
approval → execution → read-back → audit chain) runs in your browser over
deterministic fixtures and never touches live Jira. Proposals are drafted as
`sandbox-analyst` and you review as `sandbox-reviewer`, so you can approve
while separation of duties still holds.

### Checks

```bash
npm run typecheck && npm run lint && npm run format:check
```

```bash
npm test
```

```bash
npm run demo
```

```bash
npm run validate:registers
```

```bash
npm run bench:compare
```

```bash
npm run bench:scale
```

**Five-minute judge check:** `npm ci && npm test && npm run demo && npm run preview`
gives 873 / 873 tests including the benchmark and competitive gates, 6 / 6 deterministic demo
scenarios, and the clickable UI.

---

## Deploying to Forge

Forge deployment needs your own Atlassian account. Codegeist judges install
from an installation link, and that link only works for the **production**
environment:

```bash
npm install -g @forge/cli@latest
```

```bash
forge login
```

```bash
npm ci && npm run build && forge lint
```

```bash
forge deploy --environment production
```

```bash
forge site provision
```

```bash
forge install --environment production --demo-site
```

`forge site provision` creates the free, Rovo-enabled Codegeist development
site (Jira, Confluence, Rovo, Studio, 90 days).

Run `forge register` only if `forge deploy` says the app id in `manifest.yml`
is not yours. Then create the installation link in the developer console
(Distribution, Sharing). The full sequence, judge instructions, demo video
script and Devpost text are in
[docs/CODEGEIST_SUBMISSION.md](docs/CODEGEIST_SUBMISSION.md).

Secrets are never committed. Use interactive `forge login` or CI secrets,
never API tokens in files.

---

## Design and 3D renders

<img src="docs/images/3d-renders.webp" alt="The six 3D objects: two glass scales, a gold coin, evidence cards, a green seal and a glass padlock" width="100%">

The interface is a "glass court": frosted glass cards over a live dot-matrix
field, with six 3D objects rendered offline with three.js (physical glass,
brushed metal, gold under an environment light). Colour and type follow the
[Atlassian Design System](https://atlassian.design/foundations/color-new):
`src/frontend/styles.css` declares the ADS `--ds-*` tokens (neutral text,
Blue brand, semantic status colours, elevation shadows) and
`tests/unit/ads-tokens.test.ts` checks every value against the installed
`@atlaskit/tokens` theme, so no off-palette colour can slip back in. The font
stack is the ADS one, "Atlassian Sans" first; that face is not licensed for
redistribution, so the app bundles Inter (OFL) as the fallback it is derived
from. Headlines read classic and cursive: the upright words are set in Playfair
Display and the emphasised words in Dancing Script (both OFL, bundled), while
body text stays in the ADS stack. `src/frontend/glass.css` is an additive layer
over the base sheet: a bluish wash behind the page, blue-tinted frosted glass
on the light surfaces, and a deeper blue on primary buttons. This is a Forge app built for Atlassian products, not an Atlassian
product: it uses no Atlassian logo or wordmark. Everything ships as local
files, because the Forge Custom UI CSP blocks remote assets. Re-render them with
[`scripts/render-3d/`](scripts/render-3d/README.md).

---

## Releases

Current: **v0.15.0**. Every release and what changed: [`CHANGELOG.md`](CHANGELOG.md).

| Version | Date       | Headline                                                      |
| ------- | ---------- | ------------------------------------------------------------- |
| 0.15.0  | 2026-12-23 | Maths and physics: dated, cited answers with ruling history   |
| 0.14.0  | 2026-12-15 | ContextCon: the record, rulings and traces on Meko            |
| 0.13.0  | 2026-12-11 | Plan check: a plan checked against the record before work     |
| 0.12.0  | 2026-12-09 | Conflicts: findings grouped by disagreement                   |
| 0.11.0  | 2026-12-09 | Large issues: 11–68× faster analysis, storable on Forge       |
| 0.10.0  | 2026-12-09 | Close the loop: rulings, evidence-bound approval, re-hearing  |
| 0.9.0   | 2026-12-05 | Landing → sign-in → dashboard; Check it yourself; hosted demo |
| 0.8.0   | 2026-12-05 | People web, Contrast lens, command palette                    |
| 0.7.0   | 2026-12-05 | Live layer, Atlassian Design System look, short copy, icons   |
| 0.6.0   | 2026-12-04 | Context Relay: sealed Context Passports                       |
| 0.5.0   | 2026-12-03 | Proofs, the operating loop, hardening                         |
| 0.4.0   | 2026-12-03 | Decision Labs                                                 |
| 0.3.0   | 2026-12-03 | Five detectors, landing page and film, cross-source evidence  |
| 0.2.0   | 2026-10-31 | Human approval loop, read-back verification, browser sandbox  |
| 0.1.0   | 2026-10-28 | Engine, adapters, audit ledger, benchmark                     |

To cut a release: bump the version (`npm version minor --no-git-tag-version`), add its section at the top
of `CHANGELOG.md`, commit, then tag and push the tag (`git tag -a vX.Y.Z -m vX.Y.Z`). The
[release workflow](.github/workflows/release.yml) checks that tag, `package.json`, the lockfile and the
changelog agree, runs the checks, and publishes the release with the built sandbox site attached.
`npm run release:notes -- vX.Y.Z` prints the notes locally.

## License

MIT — see [LICENSE](LICENSE).
