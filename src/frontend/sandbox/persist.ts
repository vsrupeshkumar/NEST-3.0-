/**
 * Sandbox persistence: the in-browser engine's stores survive a reload
 * (localStorage), so a judge can analyze, approve, execute and come back.
 * Storage can be unavailable (privacy mode, Forge iframe policy); then the
 * sandbox simply stays in memory and says so in the console.
 */
import { restoreSandboxEngine, snapshotSandboxEngine, type SandboxEngineSnapshot } from './sandboxEngine';
import { restoreLabs, snapshotLabs } from './labsSandbox';
import { restoreOs, snapshotOs } from './osSandbox';

const KEY = 'contextcourt.sandbox.v1';
const MAX_BYTES = 4_000_000;

interface Saved {
  version: 1;
  savedAt: string;
  engine: SandboxEngineSnapshot;
  labs: Array<[string, unknown]>;
  /** Operating-loop store (absent in saves made before it existed). */
  os?: Array<[string, string]>;
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Restore a saved sandbox. Returns when it was saved, or null. */
export function restoreSandbox(): string | null {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Saved;
    if (saved.version !== 1) return null;
    restoreSandboxEngine(saved.engine);
    restoreLabs(saved.labs);
    restoreOs(saved.os);
    return saved.savedAt;
  } catch (err) {
    console.warn('ContextCourt sandbox: saved state unreadable, starting fresh', err);
    ls.removeItem(KEY);
    return null;
  }
}

let last = '';
/** Set by reset: no save may run while the page reloads, or the old state comes back. */
let frozen = false;

export function saveSandbox(): boolean {
  const ls = storage();
  if (!ls || frozen) return false;
  const body = JSON.stringify({ engine: snapshotSandboxEngine(), labs: snapshotLabs(), os: snapshotOs() });
  if (body === last) return true;
  if (body.length > MAX_BYTES) {
    console.warn('ContextCourt sandbox: state too large to save; it stays in memory');
    return false;
  }
  try {
    const saved = JSON.parse(body) as Omit<Saved, 'version' | 'savedAt'>;
    ls.setItem(KEY, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), ...saved }));
    last = body;
    return true;
  } catch (err) {
    console.warn('ContextCourt sandbox: could not save state', err);
    return false;
  }
}

/** Save every 1.5 s when something changed, and when the page is hidden. */
export function startSandboxAutosave(): () => void {
  const t = setInterval(saveSandbox, 1500);
  const onHide = () => saveSandbox();
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onHide);
  return () => {
    clearInterval(t);
    window.removeEventListener('pagehide', onHide);
    document.removeEventListener('visibilitychange', onHide);
  };
}

/** Wipe the saved sandbox and start over. */
export function resetSandbox(): void {
  frozen = true;
  storage()?.removeItem(KEY);
  last = '';
  window.location.reload();
}
