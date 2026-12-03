/**
 * Operate: say what you want, and the operating loop plans it, checks each
 * step against policy, runs it, verifies it and shows you the result.
 *
 * The page renders only the view spec the loop composed for the run
 * (validated, registered components). Every button calls the same gated
 * resolver as everywhere else: approvals, cancels, kill switch, rollouts and
 * forgetting a source are refused by the server, not hidden here.
 */
import { useCallback, useEffect, useState } from 'react';
import { InlineConfirm } from '../components/InlineConfirm';
import type { Run, RunEvent, StepState } from '../../os/engine';
import type { ViewComponent, ViewSpec } from '../../os/views';
import type { LoopMetrics } from '../../os/telemetry';
import type { Capability, AgentIdentity } from '../../os/governance';
import type { Fact, Tombstone } from '../../os/kg';
import { downloadJson } from '../download';
import { PersonaPicker, useLabs, type LabsResult } from './labs/useLabs';

type RunPayload = {
  eventsTotal?: number;
  eventsTruncated?: boolean;
  run: Run;
  view: ViewSpec;
  events: RunEvent[];
  chain: { valid: boolean; brokenAt?: number | null };
};
type RunSummary = Pick<
  Run,
  'id' | 'intent' | 'state' | 'requestedBy' | 'assignee' | 'createdAt' | 'outcome'
> & {
  waiting: string[];
};

const STATE_PILL: Record<string, string> = {
  SUCCEEDED: 'status-consistent',
  RUNNING: 'status-potential-contradiction',
  AWAITING_APPROVAL: 'status-potential-contradiction',
  HALTED: 'status-verified-contradiction',
  FAILED: 'status-verified-contradiction',
  CANCELLED: 'status-insufficient-evidence',
  succeeded: 'status-consistent',
  awaiting_approval: 'status-potential-contradiction',
  running: 'status-potential-contradiction',
  dead: 'status-verified-contradiction',
  failed: 'status-verified-contradiction',
  rejected: 'status-verified-contradiction',
  blocked: 'status-insufficient-evidence',
  skipped: 'status-insufficient-evidence',
};

const intentLabel = (i: Run['intent']) =>
  i.kind === 'investigate'
    ? `investigate ${i.issueKey}`
    : i.kind === 'history'
      ? `history of “${i.subject}”${i.at ? ` at ${i.at.slice(0, 10)}` : ''}`
      : i.kind;

/** Failure, empty and permission-denied states are distinct, and say what happened. */
function Notice({ res }: { res: { status: string; error?: string } | null }) {
  if (!res || res.status === 'OK') return null;
  const denied = res.status === 'FORBIDDEN';
  return (
    <div className={`alert error`} role="alert">
      <strong>{denied ? 'Permission denied. ' : `${res.status}: `}</strong>
      {res.error ?? 'request refused'}
    </div>
  );
}

