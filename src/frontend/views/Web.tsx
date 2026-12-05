/**
 * People web: who said what, about which subject, in which issue — and the
 * red lines where two people's statements clash. Everything comes from the
 * knowledge graph through `osGraph` (permission-filtered for this reader);
 * the time slider re-asks the graph "what held on this date", so scrubbing
 * or pressing play replays how the web formed and when each clash ignited.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Icon } from '../components/Icon';
import { ContrastLens } from '../components/ContrastLens';
import { CountUp } from '../live/Motion';
import { prefersReducedMotion } from '../live/LiveField';
import { clashLabel } from '../live/contrast';
import {
  buildWeb,
  carryPositions,
  initials,
  neighbourhood,
  personTone,
  settleWeb,
  stepWeb,
  type Web,
  type WebConflict,
  type WebEdge,
  type WebFact,
  type WebNode,
} from '../live/webGraph';
import { ErrorNote, errorOf, useLabs } from './labs/useLabs';

const W = 860;
const H = 600;
/** The fictional corpus the sandbox loop can investigate. */
const SANDBOX_KEYS = ['PAY-142', 'OPS-12', 'REL-88', 'FIN-300'];

type Selection = { kind: 'node' | 'clash'; id: string } | null;

const stance = (v: string) => (v === 'true' ? 'yes' : v === 'false' ? 'no' : v);
const day = (iso: string) => iso.slice(0, 10);

