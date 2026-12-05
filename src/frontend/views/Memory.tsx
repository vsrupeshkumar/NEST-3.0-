/**
 * Team memory: search what the team already resolved, see what was learned
 * (shared vs. private), which issues drifted since their last analysis, and
 * the measured context savings. Also rendered compact as the Jira dashboard
 * gadget.
 */
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { CountUp } from '../live/Motion';
import { useSandbox } from '../sandbox/SandboxContext';
import { memoryOverview, searchMemory, type MemoryOverviewView, type MemorySearchView } from '../memoryApi';

const OUTCOME: Record<string, string> = {
  fixed_verified: 'fixed · verified',
  fixed_unverified: 'fixed · unverified',
  rejected_by_reviewer: 'rejected by reviewer',
};

export function Memory({ compact = false }: { compact?: boolean }) {
  const { sandbox } = useSandbox();
  const [overview, setOverview] = useState<MemoryOverviewView | null>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<MemorySearchView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    memoryOverview(sandbox)
      .then(setOverview)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'memory unavailable'));
  }, [sandbox]);

  const run = async (q = query) => {
    if (!q.trim()) return;
    setQuery(q);
    setResult(await searchMemory(sandbox, q));
  };

  const s = overview?.stats;
  const saved = s && s.tokensInScope ? 1 - s.tokensSent / s.tokensInScope : 0;

  return (
    <div className={`view memory-view${compact ? ' compact' : ''}`}>
      {!compact && (
        <header className="view-header">
          <span className="view-icon">
            <Icon name="sparkle" size={22} />
          </span>
          <div className="eyebrow">Memory</div>
          <h1>
            Never solve it <em>twice.</em>
          </h1>
          <p className="muted">Approved fixes are remembered. Shared only after a second person signs off.</p>
        </header>
      )}

      {error && <div className="alert error">{error}</div>}

      <section className="memory-stats" aria-label="Memory totals">
        <Tile value={s ? s.analyses : '—'} label="remembered" />
        <Tile value={s ? `${Math.round(saved * 100)}%` : '—'} label="fewer tokens" deep />
        <Tile
          value={s ? `${s.tokensSent.toLocaleString()} / ${s.tokensInScope.toLocaleString()}` : '—'}
          label="sent / in scope"
        />
        <Tile value={overview ? overview.shared : '—'} label="shared" />
        <Tile value={s ? s.analysesWithRecall : '—'} label="reused" />
        <Tile value={s ? s.gapsReported : '—'} label="gaps" />
      </section>

      <section className="card">
        <form
          className="row memory-search"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Solved before? e.g. high-value transfer approval"
            aria-label="Search team memory"
          />
          <button className="button" type="submit">
            Search memory
          </button>
        </form>
        {!result && !compact && (
          <div className="row try-row">
            <span className="muted">try:</span>
            {['high-value transfer approval', 'refund finance approval', 'payments service owner'].map(
              (q) => (
                <button key={q} className="chip-button" onClick={() => void run(q)}>
                  {q}
                </button>
              ),
            )}
          </div>
        )}
        {result && (
          <div className="search-results" role="region" aria-label="Memory results">
            {result.gap && <p className="replay-note warn">{result.gap}</p>}
            <ul className="precedent-list">
              {result.hits.map((h) => (
                <PrecedentRow
                  key={h.precedent.id}
                  p={h.precedent}
                  relevance={h.relevance}
                  terms={h.matchedTerms}
                />
              ))}
            </ul>
          </div>
        )}
      </section>

      {!compact && (
        <div className="memory-columns">
          <section className="card">
            <h2 className="card-title">Learned</h2>
            {overview && overview.precedents.length === 0 ? (
              <p className="muted">Nothing yet. Fix PAY-142, then analyze PAY-143.</p>
            ) : (
              <ul className="precedent-list">
                {overview?.precedents.map((p) => (
                  <PrecedentRow key={p.id} p={p} />
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <h2 className="card-title">Drift watch</h2>
            <p className="muted small">Edited since last analysis. Re-run to weigh it.</p>
            {overview && overview.drift.length === 0 ? (
              <p className="muted">No changes.</p>
            ) : (
              <ul className="drift-list">
                {overview?.drift.map((d) => (
                  <li key={d.issueKey}>
                    <b className="mono">{d.issueKey}</b> {d.event}
                    {d.by ? ` by ${d.by}` : ''} · {new Date(d.changedAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Tile({ value, label, deep = false }: { value: string | number; label: string; deep?: boolean }) {
  return (
    <div className={`mem-tile${deep ? ' deep' : ''}`}>
      <div className="mem-tile-value">
        <CountUp value={value} />
      </div>
      <div className="mem-tile-label">{label}</div>
    </div>
  );
}

function PrecedentRow({
  p,
  relevance,
  terms,
}: {
  p: MemoryOverviewView['precedents'][number];
  relevance?: number;
  terms?: string[];
}) {
  return (
    <li className="precedent">
      <div className="row">
        {relevance !== undefined && <span className="recall-score">{Math.round(relevance * 100)}%</span>}
        <b className="mono">{p.issueKey}</b>
        <span className="mono muted">{p.detectionType.replace(/_/g, ' ')}</span>
        <span className={`scope-chip ${p.scope}`}>{p.scope}</span>
        <span className="muted">{OUTCOME[p.outcome]}</span>
      </div>
      <div className="precedent-claims">
        “{p.claims[0]}” <span className="muted">vs</span> “{p.claims[1]}”
      </div>
      <div className="muted small">
        {p.remedy ? `Fix: ${p.remedy.operation.replace(/_/g, ' ')} · ` : ''}drafted by {p.draftedBy}, decided
        by {p.decidedBy} · recalled {p.recalls}×
        {terms && terms.length ? ` · matched: ${terms.join(', ')}` : ''}
      </div>
    </li>
  );
}
