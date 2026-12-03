import { useCallback, useEffect, useState } from 'react';
import type { Experiment, ExperimentReadout } from '../../../core/experiments';
import type { StoredObservations } from '../../../storage/labStore';
import { simulateSandboxTraffic, type TrafficScenario } from '../../sandbox/labsSandbox';
import { downloadJson } from '../../download';
import { ErrorNote, PersonaPicker, errorOf, useLabs } from './useLabs';
import { FlagDebtCard } from './FlagDebt';

const VERDICT_CLASS: Record<string, string> = {
  VERIFIED_WINNER: 'status-consistent',
  KEEP_RUNNING: 'status-potential-contradiction',
  NO_DETECTABLE_DIFFERENCE: 'status-insufficient-evidence',
  GUARDRAIL_BREACH: 'status-verified-contradiction',
  INVALID_SAMPLE_RATIO: 'status-verified-contradiction',
  INVALID_SPEC_CHANGED: 'status-verified-contradiction',
  NOT_APPROVED: 'status-insufficient-evidence',
  INSUFFICIENT_DATA: 'status-insufficient-evidence',
};

const SCENARIOS: Array<{ id: TrafficScenario; label: string }> = [
  { id: 'b_wins', label: 'Treatment truly better' },
  { id: 'no_difference', label: 'No real difference (A/A)' },
  { id: 'srm_bug', label: 'Assignment bug (SRM)' },
  { id: 'guardrail_harm', label: 'Wins but harms a guardrail' },
];

const pct = (x: number, d = 2) => `${(x * 100).toFixed(d)}%`;
const fmtP = (p: number) => (p < 0.0001 ? '< 0.0001' : p.toFixed(4));

interface Draft {
  flagKey: string;
  subject: string;
  hypothesis: string;
  primaryMetric: string;
  baselineRate: string;
  relativeMde: string;
  control: string;
  treatment: string;
  guardrail: string;
  linkedIssueKey: string;
}

const EMPTY: Draft = {
  flagKey: 'signup-copy',
  subject: 'signup page copy',
  hypothesis: 'Outcome-focused copy raises completed signups.',
  primaryMetric: 'signup completion',
  baselineRate: '0.2',
  relativeMde: '0.1',
  control: 'A',
  treatment: 'B',
  guardrail: 'support tickets',
  linkedIssueKey: '',
};