export function WebView({ onOpenOperate }: { onOpenOperate?: () => void }) {
  const { sandbox, call } = useLabs();
  const [facts, setFacts] = useState<WebFact[] | null>(null);
  const [conflicts, setConflicts] = useState<WebConflict[]>([]);
  const [withheld, setWithheld] = useState(0);
  /** Every date a fact currently held began on: the stops of the time slider. */
  const [stops, setStops] = useState<string[]>([]);
  const [stop, setStop] = useState<number | null>(null); // null = now
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [, setFrame] = useState(0);
  const webRef = useRef<Web | null>(null);
  const alphaRef = useRef(0);
  const rafRef = useRef(0);
  const svgRef = useRef<SVGSVGElement>(null);

  const at = stop === null ? null : (stops[stop] ?? null);

  const load = useCallback(
    async (atDay: string | null) => {
      const atIso = atDay ? `${atDay}T23:59:59.999Z` : new Date().toISOString();
      const [f, c] = await Promise.all([
        call<{ facts: WebFact[]; withheld: number }>('osGraph', { op: 'asOf', at: atIso }),
        call<{ conflicts: WebConflict[]; withheld: number }>(
          'osGraph',
          atDay ? { op: 'conflicts', at: atIso } : { op: 'conflicts' },
        ),
      ]);
      const err = errorOf(f) ?? errorOf(c);
      setError(err);
      if (err) return;
      setFacts(f.facts ?? []);
      setConflicts(c.conflicts ?? []);
      setWithheld((f.withheld ?? 0) + (c.withheld ?? 0));
      if (!atDay) setStops([...new Set((f.facts ?? []).map((x) => day(x.validFrom)))].sort());
    },
    [call],
  );

  useEffect(() => {
    void load(at);
  }, [load, at]);

  // Rebuild the web when the facts change; keep surviving nodes where they are.
  const web = useMemo(() => {
    if (!facts) return null;
    const next = carryPositions(buildWeb(facts, conflicts, W, H), webRef.current);
    if (!webRef.current || prefersReducedMotion()) settleWeb(next, W, H);
    webRef.current = next;
    alphaRef.current = prefersReducedMotion() ? 0 : 0.9;
    return next;
  }, [facts, conflicts]);

  // Let the web settle, a frame at a time.
  const kick = useCallback((alpha: number) => {
    if (prefersReducedMotion()) return;
    alphaRef.current = Math.max(alphaRef.current, alpha);
    if (rafRef.current) return;
    const tick = () => {
      const w = webRef.current;
      if (!w || alphaRef.current < 0.02) {
        rafRef.current = 0;
        return;
      }
      const moved = stepWeb(w, W, H, alphaRef.current);
      alphaRef.current *= moved < 0.5 ? 0.9 : 0.985;
      setFrame((n) => n + 1);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);
  useEffect(() => {
    if (web) kick(0.9);
  }, [web, kick]);
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // Play: step through the dates the web changed on, then land on now.
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(
      () => {
        if (stop === null) setStop(0);
        else if (stop < stops.length - 1) setStop(stop + 1);
        else {
          setStop(null);
          setPlaying(false);
        }
      },
      stop === null ? 200 : 1200,
    );
    return () => clearTimeout(t);
  }, [playing, stop, stops.length]);

  // Open on the first clash so its contrast is in view.
  useEffect(() => {
    if (!web || selected) return;
    const clash = web.edges.find((e) => e.kind === 'clash');
    if (clash) setSelected({ kind: 'clash', id: clash.id });
  }, [web, selected]);

  const investigate = async (keys: string[]) => {
    setError(null);
    for (const k of keys) {
      setBusy(k);
      const r = await call('osStart', { text: `investigate ${k}` });
      const err = errorOf(r);
      if (err) {
        setError(err);
        break;
      }
    }
    setBusy(null);
    setStop(null);
    await load(null);
  };

  // Drag a node to pin it; a short press selects it.
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const toSvg = (e: PointerEvent) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const onDown = (e: PointerEvent<SVGGElement>, n: WebNode) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const p = toSvg(e);
    drag.current = { id: n.id, x: p?.x ?? n.x, y: p?.y ?? n.y, moved: false };
  };
  const onMove = (e: PointerEvent<SVGGElement>, n: WebNode) => {
    const d = drag.current;
    if (!d || d.id !== n.id) return;
    const p = toSvg(e);
    if (!p) return;
    if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
    d.moved = true;
    n.x = Math.min(W - 40, Math.max(40, p.x));
    n.y = Math.min(H - 40, Math.max(40, p.y));
    n.fixed = true;
    kick(0.3);
    setFrame((k) => k + 1);
  };
  const onUp = (n: WebNode) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) setSelected({ kind: 'node', id: n.id });
  };

  const focus = hover ?? (selected?.kind === 'node' ? selected.id : null);
  const near = useMemo(() => (web && focus ? neighbourhood(web, focus) : null), [web, focus]);
  const clashEdges = web?.edges.filter((e) => e.kind === 'clash') ?? [];
  const byId = new Map(web?.nodes.map((n) => [n.id, n]) ?? []);
  const count = (k: WebNode['kind']) => web?.nodes.filter((n) => n.kind === k).length ?? 0;
  const mapped = new Set(web?.nodes.filter((n) => n.kind === 'issue').map((n) => n.label));

  return (
    <div className="view web-view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="web" size={22} />
        </span>
        <div className="eyebrow">People web</div>
        <h1>
          Who said what. <em>Where it clashes.</em>
        </h1>
        <p className="muted">Live from the knowledge graph. Drag, hover, scrub time.</p>
      </header>
      <ErrorNote error={error} />

      <section className="card web-controls" aria-label="Map issues">
        <div className="row wrap">
          <span className="muted">Map:</span>
          {sandbox ? (
            <>
              {SANDBOX_KEYS.map((k) => (
                <button
                  key={k}
                  className={`chip-button${mapped.has(k) ? ' active' : ''}`}
                  aria-pressed={mapped.has(k)}
                  disabled={!!busy}
                  onClick={() => void investigate([k])}
                >
                  {busy === k ? '…' : k}
                </button>
              ))}
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() => void investigate(SANDBOX_KEYS.filter((k) => !mapped.has(k)))}
              >
                <Icon name="web" size={16} /> {busy ? `Mapping ${busy}…` : 'Map all'}
              </button>
            </>
          ) : (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (keyInput.trim()) void investigate([keyInput.trim().toUpperCase()]);
              }}
            >
              <input
                className="input"
                aria-label="Issue key to map"
                placeholder="Issue key, e.g. PAY-142"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <button className="button primary" disabled={!!busy || !keyInput.trim()}>
                {busy ? 'Mapping…' : 'Map'}
              </button>
            </form>
          )}
        </div>
        <p className="muted small-print">
          Read steps only. Any write waits for a second person in{' '}
          <button className="link-button" onClick={onOpenOperate}>
            Operate
          </button>
          .
        </p>
      </section>

      <div className="web-stats" aria-label="Web totals">
        <WebStat icon="room" value={count('person')} label="people" />
        <WebStat icon="evidence" value={count('subject')} label="subjects" />
        <WebStat icon="case" value={count('issue')} label="issues" />
        <WebStat icon="contradiction" value={conflicts.length} label="clashes" hot={conflicts.length > 0} />
      </div>

      <div className="web-layout">
        <section className="card web-stage" aria-label="People web">
          <div className="web-time" role="group" aria-label="Time travel">
            <button
              className="button subtle small"
              disabled={stops.length < 2}
              onClick={() => {
                if (playing) setPlaying(false);
                else {
                  setStop(null);
                  setPlaying(true);
                }
              }}
              aria-label={playing ? 'Pause replay' : 'Replay how the web formed'}
            >
              <Icon name={playing ? 'pause' : 'play'} size={14} /> {playing ? 'Pause' : 'Replay'}
            </button>
            <input
              type="range"
              className="web-slider"
              min={0}
              max={stops.length}
              value={stop === null ? stops.length : stop}
              disabled={stops.length === 0}
              aria-label="As of date"
              aria-valuetext={at ?? 'now'}
              onChange={(e) => {
                setPlaying(false);
                const v = Number(e.target.value);
                setStop(v >= stops.length ? null : v);
              }}
            />
            <span className="web-when mono" aria-live="polite">
              {at ? `as of ${at}` : 'now'}
            </span>
          </div>

          {facts === null ? (
            <p className="muted">Loading the graph…</p>
          ) : !web || web.nodes.length === 0 ? (
            <div className="web-empty">
              <Icon name="web" size={42} />
              <p>{at ? `Nothing held yet on ${at}.` : 'The graph is empty. Map an issue above.'}</p>
            </div>
          ) : (
            <svg
              ref={svgRef}
              className="web-canvas"
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label={`People web: ${count('person')} people, ${count('subject')} subjects, ${conflicts.length} clashes`}
            >
              <defs>
                <filter id="web-glow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="4" />
                </filter>
              </defs>
              {web.edges.map((e) => (
                <EdgeView
                  key={e.id}
                  e={e}
                  a={byId.get(e.source)}
                  b={byId.get(e.target)}
                  dim={!!near && !(near.has(e.source) && near.has(e.target))}
                  active={selected?.kind === 'clash' && selected.id === e.id}
                  onSelect={() => setSelected({ kind: 'clash', id: e.id })}
                />
              ))}
              {web.nodes.map((n) => (
                <g
                  key={n.id}
                  className={`web-node ${n.kind}${n.kind === 'person' ? ` tone-${personTone(n.label)}` : ''}${
                    near && !near.has(n.id) ? ' dim' : ''
                  }${selected?.kind === 'node' && selected.id === n.id ? ' selected' : ''}`}
                  transform={`translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`}
                  tabIndex={0}
                  role="button"
                  aria-label={`${n.kind} ${n.label}${n.clashes ? `, ${n.clashes} clashes` : ''}`}
                  onPointerEnter={() => setHover(n.id)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(n.id)}
                  onBlur={() => setHover(null)}
                  onPointerDown={(e) => onDown(e, n)}
                  onPointerMove={(e) => onMove(e, n)}
                  onPointerUp={() => onUp(n)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelected({ kind: 'node', id: n.id });
                    }
                  }}
                >
                  <NodeShape n={n} />
                </g>
              ))}
            </svg>
          )}
          <ul className="web-legend" aria-label="Legend">
            <li>
              <i className="lg person" /> person
            </li>
            <li>
              <i className="lg subject" /> subject
            </li>
            <li>
              <i className="lg issue" /> issue
            </li>
            <li>
              <i className="lg clash" /> clash
            </li>
            {withheld > 0 && <li className="muted">{withheld} withheld (no access)</li>}
          </ul>
        </section>

        <aside className="card web-panel" aria-label="Details">
          <Panel
            web={web}
            facts={facts ?? []}
            conflicts={conflicts}
            selected={selected}
            onSelect={setSelected}
            clashEdges={clashEdges}
          />
        </aside>
      </div>
    </div>
  );
}

