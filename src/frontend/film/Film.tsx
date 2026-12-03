/**
 * "The film" — a self-playing product demo told in kinetic scenes.
 *
 * Everything is drawn with HTML/CSS/SVG (no video file, no external assets),
 * so it runs inside the Forge iframe as well as the standalone preview. One
 * requestAnimationFrame clock drives auto-advance AND the progress bar, and
 * pausing also pauses every CSS animation, so the three never drift apart.
 *
 * Content mirrors the real product: the PAY-142 demo issue, its two evidence
 * records, the proposal → human approval → read-back verification loop and
 * the digest-chained audit ledger.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BrandMark } from '../components/Masthead';
import './film.css';

type Theme = 'verdigris' | 'docket';

interface Scene {
  id: string;
  theme: Theme;
  /** Milliseconds on screen. */
  duration: number;
  /** Screen-reader caption for the scene. */
  caption: string;
  render: () => ReactNode;
}

const d = (ms: number): CSSProperties => ({ ['--d' as string]: `${ms}ms` });

// ---------------------------------------------------------------------------
// Illustrations (pure SVG)
// ---------------------------------------------------------------------------

function starburst(points = 14, outer = 24, inner = 21.2): string {
  const parts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI * i) / points - Math.PI / 2;
    parts.push(`${(25 + r * Math.cos(a)).toFixed(2)},${(25 + r * Math.sin(a)).toFixed(2)}`);
  }
  return parts.join(' ');
}
const SEAL_POINTS = starburst();

function Seal({ tone, children }: { tone: 'green' | 'red' | 'gold'; children: ReactNode }) {
  return (
    <svg className={`seal seal-${tone}`} viewBox="0 0 50 50" aria-hidden="true">
      <polygon points={SEAL_POINTS} />
      {children}
    </svg>
  );
}
const Check = () => <path d="M16 25.5l6 6 12-13" className="seal-glyph" />;
const Bang = () => (
  <>
    <path d="M25 15v13" className="seal-glyph" />
    <circle cx="25" cy="34.5" r="2.2" fill="#fff" />
  </>
);

/** A gold "coin" carrying the scale — the film's recurring object. */
function ScaleCoin() {
  return (
    <svg className="coin" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <radialGradient id="coin-g" cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#fff3b8" />
          <stop offset="0.45" stopColor="#f6c53a" />
          <stop offset="1" stopColor="#c98a06" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="29" fill="url(#coin-g)" />
      <circle cx="32" cy="32" r="23.5" fill="none" stroke="#fff6cf" strokeOpacity="0.7" strokeWidth="1.5" />
      <g fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M32 18v26M24 44h16M20 24h24M20 24l-4.5 10h9zM44 24l-4.5 10h9z" />
      </g>
    </svg>
  );
}

/** The balance that tilts while a conflict exists and levels once it is fixed. */
function Balance() {
  return (
    <svg className="balance" viewBox="0 0 260 150" aria-hidden="true">
      <g className="balance-beam">
        <line x1="40" y1="40" x2="220" y2="40" />
        <circle cx="130" cy="40" r="6" />
        <g className="pan pan-l">
          <path d="M40 40 L18 92 M40 40 L62 92" />
          <path d="M8 92 H72 Q70 112 40 112 Q10 112 8 92Z" className="pan-dish" />
          <text x="40" y="128">
            policy
          </text>
        </g>
        <g className="pan pan-r">
          <path d="M220 40 L198 92 M220 40 L242 92" />
          <path d="M188 92 H252 Q250 112 220 112 Q190 112 188 92Z" className="pan-dish" />
          <text x="220" y="128">
            practice
          </text>
        </g>
      </g>
      <line x1="130" y1="40" x2="130" y2="132" />
      <rect x="100" y="132" width="60" height="10" rx="5" className="pan-dish" />
    </svg>
  );
}

