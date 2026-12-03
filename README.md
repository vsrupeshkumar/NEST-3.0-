<div align="center">

# ContextCourt AI

### Your team _decided._ We notice when it drifts.

**Evidence-driven decision intelligence for Jira and Confluence, built on Atlassian Forge.**

ContextCourt weighs what your team decided against what the work now says.
It cites both sides, proposes one safe fix, acts only after a person approves,
then proves the fix landed.

**Fundamental invariant: NO EVIDENCE → NO VERIFIED CONTRADICTION.**



Built for Codegeist 2026 (Apps for Software Teams).

![ContextCourt landing page: "Your team decided. We notice when it drifts." with a glass scale of justice and a gold coin](docs/images/hero.webp)

</div>

---

## Contents

- [What it does](#what-it-does)
- [See it](#see-it)
- [The film](#the-film)
- [How it decides: the math](#how-it-decides-the-math)
- [Decision Labs](#decision-labs)
- [Measured, not claimed](#measured-not-claimed)
- [Team memory: never solve it twice](#team-memory-never-solve-it-twice)
- [Architecture](#architecture)
- [Status](#status)
- [Run it](#run-it)
- [Deploying to Forge](#deploying-to-forge)
- [Design and 3D renders](#design-and-3d-renders)
- [License](#license)

---

## What it does

A refund policy says finance approves anything over \$500. Three weeks later a
Jira comment says it doesn't. Nobody lied; the context just drifted.

| Step            | What happens                                                                                                                   | Who          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| 1. **Evidence** | Reads the issue, its parent epic, linked issues and linked Confluence pages, sanitized and permission-scoped (it reads as you) | engine       |
| 2. **Detect**   | Normalizes each sentence into a claim and pairs claims that cannot both hold                                                   | engine       |
| 3. **Verify**   | Eight checks can only _downgrade_ a verdict; a verified contradiction needs evidence on both sides                             | engine       |
| 4. **Propose**  | Drafts one remediation: one target, one operation, digest-bound                                                                | agent (Rovo) |
| 5. **Approve**  | A second person approves; the drafter never can                                                                                | **human**    |
| 6. **Execute**  | Writes exactly what was approved, once                                                                                         | engine       |
| 7. **Prove**    | Reads back to verify it landed; every step is chained in a tamper-evident ledger                                               | engine       |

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

## Team memory: never solve it twice

Every analysis leaves a **decision trace**. Every fix a second person approves,
and every verdict a reviewer rejects, becomes a **precedent**. The next
analysis, run by anyone on the team or by the Rovo agent, recalls it. All of it
runs inside the Forge app on Forge storage, with no external memory service.

<img src="docs/images/memory-recall.webp" alt="PAY-143 recalls the verified fix from PAY-142; context pack and decision trace with replay" width="860">

| What it does | Where you see it |
|---|---|
| **Recall.** A new contradiction is matched against what the team already resolved, and you see the fix that worked, who decided it and when | "Seen before" panel under every analysis; the Rovo agent's investigate tool |
| **Search before solving.** Ask "has the team handled this?" and get ranked precedents with the words that matched, or an honest "nothing known" | Memory tab; Rovo action / MCP tool `contextcourt-search-memory` |
| **Context pack.** Only the records that matter are sent to the detectors; chatter is rejected and the reason is shown | "Context sent" panel; `npm run bench:context` |
| **Gaps.** What the engine needed but could not see: a referenced page that isn't linked, a source it couldn't read, stale or one-sided evidence | "Gaps" panel; reported by the agent |
| **Decision trace + replay.** Every step (retrieve, select, detect, verify, recall, verdict, propose, decide, execute, read-back, learn) records whether an engine, an agent or a person did it; replay re-runs the engine on the stored snapshot and detects tampering | "Why" panel; `contextcourt-get-decision-trace` |
| **Drift watch.** A Jira comment or edit after an analysis marks the issue as changed, so nobody acts on a stale verdict | Forge product-event trigger (`avi:jira:commented:issue`, `avi:jira:updated:issue`); Memory tab |
| **Team dashboard.** Memory totals and precedent search on a Jira dashboard | `jira:dashboardGadget` |

<img src="docs/images/memory-trace.webp" alt="Decision trace with actor kinds and a drift step after a new Jira comment" width="860">

**Memory annotates; it never decides.** A recall is shown next to the verdict,
never folded into it, so a stale or wrong precedent can't create or suppress a
contradiction. A precedent is **private** to its author until a *second*
person decided it, and a fix counts as "verified" only after the read-back
found it in Jira. A precedent is never "recalled" by the issue it was learned
on. Everything is tenant-scoped in Forge KVS.

### The math

A record's relevance $r$ comes from its role. Records outside the budget, or
with $r$ below the threshold, are rejected:

```math
r(x) = \begin{cases}
1.0 & x \text{ is cited by a finding}\\
0.8 & x \text{ holds a claim that pairs with another}\\
0.6 & x \text{ holds a claim}\\
\min\!\left(0.35,\ J(x, \text{claims})\right) & \text{otherwise}
\end{cases}
\qquad
\text{sent} = \{x : r(x) \ge 0.4\},\ \ \sum_{x\in\text{sent}} \left\lceil \tfrac{|x|}{4} \right\rceil \le 2000
```

The pack is checked, not trusted: the engine re-runs on the pack alone, and the
analysis records `verdictPreserved` only if both verdicts match. A precedent
$p$ is recalled for a finding $f$ when

```math
\text{sim}(f, p) = 0.7\, J(T_f, T_p) + 0.3\, [\text{type}_f = \text{type}_p] \ \ge\ 0.45,
\qquad J(A,B) = \frac{|A \cap B|}{|A \cup B|}
```

where $T$ is the set of meaning words of the two competing claims.

### Measured

<img src="docs/images/chart-context.png" alt="Average tokens per analysis: 125 in scope vs 32 sent on the benchmark, 119 vs 28 on the unseen probe" width="760">

| Dataset | Tokens in scope → sent | Reduction | Same verdict on the pack | Chatter changed a verdict | FPR on the pack |
|---|---|---|---|---|---|
| Benchmark (260) | 32,556 → 8,381 | 74.3% | 260 / 260 | 0 / 260 | 0.000 |
| Unseen probe (24) | 2,853 → 660 | 76.9% | 24 / 24 | 0 / 24 | 0.000 |

Each scenario gets 12 realistic chatter comments ("+1", "moved to In Progress",
"can someone review?"). CI fails if a verdict on the pack differs from the full
context (`tests/unit/context-efficiency-gate.test.ts`).

```bash
npm run bench:context
```

<img src="docs/images/memory-view.webp" alt="Memory tab: totals, search, what the team learned, drift watch" width="860">

**Try it in the sandbox:** analyze `PAY-142` → Cases → *Prepare remediation
proposal* → Review → *Approve* → *Execute* → analyze `PAY-143`. The second
issue recalls the verified fix from the first.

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
  EV --> CP[Context pack<br/>relevance · token budget · gaps]
  CP --> N[Normalizer<br/>claims · polarity · conditions · subjects]
  N --> D[Detectors<br/>5 types]
  D --> V{8 verification gates<br/>downgrade only}
  V -->|VERIFIED| F[Finding + case]
  V -->|otherwise| Q[Potential / insufficient /<br/>stale / restricted]
  F --> P[Remediation proposal<br/>drafted by agent · digest-bound]
  P --> H{{Human approval<br/>approver ≠ author}}
  H -->|approved| X[Execute once<br/>Jira write]
  X --> RB[Independent read-back]
  EV & F & P & H & X & RB -.-> L[(Audit ledger<br/>SHA-256 chain)]
  RB --> M[(Team memory<br/>precedents · decision traces)]
  M -.->|recall: annotates, never decides| F
  JE[Jira comment / edit event] -.->|drift| M
```



---

## Status

Statuses are used truthfully: `VERIFIED LOCALLY`, `IMPLEMENTED — UNVERIFIED`,
`BLOCKED — EXTERNAL ACTION REQUIRED`.



See `docs/` and `project-memory/` for the full verification trail.

---

## Run it

Requirements: Node `>=24.22.1` (see `.nvmrc`).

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

**Five-minute judge check:** `npm ci && npm test && npm run demo && npm run preview`

scenarios, and the clickable UI.

---

## Deploying to Forge

Forge deployment requires an authenticated Atlassian account:

```bash
npm install -g @forge/cli@latest
```

```bash
forge login
```

```bash
forge register
```

```bash
forge deploy
```

```bash
forge install
```

Secrets are never committed. Use interactive `forge login` or CI secrets,
never API tokens in files.

---

## Design and 3D renders

<img src="docs/images/3d-renders.webp" alt="The six 3D objects: two glass scales, a gold coin, evidence cards, a green seal and a glass padlock" width="100%">

The interface is a "glass court": a drifting teal-to-sky field, frosted glass
cards, light type with a serif italic accent, and six 3D objects rendered
offline with three.js (physical glass, brushed metal, gold under an environment
light). They ship as local WebP files with locally bundled fonts, because the
Forge Custom UI CSP blocks remote assets. Re-render them with
[`scripts/render-3d/`](scripts/render-3d/README.md).

---

## License

MIT — see [LICENSE](LICENSE).