function WebStat(props: {
  icon: 'room' | 'evidence' | 'case' | 'contradiction';
  value: number;
  label: string;
  hot?: boolean;
}) {
  return (
    <div className={`mini-stat${props.hot ? ' hot' : ''}`}>
      <Icon name={props.icon} size={16} />
      <b>
        <CountUp value={props.value} />
      </b>
      <span>{props.label}</span>
    </div>
  );
}

function NodeShape({ n }: { n: WebNode }) {
  if (n.kind === 'person') {
    const r = 18 + Math.min(10, n.weight * 2);
    return (
      <>
        <circle className="halo" r={r + 7} />
        <circle className="disc" r={r} />
        <text className="initials" dy="0.35em">
          {initials(n.label)}
        </text>
        <text className="name" y={r + 17}>
          {n.label}
        </text>
        {n.clashes > 0 && (
          <g className="badge" transform={`translate(${r * 0.75} ${-r * 0.75})`}>
            <circle r={9} />
            <text dy="0.35em">{n.clashes}</text>
          </g>
        )}
      </>
    );
  }
  const w = Math.max(56, n.label.length * (n.kind === 'issue' ? 8.2 : 7.4) + 26);
  const h = n.kind === 'issue' ? 24 : 30;
  return (
    <>
      <rect className="pill-bg" x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} />
      <text className="label" dy="0.35em">
        {n.label}
      </text>
    </>
  );
}

