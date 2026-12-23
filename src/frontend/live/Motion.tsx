/**
 * Small motion helpers that make the content move with the data:
 * numbers count up, a headline word rotates, the loop has a moving "now"
 * step, every view's blocks rise into place as they scroll in, and cards
 * tilt toward the pointer. All of it honors prefers-reduced-motion
 * (final values, no rotation, no tilt).
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { prefersReducedMotion } from './LiveField';

/** Counts a number up from 0 (or its last value) when it changes. Non-numbers pass through. */
export function CountUp({ value, ms = 900 }: { value: number | string; ms?: number }) {
  const target = typeof value === 'number' ? value : Number(value);
  const numeric = value !== '' && value !== '…' && Number.isFinite(target);
  const decimals = typeof value === 'string' && numeric ? (value.split('.')[1]?.length ?? 0) : 0;
  const [shown, setShown] = useState(numeric && !prefersReducedMotion() ? 0 : target);
  const from = useRef(0);
  useEffect(() => {
    if (!numeric) return;
    if (prefersReducedMotion()) {
      setShown(target);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(a + (target - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, numeric, ms]);
  if (!numeric) return <>{value}</>;
  return <>{decimals ? shown.toFixed(decimals) : Math.round(shown)}</>;
}

/** Cycles through words; the first one is the accessible text. */
export function RotatingWord({ words, ms = 2600 }: { words: string[]; ms?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion() || words.length < 2) return;
    const t = setInterval(() => setI((n) => (n + 1) % words.length), ms);
    return () => clearInterval(t);
  }, [words.length, ms]);
  return (
    <span className="rotating-word">
      <span className="sr-only">{words[0]}</span>
      <span key={i} className="rotating-word-in" aria-hidden="true">
        {words[i]}
      </span>
    </span>
  );
}

/** Index of the "now" step that walks through a list of n steps. */
export function useTravel(n: number, ms = 1500): number {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion() || n < 2) return;
    const t = setInterval(() => setI((k) => (k + 1) % n), ms);
    return () => clearInterval(t);
  }, [n, ms]);
  return i;
}

/** The blocks that rise into place in every view. */
const RISE =
  '.view-header > *, .card, .stat, .metric, .detector, .loop li, .review-item, .finding, .tile, .mem-tile';

/**
 * App-wide entrance: as blocks of the active view scroll into view they rise
 * in, staggered by their order in the row. Re-scans when the view or its
 * content changes, so lists that load later animate too.
 */
export function useAutoRise(root: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const host = root.current;
    if (!host || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
          el.style.setProperty('--rise-delay', `${Math.min(8, siblings.indexOf(el)) * 55}ms`);
          el.classList.add('risen');
          io.unobserve(el);
        }
      },
      { rootMargin: '0px 0px -4% 0px', threshold: 0.05 },
    );
    // Per run, not on the element: after a view change the old observer is gone.
    const seen = new WeakSet<Element>();
    const scan = () => {
      for (const el of host.querySelectorAll<HTMLElement>(RISE)) {
        if (seen.has(el) || el.classList.contains('risen')) continue;
        seen.add(el);
        // Home's own scroll reveal already animates these.
        if (el.closest('.reveal')) continue;
        el.classList.add('rise');
        io.observe(el);
      }
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(host, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [root, key]);
}

/** Cards tilt a little toward the pointer and catch a glare (desktop pointers only). */
export function usePointerTilt() {
  useEffect(() => {
    if (prefersReducedMotion() || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    let last: HTMLElement | null = null;
    const reset = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.removeProperty('--tilt-x');
      el.style.removeProperty('--tilt-y');
      el.style.removeProperty('--glare-x');
      el.style.removeProperty('--glare-y');
      el.classList.remove('tilting');
    };
    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('.detector, .metric, .stat, .tilt');
      if (el !== last) reset(last);
      last = el ?? null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty('--tilt-x', `${(-y * 5).toFixed(2)}deg`);
      el.style.setProperty('--tilt-y', `${(x * 6).toFixed(2)}deg`);
      el.style.setProperty('--glare-x', `${((x + 0.5) * 100).toFixed(1)}%`);
      el.style.setProperty('--glare-y', `${((y + 0.5) * 100).toFixed(1)}%`);
      el.classList.add('tilting');
    };
    const onLeave = () => {
      reset(last);
      last = null;
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      reset(last);
    };
  }, []);
}
