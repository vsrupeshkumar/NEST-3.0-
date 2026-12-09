/**
 * Resolve: close the loop on a conflict, and prove it closed.
 *
 *   hear the case → a person rules (which claim stands, or a time-boxed
 *   exception) → a SECOND person approves, bound to the exact change and the
 *   evidence → apply (the evidence is re-read first; a stale approval writes
 *   nothing) → the write is read back → the ORIGINAL question is re-heard →
 *   RESOLVED / order pending / still conflicting / reopened / cannot confirm.
 *
 * A posted comment or a landed write is never shown as resolution: only the
 * re-hearing verdict is. When a source changes, applied rulings are re-heard
 * before they are shown again.
 */
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { useSandbox } from '../sandbox/SandboxContext';
import type { Finding } from '../../core/types';
import { sourceLabel, type RulingOptions } from '../../core/ruling';
import type { ResolutionCertificate } from '../../core/rehearing';
import {
  applyRulingApi,
  decideRulingApi,
  hearIssue,
  listRulingsApi,
  prepareRulingApi,
  rehearApi,
  resetSandboxCourt,
  rulingOptionsApi,
  sandboxEvent,
  sandboxIssueText,
  type RulingEntry,
} from '../resolutionApi';

const VERDICT_LABEL: Record<string, string> = {
  RESOLVED: 'Resolved',
  ORDER_PENDING: 'Order pending',
  STILL_CONFLICTING: 'Still conflicting',
  REOPENED: 'Reopened',
  CANNOT_CONFIRM: 'Cannot confirm',
};
const VERDICT_CLASS: Record<string, string> = {
  RESOLVED: 'status-consistent',
  ORDER_PENDING: 'status-potential',
  STILL_CONFLICTING: 'status-verified-contradiction',
  REOPENED: 'status-verified-contradiction',
  CANNOT_CONFIRM: 'status-insufficient',
};
const MODE_LABEL: Record<string, string> = {
  source_corrected: 'the source was corrected',
  superseded_by_ruling: 'superseded by the recorded ruling',
  exception_in_force: 'an exception is in force',
};
const BASIS_LABEL: Record<string, string> = {
  explicit_supersession: 'one source explicitly supersedes the other',
  firm_over_hedged: 'one side is firm, the other only hedged',
  source_authority: 'the decision record outranks the requirement and comments',
  recency: 'the more recent statement of the same kind',
  none: 'no basis to prefer either side',
};

export function VerdictPill({ verdict }: { verdict: string }) {
  return <span className={`pill ${VERDICT_CLASS[verdict] ?? ''}`}>{VERDICT_LABEL[verdict] ?? verdict}</span>;
}