function EdgeView(props: {
  e: WebEdge;
  a: WebNode | undefined;
  b: WebNode | undefined;
  dim: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const { e, a, b } = props;
  if (!a || !b) return null;
  const cls = `web-edge ${e.kind}${props.dim ? ' dim' : ''}${props.active ? ' active' : ''}`;
  if (e.kind !== 'clash') {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    return (
      <g className={cls}>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        {e.kind === 'said' && (
          <text className={`stance s-${stance(e.label)}`} x={mx} y={my} dy="-0.4em">
            {stance(e.label)}
          </text>
        )}
      </g>
    );
  }
  // Clashes bow outward so they never hide under a "said" line.
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bow = Math.min(90, len * 0.28);
  const cx = mx - (dy / len) * bow;
  const cy = my + (dx / len) * bow;
  const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  return (
    <g
      className={cls}
      onClick={props.onSelect}
      role="button"
      tabIndex={0}
      aria-label={`Clash between ${a.label} and ${b.label}`}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          props.onSelect();
        }
      }}
    >
      <path className="glow" d={d} filter="url(#web-glow)" />
      <path className="hit" d={d} />
      <path className="wire" d={d} />
      <text className="clash-count" x={(mx + cx) / 2} y={(my + cy) / 2} dy="0.35em">
        ⚡{e.conflicts.length}
      </text>
    </g>
  );
}

