import type { HealthStatus } from '../types';
import { Icon, type IconName } from '../components/Icon';
import { StatusPill } from '../components/Pills';

/** Short notes for the states a pill alone does not explain. */
const NOTES: Record<string, string> = {
  'not-installed': 'Jira still works alone',
};

export function Integrations({ health }: { health: HealthStatus | null }) {
  const rows: Array<{ name: string; icon: IconName; state?: string }> = health
    ? [
        { name: 'Jira REST API', icon: 'case', state: health.integrations.jira },
        ...(health.integrations.confluence
          ? [{ name: 'Confluence', icon: 'cross-source' as const, state: health.integrations.confluence }]
          : []),
        { name: 'Teamwork Graph', icon: 'cross-issue', state: health.integrations.teamworkGraph },
        { name: 'Rovo agent', icon: 'sparkle', state: health.integrations.rovoAgent },
        { name: 'MCP tools', icon: 'code', state: health.integrations.mcp },
      ]
    : [];
  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="integrations" size={22} />
        </span>
        <h1>Integrations</h1>
        <p className="muted">What's connected, live.</p>
      </header>
      <section className="card">
        {health ? (
          <ul className="health-list integration-list">
            {rows.map((r) => (
              <li key={r.name}>
                <Icon name={r.icon} size={18} className="integration-icon" />
                <span className="integration-name">{r.name}</span>
                {r.state && <StatusPill state={r.state} />}
                {r.state && NOTES[r.state] && <span className="muted">{NOTES[r.state]}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Checking…</p>
        )}
      </section>
    </div>
  );
}
