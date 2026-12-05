/**
 * Proofs: verdict certificates you can check yourself, the cheapest repair
 * of the whole record, and how long decisions survive before they are
 * contradicted. Certificates are re-verified in this browser by the
 * independent checker, not trusted from the server's answer.
 */
import { useCallback, useEffect, useState } from 'react';
import { verifyCertificate, type CertificateVerification } from '../../../core/certificate';
import type { RepairPlan } from '../../../core/repair';
import type { KmCurve, SurvivalReport } from '../../../core/survival';
import { downloadJson } from '../../download';
import { ErrorNote, errorOf, useLabs } from './useLabs';
import { CountUp } from '../../live/Motion';
import { Icon } from '../../components/Icon';

type CertSummary = {
  findingId: string;
  detectionType: string;
  rule: string;
  statements: string[];
  issuedAt: string;
};

type ProofsResult = {
  repair: RepairPlan & { verifiedFindings: number };
  survival: SurvivalReport;
  certificates: CertSummary[];
};

const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');

/** Step-function Kaplan–Meier chart with a shaded confidence band. */
function SurvivalChart({ curves }: { curves: Array<{ label: string; curve: KmCurve; color: string }> }) {
  const W = 560;
  const H = 220;
  const pad = { l: 40, r: 12, t: 10, b: 30 };
  const maxT = Math.max(1, ...curves.flatMap((c) => c.curve.steps.map((s) => s.time)));
  const x = (t: number) => pad.l + (t / maxT) * (W - pad.l - pad.r);
  const y = (s: number) => pad.t + (1 - s) * (H - pad.t - pad.b);
  const path = (curve: KmCurve, key: 'survival' | 'lower' | 'upper') => {
    let d = `M ${x(0)} ${y(1)}`;
    let prev = 1;
    for (const st of curve.steps) {
      d += ` H ${x(st.time)} V ${y(st[key])}`;
      prev = st[key];
    }
    return `${d} H ${x(maxT)} V ${y(prev)}`;
  };
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="proofs-chart"
      role="img"
      aria-label="Kaplan–Meier survival of decisions until first contradiction"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((s) => (
        <g key={s}>
          <line x1={pad.l} x2={W - pad.r} y1={y(s)} y2={y(s)} stroke="var(--hairline)" />
          <text x={pad.l - 6} y={y(s) + 4} textAnchor="end" fontSize="10" fill="var(--ink-soft)">
            {Math.round(s * 100)}%
          </text>
        </g>
      ))}
      <text x={(W + pad.l) / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--ink-soft)">
        days since the decision was stated (max {fmt(maxT, 0)})
      </text>
      {curves.map((c) => (
        <g key={c.label}>
          <path
            d={path(c.curve, 'lower')}
            fill="none"
            stroke={c.color}
            strokeOpacity={0.35}
            strokeDasharray="3 3"
          />
          <path
            d={path(c.curve, 'upper')}
            fill="none"
            stroke={c.color}
            strokeOpacity={0.35}
            strokeDasharray="3 3"
          />
          <path d={path(c.curve, 'survival')} fill="none" stroke={c.color} strokeWidth={2} />
        </g>
      ))}
    </svg>
  );
}