const pct = (x: number | null | undefined) =>
  x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`;

function StepTable({ run }: { run: Run }) {
  const steps = run.plan.steps.map((p) => run.steps[p.id]).filter((s): s is StepState => !!s);
  return (
    <div className="labs-scroll">
      <table>
        <thead>
          <tr>
            <th>Step</th>
            <th>Skill · agent</th>
            <th>Status</th>
            <th>Attempts</th>
            <th>Time</th>
            <th>Policy</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.id}>
              <td className="mono">{s.id}</td>
              <td>
                <span className="mono">
                  {s.skill} v{s.skillVersion}
                </span>
                <br />
                <span className="muted">{s.agent}</span>
              </td>
              <td>
                <span className={`pill ${STATE_PILL[s.status] ?? ''}`}>{s.status.replace(/_/g, ' ')}</span>
                {s.error && (
                  <>
                    <br />
                    <span className="muted">{s.error}</span>
                  </>
                )}
              </td>
              <td>{s.attempts}</td>
              <td>{s.durationMs === null ? '—' : `${s.durationMs} ms`}</td>
              <td className="mono muted">
                {(s.decision?.ruleIds ?? []).join(', ') || '—'}
                {s.approval && (
                  <>
                    <br />
                    approved by {s.approval.by}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunMonitor({ data, act, busy }: { data: RunPayload; act: Act; busy: boolean }) {
  const { run, chain } = data;
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState('');
  const [assignee, setAssignee] = useState(run.assignee ?? '');
  const done = ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.state);
  return (
    <section className="card" aria-label="Run monitor">
      <div className="row labs-between">
        <h2>
          {intentLabel(run.intent)}{' '}
          <span className={`pill ${STATE_PILL[run.state] ?? ''}`}>
            {run.state.toLowerCase().replace(/_/g, ' ')}
          </span>
        </h2>
        <span className={`pill ${chain.valid ? 'status-consistent' : 'status-verified-contradiction'}`}>
          event log {chain.valid ? 'verified' : `broken at #${chain.brokenAt ?? '?'}`}
        </span>
      </div>
      <p className="muted">
        Plan <span className="mono">{run.plan.template}</span> · requested by {run.requestedBy}
        {run.assignee ? ` · assigned to ${run.assignee}` : ''} · {run.budget.used}/{run.budget.maxCalls} tool
        calls
        {run.outcome ? ` · ${run.outcome}` : ''}
      </p>
      <StepTable run={run} />
      {run.deadLetters.length > 0 && (
        <p className="muted">
          Dead letters:{' '}
          {run.deadLetters.map((d) => `${d.stepId} after ${d.attempts} attempt(s): ${d.error}`).join('; ')}
        </p>
      )}
      <div className="row labs-actions">
        {!done && (
          <button
            className="button subtle"
            disabled={busy}
            onClick={() => act('osAdvance', { runId: run.id })}
          >
            Resume
          </button>
        )}
        <input
          className="input"
          placeholder="Assign to (account or persona)"
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
          aria-label="Assignee"
        />
        <button
          className="button subtle"
          disabled={busy}
          onClick={() => act('osAssign', { runId: run.id, assignee: assignee.trim() || null })}
        >
          Assign
        </button>
        {!done && (
          <>
            <input
              className="input"
              placeholder="Reason to cancel"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="Cancel reason"
            />
            <button
              className="button"
              disabled={busy || !reason.trim()}
              onClick={() => act('osCancel', { runId: run.id, reason: reason.trim() })}
            >
              Cancel run
            </button>
          </>
        )}
      </div>
      <div className="labs-compose">
        <textarea
          className="input labs-textarea"
          rows={2}
          value={comment}
          placeholder="Comment on this run (redacted and checked for injection before it is stored)"
          onChange={(e) => setComment(e.target.value)}
          aria-label="Run comment"
        />
        <button
          className="button"
          disabled={busy || !comment.trim()}
          onClick={async () => {
            if (await act('osComment', { runId: run.id, text: comment.trim() })) setComment('');
          }}
        >
          Comment
        </button>
      </div>
    </section>
  );
}

function Approval({
  data,
  stepId,
  act,
  busy,
}: {
  data: RunPayload;
  stepId: string;
  act: Act;
  busy: boolean;
}) {
  const s = data.run.steps[stepId];
  const [note, setNote] = useState('');
  if (!s) return null;
  const input = data.run.plan.steps.find((p) => p.id === stepId)?.input ?? {};
  return (
    <section className="card" aria-label={`Approval for ${stepId}`}>
      <h2>Waiting for your decision: {s.skill}</h2>
      <p>
        The <strong>{s.agent}</strong> agent wants to run a consequential step. Policy{' '}
        <span className="mono">{(s.decision?.ruleIds ?? []).join(', ')}</span> requires a person who did not
        request this run ({data.run.requestedBy}) to approve it. The approval is bound to the exact input
        digest <span className="mono">{s.pendingInputDigest?.slice(0, 12)}…</span>; if the input changes, it
        must be approved again.
      </p>
      <p className="muted mono">Input template: {JSON.stringify(input)}</p>
      <div className="row labs-actions">
        <input
          className="input"
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-label="Approval note"
        />
        <button
          className="button primary"
          disabled={busy}
          onClick={() =>
            act('osApprove', { runId: data.run.id, stepId, approve: true, note: note || undefined })
          }
        >
          Approve
        </button>
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            act('osApprove', { runId: data.run.id, stepId, approve: false, note: note || undefined })
          }
        >
          Reject
        </button>
      </div>
    </section>
  );
}

function out(data: RunPayload, stepId: string) {
  return (data.run.steps[stepId]?.output ?? null) as Record<string, unknown> | null;
}

