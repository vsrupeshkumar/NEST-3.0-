/**
 * What ContextCourt is connected to, stated honestly. The court engine runs
 * in this tab; the Meko datapack, context_search, memory and traces are shown
 * from the recorded court runs, with the numbers those runs wrote.
 */
import { Icon, type IconName } from '../components/Icon';
import { StatusPill } from '../components/Pills';
import { localHealth } from '../localHealth';
import { compact, RUNS } from '../meko/runs';

export function Integrations() {
  const health = localHealth();
  const runs = RUNS.map((r) => r.data);
  const sum = (f: (r: (typeof runs)[number]) => number) => runs.reduce((n, r) => n + f(r), 0);
  const onRecord = sum((r) => r.run.decisionsOnRecord);
  const plans = sum((r) => r.totals.decisions);
  const searched = sum(
    (r) => r.run.decisions.filter((d) => d.steps.some((s) => /context_search/.test(s.action))).length,
  );
  const remembered = sum((r) => r.totals.rulingsRemembered);
  const promoted = sum((r) => r.totals.promoted);
  const replays = sum((r) => r.replays.filter((x) => x.matches).length);
  const replaysAll = sum((r) => r.replays.length);
  const saved = sum((r) => r.totals.mekoTokensSaved);

  const rows: Array<{ name: string; icon: IconName; state: string; note: string }> = [
    {
      name: 'Local engine',
      icon: 'courtroom',
      state: health.integrations.engine,
      note: 'The court runs in this tab: detectors, verifier, proposals, audit chain.',
    },
    {
      name: 'Meko datapack',
      icon: 'meko',
      state: health.integrations.datapack,
      note: `${RUNS.map((r) => r.data.run.datapackName).join(' · ')}: ${onRecord} decision records under a manifest hash.`,
    },
    {
      name: 'context_search',
      icon: 'evidence',
      state: health.integrations.contextSearch,
      note: `${searched} of ${plans} plans retrieved their decisions by search; ${compact(saved)} tokens saved.`,
    },
    {
      name: 'Memory',
      icon: 'cases',
      state: health.integrations.memory,
      note: `${remembered} rulings remembered (memory_add), ${promoted} promoted to the datapack's shared knowledge.`,
    },
    {
      name: 'Traces and replay',
      icon: 'replay',
      state: health.integrations.traces,
      note: `${replays} of ${replaysAll} rulings replayed from their trace to the same verdict and receipt.`,
    },
    {
      name: 'MCP tool',
      icon: 'code',
      state: health.integrations.mcp,
      note: 'contextcourt-check-plan: a coding agent checks its plan before it writes code.',
    },
  ];
  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="integrations" size={22} />
        </span>
        <h1>Integrations</h1>
        <p className="muted">What the court reads and writes, and how we know.</p>
      </header>
      <section className="card">
        <ul className="health-list integration-list">
          {rows.map((r) => (
            <li key={r.name}>
              <Icon name={r.icon} size={18} className="integration-icon" />
              <span className="integration-name">{r.name}</span>
              <StatusPill state={r.state} />
              <span className="muted">{r.note}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