export function Proofs() {
  const { sandbox, call } = useLabs();
  const [data, setData] = useState<ProofsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, CertificateVerification>>({});
  const [pasted, setPasted] = useState('');
  const [pastedResult, setPastedResult] = useState<CertificateVerification | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await call<ProofsResult>('getProofs');
    if (res.status === 'OK' && res.repair && res.survival && res.certificates)
      setData({ repair: res.repair, survival: res.survival, certificates: res.certificates });
    else setError(errorOf(res));
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const fetchCert = async (findingId: string) => {
    const res = await call<{ certificate: unknown }>('getVerdictCertificate', { findingId });
    if (res.status !== 'OK' || !res.certificate) {
      setError(errorOf(res));
      return null;
    }
    return res.certificate;
  };

  const check = async (findingId: string) => {
    const cert = await fetchCert(findingId);
    // Re-derived here, in the browser, from the certificate alone.
    if (cert) {
      const v = await verifyCertificate(JSON.parse(JSON.stringify(cert)));
      setChecks((m) => ({ ...m, [findingId]: v }));
    }
  };

  const exportCert = async (findingId: string) => {
    const cert = await fetchCert(findingId);
    if (cert) downloadJson(`certificate-${findingId}.json`, cert);
  };

  const checkPasted = async () => {
    try {
      setPastedResult(await verifyCertificate(JSON.parse(pasted)));
    } catch {
      setPastedResult({
        valid: false,
        checks: [{ check: 'json', passed: false, detail: 'not valid JSON' }],
        sourcesChecked: 0,
      });
    }
  };

  const r = data?.repair;
  const s = data?.survival;

  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="proofs" size={22} />
        </span>
        <h1>
          Don't trust us. <em>Check.</em>
        </h1>
        <p className="muted">Certificates, cheapest fix, decision lifespan.</p>
      </header>
      {sandbox && (
        <div className="alert labs-purpose" role="note">
          Sandbox: fictional org, real engine, your browser.
        </div>
      )}
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Computing…</p>}

      {r && (
        <section className="card">
          <h2>Cheapest fix</h2>
          <p className="muted">
            Fewest edits that clear every conflict. Cost: comment 1 · issue 2 · page 3 · experiment 5.
          </p>
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-value">
                <CountUp value={r.fix.length} />
              </span>
              <span className="stat-label">to correct</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                <CountUp value={r.verifiedFindings} />
              </span>
              <span className="stat-label">conflicts cleared</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {r.cost} vs {r.naiveCost}
              </span>
              <span className="stat-label">vs one fix each</span>
            </div>
            <div className="stat">
              <span className="stat-value">{r.optimal ? 'proven' : `≥ ${r.lowerBound}`}</span>
              <span className="stat-label">{r.optimal ? 'optimal' : 'lower bound'}</span>
            </div>
          </div>
          {r.fix.length === 0 ? (
            <p className="muted">No verified contradictions are stored: nothing to repair.</p>
          ) : (
            <div className="labs-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Correct this statement</th>
                    <th>Source</th>
                    <th>Cost</th>
                    <th>Resolves</th>
                  </tr>
                </thead>
                <tbody>
                  {r.fix.map((n) => (
                    <tr key={n.id}>
                      <td>“{n.statement}”</td>
                      <td className="mono">
                        {n.sourceObjectId}
                        <br />
                        <span className="muted">{n.weightReason}</span>
                      </td>
                      <td>{n.weight}</td>
                      <td>{n.resolves.length} contradiction(s)</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {s && (
        <section className="card">
          <h2>Decision survival</h2>
          <p className="muted">{s.purpose}</p>
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-value">
                <CountUp value={s.overall.n} />
              </span>
              <span className="stat-label">decisions followed</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                <CountUp value={s.overall.events} />
              </span>
              <span className="stat-label">contradicted so far</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {s.overall.median === null ? 'not reached' : `${s.overall.median} d`}
              </span>
              <span className="stat-label">median survival</span>
            </div>
            <div className="stat">
              <span className="stat-value">p = {fmt(s.logRank.p, 3)}</span>
              <span className="stat-label">documented vs comment</span>
            </div>
          </div>
          {s.overall.n > 0 && (
            <>
              <SurvivalChart
                curves={[
                  { label: 'documented', curve: s.documented, color: 'var(--teal)' },
                  { label: 'comment', curve: s.comment, color: 'var(--sky)' },
                ]}
              />
              <p className="muted proofs-legend">
                <span className="proofs-swatch" style={{ background: 'var(--teal)' }} /> documented (
                {s.documented.n}) <span className="proofs-swatch" style={{ background: 'var(--sky)' }} />{' '}
                comment-only ({s.comment.n}). Dashed: 95% confidence band (Greenwood, log-log).
              </p>
            </>
          )}
          <p className="muted">
            {s.driftStatements > 0 && `${s.driftStatements} drift statement(s) not tracked. `}
            {s.caveat}
          </p>
          {s.bySubject.length > 0 && (
            <div className="labs-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Decisions</th>
                    <th>Contradicted</th>
                    <th>First contradiction</th>
                  </tr>
                </thead>
                <tbody>
                  {s.bySubject.map((b) => (
                    <tr key={b.subject}>
                      <td>{b.subject}</td>
                      <td>{b.n}</td>
                      <td>{b.contradicted}</td>
                      <td>
                        {b.firstContradictionDays === null ? '—' : `after ${b.firstContradictionDays} d`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {data && (
        <section className="card">
          <h2>Certificates</h2>
          <p className="muted">Verify re-checks seal, quotes and rule here. Export to check offline.</p>
          {data.certificates.length === 0 && <p className="muted">None yet.</p>}
          <ul className="proofs-certs">
            {data.certificates.map((c) => {
              const v = checks[c.findingId];
              return (
                <li key={c.findingId} className="proofs-cert">
                  <div className="row">
                    <span className="mono">{c.findingId}</span>
                    <span className="pill">{c.rule.replace(/_/g, ' ')}</span>
                    <button className="button subtle" onClick={() => void check(c.findingId)}>
                      Verify
                    </button>
                    <button className="button subtle" onClick={() => void exportCert(c.findingId)}>
                      Export
                    </button>
                    {v && (
                      <span className={`pill ${v.valid ? 'status-consistent' : 'severity-critical'}`}>
                        {v.valid ? `valid (${v.checks.length} checks)` : 'INVALID'}
                      </span>
                    )}
                  </div>
                  <p>
                    “{c.statements[0]}” <span className="muted">vs</span> “{c.statements[1]}”
                  </p>
                  {v && !v.valid && (
                    <ul>
                      {v.checks
                        .filter((x) => !x.passed)
                        .map((x) => (
                          <li key={x.check}>
                            {x.check}: {x.detail}
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <h3>Check a certificate you were given</h3>
          <textarea
            className="input proofs-paste"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="Paste certificate JSON"
            aria-label="Certificate JSON"
            rows={4}
          />
          <div className="row">
            <button className="button primary" disabled={!pasted.trim()} onClick={() => void checkPasted()}>
              Check certificate
            </button>
            {pastedResult && (
              <span className={`pill ${pastedResult.valid ? 'status-consistent' : 'severity-critical'}`}>
                {pastedResult.valid ? 'valid' : 'INVALID'}
              </span>
            )}
          </div>
          {pastedResult && (
            <ul>
              {pastedResult.checks.map((x) => (
                <li key={x.check}>
                  {x.passed ? '✓' : '✗'} {x.check}: {x.detail}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
