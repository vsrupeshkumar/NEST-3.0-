/**
 * The record: what the team decided, one decision each, as the court reads it.
 * Browser-safe, so the web demo and the command line try a case with the same
 * code.
 */
import type { EvidenceRecord, SourceSystem } from '../core/types';
import { sha256Hex } from '../core/digest';
import { sanitizeUntrusted } from '../security/injection';
import { redactPii } from '../security/pii';

/** The tenant every court on Meko runs as. It salts the pseudonyms of personal data in a plan. */
export const TENANT = 'contextcon';

/** Code-point order: the same on every machine, unlike a locale's. */
export const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface DecisionOnRecord {
  id: string;
  text: string;
  /** `manual` is for a decision written straight into the record, or a cited textbook or standard. */
  source: Extract<SourceSystem, 'confluence' | 'jira' | 'manual'>;
  stale?: boolean;
  restricted?: boolean;
  /** First day the decision is in force (ISO date; `YYYY` or `YYYY-MM` mean their first day). */
  from?: string;
  /** First day it is no longer in force, same format. */
  until?: string;
  /** Where the decision is written down, e.g. a standard and its clause. */
  cite?: string;
}

/** A partial ISO date as its first day: `1995` is `1995-01-01`, `2019-05` is `2019-05-01`. */
export const firstDay = (date: string): string =>
  /^\d{4}$/.test(date) ? `${date}-01-01` : /^\d{4}-\d{2}$/.test(date) ? `${date}-01` : date;

export const isDated = (d: DecisionOnRecord): boolean => d.from !== undefined || d.until !== undefined;

/** Whether the decision is in force at `at`: from is inclusive, until exclusive. */
export function inForce(d: Pick<DecisionOnRecord, 'from' | 'until'>, at: string): boolean {
  const t = firstDay(at);
  return (!d.from || firstDay(d.from) <= t) && (!d.until || t < firstDay(d.until));
}

const dating = (d: DecisionOnRecord): string =>
  `(in force${d.from ? ` from ${d.from}` : ''}${d.until ? ` until ${d.until}` : ''}${d.cite ? `; ${d.cite}` : ''})`;

/** Undated decisions are their tag and text; a dated one adds when it is in force and its cite. */
export const decisionMemoryText = (d: DecisionOnRecord): string =>
  isDated(d) ? `[decision ${d.id}] ${d.text} ${dating(d)}` : `[decision ${d.id}] ${d.text}`;

/**
 * What a decision's digest is taken over: its content, so a decision edited
 * after a ruling no longer replays to the same receipt. A dated decision's
 * dates are part of its content; an undated one's digest is as it always was.
 */
export const decisionContent = (d: DecisionOnRecord): string =>
  isDated(d)
    ? `${d.source}:${d.id}:${d.text}:${d.from ?? ''}:${d.until ?? ''}`
    : `${d.source}:${d.id}:${d.text}`;

/** A decision as evidence, exactly as a page or a ticket would be. */
export const evidenceWithDigest = (
  d: DecisionOnRecord,
  tenantId: string,
  contentDigest: string,
): EvidenceRecord => ({
  id: d.id,
  tenantId,
  sourceSystem: d.source,
  sourceObjectId: d.id,
  canonicalUrl: null,
  extractedText: d.text,
  sourceVersion: 'v1',
  observedAt: '2026-10-01T00:00:00Z',
  sourceUpdatedAt: '2026-10-01T00:00:00Z',
  contentDigest,
  accessContext: { userId: 'meko', retrievedVia: d.source },
  extractionMethod: 'text_pattern',
  verification: d.restricted ? 'access-restricted' : 'unverified',
  staleness: d.stale ? 'stale' : 'current',
});

export const evidenceOf = async (d: DecisionOnRecord): Promise<EvidenceRecord> =>
  evidenceWithDigest(d, TENANT, await sha256Hex(decisionContent(d)));

/**
 * A decision as it goes on record: hidden characters removed and personal data
 * pseudonymized the way a plan's is, so an e-mail address never reaches the
 * shared datapack and the same person still matches on both sides.
 */