export function Experiments() {
  const { sandbox, persona, setPersona, call } = useLabs();
  const [list, setList] = useState<Experiment[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [readout, setReadout] = useState<{
    experiment: Experiment;
    readout: ExperimentReadout;
    observations: StoredObservations | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDesign, setShowDesign] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [counts, setCounts] = useState({ an: '', ac: '', bn: '', bc: '' });

  const refresh = useCallback(async () => {
    const res = await call<{ experiments: Experiment[] }>('listExperiments');
    if (res.status !== 'OK') return setError(errorOf(res));
    const sorted = [...(res.experiments ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    setList(sorted);
    setSelected((cur) => cur ?? sorted[0]?.id ?? null);
  }, [call]);

  const loadReadout = useCallback(
    async (id: string) => {
      const res = await call<{
        experiment: Experiment;
        readout: ExperimentReadout;
        observations: StoredObservations | null;
      }>('getExperimentReadout', { experimentId: id });
      if (res.status === 'OK' && res.experiment && res.readout) {
        setReadout({
          experiment: res.experiment,
          readout: res.readout,
          observations: res.observations ?? null,
        });
      } else setError(errorOf(res));
    },
    [call],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (selected) void loadReadout(selected);
    else setReadout(null);
  }, [selected, loadReadout]);

  const act = async (fn: () => Promise<{ status: string; error?: string }>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      const err = errorOf(res);
      if (err) setError(err);
      await refresh();
      if (selected) await loadReadout(selected);
    } finally {
      setBusy(false);
    }
  };

  const design = async () => {
    setBusy(true);
    setError(null);
    const contract = {
      flagKey: draft.flagKey.trim(),
      subject: draft.subject.trim(),
      hypothesis: draft.hypothesis.trim(),
      primaryMetric: draft.primaryMetric.trim(),
      variants: [
        { key: draft.control.trim(), description: 'control', allocation: 0.5 },
        { key: draft.treatment.trim(), description: 'treatment', allocation: 0.5 },
      ],
      guardrails: draft.guardrail.trim() ? [{ name: draft.guardrail.trim(), harm: 'increase' }] : [],
      alpha: 0.05,
      power: 0.8,
      baselineRate: Number(draft.baselineRate),
      relativeMde: Number(draft.relativeMde),
    };
    const res = await call<{ experiment: Experiment }>('designExperiment', {
      contract,
      linkedIssueKey: draft.linkedIssueKey.trim() || null,
    });
    setBusy(false);
    if (res.status !== 'OK' || !res.experiment) return setError(errorOf(res));
    setShowDesign(false);
    setSelected(res.experiment.id);
    await refresh();
  };

  const e = readout?.experiment ?? list?.find((x) => x.id === selected) ?? null;
  const r = readout?.experiment.id === selected ? readout.readout : null;
  const source = readout?.experiment.id === selected ? readout.observations : null;
  const [ctrl, treat] = e?.contract.variants ?? [];

  return (
    <div className="view">
      <header className="view-header">
        <div className="row labs-head">
          <div>
            <h1>Decision Experiments</h1>
            <p className="muted">
              A/B tests under court rules: the contract is sealed before launch, a different person approves
              the launch, the readout uses an always-valid sequential test (peeking is safe), and a winner
              only counts when sample ratio and guardrails pass. The recorded decision becomes evidence the
              drift engine checks.
            </p>
          </div>
          <PersonaPicker sandbox={sandbox} persona={persona} onChange={setPersona} />
        </div>
      </header>
      <ErrorNote error={error} />
      <FlagDebtCard version={list} />

      <section className="card">
        <div className="row labs-between">
          <h2>Experiments</h2>
          <button className="button subtle" onClick={() => setShowDesign(!showDesign)}>
            {showDesign ? 'Close' : 'Design an experiment'}
          </button>
        </div>
        {showDesign && (
          <div className="labs-form" aria-label="Design an experiment">
            {(
              [
                ['flagKey', 'Feature flag key'],
                ['subject', 'Subject (what is being decided)'],
                ['hypothesis', 'Hypothesis'],
                ['primaryMetric', 'Primary metric (the only one that decides)'],
                ['baselineRate', 'Baseline rate (0–1)'],
                ['relativeMde', 'Minimum detectable relative lift'],
                ['control', 'Control variant key'],
                ['treatment', 'Treatment variant key'],
                ['guardrail', 'Guardrail metric (harm = increase)'],
                ['linkedIssueKey', 'Linked Jira issue (optional)'],
              ] as Array<[keyof Draft, string]>
            ).map(([k, label]) => (
              <label key={k} className="labs-field">
                <span className="muted">{label}</span>
                <input
                  className="input"
                  value={draft[k]}
                  onChange={(ev) => setDraft({ ...draft, [k]: ev.target.value })}
                  aria-label={label}
                />
              </label>
            ))}
            <div className="row">
              <button className="button primary" disabled={busy} onClick={design}>
                Seal contract and request launch
              </button>
              <span className="muted">
                The contract digest is fixed now; changing the metric later invalidates the readout.
              </span>
            </div>
          </div>
        )}
        {list === null ? (
          <p className="muted">Loading experiments…</p>
        ) : list.length === 0 ? (
          <p className="muted">
            No experiments yet. Design one, or ask the Experiments agent in Rovo to draft one.
          </p>
        ) : (
          <div className="labs-scroll">
            <table>
              <thead>
                <tr>
                  <th>Flag</th>
                  <th>Subject</th>
                  <th>State</th>
                  <th>Plan n / arm</th>
                  <th>Author</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr
                    key={x.id}
                    className={`row-clickable${x.id === selected ? ' labs-selected' : ''}`}
                    onClick={() => setSelected(x.id)}
                    tabIndex={0}
                    role="button"
                    onKeyDown={(ev) => ev.key === 'Enter' && setSelected(x.id)}
                    aria-label={`Open experiment ${x.contract.flagKey}`}
                  >
                    <td className="mono">{x.contract.flagKey}</td>
                    <td>{x.contract.subject}</td>
                    <td>
                      <span className="pill">{x.state.replace(/_/g, ' ').toLowerCase()}</span>
                    </td>
                    <td>{x.plannedSamplePerArm.toLocaleString()}</td>
                    <td>{x.author}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {e && (
        <section className="card" aria-label="Experiment detail">
          <div className="row labs-between">
            <h2>
              {e.contract.flagKey} · {e.state.replace(/_/g, ' ').toLowerCase()}
            </h2>
            {readout?.experiment.id === e.id && (
              <button
                className="button subtle"
                onClick={() =>
                  downloadJson(`experiment-${e.contract.flagKey}-readout.json`, {
                    exportedAt: new Date().toISOString(),
                    experiment: readout.experiment,
                    readout: readout.readout,
                    observations: readout.observations,
                  })
                }
              >
                Export readout
              </button>
            )}
            <span className="mono muted" title={e.contractDigest}>
              contract {e.contractDigest.slice(0, 12)}…
            </span>
          </div>
          <p>
            <strong>Hypothesis.</strong> {e.contract.hypothesis}
          </p>
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-value">{pct(e.contract.baselineRate, 1)}</span>
              <span className="stat-label">baseline {e.contract.primaryMetric}</span>
            </div>
            <div className="stat">
              <span className="stat-value">{pct(e.contract.relativeMde, 0)}</span>
              <span className="stat-label">min. detectable lift</span>
            </div>
            <div className="stat">
              <span className="stat-value">{e.fixedSamplePerArm.toLocaleString()}</span>
              <span className="stat-label">n / arm, one look</span>
            </div>
            <div className="stat">
              <span className="stat-value">{e.plannedSamplePerArm.toLocaleString()}</span>
              <span className="stat-label">n / arm, peek any time</span>
            </div>
          </div>
          {e.linkedIssueKey && (
            <p className="muted">
              Linked to <span className="mono">{e.linkedIssueKey}</span>: once decided, a later claim that
              ships the losing variant is flagged as a verified contradiction there.
            </p>
          )}
          {e.flag && (
            <p className="muted">
              Flag plan ({e.flag.provider}, digest{' '}
              <span className="mono">{e.flag.planDigest.slice(0, 10)}…</span>):{' '}
              {e.flag.applied
                ? `applied ${e.flag.appliedAt ? new Date(e.flag.appliedAt).toLocaleString() : ''}`
                : 'sealed, not yet applied'}{' '}
              — <span className="mono">{e.flag.detail}</span>
            </p>
          )}

          <div className="row labs-actions">
            {e.state === 'PENDING_LAUNCH_APPROVAL' && (
              <>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    act(() => call('decideExperimentLaunch', { experimentId: e.id, decision: 'approve' }))
                  }
                >
                  Approve launch
                </button>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    act(() => call('decideExperimentLaunch', { experimentId: e.id, decision: 'reject' }))
                  }
                >
                  Reject
                </button>
                <span className="muted">The author ({e.author}) cannot approve their own launch.</span>
              </>
            )}
            {e.flag && e.flag.provider === 'flagsmith' && !e.flag.applied && (
              <button
                className="button"
                disabled={busy}
                onClick={() => act(() => call('applyExperimentFlag', { experimentId: e.id }))}
              >
                Apply approved flag plan
              </button>
            )}
            {(e.state === 'RUNNING' || e.state === 'STOPPED') && r?.verdict === 'VERIFIED_WINNER' && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => act(() => call('decideExperiment', { experimentId: e.id }))}
              >
                Record decision: variant {r.winner}
              </button>
            )}
            {e.state === 'RUNNING' && (
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => act(() => call('stopExperiment', { experimentId: e.id }))}
              >
                Stop
              </button>
            )}
          </div>

          {(e.state === 'RUNNING' || e.state === 'STOPPED') && sandbox && (
            <div className="labs-sim" aria-label="Simulate traffic">
              <span className="muted">Simulate traffic (labeled “simulated” everywhere):</span>
              <div className="row">
                {SCENARIOS.map((s) => (
                  <button
                    key={s.id}
                    className="button subtle"
                    disabled={busy}
                    onClick={() =>
                      act(() =>
                        simulateSandboxTraffic(persona, e.id, s.id, Math.round(e.plannedSamplePerArm * 2)),
                      )
                    }
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(e.state === 'RUNNING' || e.state === 'STOPPED') && !sandbox && ctrl && treat && (
            <div className="labs-sim" aria-label="Record observations">
              <span className="muted">Record exposure and conversion counts (stored as manual entry):</span>
              <div className="row">
                {(
                  [
                    ['an', `${ctrl.key} exposures`],
                    ['ac', `${ctrl.key} conversions`],
                    ['bn', `${treat.key} exposures`],
                    ['bc', `${treat.key} conversions`],
                  ] as Array<[keyof typeof counts, string]>
                ).map(([k, label]) => (
                  <input
                    key={k}
                    className="input labs-num"
                    inputMode="numeric"
                    placeholder={label}
                    aria-label={label}
                    value={counts[k]}
                    onChange={(ev) => setCounts({ ...counts, [k]: ev.target.value })}
                  />
                ))}
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      call('recordExperimentObservations', {
                        experimentId: e.id,
                        observations: {
                          primary: {
                            arms: {
                              [ctrl.key]: { n: Number(counts.an), conversions: Number(counts.ac) },
                              [treat.key]: { n: Number(counts.bn), conversions: Number(counts.bc) },
                            },
                          },
                        },
                      }),
                    )
                  }
                >
                  Record
                </button>
              </div>
            </div>
          )}

          {r && (
            <div className="labs-readout" aria-label="Readout">
              <div className="row">
                <span className={`pill ${VERDICT_CLASS[r.verdict] ?? ''}`}>
                  {r.verdict.replace(/_/g, ' ')}
                </span>
                {source && (
                  <span
                    className={`pill ${source.source === 'manual_entry' || source.source === 'simulated' ? 'status-potential-contradiction' : ''}`}
                  >
                    data: {source.source.replace('_', ' ')} · {source.recordedBy}
                  </span>
                )}
              </div>
              <p>{r.explanation}</p>
              <div className="labs-progress" aria-label={`Progress ${Math.round(r.progress * 100)}%`}>
                <div style={{ width: `${Math.min(100, Math.round(r.progress * 100))}%` }} />
              </div>
              <ul className="labs-gates">
                {r.gates.map((g) => (
                  <li key={g.gate} className={g.passed ? 'pass' : 'fail'}>
                    <span aria-hidden>{g.passed ? '✓' : '✗'}</span>
                    <span className="mono">{g.gate}</span>
                    <span className="muted">{g.detail}</span>
                  </li>
                ))}
              </ul>
              {r.arms.length > 0 && (
                <div className="labs-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Variant</th>
                        <th>Exposures</th>
                        <th>Conversions</th>
                        <th>Rate (95% Wilson)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.arms.map((a) => (
                        <tr key={a.key}>
                          <td className="mono">{a.key}</td>
                          <td>{a.n.toLocaleString()}</td>
                          <td>{a.conversions.toLocaleString()}</td>
                          <td>
                            {pct(a.rate)} ({pct(a.interval.lo)} – {pct(a.interval.hi)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {r.lift && (
                <p className="muted">
                  Lift {pct(r.lift.relative, 1)} relative ({pct(r.lift.absolute)} absolute). Always-valid p ={' '}
                  <strong>{fmtP(r.alwaysValidP)}</strong>. A naive dashboard peeking now would show p ={' '}
                  {fmtP(r.naiveFixedHorizonP)}. Early in a test the naive number crosses 0.05 by chance far
                  more often — that is why peeking produces false winners.
                </p>
              )}
            </div>
          )}
          {e.decision && (
            <p>
              <strong>Decision recorded:</strong> variant {e.decision.winner}, by {e.decision.decidedBy}.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
