/**
 * Team memory: search what the team already resolved, see what was learned
 * (shared vs. private), which issues drifted since their last analysis, and
 * the measured context savings. Also rendered compact as the Jira dashboard
 * gadget.
 */
import { useEffect, useState } from 'react';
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
          <div className="eyebrow">Memory</div>
          <h1>
            Never solve it <em>twice.</em>
          </h1>
          <p className="muted">
            Every fix a person approves, and every verdict a reviewer rejects, is learned. The next analysis —
            by anyone on the team or by the Rovo agent — recalls it. Memory is shared only after a second
            person decided and the fix was read back from Jira.
          </p>
        </header>
      )}

      {error && <div className="alert error">{error}</div>}

      <section className="memory-stats" aria-label="Memory totals">
        <Tile value={s ? s.analyses : '—'} label="analyses remembered" />
        <Tile value={s ? `${Math.round(saved * 100)}%` : '—'} label="fewer context tokens" deep />
        <Tile
          value={s ? `${s.tokensSent.toLocaleString()} / ${s.tokensInScope.toLocaleString()}` : '—'}
          label="tokens sent / in scope"
        />
        <Tile value={overview ? overview.shared : '—'} label="shared precedents" />
        <Tile value={s ? s.analysesWithRecall : '—'} label="analyses that reused memory" />
        <Tile value={s ? s.gapsReported : '—'} label="gaps reported" />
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
            placeholder="Has the team resolved this before? e.g. do high-value transfers need approval?"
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
            <h2 className="card-title">What the team learned</h2>
            {overview && overview.precedents.length === 0 ? (
              <p className="muted">
                Nothing yet. Analyze PAY-142, draft a fix, approve and execute it in Review, then analyze
                PAY-143: the fix is recalled.
              </p>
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
            <p className="muted small">
              A Jira comment or edit after an analysis marks the issue here (Forge product-event trigger).
              Re-run it to weigh the new context.
            </p>
            {overview && overview.drift.length === 0 ? (
              <p className="muted">No issue changed since its last analysis.</p>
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
      <div className="mem-tile-value">{value}</div>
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
