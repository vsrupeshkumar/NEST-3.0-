/** Flags that outlived their decision: read from the experiment register. */
import { useEffect, useState } from 'react';
import type { FlagDebtReport } from '../../../core/flagDebt';
import { errorOf, useLabs } from './useLabs';

const SEV: Record<string, string> = {
  HIGH: 'severity-critical',
  MEDIUM: 'status-potential-contradiction',
  LOW: 'status-consistent',
};

/** `version` changes whenever the experiment list changes, so the scan re-runs. */
export function FlagDebtCard({ version }: { version: unknown }) {
  const { call } = useLabs();
  const [debt, setDebt] = useState<FlagDebtReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void call<{ debt: FlagDebtReport }>('getFlagDebt').then((res) => {
      if (!live) return;
      if (res.status === 'OK' && res.debt) setDebt(res.debt);
      else setError(errorOf(res));
    });
    return () => {
      live = false;
    };
  }, [call, version]);

  if (error) return <p className="muted">Flag debt unavailable: {error}</p>;
  if (!debt) return null;
  return (
    <section className="card" aria-label="Feature-flag debt">
      <h2>Feature-flag debt</h2>
      <p className="muted">
        Flags that outlived their decision, abandoned splits, stale approvals, overruns and flag-key
        collisions, across {debt.scanned} experiment(s). {debt.limits}
      </p>
      {debt.items.length === 0 ? (
        <p className="muted">No flag debt: every flag matches its experiment's state.</p>
      ) : (
        <div className="labs-scroll">
          <table>
            <thead>
              <tr>
                <th>Flag</th>
                <th>Debt</th>
                <th>Owed</th>
                <th>Next step</th>
              </tr>
            </thead>
            <tbody>
              {debt.items.map((i) => (
                <tr key={`${i.kind}:${i.experimentId}`}>
                  <td className="mono">
                    {i.flagKey}
                    <br />
                    <span className="muted">{i.experimentId}</span>
                  </td>
                  <td>
                    <span className={`pill ${SEV[i.severity]}`}>{i.kind.replace(/_/g, ' ')}</span>
                    <br />
                    {i.detail}
                  </td>
                  <td>{i.daysOwed > 0 ? `${i.daysOwed} d past grace` : '—'}</td>
                  <td>{i.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
