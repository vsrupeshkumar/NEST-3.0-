/** A case as E2B(R2) XML, for the example file and the tests. */
import { ACTIONS, CRITERIA_TAGS, OUTCOMES, REPORTERS, ROLES, ROUTES, UNITS } from '../../src/safety/e2b';
import type { SafetyCase } from '../../src/safety/types';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const el = (tag: string, v: string | number | undefined): string =>
  v === undefined ? '' : `<${tag}>${esc(String(v))}</${tag}>`;
const back = (table: Record<string, string>, v: string | undefined, pad = 1): string | undefined =>
  Object.keys(table)
    .find((k) => table[k] === v)
    ?.padStart(pad, '0');
const date = (tag: string, iso: string | undefined): string =>
  iso ? el(`${tag}format`, 102) + el(tag, iso.replace(/-/g, '')) : '';
const RHYTHM: Record<string, [number, number, number]> = {
  'once daily': [1, 1, 804], 'twice daily': [2, 1, 804], 'three times daily': [3, 1, 804], 'four times daily': [4, 1, 804],
  'once weekly': [1, 1, 803], 'every 12 hours': [1, 12, 805], 'every 8 hours': [1, 8, 805], 'every 6 hours': [1, 6, 805],
}; // prettier-ignore
export function toXml(c: SafetyCase): string {
  const p = c.patient;
  return [
    '<safetyreport>', el('safetyreportid', c.id), el('occurcountry', c.country), el('serious', c.serious ? 1 : 2),
    ...Object.entries(CRITERIA_TAGS).map(([k, tag]) => el(tag, c.criteria[k as keyof typeof c.criteria] ? 1 : 2)),
    date('receivedate', c.received), c.reporter ? `<primarysource>${el('qualification', back(REPORTERS, c.reporter))}</primarysource>` : '',
    '<patient>', el('patientonsetage', p.age), p.age === undefined ? '' : el('patientonsetageunit', back({ 801: 'year', 802: 'month', 803: 'week', 804: 'day' }, p.ageUnit ?? 'year')),
    el('patientweight', p.weightKg), el('patientsex', back({ 1: 'male', 2: 'female' }, p.sex)),
    ...c.reactions.map((r) => `<reaction>${el('primarysourcereaction', r.verbatim)}${el('reactionmeddrapt', r.term)}${date('reactionstartdate', r.onset)}${date('reactionenddate', r.end)}${el('reactionoutcome', back(OUTCOMES, r.outcome))}</reaction>`),
    ...(c.tests ?? []).map((t) => `<test>${date('testdate', t.date)}${el('testname', t.name)}${el('testresult', t.value)}${el('testunit', t.unit)}${el('lowtestrange', t.low)}${el('hightestrange', t.high)}</test>`),
    ...c.drugs.map((d) => {
      const [n, every, unit] = RHYTHM[d.frequency ?? ''] ?? [];
      const u = back(UNITS, d.unit, 3);
      return `<drug>${el('drugcharacterization', back(ROLES, d.role))}${el('medicinalproduct', d.name)}${u ? el('drugstructuredosagenumb', d.dose) + el('drugstructuredosageunit', u) : ''}${el('drugseparatedosagenumb', n)}${el('drugintervaldosageunitnumb', every)}${el('drugintervaldosagedefinition', unit)}${el('drugadministrationroute', back(ROUTES, d.route, 3))}${el('drugindication', d.indication)}${date('drugstartdate', d.start)}${date('drugenddate', d.stop)}${el('actiondrug', back(ACTIONS, d.action))}</drug>`;
    }),
    `<summary>${el('narrativeincludeclinical', c.narrative)}</summary>`, '</patient>', '</safetyreport>',
  ].filter(Boolean).join('\n'); // prettier-ignore
}