function Panel(props: {
  web: Web | null;
  facts: WebFact[];
  conflicts: WebConflict[];
  selected: Selection;
  onSelect: (s: Selection) => void;
  clashEdges: WebEdge[];
}) {
  const { web, facts, conflicts, selected } = props;
  if (!web || web.nodes.length === 0) return <p className="muted">Map an issue to see who said what.</p>;

  const clashList = (
    <>
      <h2>Clashes</h2>
      {conflicts.length === 0 ? (
        <p className="muted">No clashes held at this time.</p>
      ) : (
        <ul className="web-clash-list">
          {props.clashEdges.map((e) => {
            const c = conflicts[e.conflicts[0]!]!;
            return (
              <li key={e.id}>
                <button
                  className={`web-clash-item${selected?.id === e.id ? ' active' : ''}`}
                  onClick={() => props.onSelect({ kind: 'clash', id: e.id })}
                >
                  <Icon name="contradiction" size={15} />
                  <b>{c.a.statedBy ?? '?'}</b> ⟷ <b>{c.b.statedBy ?? '?'}</b>
                  <span className="muted">
                    {' '}
                    · {c.a.subject} · {clashLabel(c.rule, c.a.object, c.b.object)}
                  </span>
                  {e.conflicts.length > 1 && <span className="pill">×{e.conflicts.length}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );

  if (selected?.kind === 'clash') {
    const e = web.edges.find((x) => x.id === selected.id);
    if (e) {
      return (
        <>
          <div className="eyebrow">Contrast lens</div>
          {e.conflicts.map((k) => {
            const c = conflicts[k];
            if (!c) return null;
            const [first, later] = c.a.validFrom <= c.b.validFrom ? [c.a, c.b] : [c.b, c.a];
            return (
              <div key={k} className="web-lens">
                <h3>{c.a.subject}</h3>
                <ContrastLens
                  left={{
                    text: first.provenance.statement,
                    who: first.statedBy,
                    at: first.validFrom,
                    source: first.provenance.sourceObjectId,
                  }}
                  right={{
                    text: later.provenance.statement,
                    who: later.statedBy,
                    at: later.validFrom,
                    source: later.provenance.sourceObjectId,
                  }}
                  verdict={clashLabel(c.rule, first.object, later.object)}
                />
              </div>
            );
          })}
          {clashList}
        </>
      );
    }
  }

  if (selected?.kind === 'node') {
    const n = web.nodes.find((x) => x.id === selected.id);
    if (n) {
      const mine =
        n.kind === 'person'
          ? facts.filter((f) => (f.statedBy ?? 'unknown author') === n.label)
          : n.kind === 'subject'
            ? facts.filter((f) => f.subject === n.label)
            : facts.filter((f) => f.issueKey === n.label);
      const sorted = [...mine].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
      return (
        <>
          <div className="web-panel-head">
            {n.kind === 'person' ? (
              <span className={`web-avatar tone-${personTone(n.label)}`}>{initials(n.label)}</span>
            ) : (
              <span className="web-avatar plain">
                <Icon name={n.kind === 'subject' ? 'evidence' : 'case'} size={18} />
              </span>
            )}
            <div>
              <div className="eyebrow">{n.kind}</div>
              <h2 className="web-panel-title">{n.label}</h2>
              <p className="muted">
                {mine.length} statement{mine.length === 1 ? '' : 's'} · {n.clashes} clash
                {n.clashes === 1 ? '' : 'es'}
              </p>
            </div>
          </div>
          <ol className="web-timeline">
            {sorted.map((f) => (
              <li key={f.id}>
                <span className="mono muted">{day(f.validFrom)}</span>
                <span>
                  <b>{n.kind === 'person' ? f.subject : (f.statedBy ?? '?')}</b>{' '}
                  <span className={`stance-chip s-${stance(f.object)}`}>{stance(f.object)}</span>
                </span>
                <q className="quote">{f.provenance.statement}</q>
                <span className="source-chip mono">{f.provenance.sourceObjectId}</span>
              </li>
            ))}
          </ol>
          {clashList}
        </>
      );
    }
  }
  return clashList;
}
