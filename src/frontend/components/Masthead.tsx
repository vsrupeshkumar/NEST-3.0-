import { useEffect, useState } from 'react';
import { Icon, VIEW_ICON } from './Icon';

export interface NavItem {
  id: string;
  label: string;
}

/** ContextCourt mark: a balance inside a docket seal. Pure SVG, no assets. */
export function BrandMark({ className = 'brand-mark', title }: { className?: string; title?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 32"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="4"
        fill="var(--accent)"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M16 7v17M10 24h12M8 11h16M8 11l-3 7h6zM24 11l-3 7h6z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="7" r="1.6" fill="currentColor" />
    </svg>
  );
}

function useClock(): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function Masthead(props: {
  items: NavItem[];
  active: string;
  onSelect: (id: string) => void;
  badge?: { id: string; count: number };
  mode: 'live' | 'sandbox' | 'offline';
  version: string;
  /** Shown only inside Forge, where switching to the sandbox is meaningful. */
  onToggleSandbox?: () => void;
  sandbox: boolean;
  /** The signed-in sandbox seat (standalone only; in Jira, Atlassian signs the user in). */
  seat?: { name: string; onSwitch: () => void; onSignOut: () => void };
}) {
  const clock = useClock();
  const modeLabel = props.mode === 'live' ? 'live' : props.mode === 'sandbox' ? 'sandbox' : 'offline';
  return (
    <div className="masthead-wrap">
      <header className="masthead">
        <button
          className="brand"
          onClick={() => props.onSelect(props.items[0]!.id)}
          aria-label="ContextCourt home"
        >
          <BrandMark />
          <span className="brand-name">ContextCourt</span>
          <span className="brand-tag">decision intelligence · Jira</span>
        </button>

        <nav aria-label="ContextCourt sections">
          <ul className="tabs">
            {props.items.map((item) => (
              <li key={item.id}>
                <button
                  className={`tab${props.active === item.id ? ' active' : ''}`}
                  onClick={() => props.onSelect(item.id)}
                  aria-current={props.active === item.id ? 'page' : undefined}
                >
                  {VIEW_ICON[item.id] && <Icon name={VIEW_ICON[item.id]!} size={16} className="tab-icon" />}
                  {item.label}
                  {props.badge?.id === item.id && props.badge.count > 0 && (
                    <span className="badge" aria-label={`${props.badge.count} awaiting review`}>
                      {props.badge.count}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="status-cluster">
          <span
            className={`live-dot ${props.mode === 'live' ? '' : props.mode === 'sandbox' ? 'sandbox' : 'off'}`}
          >
            {modeLabel}
          </span>
          <span>{props.version}</span>
          <button
            className="palette-button"
            onClick={() => window.dispatchEvent(new Event('cc:command-palette'))}
            aria-label="Open command palette"
            title="Command palette (Ctrl/⌘ K)"
          >
            <Icon name="command" size={13} /> K
          </button>
          <span className="clock" aria-hidden="true">
            {clock}
          </span>
          {props.seat && (
            <span className="seat-chip">
              <button
                className="seat-switch"
                onClick={props.seat.onSwitch}
                aria-label={`Signed in as ${props.seat.name}. Switch seat`}
                title="Switch seat"
              >
                <b aria-hidden="true">{props.seat.name.slice(0, 1)}</b>
                {props.seat.name}
              </button>
              <button
                className="seat-out"
                onClick={props.seat.onSignOut}
                aria-label="Sign out"
                title="Sign out"
              >
                <Icon name="signout" size={14} />
              </button>
            </span>
          )}
          {props.onToggleSandbox && (
            <button className="mode-toggle" onClick={props.onToggleSandbox} aria-pressed={props.sandbox}>
              {props.sandbox ? 'exit sandbox' : 'sandbox'}
            </button>
          )}
        </div>
      </header>
    </div>
  );
}
