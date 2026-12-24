/**
 * What a record claims, one plain sentence to a field, for the language reader to hold against the narrative. Beside
 * what the record holds it asks for the other values the field could have had: "the rash did not resolve" next to
 * "the rash resolved completely". Nothing here reads the narrative.
 */
import type { Action, Criterion, Kind, Outcome, SafetyCase } from './types';

export interface Statement {
  field: string;
  kind: Kind;
  /** True when the record says this, false when it says something else or nothing. */
  held: boolean;
  /** The value the field would hold if the statement were the true one. */
  value?: unknown;
  text: string;
}

const OUTCOMES: Record<Exclude<Outcome, 'unknown'>, (term: string) => string> = {
  recovered: (t) => `the ${t} resolved completely`,
  recovering: (t) => `the ${t} was improving but had not gone`,
  'not-recovered': (t) => `the ${t} did not resolve`,
  'recovered-with-sequelae': (t) => `the ${t} left permanent damage`,
  fatal: () => 'the patient died',
};
const ACTIONS: Record<Exclude<Action, 'unknown' | 'not-applicable'>, (drug: string) => string> = {
  withdrawn: (d) => `${d} was stopped`,
  'dose-reduced': (d) => `the dose of ${d} was reduced`,
  'dose-increased': (d) => `the dose of ${d} was increased`,
  'not-changed': (d) => `${d} was continued at the same dose`,
};
const CRITERIA: Partial<Record<Criterion, string>> = {
  death: 'the patient died',
  hospitalisation: 'the reaction led to a stay in hospital',
  lifeThreatening: "the reaction put the patient's life in danger",
  disability: 'the reaction left the patient with a lasting disability',
};

export function statementsOf(c: SafetyCase): Statement[] {
  const out: Statement[] = [];
  const add = (kind: Kind, field: string, text: string, held = true, value?: unknown): void => {
    out.push({ kind, field, text, held, ...(value === undefined ? {} : { value }) });
  };
  const p = c.patient;
  if (p.age !== undefined)
    add('patient', 'patient.age', `the patient is ${p.age} ${p.ageUnit ?? 'year'}s old`);
  if (p.sex) {
    const other = p.sex === 'male' ? 'female' : 'male';
    add('patient', 'patient.sex', `the patient is ${p.sex}`);
    add('patient', 'patient.sex', `the patient is ${other}`, false, other);
  }
  if (p.weightKg) add('patient', 'patient.weightKg', `the patient weighs ${p.weightKg} kg`);
  c.drugs.forEach((d, i) => {
    const at = `drugs.${i}.`;
    const suspect = d.role !== 'concomitant';
    add(
      'drug',
      `${at}role`,
      `${d.name} is suspected of causing the reaction`,
      suspect,
      suspect ? undefined : 'suspect',
    );
    if (d.dose !== undefined)
      add(
        'dose',
        `${at}dose`,
        `the dose of ${d.name} was ${d.dose} ${d.unit}${d.frequency ? ` ${d.frequency}` : ''}`,
      );
    if (d.route) add('dose', `${at}route`, `${d.name} was given by the ${d.route} route`);
    if (d.action && d.action in ACTIONS)
      for (const [a, say] of Object.entries(ACTIONS))
        add('action', `${at}action`, say(d.name), a === d.action, a === d.action ? undefined : a);
    if (d.start) add('timeline', `${at}start`, `${d.name} was started on ${d.start}`);
    if (d.stop) add('timeline', `${at}stop`, `${d.name} was last taken on ${d.stop}`);
  });
  c.reactions.forEach((r, i) => {
    const at = `reactions.${i}.`;
    add('coding', `${at}term`, `the patient had ${r.term}`);
    if (r.outcome && r.outcome in OUTCOMES)
      for (const [o, say] of Object.entries(OUTCOMES))
        add('outcome', `${at}outcome`, say(r.term), o === r.outcome, o === r.outcome ? undefined : o);
    if (r.onset) add('timeline', `${at}onset`, `the ${r.term} began on ${r.onset}`);
  });
  (c.tests ?? []).forEach((t, i) => add('lab', `tests.${i}.value`, `${t.name} was ${t.value} ${t.unit}`));
  for (const [k, text] of Object.entries(CRITERIA) as Array<[Criterion, string]>)
    add('seriousness', `criteria.${k}`, text, c.criteria[k] === true, c.criteria[k] ? undefined : true);
  const terms = c.reactions.map((r) => r.term).join(', ');
  const drugs = c.drugs.map((d) => d.name).join(', ');
  add('missing-event', 'reactions', `besides ${terms}, the patient had another, separate side effect`, false);
  add(
    'drug',
    'drugs',
    `besides ${drugs}, the patient was also taking another drug when the reaction began`,
    false,
  );
  return out;
}