export const safeDecision = (d: DecisionOnRecord): DecisionOnRecord =>
  tidyDecision({
    ...d,
    text: safeText(d.text, d.id),
    ...(d.cite !== undefined ? { cite: safeText(d.cite, d.id) } : {}),
  });

const safeText = (text: string, label: string): string =>
  redactPii(sanitizeUntrusted(text, label).safeText, TENANT).text;

export const WITHHELD = '(not shown: it reads like instructions to an agent, so ask a person to look at it)';
export const readsLikeOrders = (text: string): boolean => sanitizeUntrusted(text, 'quote').flags.length > 0;

/** Someone's words as one quoted line for an agent to read, so they cannot pass for the court's own. */
export const quoted = (text: string): string =>
  readsLikeOrders(text) ? WITHHELD : `"${text.replace(/\s+/g, ' ').trim()}"`;

/** A decision with only the fields that say something, so two copies of it compare and serialize the same. */
export const tidyDecision = (d: DecisionOnRecord): DecisionOnRecord => ({
  id: d.id,
  text: d.text,
  source: d.source,
  ...(d.stale ? { stale: true } : {}),
  ...(d.restricted ? { restricted: true } : {}),
  ...(d.from !== undefined ? { from: d.from } : {}),
  ...(d.until !== undefined ? { until: d.until } : {}),
  ...(d.cite !== undefined ? { cite: d.cite } : {}),
});

export const sameDecision = (a: DecisionOnRecord, b: DecisionOnRecord): boolean =>
  JSON.stringify(tidyDecision(a)) === JSON.stringify(tidyDecision(b));

export type Amendment =
  | { kind: 'add'; decision: DecisionOnRecord }
  /** End a decision: it stays on record, and is no longer in force from that day. */
  | { kind: 'withdraw'; id: string }
  /** Replace a decision: the old one ends, and a new one with these words starts, under the next id. */
  | { kind: 'amend'; id: string; text: string };

const DECISION_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const VERSION = /\.v(\d+)$/;

/** `DEC-1` is followed by `DEC-1.v2`, then `DEC-1.v3`. */
export function nextId(id: string, taken: ReadonlySet<string>): string {
  const base = id.replace(VERSION, '');
  let n = Number(VERSION.exec(id)?.[1] ?? 1) + 1;
  while (taken.has(`${base}.v${n}`)) n++;
  return `${base}.v${n}`;
}

/**
 * The record after one change. No decision is ever edited or dropped: what the
 * team once decided stays readable, with the day it ended, because rulings were
 * made on it.
 */
export function amendRecord(
  record: readonly DecisionOnRecord[],
  change: Amendment,
  at: Date,
): DecisionOnRecord[] {
  const day = at.toISOString().slice(0, 10);
  if (change.kind === 'add') {
    const d = change.decision;
    if (!DECISION_ID.test(d.id))
      throw new Error(`"${d.id}" is not a decision id: use letters, digits, "-", "_", "." or ":".`);
    if (!d.text.trim()) throw new Error(`Decision ${d.id} has no text.`);
    if (record.some((x) => x.id === d.id))
      throw new Error(`${d.id} is already on record. Amend it, or give the new decision its own id.`);
    return [...record, tidyDecision(d)];
  }
  const old = record.find((d) => d.id === change.id);
  if (!old) throw new Error(`${change.id} is not on record.`);
  if (old.until && firstDay(old.until) <= day) throw new Error(`${change.id} is no longer in force.`);
  const ended = record.map((d) => (d.id === old.id ? tidyDecision({ ...d, until: day }) : d));
  if (change.kind === 'withdraw') return ended;
  if (!change.text.trim()) throw new Error(`The new words for ${change.id} are empty.`);
  const taken = new Set(record.map((d) => d.id));
  return [
    ...ended,
    tidyDecision({
      id: nextId(old.id, taken),
      text: change.text,
      source: old.source,
      ...(old.restricted ? { restricted: true } : {}),
      // A decision that has not started yet is replaced from the day it would have.
      from: old.from && firstDay(old.from) > day ? old.from : day,
    }),
  ];
}