function Certificate({ cert, history }: { cert: ResolutionCertificate; history: string[] }) {
  return (
    <div className="resolve-cert" aria-label="Re-hearing certificate">
      <div className="row">
        <VerdictPill verdict={cert.verdict} />
        {cert.mode && <span className="muted">because {MODE_LABEL[cert.mode] ?? cert.mode}</span>}
        <span className="muted mono" title={cert.digest}>
          sealed {cert.digest.slice(0, 12)}…
        </span>
      </div>
      <ul className="resolve-reasons">
        {cert.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
      <table className="resolve-sources">
        <caption className="muted">What each source says now</caption>
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">Source</th>
            <th scope="col">Since the ruling</th>
            <th scope="col">Still states it?</th>
          </tr>
        </thead>
        <tbody>
          {cert.sources.map((s, i) => (
            <tr key={i}>
              <td>{s.role}</td>
              <td>
                {s.label}
                {s.excused && <span className="muted"> (set aside by the ruling)</span>}
              </td>
              <td>{s.state}</td>
              <td>{s.state === 'unreadable' ? 'unknown' : s.statesClaim ? 'yes' : 'no'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Write read-back: {cert.writeReadBack ?? 'none'} · ruling notice: {cert.notice.replace('_', ' ')} ·
        heard {cert.heardAt.slice(0, 16).replace('T', ' ')}
        {history.length > 1 && <> · history: {history.map((v) => VERDICT_LABEL[v] ?? v).join(' → ')}</>}
      </p>
    </div>
  );
}

function RulingForm(props: {
  finding: Finding;
  caseId: string;
  sandbox: boolean;
  onPrepared: (msg: string) => void;
}) {
  const { finding, caseId, sandbox } = props;
  const [opts, setOpts] = useState<RulingOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [side, setSide] = useState<0 | 1>(0);
  const [kind, setKind] = useState<'uphold' | 'exception'>('uphold');
  const [action, setAction] = useState<'record_ruling' | 'correct_requirement'>('record_ruling');
  const [expiresAt, setExpiresAt] = useState('');
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void rulingOptionsApi(sandbox, finding.findingId).then((r) => {
      if (!live) return;
      if (r.status !== 'OK' || !r.options) return setError(r.error ?? r.status);
      setOpts(r.options);
      const rec = r.options.recommendation.recommended;
      const s = rec === null ? 0 : rec;
      setSide(s);
      setAction(r.options.canCorrectRequirement[s] ? 'correct_requirement' : 'record_ruling');
    });
    return () => {
      live = false;
    };
  }, [finding.findingId, sandbox]);

  if (error) return <p className="alert">{error}</p>;
  if (!opts) return <p className="muted">Reading both sides as you…</p>;

  const canCorrect = opts.canCorrectRequirement[side] && kind === 'uphold';
  const submit = async () => {
    setBusy(true);
    const r = await prepareRulingApi(sandbox, {
      caseId,
      findingId: finding.findingId,
      upheldSide: side,
      kind,
      action: canCorrect ? action : 'record_ruling',
      expiresAt: kind === 'exception' ? expiresAt || null : null,
      rationale,
    });
    setBusy(false);
    if (r.status !== 'OK') return setError(r.error ?? r.status);
    props.onPrepared('Ruling recorded. It now waits for a second person to approve it.');
  };

  const rec = opts.recommendation;
  return (
    <form
      className="resolve-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p>
        <strong>The question:</strong> {opts.questionText}
      </p>
      <fieldset>
        <legend>Which claim stands?</legend>
        {opts.sides.map((s, i) => (
          <label key={i} className="resolve-side">
            <input
              type="radio"
              name={`side-${finding.findingId}`}
              checked={side === i}
              onChange={() => {
                setSide(i as 0 | 1);
                if (!opts.canCorrectRequirement[i]) setAction('record_ruling');
              }}
            />
            <span>
              “{s.statement}” <span className="muted">— {sourceLabel(s)}</span>
              {rec.recommended === i && <span className="pill status-consistent">recommended</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="alert" role="note">
        <strong>Recommendation:</strong>{' '}
        {rec.recommended === null ? 'none: you decide.' : `uphold side ${rec.recommended + 1}`} (
        {BASIS_LABEL[rec.basis] ?? rec.basis}).
        {rec.reasons.length > 0 && (
          <ul>
            {rec.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
        <span className="muted">
          You can overrule the recommendation; your ruling records whether you followed it.
        </span>
      </div>
      <fieldset>
        <legend>Ruling</legend>
        <label>
          <input type="radio" checked={kind === 'uphold'} onChange={() => setKind('uphold')} /> Uphold it
        </label>
        <label>
          <input type="radio" checked={kind === 'exception'} onChange={() => setKind('exception')} /> Grant a
          time-boxed exception to it, until{' '}
          <input
            type="date"
            className="input"
            aria-label="Exception expires on"
            value={expiresAt}
            disabled={kind !== 'exception'}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </label>
      </fieldset>
      <fieldset>
        <legend>What happens when it is approved</legend>
        <label>
          <input
            type="radio"
            checked={!canCorrect || action === 'record_ruling'}
            onChange={() => setAction('record_ruling')}
          />{' '}
          Post the ruling on the issue (the overruled text stays; the order stays pending)
        </label>
        <label className={canCorrect ? '' : 'muted'}>
          <input
            type="radio"
            disabled={!canCorrect}
            checked={canCorrect && action === 'correct_requirement'}
            onChange={() => setAction('correct_requirement')}
          />{' '}
          Correct the requirement in the issue description, then post the ruling
          {!canCorrect && ' (only when exactly one requirement states the overruled claim)'}
        </label>
      </fieldset>
      <label className="resolve-rationale">
        Why (recorded with the ruling)
        <textarea
          className="input"
          required
          maxLength={500}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
      </label>
      <button className="button primary" disabled={busy || !rationale.trim()}>
        Put the ruling to a second person
      </button>
    </form>
  );
}

function Docket(props: { entries: RulingEntry[]; sandbox: boolean; onChanged: (msg: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (id: string, fn: () => Promise<{ status: string; error?: string; outcome?: any }>) => {
    setBusy(id);
    const r = await fn();
    setBusy(null);
    if (r.status !== 'OK') return props.onChanged(r.error ?? r.status);
    if (r.outcome?.code === 'EVIDENCE_CHANGED')
      return props.onChanged(
        `Refused: the evidence changed after approval (${(r.outcome.changes ?? []).join('; ')}). Nothing was written. Rule again on the current evidence.`,
      );
    props.onChanged('Done.');
  };
  if (props.entries.length === 0) return <p className="muted">No rulings on this issue yet.</p>;
  return (
    <ol className="resolve-docket">
      {props.entries.map(({ proposal: p, record }) => {
        const r = p.ruling!;
        const latest = record?.history.at(-1) ?? null;
        const steps: Array<[string, boolean]> = [
          ['Ruled', true],
          ['Approved by a second person', ['APPROVED', 'EXECUTED', 'EXECUTION_FAILED'].includes(p.state)],
          ['Applied', p.state === 'EXECUTED'],
          [`Write read back: ${p.verification?.outcome ?? '—'}`, p.verification?.outcome === 'VERIFIED'],
          ['Original question re-heard', !!latest],
        ];
        return (
          <li key={p.id} className="card resolve-entry">
            <div className="row">
              <span className="mono">{r.id}</span>
              <span className="pill">{p.state.replace(/_/g, ' ').toLowerCase()}</span>
              {latest ? (
                <VerdictPill verdict={latest.verdict} />
              ) : (
                <span className="pill">not heard yet</span>
              )}
              {record?.due && <span className="pill status-stale">source changed: re-hearing due</span>}
            </div>
            <p>
              {r.kind === 'exception' ? 'Exception to' : 'Upheld'}: “{r.ruled.statement}”
              {r.kind === 'exception' && r.expiresAt && <> until {r.expiresAt}</>}
              <br />
              <span className="muted">
                Overruled: {r.overruled.map((o) => `“${o.statement}”`).join(', ') || 'nothing'} · ruled by{' '}
                {r.ruledBy} · {r.recommendation.followed ? 'followed' : 'overruled'} the recommendation
              </span>
            </p>
            <ol className="resolve-steps" aria-label="Progress">
              {steps.map(([label, done]) => (
                <li key={label} className={done ? 'done' : ''}>
                  <Icon name={done ? 'verified' : 'pending'} size={14} /> {label}
                </li>
              ))}
            </ol>
            {p.staleEvidence && (
              <p className="alert" role="note">
                Refused at {p.staleEvidence.checkedAt.slice(0, 16).replace('T', ' ')}: the evidence changed
                after approval ({p.staleEvidence.changes.join('; ')}). Nothing was written.
              </p>
            )}
            {latest && <Certificate cert={latest} history={record!.history.map((c) => c.verdict)} />}
            <div className="row">
              {p.state === 'PENDING_APPROVAL' && (
                <>
                  <button
                    className="button primary"
                    disabled={busy === p.id}
                    onClick={() =>
                      void act(p.id, () => decideRulingApi(props.sandbox, p.id, 'approve', null))
                    }
                  >
                    {props.sandbox ? 'Approve as the Reviewer' : 'Approve'}
                  </button>
                  <button
                    className="button subtle"
                    disabled={busy === p.id}
                    onClick={() =>
                      void act(p.id, () => decideRulingApi(props.sandbox, p.id, 'reject', 'Not this way.'))
                    }
                  >
                    Reject
                  </button>
                </>
              )}
              {p.state === 'APPROVED' && (
                <button
                  className="button primary"
                  disabled={busy === p.id}
                  onClick={() => void act(p.id, () => applyRulingApi(props.sandbox, p.id))}
                >
                  {props.sandbox ? 'Apply as the Reviewer' : 'Apply'}
                </button>
              )}
              {p.state === 'EXECUTED' && (
                <button
                  className="button subtle"
                  disabled={busy === p.id}
                  onClick={() => void act(p.id, () => rehearApi(props.sandbox, p.id))}
                >
                  Re-hear now
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Resolve(props: { issueKey?: string | null }) {
  const { sandbox } = useSandbox();
  const [key, setKey] = useState(sandbox ? 'DOC-9' : (props.issueKey ?? ''));
  const [heard, setHeard] = useState<{ status: string; caseId: string | null; findings: Finding[] } | null>(
    null,
  );
  const [entries, setEntries] = useState<RulingEntry[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [issueText, setIssueText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!key) return;
    setEntries(await listRulingsApi(sandbox, key));
    if (sandbox) setIssueText(await sandboxIssueText(key));
  }, [key, sandbox]);

  const hear = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    const r = await hearIssue(sandbox, key.trim().toUpperCase());
    setBusy(false);
    if (r.error) setMessage(r.error);
    setHeard({ status: r.status, caseId: r.caseId ?? null, findings: r.findings ?? [] });
    await refresh();
  }, [key, sandbox, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const changed = async (msg: string) => {
    setMessage(msg);
    await refresh();
  };

  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="prove" size={22} />
        </span>
        <h1>
          Settle it. <em>Then prove it.</em>
        </h1>
        <p className="muted">
          Rule, get a second approval, correct the source, and re-hear the original question. A comment or a
          write is never proof.
        </p>
      </header>
      {sandbox && (
        <div className="alert labs-purpose" role="note">
          Sandbox: a fictional site with one decision page and one issue that drifted from it. The real engine
          runs in your browser; you rule as the Analyst and the Reviewer approves.
        </div>
      )}

      <section className="card">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void hear();
          }}
        >
          <label>
            Jira issue{' '}
            <input
              className="input"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              pattern="[A-Za-z][A-Za-z0-9]*-[0-9]+"
              required
            />
          </label>
          <button className="button primary" disabled={busy}>
            Hear the case
          </button>
        </form>
        {message && (
          <p className="resolve-message" role="status">
            {message}
          </p>
        )}
        {sandbox && issueText && (
          <p className="muted">
            {key} description now: <q>{issueText}</q>
          </p>
        )}
      </section>

      {heard && (
        <section className="card" aria-label="Findings">
          <h2>
            Findings <span className="pill">{heard.status.replace(/_/g, ' ').toLowerCase()}</span>
          </h2>
          {heard.findings.length === 0 && <p className="muted">Nothing to rule on: no conflict was found.</p>}
          {heard.findings.map((f) => (
            <details key={f.findingId} open={heard.findings.length === 1}>
              <summary>
                <span className="mono">{f.findingId}</span> · {f.status.replace(/_/g, ' ').toLowerCase()} ·{' '}
                {f.severity.toLowerCase()}
              </summary>
              {f.status === 'VERIFIED_CONTRADICTION' && heard.caseId ? (
                <RulingForm finding={f} caseId={heard.caseId} sandbox={sandbox} onPrepared={changed} />
              ) : (
                <p className="muted">Only a verified contradiction can be ruled on.</p>
              )}
            </details>
          ))}
        </section>
      )}

      <section className="card" aria-label="Rulings">
        <h2>Rulings on {key || 'this issue'}</h2>
        <Docket entries={entries} sandbox={sandbox} onChanged={changed} />
      </section>

      {sandbox && (
        <section className="card" aria-label="What happens next">
          <h2>What happens next?</h2>
          <p className="muted">Change the world, then watch the verdict follow the evidence.</p>
          <div className="row">
            <button className="button subtle" onClick={() => void sandboxEvent('reassert').then(changed)}>
              A teammate re-asserts the old claim
            </button>
            <button className="button subtle" onClick={() => void sandboxEvent('editPage').then(changed)}>
              Someone edits the decision page
            </button>
            <button className="button subtle" onClick={() => void sandboxEvent('restrictPage').then(changed)}>
              I lose access to the decision page
            </button>
            <button
              className="button subtle"
              onClick={() => void sandboxEvent('unrestrictPage').then(changed)}
            >
              Access is back
            </button>
            <button
              className="button subtle"
              onClick={() =>
                void resetSandboxCourt().then(() => {
                  setHeard(null);
                  return changed('The docket was reset.');
                })
              }
            >
              Start over
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