function ChainIcon() {
  return (
    <svg className="glyph-tile" viewBox="0 0 64 64" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="16" className="tile" />
      <g fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round">
        <path d="M27 37l10-10" />
        <path d="M24 30l-4 4a7 7 0 0 0 10 10l4-4" />
        <path d="M40 34l4-4a7 7 0 0 0-10-10l-4 4" />
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Product mock (a Jira issue panel running ContextCourt)
// ---------------------------------------------------------------------------

function Device({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`device ${className}`}>
      <div className="device-bar">
        <i />
        <i />
        <i />
        <span>jira · PAY-142 · ContextCourt</span>
      </div>
      <div className="device-body">{children}</div>
    </div>
  );
}

function FloatCard(props: {
  label: string;
  status: string;
  value: string;
  foot: string;
  bar?: number;
  style?: CSSProperties;
}) {
  return (
    <div className="float-card" style={props.style}>
      <div className="float-head">
        <span>{props.label}</span>
        <b>{props.status}</b>
      </div>
      <div className="float-value">{props.value}</div>
      {props.bar !== undefined && (
        <div className="float-bar">
          <i style={{ width: `${props.bar}%` }} />
        </div>
      )}
      <div className="float-foot">{props.foot}</div>
    </div>
  );
}

function Chips() {
  const chips = ['ev_PAY-142', 'ev_PAY-142-c0', 'sha256:4f1c…', 'policy · v3', 'comment · Dana'];
  return (
    <div className="chips" aria-hidden="true">
      {chips.map((c, i) => (
        <span key={c} className={`chip chip-${i}`} style={d(300 + i * 160)}>
          {c}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

const SCENES: Scene[] = [
  {
    id: 'hook',
    theme: 'verdigris',
    duration: 4200,
    caption: 'Your team already decided.',
    render: () => (
      <div className="kinetic">
        <span className="w" style={d(0)}>
          Your
        </span>
        <span className="coin-slot" style={d(500)}>
          <ScaleCoin />
        </span>
        <span className="w" style={d(1000)}>
          team decided.
        </span>
      </div>
    ),
  },
  {
    id: 'drift',
    theme: 'verdigris',
    duration: 5600,
    caption: 'Then reality drifted: the policy requires approval, a comment says it does not.',
    render: () => (
      <>
        <h2 className="headline top-left w" style={d(0)}>
          Then reality drifted.
        </h2>
        <Device className="rise-in tilt-l">
          <div className="issue-title">High-value transfer to vendor</div>
          <div className="issue-meta">PAY-142 · In progress</div>
          <div className="issue-label">Description</div>
          <p className="issue-text">
            <mark className="hl" style={d(1500)}>
              High-value transfers require approval
            </mark>{' '}
            from the controller.
          </p>
          <div className="issue-label">Comment · Dana Dev</div>
          <p className="issue-text">
            Clarification: this high-value transfer{' '}
            <mark className="hl hl-red" style={d(2300)}>
              does not require additional approval.
            </mark>
          </p>
        </Device>
        <FloatCard
          label="Evidence"
          status="Live"
          value="2"
          foot="sources · description + comment"
          style={{ ...d(2900), right: '10%', top: '20%' }}
        />
      </>
    ),
  },
  {
    id: 'verdict',
    theme: 'verdigris',
    duration: 5000,
    caption: 'It cites. Both sides. A verified contradiction with evidence on each side.',
    render: () => (
      <>
        <div className="split">
          <span className="w" style={d(200)}>
            It cites.
          </span>
          <Device className="rise-in compact">
            <div className="verdict">
              <div className="pop" style={d(500)}>
                <Seal tone="red">
                  <Bang />
                </Seal>
              </div>
              <div className="verdict-kicker">Verified contradiction</div>
              <div className="verdict-title">direct semantic contradiction</div>
              <dl className="kv">
                <dt>Policy</dt>
                <dd>ev_PAY-142</dd>
                <dt>Comment</dt>
                <dd>ev_PAY-142-c0</dd>
                <dt>Severity</dt>
                <dd className="sev">High</dd>
              </dl>
            </div>
          </Device>
          <span className="w right" style={d(900)}>
            Both sides.
          </span>
        </div>
        <Chips />
      </>
    ),
  },
  {
    id: 'propose',
    theme: 'docket',
    duration: 5600,
    caption: 'It proposes one safe fix, scored low risk, and waits for a human.',
    render: () => (
      <>
        <h2 className="headline top-left w" style={d(0)}>
          Propose one
          <br />
          safe fix.
        </h2>
        <div className="balance-slot fade-in" style={d(400)}>
          <Balance />
        </div>
        <FloatCard
          label="Risk"
          status="Low"
          value="18%"
          bar={18}
          foot="1 target · 1 operation · digest-bound"
          style={{ ...d(1300), left: '37%', top: '44%' }}
        />
        <Device className="rise-in right-side">
          <div className="issue-label">Proposal · awaiting review</div>
          <div className="issue-title">Add decision reference</div>
          <dl className="kv">
            <dt>Target</dt>
            <dd>PAY-142</dd>
            <dt>Payload</dt>
            <dd>sha256:4f1c…9a</dd>
            <dt>Agent may</dt>
            <dd>draft only</dd>
          </dl>
          <div className="approve-row">
            <span className="btn-ghost">Reject</span>
            <span className="btn-approve" style={d(2600)}>
              Approve
            </span>
          </div>
        </Device>
      </>
    ),
  },
  {
    id: 'approved',
    theme: 'docket',
    duration: 5000,
    caption: 'Approved by a human, executed exactly, verified by read-back. No agent acts alone.',
    render: () => (
      <div className="split split-left">
        <Device className="rise-in compact">
          <div className="verdict">
            <div className="pop" style={d(400)}>
              <Seal tone="green">
                <Check />
              </Seal>
            </div>
            <div className="verdict-kicker">Executed after approval</div>
            <div className="verdict-title count">+1 comment on PAY-142</div>
            <dl className="kv">
              <dt>Approved by</dt>
              <dd>a human reviewer</dd>
              <dt>Read-back</dt>
              <dd className="ok">Verified</dd>
            </dl>
          </div>
        </Device>
        <span className="w right" style={d(800)}>
          No agent
          <br />
          acts alone.
        </span>
      </div>
    ),
  },
  {
    id: 'verify',
    theme: 'docket',
    duration: 2500,
    caption: 'Verify it.',
    render: () => (
      <div className="kinetic">
        <span className="w" style={d(0)}>
          Verify it.
        </span>
        <span className="pop inline-glyph" style={d(350)}>
          <Seal tone="green">
            <Check />
          </Seal>
        </span>
      </div>
    ),
  },
  {
    id: 'chain',
    theme: 'docket',
    duration: 2700,
    caption: 'Chain every step in a tamper-evident audit ledger.',
    render: () => (
      <div className="kinetic">
        <span className="w" style={d(0)}>
          Chain every step.
        </span>
        <span className="pop inline-glyph" style={d(350)}>
          <ChainIcon />
        </span>
      </div>
    ),
  },
  {
    id: 'outro',
    theme: 'docket',
    duration: 5200,
    caption: 'ContextCourt. Evidence-driven decision intelligence for Jira.',
    render: () => (
      <div className="outro">
        <div className="pop" style={d(0)}>
          <BrandMark className="outro-mark" />
        </div>
        <div className="outro-line w" style={d(700)}>
          Evidence-driven decision intelligence for Jira.
        </div>
        <div className="outro-sub w" style={d(1100)}>
          contextcourt · no evidence, no verdict
        </div>
      </div>
    ),
  },
];

export const FILM_DURATION_MS = SCENES.reduce((n, s) => n + s.duration, 0);

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

export function Film({ onClose, onOpenApp }: { onClose: () => void; onOpenApp: () => void }) {
  const [index, setIndex] = useState(0);
  const [loop, setLoop] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [progress, setProgress] = useState(0);
  const elapsed = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);
  const scene = SCENES[index]!;

  const go = useCallback((next: number) => {
    elapsed.current = 0;
    setProgress(0);
    if (next >= SCENES.length) {
      setLoop((l) => l + 1);
      setIndex(0);
    } else {
      setIndex((next + SCENES.length) % SCENES.length);
    }
  }, []);

  // One clock for auto-advance and the progress bar.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      elapsed.current += now - last;
      last = now;
      if (elapsed.current >= scene.duration) {
        go(index + 1);
        return;
      }
      setProgress(elapsed.current / scene.duration);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, index, loop, scene.duration, go]);

  // Keyboard + focus management.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [index, go, onClose]);

  return (
    <div
      ref={dialog}
      className={`film${playing ? '' : ' paused'}`}
      role="dialog"
      aria-modal="true"
      aria-label="ContextCourt — the film"
      tabIndex={-1}
    >
      <div className={`film-bg bg-verdigris${scene.theme === 'verdigris' ? ' on' : ''}`} />
      <div className={`film-bg bg-docket${scene.theme === 'docket' ? ' on' : ''}`} />
      <div className="film-grain" />

      <div className="film-progress" aria-hidden="true">
        {SCENES.map((s, i) => (
          <button key={s.id} className="seg" tabIndex={-1} onClick={() => go(i)} title={s.caption}>
            <i style={{ width: `${i < index ? 100 : i === index ? progress * 100 : 0}%` }} />
          </button>
        ))}
      </div>

      <button className="film-close" onClick={onClose} aria-label="Close film">
        ✕
      </button>

      <div className="scene" key={`${scene.id}-${loop}`}>
        {scene.render()}
      </div>

      <p className="sr-only" aria-live="polite">
        {scene.caption}
      </p>

      <button className="film-next" onClick={() => go(index + 1)} aria-label="Next scene">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h13M13 6l6 6-6 6" />
        </svg>
      </button>

      <div className="film-controls">
        <button className="film-pill" onClick={() => setPlaying((p) => !p)} aria-pressed={!playing}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className="film-count">
          {String(index + 1).padStart(2, '0')} / {String(SCENES.length).padStart(2, '0')}
        </span>
      </div>

      {scene.id === 'outro' && (
        <button className="film-cta" onClick={onOpenApp}>
          Open the courtroom →
        </button>
      )}
    </div>
  );
}
