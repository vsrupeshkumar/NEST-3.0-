import { useCallback, useEffect, useState } from 'react';
import type { ContinuityRadar, HandoverPlan, SubjectRisk } from '../../../core/continuity';
import { ErrorNote, errorOf, useLabs } from './useLabs';
import { CountUp } from '../../live/Motion';
import { Icon } from '../../components/Icon';

const RISK_CLASS: Record<SubjectRisk, string> = {
  orphaned: 'severity-critical',
  critical: 'status-verified-contradiction',
  watch: 'status-potential-contradiction',
  healthy: 'status-consistent',
};

type Radar = ContinuityRadar & { issuesRead: number };

export function Continuity() {
  const { sandbox, call } = useLabs();
  const [radar, setRadar] = useState<Radar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState('');
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState('');
  const [plan, setPlan] = useState<HandoverPlan | null>(null);
  const [filter, setFilter] = useState<'all' | SubjectRisk>('all');

  const load = useCallback(async () => {
    const res = await call<{ radar: Radar }>('getContinuityRadar');
    if (res.status === 'OK' && res.radar) setRadar(res.radar);
    else setError(errorOf(res));
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const scan = async () => {
    setBusy(true);
    setError(null);
    const res = await call<{ radar: Radar; issuesRead: number }>('scanKnowledge', {
      projectKey: project.trim().toUpperCase(),
    });
    setBusy(false);
    if (res.status === 'OK' && res.radar) setRadar(res.radar);
    else setError(errorOf(res));
  };

  const simulate = async (who: string) => {
    setPerson(who);
    if (!who) return setPlan(null);
    const res = await call<{ plan: HandoverPlan }>('simulateHandover', { person: who });
    if (res.status === 'OK' && res.plan) setPlan(res.plan);
    else setError(errorOf(res));
  };

  const subjects = radar ? radar.subjects.filter((s) => filter === 'all' || s.risk === filter) : [];

  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="continuity" size={22} />
        </span>
        <h1>
          Who <em>holds it?</em>
        </h1>
        <p className="muted">Knowledge only one person has. Counted from decisions, not noise.</p>
      </header>
      <div className="alert labs-purpose" role="note">
        {radar?.purpose ??
          'Purpose limit: this shows where knowledge is concentrated so it can be shared. It is not a performance measure.'}
      </div>
      <ErrorNote error={error} />

      {!sandbox && (
        <section className="card">
          <h2>Read a project</h2>
          <div className="row">
            <input
              className="input"
              placeholder="Jira project key, e.g. PAY"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              aria-label="Jira project key"
            />
            <button className="button primary" disabled={busy || !project.trim()} onClick={scan}>
              {busy ? 'Reading…' : 'Read 50 recent issues as me'}
            </button>
          </div>
          <p className="muted">Runs as you. Issues you can't see aren't counted.</p>
        </section>
      )}

      {radar === null ? (
        <p className="muted">Loading radar…</p>
      ) : (
        <>
          <section className="card">
            <h2>Radar</h2>
            <div className="stat-strip">
              <div className="stat">
                <span className="stat-value">
                  <CountUp value={radar.truckFactor} />
                </span>
                <span className="stat-label">
                  truck factor
                  {radar.truckFactorPeople.length ? ` (${radar.truckFactorPeople.join(', ')})` : ''}
                </span>
              </div>
              <div className="stat">
                <span className="stat-value">
                  <CountUp value={radar.summary.subjects} />
                </span>
                <span className="stat-label">subjects from {radar.issuesRead} issue(s)</span>
              </div>
              <div className="stat">
                <span className="stat-value">
                  <CountUp value={radar.summary.singleHolder} />
                </span>
                <span className="stat-label">held by one person</span>
              </div>
              <div className="stat">
                <span className="stat-value">
                  <CountUp value={radar.summary.undocumentedSingleHolder} />
                </span>
                <span className="stat-label">…and not written down</span>
              </div>
              <div className="stat">
                <span className="stat-value">
                  <CountUp value={radar.summary.orphaned} />
                </span>
                <span className="stat-label">orphaned</span>
              </div>
            </div>
            <div className="row labs-filter" role="group" aria-label="Filter by risk">
              {(['all', 'orphaned', 'critical', 'watch', 'healthy'] as const).map((f) => (
                <button
                  key={f}
                  className={`button ${filter === f ? 'primary' : 'subtle'}`}
                  onClick={() => setFilter(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            {subjects.length === 0 ? (
              <p className="muted">
                No subjects
                {filter !== 'all' ? ` at risk “${filter}”` : ' yet'}.
              </p>
            ) : (
              <div className="labs-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>Risk</th>
                      <th>Bus factor</th>
                      <th>Who knows</th>
                      <th>Written down</th>
                      <th>Sources</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subjects.map((s) => (
                      <tr key={s.subject}>
                        <td>{s.subject}</td>
                        <td>
                          <span className={`pill ${RISK_CLASS[s.risk]}`}>{s.risk}</span>
                        </td>
                        <td>{s.busFactor}</td>
                        <td>{s.knowers.map((k) => k.person).join(', ') || '—'}</td>
                        <td>{s.documented ? 'yes' : 'no'}</td>
                        <td className="mono">{s.sources.slice(0, 3).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Handover simulation</h2>
            <div className="row">
              <select
                className="input labs-select"
                value={person}
                onChange={(e) => void simulate(e.target.value)}
                aria-label="Person handing over"
              >
                <option value="">Choose a person…</option>
                {radar.people.map((p) => (
                  <option key={p.person} value={p.person}>
                    {p.person}
                  </option>
                ))}
              </select>
              {plan && (
                <span className="muted">
                  {plan.orphanedCount} subject(s) orphaned · readiness {Math.round(plan.readiness * 100)}%
                </span>
              )}
            </div>
            {plan && plan.affected.length === 0 && (
              <p className="muted">{plan.person} is not the knower of any subject.</p>
            )}
            {plan && plan.affected.length > 0 && (
              <ul className="finding-list">
                {plan.affected.map((a) => (
                  <li key={a.subject} className="labs-handover">
                    <div className="row">
                      <strong>{a.subject}</strong>
                      <span
                        className={`pill ${a.orphaned ? 'status-verified-contradiction' : 'status-consistent'}`}
                      >
                        {a.orphaned ? 'orphaned' : 'covered'}
                      </span>
                      {!a.documented && (
                        <span className="pill status-potential-contradiction">not written down</span>
                      )}
                    </div>
                    <p>{a.action}</p>
                    <span className="mono muted">{a.sources.join(', ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
