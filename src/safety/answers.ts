/**
 * What the large reader said about a file of cases, kept in a file of its own (scripts/safety/read-file.ts) so the page
 * can use it. An answer counts only for the very words it was asked about: when a field or the narrative has changed
 * since, the case is not read.
 */
import { questionsFor } from './cross';
import { signalsOf, type Signal } from './reader';
import type { SafetyCase } from './types';

export interface Answers {
  reader: 'large';
  model: string;
  /** By case: a mark of the narrative, and one number to a statement. */
  cases: Record<string, { of: string; said: Record<string, number> }>;
}
/** A short mark of a text. It tells two versions apart, and is no protection against someone who wants to fool it. */
export function markOf(s: string): string {
  let [a, b] = [2166136261, 5381];
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = (Math.imul(b, 33) + s.charCodeAt(i)) | 0;
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
/** The answers in a file, or null when it is something else. */
export function readAnswers(text: string): Answers | null {
  try {
    const x = JSON.parse(text) as Partial<Answers> | null;
    if (x?.reader !== 'large' || typeof x.cases !== 'object' || !x.cases) return null;
    const cases = Object.entries(x.cases).filter(
      ([, r]) =>
        typeof r?.of === 'string' &&
        r.said &&
        typeof r.said === 'object' &&
        Object.values(r.said).every(Number.isFinite),
    );
    return { reader: 'large', model: String(x.model ?? ''), cases: Object.fromEntries(cases) };
  } catch {
    return null;
  }
}
export function signalsFrom(c: SafetyCase, answers: Answers): Signal[] | null {
  const kept = Object.hasOwn(answers.cases, c.id) ? answers.cases[c.id]! : null;
  if (!kept || kept.of !== markOf(c.narrative)) return null;
  const asked = questionsFor(c);
  const leans = asked.map((s) => (Object.hasOwn(kept.said, s.text) ? kept.said[s.text]! : NaN));
  return leans.some(Number.isNaN) ? null : signalsOf(asked, leans, 'large');
}
