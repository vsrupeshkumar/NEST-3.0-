/**
 * What the language reader's leans mean for a case. For every field the statements were about, one signal: how far the
 * reader leans against what the record holds, or towards something the record leaves out. The rules' own finding on the
 * same field is weighed with it. Trained by scripts/safety/train-reader.ts.
 */
import model from './model/reader.json';
import type { Finding } from './agents';
import { quoteAt, readNarrative, sentencesOf } from './read';
import type { Statement } from './statements';
import type { Kind, SafetyCase } from './types';

export interface ReaderModel {
  trainedOn: { cases: number; fields: number };
  /** One line to a group of fields: how the signal turns into log-odds. */
  groups: Record<string, { bias: number; slope: number }>;
  /** How much a rule's finding on the same field adds, set on cases that the rules were never fitted to. */
  rules: { bias: number; reader: number; found: number; chance: number };
  stop: number;
  review: number;
}
export const READER = model as unknown as ReaderModel;

export interface Signal {
  field: string;
  kind: Kind;
  group: string;
  /** Above zero goes against the record. */
  against: number;
  /** What the record says, and the best of the other statements. */
  held: Statement | null;
  other: Statement | null;
}

/** Fields that are read alike. A missed tick for a death is told in other words than one for a stay in hospital. */
export const groupOf = (field: string): string =>
  field
    .replace(/\.\d+\./, '.')
    .replace(/^(patient\.(?:age|weightKg)|tests\.value)$/, 'number')
    .replace(/\.(?:start|stop|onset)$/, '.date')
    .replace(/^(?:drugs|reactions)\.date$/, 'date')
    .replace(/^criteria\.(?:lifeThreatening|disability)$/, 'criteria.harm');
/** The place a finding is about, in the words the statements use. */
export const fieldOf = (field: string): string =>
  field.replace(/^(drugs\.\d+)\.(?:frequency|unit)$/, '$1.dose').replace(/^(tests\.\d+)\.unit$/, '$1.value');

export function signalsOf(statements: readonly Statement[], leans: readonly number[]): Signal[] {
  if (statements.length !== leans.length) throw new Error('one number to a statement is needed');
  const out = new Map<string, { s: Signal; no: number; yes: number }>();
  statements.forEach((x, i) => {
    const at = out.get(x.field) ?? {
      s: { field: x.field, kind: x.kind, group: groupOf(x.field), against: 0, held: null, other: null },
      no: 0,
      yes: -Infinity,
    };
    if (x.held) [at.s.held, at.no] = [x, -leans[i]!];
    else if (leans[i]! > at.yes) [at.s.other, at.yes] = [x, leans[i]!];
    out.set(x.field, at);
  });
  return [...out.values()].map(({ s, no, yes }) => ({
    ...s,
    // Doubting what is on the record and missing what is not are two different questions.
    group: s.held && !s.other && /^(?:criteria|drugs\.role)/.test(s.group) ? `${s.group} held` : s.group,
    against: s.held && s.other ? (no + yes) / 2 : s.held ? no : yes,
  }));
}

/** Chance that the field is wrong. `rule` is the rules' own chance for a finding on this field, if they filed one. */
export function weigh(
  s: Pick<Signal, 'group' | 'against'>,
  rule: number | null,
  m: ReaderModel = READER,
): number {
  const g = m.groups[s.group];
  if (!g) return rule ?? 0;
  const z = g.bias + g.slope * s.against;
  const r = m.rules;
  const all = r.bias + r.reader * z + (rule === null ? 0 : r.found + r.chance * rule);
  return 1 / (1 + Math.exp(-all));
}

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[a-z]{4,}|\d+(?:\.\d+)?/g) ?? [];
const COMMON = new Set([
  'patient',
  'reaction',
  'that',
  'with',
  'from',
  'after',
  'dose',
  'same',
  'record',
  'years',
]);
/** The sentence that shares the most words with a statement. The reader says yes or no, not where it looked. */
function nearest(c: SafetyCase, text: string): Pick<Finding, 'quote' | 'at'> {
  const words = new Set(wordsOf(text).filter((w) => !COMMON.has(w)));
  let best = { shared: 0, start: 0, end: 0 };
  for (const s of sentencesOf(c.narrative)) {
    const shared = new Set(wordsOf(s.text).filter((w) => words.has(w))).size;
    if (shared > best.shared) best = { shared, start: s.start, end: s.end };
  }
  if (!best.shared) return { quote: null, at: null };
  const at = { start: best.start, end: best.end };
  return { quote: quoteAt(readNarrative(c), at), at };
}

/** A finding of the reader's own, on a field where the rules filed none. */
export function findingOf(c: SafetyCase, s: Signal): Finding {
  const { held, other } = s;
  const claim =
    held && other
      ? `The record says that ${held.text}. The report reads more like this: ${other.text}.`
      : held
        ? `The record says that ${held.text}. The report does not read that way.`
        : s.field === 'reactions'
          ? 'The report seems to tell of another side effect that is not on the record.'
          : s.field === 'drugs'
            ? 'The report seems to name another drug the patient was taking that is not on the record.'
            : `The report seems to say that ${other!.text}. The record does not.`;
  return {
    agent: 'reader',
    kind: s.kind,
    field: s.field,
    holds: held ? held.text : 'nothing about it',
    claim,
    ...nearest(c, `${other?.text ?? ''} ${held?.text ?? ''}`),
    doubts: [],
    strength: 1,
    ...(other?.value !== undefined ? { fix: { field: s.field, value: other.value } } : {}),
  };
}
