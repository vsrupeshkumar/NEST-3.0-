/**
 * Live motion layer: the dot-matrix field, the ticker, the floating field
 * annotations and a small dot loader. All decorative motion is aria-hidden,
 * honors prefers-reduced-motion (one still frame, no marquee, no typing),
 * pauses when off screen, and uses only the existing palette.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  cellAt,
  DEFAULT_FIELD,
  PALETTES,
  type Annotation,
  type FieldParams,
  type FieldVariant,
} from './field';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/** Alpha buckets: cells are batched into one path per (color, bucket). */
const BUCKETS = 8;
/** Frames per second. The field moves slowly; 24 fps is plenty. */
const FPS = 24;
/** A still frame for reduced motion: a time with a balanced landscape. */
const STILL_T = 12;

export function LiveField(props: {
  variant?: FieldVariant;
  /** Cell pitch in CSS pixels. */
  cell?: number;
  seed?: number;
  /** Override noise parameters (seed is taken from `seed`). */
  params?: Partial<FieldParams>;
  className?: string;
  style?: CSSProperties;
  /** Brighten cells near the pointer (listens on the parent element). */
  interactive?: boolean;
  /** Start time offset in seconds, so neighboring fields differ. */
  offset?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const { variant = 'light', cell = 10, seed = DEFAULT_FIELD.seed, interactive = false, offset = 0 } = props;
  const paramsKey = JSON.stringify(props.params ?? {});

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // no canvas support (e.g. some test DOMs): stay blank
    const pal = PALETTES[variant];
    const params: FieldParams = {
      ...DEFAULT_FIELD,
      ...(JSON.parse(paramsKey) as Partial<FieldParams>),
      seed,
    };
    let w = 0;
    let h = 0;
    let cols = 0;
    let rows = 0;
    let raf = 0;
    let visible = true;
    let last = 0;
    const start = performance.now();
    const pointer = { x: -1e4, y: -1e4, energy: 0 };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / cell);
      rows = Math.ceil(h / cell);
    };

    const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const fills: Path2D[] = Array.from({ length: BUCKETS }, () => new Path2D());
      const accents: Path2D[] = Array.from({ length: BUCKETS }, () => new Path2D());
      const edges = new Path2D();
      const sparks = new Path2D();
      const inner = cell - 2;
      const pr = cell * 7; // pointer lens radius
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * cell;
          const y = r * cell;
          let lens = 0;
          if (pointer.energy > 0.01) {
            const dx = x - pointer.x;
            const dy = y - pointer.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < pr * pr) lens = (1 - Math.sqrt(d2) / pr) * pointer.energy;
          }
          const cl = cellAt(c, r, t, params);
          if (cl.kind === 'none') {
            if (lens > 0.35) edges.rect(x + 1.5, y + 1.5, inner - 1, inner - 1);
            continue;
          }
          if (cl.kind === 'spark') {
            const s = Math.max(2, inner * 0.6);
            sparks.rect(x + (cell - s) / 2, y + (cell - s) / 2, s, s);
            continue;
          }
          if (cl.kind === 'edge') {
            edges.rect(x + 1.5, y + 1.5, inner - 1, inner - 1);
            continue;
          }
          const k = Math.min(1, cl.intensity + lens * 0.6);
          const size = Math.max(1.5, inner * (0.42 + 0.58 * k));
          const off = (cell - size) / 2;
          const b = Math.min(BUCKETS - 1, Math.floor(k * BUCKETS));
          (cl.accent ? accents : fills)[b]!.rect(x + off, y + off, size, size);
        }
      }
      for (let b = 0; b < BUCKETS; b++) {
        const a = pal.alpha * (0.3 + 0.7 * ((b + 0.5) / BUCKETS));
        ctx.fillStyle = rgba(pal.cell, a);
        ctx.fill(fills[b]!);
        ctx.fillStyle = rgba(pal.accent, a * (variant === 'light' ? 0.55 : 1));
        ctx.fill(accents[b]!);
      }
      ctx.lineWidth = 1;
      ctx.strokeStyle = rgba(pal.edge, pal.alpha * 0.55);
      ctx.stroke(edges);
      ctx.fillStyle = rgba(pal.spark, 1);
      ctx.fill(sparks);
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || now - last < 1000 / FPS) return;
      last = now;
      pointer.energy *= 0.94;
      draw(offset + (now - start) / 1000);
    };

    resize();
    draw(reduced ? STILL_T + offset : offset);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            resize();
            if (reduced) draw(STILL_T + offset);
          })
        : null;
    ro?.observe(canvas);

    if (reduced) return () => ro?.disconnect();

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([e]) => {
            visible = !!e?.isIntersecting;
          })
        : null;
    io?.observe(canvas);

    const host = interactive ? canvas.parentElement : null;
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.energy = 1;
    };
    host?.addEventListener('pointermove', onMove, { passive: true });

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      host?.removeEventListener('pointermove', onMove);
    };
  }, [variant, cell, seed, paramsKey, interactive, offset, reduced]);

  return (
    <canvas
      ref={ref}
      className={`live-field ${props.className ?? ''}`.trim()}
      style={props.style}
      aria-hidden="true"
      data-variant={variant}
    />
  );
}