function RepairPlanCard({ data, stepId }: { data: RunPayload; stepId: string }) {
  const o = out(data, stepId) as {
    fix?: Array<{ evidenceId: string; statement: string; weight: number; resolves: string[] }>;
    cost?: number;
    optimal?: boolean;
    fixCount?: number;
  } | null;
  if (!o) return null;
  return (
    <section className="card" aria-label="Repair plan">
      <h2>Cheapest repair</h2>
      {!o.fix?.length ? (
        <p className="muted">Nothing to repair: no verified contradiction in scope.</p>
      ) : (
        <>
          <p className="muted">
            Correct {o.fixCount ?? o.fix.length} statement(s), total cost {o.cost}
            {o.optimal ? ' (proven minimal)' : ''}. Statement text is untrusted source content, shown as data.
          </p>
          <ul className="finding-list">
            {o.fix.map((f) => (
              <li key={f.evidenceId}>
                <span className="mono">{f.evidenceId}</span> · weight {f.weight} · resolves{' '}
                {f.resolves.length}
                <br />“{f.statement}”
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type ContextFact = {
  id: string;
  subject: string;
  claim: string;
  statement: string;
  source: string;
  validFrom: string;
  validTo: string | null;
};

function ConflictsCard({
  data,
  stepId,
  act,
  busy,
}: {
  data: RunPayload;
  stepId: string;
  act: Act;
  busy: boolean;
}) {
  const o = out(data, stepId) as {
    facts?: ContextFact[];
    conflictCount?: number;
    withheld?: number;
    factCount?: number;
  } | null;
  if (!o) return null;
  return (
    <section className="card" aria-label="Graph context">
      <h2>What the knowledge graph holds</h2>
      <p className="muted">
        {o.factCount ?? 0} fact(s), {o.conflictCount ?? 0} open conflict(s)
        {o.withheld ? `, ${o.withheld} withheld because you cannot read their source` : ''}. Contradictions
        stay open until a person corrects one or a later statement explicitly supersedes it.
      </p>
      {o.facts?.length ? (
        <FactList facts={o.facts} act={act} busy={busy} />
      ) : (
        <p className="muted">No facts yet.</p>
      )}
    </section>
  );
}

function CorrectFact({ factId, act, busy }: { factId: string; act: Act; busy: boolean }) {
  return (
    <InlineConfirm
      label="Mark as wrong"
      prompt="Why is this wrong? Recorded in the audit log. Only administrators can correct the shared record."
      confirmLabel="Mark as wrong"
      note="required"
      disabled={busy}
      onConfirm={(reason) => act('osCorrectFact', { factId, reason })}
    />
  );
}

function FactList({ facts, act, busy }: { facts: ContextFact[]; act: Act; busy: boolean }) {
  return (
    <ul className="finding-list">
      {facts.map((f) => (
        <li key={f.id}>
          <div className="row">
            <strong>{f.subject}</strong>
            <span className="mono muted">{f.claim}</span>
            <span className="source-chip mono">{f.source}</span>
          </div>
          <p>
            “{f.statement}”{' '}
            <span className="muted">
              valid {f.validFrom.slice(0, 10)} → {f.validTo ? f.validTo.slice(0, 10) : 'now'}
            </span>
          </p>
          <CorrectFact factId={f.id} act={act} busy={busy} />
        </li>
      ))}
    </ul>
  );
}

function SourceQualityCard({ data, stepId }: { data: RunPayload; stepId: string }) {
  const o = out(data, stepId) as { score?: number; issues?: string[]; needsReview?: boolean } | null;
  if (!o) return null;
  return (
    <section className="card" aria-label="Source quality">
      <h2>
        Source quality {pct(o.score)}{' '}
        <span className={`pill ${o.needsReview ? 'status-potential-contradiction' : 'status-consistent'}`}>
          {o.needsReview ? 'needs review' : 'acceptable'}
        </span>
      </h2>
      {o.issues?.length ? (
        <ul>
          {o.issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">Complete, fresh and without duplicates.</p>
      )}
    </section>
  );
}

function HealthCard({ data }: { data: RunPayload }) {
  const h = out(data, 'health') as {
    flagDebt?: number;
    flagDebtHigh?: number;
    openConflicts?: number;
    conflictSubjects?: string[];
  } | null;
  const a = out(data, 'audit') as { valid?: boolean; eventCount?: number } | null;
  return (
    <section className="card" aria-label="Health">
      <h2>Health</h2>
      {!h && !a ? (
        <p className="muted">Not measured yet.</p>
      ) : (
        <div className="stat-strip">
          <div className="stat">
            <span className="stat-value">{h?.openConflicts ?? '—'}</span>
            <span className="stat-label">open conflicts</span>
          </div>
          <div className="stat">
            <span className="stat-value">{h?.flagDebt ?? '—'}</span>
            <span className="stat-label">flag debt ({h?.flagDebtHigh ?? 0} high)</span>
          </div>
          <div className="stat">
            <span className="stat-value">{a ? (a.valid ? 'valid' : 'BROKEN') : '—'}</span>
            <span className="stat-label">audit chain, {a?.eventCount ?? 0} events</span>
          </div>
        </div>
      )}
      {h?.conflictSubjects?.length ? (
        <p className="muted">Conflicting subjects: {h.conflictSubjects.join(', ')}</p>
      ) : null}
    </section>
  );
}

function Timeline({
  subject,
  at,
  call,
  act,
  busy,
  version,
}: {
  version: number;
  subject: string;
  at?: string;
  call: Call;
  act: Act;
  busy: boolean;
}) {
  const [res, setRes] = useState<LabsResult<{ facts: Fact[]; withheld: number }> | null>(null);
  useEffect(() => {
    let live = true;
    setRes(null);
    void call<{ facts: Fact[]; withheld: number }>(
      'osGraph',
      at ? { op: 'asOf', at, subject } : { op: 'timeline', subject },
    ).then((r) => live && setRes(r));
    return () => {
      live = false;
    };
  }, [subject, at, call, version]);
  return (
    <section className="card" aria-label="Fact timeline">
      <h2>{at ? `What held about “${subject}” on ${at.slice(0, 10)}` : `Timeline of “${subject}”`}</h2>
      {!res ? (
        <p className="muted">Loading facts…</p>
      ) : res.status !== 'OK' ? (
        <Notice res={res} />
      ) : !res.facts?.length ? (
        <p className="muted">
          No facts about this subject{res.withheld ? ` you can read (${res.withheld} withheld)` : ''}.
          Investigate an issue first so the graph has something to hold.
        </p>
      ) : (
        <>
          {res.withheld ? (
            <p className="muted">{res.withheld} fact(s) withheld: you cannot read their source.</p>
          ) : null}
          <FactList
            act={act}
            busy={busy}
            facts={res.facts.map((f) => ({
              id: f.id,
              subject: f.subject,
              claim: `${f.predicate} = ${f.object}${f.status !== 'active' ? ` (${f.status})` : ''}`,
              statement: f.provenance.statement,
              source: f.provenance.sourceObjectId,
              validFrom: f.validFrom,
              validTo: f.validTo,
            }))}
          />
        </>
      )}
    </section>
  );
}

type Act = (name: string, payload: Record<string, unknown>) => Promise<boolean>;
type Call = ReturnType<typeof useLabs>['call'];

function Component({
  c,
  data,
  act,
  call,
  busy,
  version,
}: {
  c: ViewComponent;
  data: RunPayload;
  act: Act;
  call: Call;
  busy: boolean;
  version: number;
}) {
  switch (c.type) {
    case 'approval':
      return <Approval data={data} stepId={c.stepId} act={act} busy={busy} />;
    case 'run_monitor':
      return <RunMonitor data={data} act={act} busy={busy} />;
    case 'repair_plan':
      return <RepairPlanCard data={data} stepId={c.stepId} />;
    case 'conflicts':
      return <ConflictsCard data={data} stepId={c.stepId} act={act} busy={busy} />;
    case 'source_quality':
      return <SourceQualityCard data={data} stepId={c.stepId} />;
    case 'health':
      return <HealthCard data={data} />;
    case 'fact_timeline':
      return (
        <Timeline
          subject={c.subject}
          {...(c.at ? { at: c.at } : {})}
          call={call}
          act={act}
          busy={busy}
          version={version}
        />
      );
    case 'trace':
      return (
        <section className="card" aria-label="Trace">
          <h2>Trace</h2>
          <p className="muted">
            {data.eventsTruncated
              ? `Showing the latest ${data.events.length} of ${data.eventsTotal} events`
              : `${data.events.length} event(s)`}
            , digest-chained. Spans follow the OpenTelemetry GenAI agent conventions (still marked Development
            upstream).
          </p>
          <div className="row">
            <button
              className="button subtle"
              onClick={async () => {
                const r = await call<{ otlp: unknown }>('osExportTrace', { runId: data.run.id });
                if (r.status === 'OK') downloadJson(`trace-${data.run.id}.otlp.json`, r.otlp);
              }}
            >
              Export OTLP/JSON
            </button>
            <button
              className="button subtle"
              onClick={async () => {
                // Complete history, page by page (the view shows the latest 300 only).
                const all: RunEvent[] = [];
                let cursor: string | undefined;
                do {
                  const r = await call<{ events: RunEvent[]; nextCursor: string | null }>('osEvents', {
                    runId: data.run.id,
                    ...(cursor ? { cursor } : {}),
                  });
                  if (r.status !== 'OK') return;
                  all.push(...(r.events ?? []));
                  cursor = r.nextCursor ?? undefined;
                } while (cursor);
                downloadJson(`events-${data.run.id}.json`, all);
              }}
            >
              Export full event history
            </button>
          </div>
          <details>
            <summary>Event log</summary>
            <ol className="labs-log">
              {data.events.map((e) => (
                <li key={e.seq} className="labs-msg">
                  <span className="mono muted">
                    #{e.seq} {e.at.slice(11, 19)} {e.stage}
                  </span>{' '}
                  <strong>{e.type.replace(/_/g, ' ')}</strong>{' '}
                  {e.stepId ? <span className="mono">{e.stepId}</span> : null}{' '}
                  <span className="muted">
                    by {e.actor.kind}:{e.actor.id}
                  </span>
                  {typeof e.data.text === 'string' && <p>{e.data.text}</p>}
                  {typeof e.data.reason === 'string' && <p className="muted">{e.data.reason}</p>}
                </li>
              ))}
            </ol>
          </details>
        </section>
      );
  }
}

function Operations({ call, act, busy, version }: { call: Call; act: Act; busy: boolean; version: number }) {
  const [m, setM] = useState<LabsResult<{
    metrics: LoopMetrics;
    procedures: Array<{ template: string; runs: number; succeeded: number; failed: number }>;
  }> | null>(null);
  const [g, setG] = useState<LabsResult<{
    admin: boolean;
    killSwitch: { on: boolean; by?: string; reason?: string } | null;
    capabilities: Capability[];
    agents: AgentIdentity[];
  }> | null>(null);
  const [ksReason, setKsReason] = useState('');
  const [forget, setForget] = useState({ id: '', reason: '' });
  const [tombs, setTombs] = useState<Tombstone[]>([]);
  const [capKey, setCapKey] = useState('repair.exact');
  const [capPct, setCapPct] = useState('25');
  const [decision, setDecision] = useState<string | null>(null);
  useEffect(() => {
    void call<NonNullable<typeof m>>('osMetrics').then((r) => setM(r as typeof m));
    void call<NonNullable<typeof g>>('osGovernance').then((r) => setG(r as typeof g));
    void call<{ tombstones: Tombstone[] }>('osGraph', { op: 'tombstones' }).then((r) =>
      setTombs(r.tombstones ?? []),
    );
  }, [call, version]);
  const mx = m?.status === 'OK' ? m.metrics : null;
  return (
    <>
      <section className="card" aria-label="Loop metrics">
        <h2>Observability</h2>
        {!m ? (
          <p className="muted">Loading metrics…</p>
        ) : m.status !== 'OK' ? (
          <Notice res={m} />
        ) : !mx || mx.runs === 0 ? (
          <p className="muted">
            No runs yet. Every number here is computed from stored runs, so it starts empty.
          </p>
        ) : (
          <>
            <div className="stat-strip">
              <div className="stat">
                <span className="stat-value">{mx.runs}</span>
                <span className="stat-label">runs</span>
              </div>
              <div className="stat">
                <span className="stat-value">{pct(mx.slo.achieved)}</span>
                <span className="stat-label">success vs {pct(mx.slo.objective)} objective</span>
              </div>
              <div className="stat">
                <span className="stat-value">
                  {mx.slo.errorBudgetLeft === null ? '—' : pct(Math.max(-9.99, mx.slo.errorBudgetLeft))}
                </span>
                <span className="stat-label">error budget left</span>
              </div>
              <div className="stat">
                <span className="stat-value">{mx.latencyMs.p95 ?? '—'} ms</span>
                <span className="stat-label">step p95</span>
              </div>
            </div>
            <p className="muted">
              {mx.toolCalls} tool calls · {mx.retries} retries · {mx.deadLetters} dead letters ·{' '}
              {mx.policyDenials} policy denials · {mx.humanInterventions} human decisions
            </p>
            {m.procedures?.length ? (
              <p className="muted">
                Procedures:{' '}
                {m.procedures.map((p) => `${p.template} ${p.succeeded}/${p.runs} succeeded`).join(' · ')}
              </p>
            ) : null}
          </>
        )}
      </section>
      <section className="card" aria-label="Governance">
        <h2>Governance</h2>
        {!g ? (
          <p className="muted">Loading governance…</p>
        ) : g.status !== 'OK' ? (
          <Notice res={g} />
        ) : (
          <>
            <p className="muted">
              {g.admin
                ? 'You administer this site: the controls below are yours.'
                : 'You can see these controls; changing them needs an administrator, and the server will refuse otherwise.'}
            </p>
            <div className="row labs-actions">
              <span
                className={`pill ${g.killSwitch?.on ? 'status-verified-contradiction' : 'status-consistent'}`}
              >
                kill switch {g.killSwitch?.on ? `ON (${g.killSwitch.by}: ${g.killSwitch.reason})` : 'off'}
              </span>
              <input
                className="input"
                placeholder="Reason"
                value={ksReason}
                onChange={(e) => setKsReason(e.target.value)}
                aria-label="Kill switch reason"
              />
              <button
                className="button"
                disabled={busy || ksReason.trim().length < 3}
                onClick={async () => {
                  if (await act('osKillSwitch', { on: !g.killSwitch?.on, reason: ksReason.trim() }))
                    setKsReason('');
                }}
              >
                {g.killSwitch?.on ? 'Release kill switch' : 'Halt all runs'}
              </button>
            </div>
            <h3>Capabilities</h3>
            {g.capabilities?.length ? (
              <ul className="finding-list">
                {g.capabilities.map((c) => (
                  <li key={c.key}>
                    <span className="mono">{c.key}</span> · {c.killed ? 'killed' : `${c.percent}%`}
                    {c.history.at(-1) ? (
                      <span className="muted"> · last: {c.history.at(-1)!.change}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No capability records: every capability is on by default.</p>
            )}
            <div className="row labs-actions">
              <input
                className="input"
                value={capKey}
                onChange={(e) => setCapKey(e.target.value)}
                aria-label="Capability key"
              />
              <input
                className="input labs-num"
                value={capPct}
                onChange={(e) => setCapPct(e.target.value)}
                aria-label="Rollout percent"
                inputMode="numeric"
              />
              <button
                className="button subtle"
                disabled={busy || !/^\d{1,3}$/.test(capPct) || Number(capPct) > 100}
                onClick={() =>
                  act('osPutCapability', { key: capKey.trim(), percent: Number(capPct), description: '' })
                }
              >
                Set rollout
              </button>
              <button
                className="button"
                disabled={busy}
                onClick={async () => {
                  setDecision(null);
                  const r = await call<{ decision: { action: string; reason: string } }>(
                    'osEvaluateCapability',
                    { key: capKey.trim() },
                  );
                  if (r.status === 'OK' && r.decision)
                    setDecision(`${r.decision.action}: ${r.decision.reason}`);
                  await act('osGovernance', {});
                  if (r.status !== 'OK')
                    setDecision(
                      `${r.status === 'FORBIDDEN' ? 'Permission denied' : r.status}: ${r.error ?? ''}`,
                    );
                }}
              >
                Evaluate on vs off
              </button>
            </div>
            {decision && <p className="muted">Evaluation: {decision}</p>}
            <h3>Forget a source</h3>
            <p className="muted">
              Removes every fact from one Jira issue, comment or Confluence page and leaves a tombstone (who,
              when, why, digest of what was removed).
            </p>
            <div className="row labs-actions">
              <input
                className="input"
                placeholder="PAY-142:comment:3 or confluence:page:881"
                value={forget.id}
                onChange={(e) => setForget({ ...forget, id: e.target.value })}
                aria-label="Source id"
              />
              <input
                className="input"
                placeholder="Reason"
                value={forget.reason}
                onChange={(e) => setForget({ ...forget, reason: e.target.value })}
                aria-label="Forget reason"
              />
              <button
                className="button"
                disabled={busy || !forget.id.trim() || forget.reason.trim().length < 3}
                onClick={async () => {
                  if (
                    await act('osForgetSource', {
                      sourceObjectId: forget.id.trim(),
                      reason: forget.reason.trim(),
                    })
                  )
                    setForget({ id: '', reason: '' });
                }}
              >
                Forget
              </button>
            </div>
            {tombs.length > 0 && (
              <ul className="muted">
                {tombs.map((t) => (
                  <li key={`${t.sourceObjectId}:${t.at}`}>
                    <span className="mono">{t.sourceObjectId}</span>: {t.factCount} fact(s) removed by {t.by}{' '}
                    — {t.reason}
                  </li>
                ))}
              </ul>
            )}
            <h3>Storage and retention</h3>
            <StoragePanel call={call} act={act} busy={busy} version={version} />
            <h3>Agents</h3>
            <p className="muted">
              {g.agents
                ?.map((a) => `${a.role}${a.mayWrite ? ' (may write, with approval)' : ' (read-only)'}`)
                .join(' · ')}
            </p>
          </>
        )}
      </section>
    </>
  );
}

function StoragePanel({
  call,
  act,
  busy,
  version,
}: {
  call: Call;
  act: Act;
  busy: boolean;
  version: number;
}) {
  const [res, setRes] = useState<LabsResult<{
    rows: Array<{ prefix: string; keys: number; bytes: number }>;
    totalBytes: number;
  }> | null>(null);
  const [days, setDays] = useState('90');
  useEffect(() => {
    void call<{ rows: Array<{ prefix: string; keys: number; bytes: number }>; totalBytes: number }>(
      'osStorage',
    ).then(setRes);
  }, [call, version]);
  if (!res) return <p className="muted">Loading storage…</p>;
  if (res.status !== 'OK') return <Notice res={res} />;
  return (
    <>
      <p className="muted">
        {Math.round((res.totalBytes ?? 0) / 1024)} KB stored:{' '}
        {(res.rows ?? [])
          .filter((r) => r.keys > 0)
          .map((r) => `${r.prefix} ${r.keys}`)
          .join(' · ') || 'nothing yet'}
        . Finished runs can be removed after a retention window; running and waiting runs and the audit ledger
        are kept.
      </p>
      <div className="row labs-actions">
        <input
          className="input labs-num"
          inputMode="numeric"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          aria-label="Retention window in days"
        />
        <InlineConfirm
          label="Remove finished runs older than this"
          prompt={`Permanently delete finished runs (and their events) older than ${days} days?`}
          confirmLabel="Delete"
          disabled={busy || !/^\d{1,4}$/.test(days) || Number(days) < 1}
          onConfirm={() => act('osPurge', { olderThanDays: Number(days) })}
        />
      </div>
    </>
  );
}

const EXAMPLES_SANDBOX = [
  'investigate PAY-142',
  'investigate OPS-12',
  'what did we know about high-value transfers on 2026-11-20',
  'health check',
  'repair the record',
];

export function Operate() {
  const { sandbox, persona, setPersona, call } = useLabs();
  const [text, setText] = useState('');
  const [interp, setInterp] = useState<{ interpretation: string; ok: boolean; suggestions: string[] } | null>(
    null,
  );
  const [runs, setRuns] = useState<LabsResult<{ runs: RunSummary[] }> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [data, setData] = useState<RunPayload | null>(null);
  const [notice, setNotice] = useState<{ status: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const loadRuns = useCallback(async () => setRuns(await call<{ runs: RunSummary[] }>('osListRuns')), [call]);
  useEffect(() => {
    void loadRuns();
  }, [loadRuns, version]);
  useEffect(() => {
    if (!selected) return setData(null);
    let live = true;
    void call<RunPayload>('osGetRun', { runId: selected }).then((r) => {
      if (!live) return;
      if (r.status === 'OK') setData(r as unknown as RunPayload);
      else setNotice(r);
    });
    return () => {
      live = false;
    };
  }, [selected, call, version]);

  /** Every action: busy while it runs, its refusal shown, the run reloaded after. */
  const act: Act = useCallback(
    async (name, payload) => {
      setBusy(true);
      setNotice(null);
      try {
        const r = await call<RunPayload>(name, payload);
        if (r.status !== 'OK') {
          setNotice(r);
          return false;
        }
        if ((r as Partial<RunPayload>).run) {
          setData(r as unknown as RunPayload);
          setSelected((r as unknown as RunPayload).run.id);
        }
        setVersion((v) => v + 1);
        return true;
      } finally {
        setBusy(false);
      }
    },
    [call],
  );

  const interpret = async (t: string) => {
    if (!t.trim()) return setInterp(null);
    const r = await call<{ intent: unknown; interpretation: string; suggestions: string[] }>(
      'osParseIntent',
      { text: t },
    );
    if (r.status === 'OK')
      setInterp({ interpretation: r.interpretation ?? '', ok: !!r.intent, suggestions: r.suggestions ?? [] });
  };

  return (
    <div className="view">
      <header className="view-header">
        <div className="row labs-head">
          <div>
            <h1>Operate</h1>
            <p className="muted">
              Say what you want done. The loop plans it from a versioned template, checks every step against
              policy, runs it with the narrowest agent that can, asks a second person before anything is
              written, verifies the result, and keeps a digest-chained record of all of it.
              {sandbox
                ? ' Sandbox: the production loop runs in this browser over a small fictional organization.'
                : ''}
            </p>
          </div>
          <PersonaPicker sandbox={sandbox} persona={persona} onChange={setPersona} />
        </div>
      </header>
      <Notice res={notice} />
      <section className="card" aria-label="Intent">
        <div className="row">
          <input
            className="input"
            placeholder="e.g. investigate PAY-142"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              void interpret(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && interp?.ok && !busy) void act('osStart', { text });
            }}
            aria-label="What do you want done?"
          />
          <button
            className="button primary"
            disabled={busy || !interp?.ok}
            onClick={() => act('osStart', { text })}
          >
            {busy ? 'Working…' : 'Run'}
          </button>
        </div>
        {interp && <p className={interp.ok ? '' : 'muted'}>{interp.interpretation}</p>}
        <div className="row">
          <span className="muted">Try:</span>
          {(interp?.suggestions.length
            ? interp.suggestions
            : sandbox
              ? EXAMPLES_SANDBOX
              : EXAMPLES_SANDBOX.slice(2)
          ).map((s) => (
            <button
              key={s}
              className="button subtle"
              onClick={() => {
                setText(s);
                void interpret(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
        {sandbox && (
          <p className="muted">
            Separation of duties is real here: whoever starts a run cannot approve its write step. Switch
            persona to the Reviewer to approve; the Lead acts as administrator for governance controls.
          </p>
        )}
      </section>

      <section className="card" aria-label="Runs">
        <h2>Runs</h2>
        {!runs ? (
          <p className="muted">Loading runs…</p>
        ) : runs.status !== 'OK' ? (
          <Notice res={runs} />
        ) : !runs.runs?.length ? (
          <p className="muted">No runs yet. Ask for something above.</p>
        ) : (
          <div className="labs-scroll">
            <table>
              <thead>
                <tr>
                  <th>Intent</th>
                  <th>State</th>
                  <th>Requested by</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.runs.map((r) => (
                  <tr
                    key={r.id}
                    className={`row-clickable${r.id === selected ? ' labs-selected' : ''}`}
                    onClick={() => setSelected(r.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setSelected(r.id)}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open run ${intentLabel(r.intent)}`}
                  >
                    <td>{intentLabel(r.intent)}</td>
                    <td>
                      <span className={`pill ${STATE_PILL[r.state] ?? ''}`}>
                        {r.state.toLowerCase().replace(/_/g, ' ')}
                      </span>
                      {r.waiting.length > 0 && (
                        <span className="muted"> · waiting on {r.waiting.join(', ')}</span>
                      )}
                    </td>
                    <td>{r.requestedBy}</td>
                    <td>{new Date(r.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && !data && <p className="muted">Loading run…</p>}
      {data && (
        <div className={`os-view os-${data.view.layout}`} aria-label={data.view.title}>
          <h2 className="os-view-title">{data.view.title}</h2>
          {data.view.components.map((c, i) => (
            <Component
              key={`${c.type}:${i}`}
              c={c}
              data={data}
              act={act}
              call={call}
              busy={busy}
              version={version}
            />
          ))}
        </div>
      )}

      <Operations call={call} act={act} busy={busy} version={version} />
    </div>
  );
}
