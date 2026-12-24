/**
 * The checks a safety database already runs: is a field there, is it valid on its own, do two coded
 * fields agree. This is the baseline the swarm is measured against, so it is kept as strict as a real one.
 * It never reads the narrative, because that is what standard checks cannot do.
 */
import { CRITERIA, type SafetyCase } from './types';

export interface StandardError {
  field: string;
  message: string;
}

const isDate = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const safeDate = (s: string): boolean => {
  try {
    return isDate(s);
  } catch {
    return false;
  }
};
const OUTCOMES = ['recovered', 'recovering', 'not-recovered', 'recovered-with-sequelae', 'fatal', 'unknown'];
const ACTIONS = ['withdrawn', 'dose-reduced', 'dose-increased', 'not-changed', 'not-applicable', 'unknown'];
const MAX_AGE = { year: 120, month: 1440, week: 520, day: 3650 };

export function standardChecks(c: SafetyCase): StandardError[] {
  const errors: StandardError[] = [];
  const fail = (field: string, message: string): void => void errors.push({ field, message });
  const date = (field: string, value: string | undefined): void => {
    if (value === undefined) return;
    if (!safeDate(value)) fail(field, 'Not a valid date.');
    else if (safeDate(c.received) && value > c.received)
      fail(field, 'Later than the day the report was received.');
  };
  const order = (field: string, from: string | undefined, to: string | undefined): void => {
    if (from && to && from > to) fail(field, 'Ends before it starts.');
  };

  if (!c.id) fail('id', 'Missing.');
  if (!safeDate(c.received)) fail('received', 'Missing or not a valid date.');
  if (!c.narrative.trim()) fail('narrative', 'Missing.');

  const { age, ageUnit = 'year', sex, weightKg } = c.patient;
  if (age !== undefined && !(age >= 0 && age <= MAX_AGE[ageUnit])) fail('patient.age', 'Out of range.');
  if (sex !== undefined && sex !== 'male' && sex !== 'female') fail('patient.sex', 'Not in the code list.');
  if (weightKg !== undefined && !(weightKg > 0 && weightKg < 400)) fail('patient.weightKg', 'Out of range.');

  if (!c.drugs.some((d) => d.role === 'suspect' || d.role === 'interacting'))
    fail('drugs', 'No suspect drug.');
  c.drugs.forEach((d, i) => {
    const at = `drugs.${i}`;
    if (!d.name.trim()) fail(`${at}.name`, 'Missing.');
    if (d.dose !== undefined && !(d.dose > 0)) fail(`${at}.dose`, 'Not a positive number.');
    if (d.dose !== undefined && !d.unit) fail(`${at}.unit`, 'A dose needs a unit.');
    if (d.action !== undefined && !ACTIONS.includes(d.action)) fail(`${at}.action`, 'Not in the code list.');
    date(`${at}.start`, d.start);
    date(`${at}.stop`, d.stop);
    order(`${at}.stop`, d.start, d.stop);
  });

  if (!c.reactions.length) fail('reactions', 'No reaction.');
  c.reactions.forEach((r, i) => {
    const at = `reactions.${i}`;
    if (!r.term.trim()) fail(`${at}.term`, 'Missing.');
    if (r.outcome !== undefined && !OUTCOMES.includes(r.outcome))
      fail(`${at}.outcome`, 'Not in the code list.');
    date(`${at}.onset`, r.onset);
    date(`${at}.end`, r.end);
    order(`${at}.end`, r.onset, r.end);
  });

  const ticked = CRITERIA.filter((k) => c.criteria[k]);
  const fatal = c.reactions.some((r) => r.outcome === 'fatal');
  if (c.serious && !ticked.length) fail('criteria', 'Serious, but no reason is ticked.');
  if (!c.serious && ticked.length) fail('serious', 'A reason is ticked, but the case is not serious.');
  if (fatal && !c.criteria.death) fail('criteria.death', 'An outcome is fatal, but death is not ticked.');
  if (c.criteria.death && !fatal) fail('criteria.death', 'Death is ticked, but no outcome is fatal.');

  (c.tests ?? []).forEach((t, i) => {
    const at = `tests.${i}`;
    if (!t.name.trim() || !t.unit.trim()) fail(at, 'A test needs a name and a unit.');
    if (!Number.isFinite(t.value)) fail(`${at}.value`, 'Not a number.');
    if (t.low !== undefined && t.high !== undefined && t.low >= t.high) fail(at, 'The range is upside down.');
    date(`${at}.date`, t.date);
  });
  return errors;
}