/**
 * A marquee of status items. The visible strip scrolls (two copies for a
 * seamless loop, the second hidden from assistive tech); it pauses on hover,
 * on focus and with its own button, and is a still, wrapped row under
 * reduced motion.
 */
export function LiveTicker(props: {
  items: string[];
  label: string;
  className?: string;
  tone?: 'deep' | 'glass';
}) {
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const text = props.items.join(' ---- ');
  // Constant reading speed: duration grows with the text.
  const seconds = Math.max(18, Math.round(text.length / 5));
  const run = (hidden: boolean) => (
    <span className="ticker-run" aria-hidden={hidden || undefined}>
      {props.items.map((it, i) => (
        <span key={i} className="ticker-item">
          {it}
          <i aria-hidden="true"> ---- </i>
        </span>
      ))}
    </span>
  );
  return (
    <div
      className={`live-ticker tone-${props.tone ?? 'deep'}${reduced ? ' still' : ''}${paused ? ' paused' : ''} ${props.className ?? ''}`.trim()}
      role="region"
      aria-label={props.label}
    >
      <div className="ticker-window" tabIndex={reduced ? 0 : undefined}>
        <div className="ticker-track" style={{ animationDuration: `${seconds}s` }}>
          {run(false)}
          {!reduced && run(true)}
        </div>
      </div>
      {!reduced && (
        <button
          type="button"
          className="ticker-toggle"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? `Play ${props.label}` : `Pause ${props.label}`}
        >
          {paused ? '▶' : '❚❚'}
        </button>
      )}
    </div>
  );
}

/** Where the floating labels sit over a field, in percent of the host box. */
const SPOTS: Array<CSSProperties> = [
  { top: '2%', right: '2%' },
  { top: '42%', right: '0%' },
  { top: '56%', left: '-2%' },
  { top: '22%', left: '26%' },
];

/**
 * Floating mono labels over a field. Two show at a time; each types itself on,
 * holds, then hands over to the next. Under reduced motion all show, still.
 */
export function FieldAnnotations(props: { items: Annotation[]; className?: string }) {
  const reduced = useReducedMotion();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => setTick((n) => n + 1), 3200);
    return () => clearInterval(t);
  }, [reduced]);
  const n = props.items.length;
  const shown = reduced ? props.items.map((_, i) => i) : [tick % n, (tick + 1) % n];
  return (
    <div className={`field-notes ${props.className ?? ''}`.trim()} aria-hidden="true">
      {props.items.map((a, i) =>
        shown.includes(i) ? (
          <span
            // Keyed by the tick it appeared at: a label that stays on keeps its
            // node; one that comes back remounts and types itself on again.
            key={`${i}:${reduced ? 0 : i === tick % n ? tick - 1 : tick}`}
            className={`field-note${reduced ? ' still' : ''}`}
            style={{ ...SPOTS[i % SPOTS.length], ['--chars' as string]: a.label.length }}
          >
            <span className="field-note-label">{a.label}</span>
            <b>{a.value}</b>
          </span>
        ) : null,
      )}
    </div>
  );
}

/** A small grid of pulsing squares, for loading states. */
export function DotLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="dot-loader" role="status">
      <span className="dot-loader-grid" aria-hidden="true">
        {Array.from({ length: 15 }, (_, i) => (
          <i key={i} style={{ animationDelay: `${(i % 5) * 0.09 + Math.floor(i / 5) * 0.05}s` }} />
        ))}
      </span>
      <span className="dot-loader-text">{label}</span>
    </div>
  );
}
