/**
 * The team's own precision measurement: label a finding correct or a false
 * alarm, and see labeled precision per detection type with a 95 % Wilson
 * interval. Live → `labelFinding` / `getLabelStats`; sandbox → same core.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FindingLabel, LabelStats } from '../../../core/labels';
import { errorOf, useLabs } from './useLabs';

type Stats = LabelStats & { mine: Record<string, FindingLabel> };

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function FindingLabeler({ findingId }: { findingId: string }) {
  const { call } = useLabs();
  const [mine, setMine] = useState<FindingLabel | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void call<{ stats: Stats }>('getLabelStats').then((r) => {
      if (r.status === 'OK' && r.stats) setMine(r.stats.mine[findingId] ?? null);
    });
  }, [call, findingId]);

  const label = async (l: FindingLabel) => {
    setBusy(true);
    setMsg(null);
    const r = await call<{ stats: Stats }>('labelFinding', { findingId, label: l });
    setBusy(false);
    if (r.status === 'OK') {
      setMine(l);
      setMsg('Label saved — it counts toward your team’s measured precision.');
    } else setMsg(errorOf(r));
  };

  return (
    <div className="row labs-labeler" role="group" aria-label={`Label finding ${findingId}`}>
      <span className="muted">Was this right?</span>
      <button
        className={`button ${mine === 'correct' ? 'primary' : 'subtle'}`}
        aria-pressed={mine === 'correct'}
        disabled={busy}
        onClick={() => label('correct')}
      >
        ✓ Correct
      </button>
      <button
        className={`button ${mine === 'false_alarm' ? 'primary' : 'subtle'}`}
        aria-pressed={mine === 'false_alarm'}
        disabled={busy}
        onClick={() => label('false_alarm')}
      >
        ✗ False alarm
      </button>
      {msg && <span className="muted">{msg}</span>}
    </div>
  );
}

export function LabelStatsCard() {
  const { call, sandbox } = useLabs();
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await call<{ stats: Stats }>('getLabelStats');
    if (r.status === 'OK' && r.stats) {
      setStats(r.stats);
      setError(null);
    } else setError(errorOf(r));
  }, [call]);

  useEffect(() => {
    void load();
  }, [load, sandbox]);

  return (
    <section className="card" aria-label="Measured precision on your data">
      <div className="row labs-between">
        <h2>Measured on your data</h2>
        <button className="button subtle" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {!stats && !error && <p className="muted">Loading labels…</p>}
      {stats && stats.overall.n === 0 && (
        <p className="muted">
          No labels yet. Open a case and mark each finding correct or a false alarm; precision on your own
          issues appears here.
        </p>
      )}
      {stats && stats.overall.n > 0 && (
        <>
          <p className="muted">
            {stats.labels} label(s) from {stats.labelers} person(s). Precision with a 95% Wilson interval: few
            labels give a wide range.
          </p>
          <div className="labs-scroll">
            <table>
              <thead>
                <tr>
                  <th>Detection type</th>
                  <th>Labeled</th>
                  <th>Correct</th>
                  <th>False alarms</th>
                  <th>Precision (95% CI)</th>
                </tr>
              </thead>
              <tbody>
                {[stats.overall, ...stats.byType].map((r) => (
                  <tr key={r.key}>
                    <td>{r.key === 'all' ? <strong>All types</strong> : r.key.replace(/_/g, ' ')}</td>
                    <td>{r.n}</td>
                    <td>{r.correct}</td>
                    <td>{r.falseAlarms}</td>
                    <td>
                      {r.precision === null || !r.interval
                        ? '—'
                        : `${pct(r.precision)} (${pct(r.interval.lo)}–${pct(r.interval.hi)})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
