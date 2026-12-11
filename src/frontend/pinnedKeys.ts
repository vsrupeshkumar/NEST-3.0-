/**
 * Signing keys this browser has been told to trust (trust on first use).
 *
 * A reader confirms a sender's key fingerprint once, out of band, and pins
 * it here. Later passports signed by that key show as trusted without asking
 * again; a passport from the same sender with a different key shows as
 * unconfirmed, which is the point.
 *
 * Only fingerprints and the label they were pinned under are kept. Storage
 * that is unavailable (a locked-down iframe) just means nothing is pinned.
 */

const STORAGE_KEY = 'contextcourt.pinnedSigningKeys.v1';
const MAX_PINS = 200;
const FINGERPRINT = /^[0-9a-f]{64}$/;

interface Pin {
  label: string;
  pinnedAt: string;
}

function read(): Record<string, Pin> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw || raw.length > 100_000) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Pin> = Object.create(null) as Record<string, Pin>;
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const pin = v as Pin | null;
      if (FINGERPRINT.test(k) && pin && typeof pin.label === 'string' && typeof pin.pinnedAt === 'string')
        out[k] = { label: pin.label.slice(0, 200), pinnedAt: pin.pinnedAt.slice(0, 40) };
    }
    return out;
  } catch {
    return {};
  }
}

export function isPinned(fingerprint: string): boolean {
  return FINGERPRINT.test(fingerprint) && Object.prototype.hasOwnProperty.call(read(), fingerprint);
}

export function pinnedLabel(fingerprint: string): string | null {
  return isPinned(fingerprint) ? read()[fingerprint]!.label : null;
}

export function pinKey(fingerprint: string, label: string, now: Date = new Date()): boolean {
  if (!FINGERPRINT.test(fingerprint)) return false;
  const pins = read();
  pins[fingerprint] = { label: label.slice(0, 200), pinnedAt: now.toISOString() };
  const kept = Object.entries(pins)
    .sort((a, b) => b[1].pinnedAt.localeCompare(a[1].pinnedAt))
    .slice(0, MAX_PINS);
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
    return true;
  } catch {
    return false;
  }
}

export function unpinKey(fingerprint: string): void {
  const pins = read();
  delete pins[fingerprint];
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // Nothing to do: storage is unavailable, so nothing was pinned either.
  }
}
