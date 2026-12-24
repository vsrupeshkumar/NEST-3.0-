/**
 * What the large reader is asked.
 *
 * Cross-examination. "Is anything missing?" is a vague question, and a language model answers it badly. The specialists
 * can name what they think is missing, so each of those is put to the reader as a question of its own, also the ones
 * the challenger threw out: the reader may see that the excuse does not hold.
 */
import { askedOf, missingOf } from './reader';
import type { Statement } from './statements';
import { statementsOf } from './statements';
import { runSwarm } from './swarm';
import type { SafetyCase } from './types';

/** Both have to hold for a thing to be missing. The second is what an innocent reading would deny. */
export function crossOf(c: SafetyCase): Statement[] {
  const { findings, dismissed } = runSwarm(c);
  const suspects = c.drugs.filter((d) => d.role !== 'concomitant').map((d) => d.name).join(' and ') || 'the drug'; // prettier-ignore
  const coded = c.reactions.map((r) => r.term).join(' or ');
  const out = new Map<string, Statement[]>();
  for (const f of [...findings, ...dismissed]) {
    const name = missingOf(f);
    if (!name) continue;
    const field = askedOf(f);
    const say = (text: string): Statement => ({
      field,
      kind: f.kind,
      held: false,
      value: f.fix!.value,
      text,
    });
    if (!out.has(field))
      out.set(
        field,
        f.field === 'reactions'
          ? [
              say(`the patient had ${name} after taking ${suspects}`),
              say(`the ${name} was a separate problem and not just a sign of ${coded}`),
            ]
          : [
              say(`the patient was already taking ${name} before the reaction began`),
              say(`${name} was something other than a treatment for the reaction`),
            ],
      );
  }
  return [...out.values()].flat();
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']; // prettier-ignore
/** As a report would write it. Anything that is not a whole date stays as it is. */
const inWords = (iso: string): string => {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso) ?? [];
  const month = MONTHS[Number(m) - 1];
  return month ? `${Number(d)} ${month} ${y}` : iso;
};
function later(from: string, to: string): string | null {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  if (!(days >= 0)) return null;
  if (days < 2) return days ? 'one day after' : 'on the same day as';
  if (days < 21) return `${days} days after`;
  return days < 70
    ? `about ${Math.round(days / 7)} weeks after`
    : `about ${Math.round(days / 30.4)} months after`;
}
/** The same amount in the other unit it is often written in. */
function otherUnit(dose: number, unit: string): string | null {
  const tidy = (n: number): string => String(Number(n.toPrecision(6)));
  if (/^(?:mcg|ug|µg|μg)$/i.test(unit) && dose >= 100) return `${tidy(dose / 1000)} mg`;
  if (unit === 'mg' && dose >= 1000) return `${tidy(dose / 1000)} g`;
  if (unit === 'mg' && dose < 1) return `${tidy(dose * 1000)} mcg`;
  return unit === 'g' ? `${tidy(dose * 1000)} mg` : null;
}
/**
 * The large reader is asked in words nearer to those of a report: dates as they are written, how long after the first
 * dose, a dose in either unit, and how often it was taken as a question of its own. Where a field is put in two ways,
 * one of them being told is enough.
 */
export function questionsFor(c: SafetyCase): Statement[] {
  const first = c.drugs.filter((d) => d.role !== 'concomitant' && d.start).map((d) => d.start!).sort()[0]; // prettier-ignore
  const lead = c.drugs.find((d) => d.role !== 'concomitant' && d.start === first);
  const asked = statementsOf(c).flatMap((s): Statement[] => {
    const [part, i, field] = s.field.split('.') as [string, string, string | undefined];
    const put = (...texts: Array<string | null>): Statement[] => texts.filter((t) => t !== null).map((text) => ({ ...s, text })); // prettier-ignore
    if (part === 'drugs' && field) {
      const d = c.drugs[Number(i)]!;
      if (field === 'start') return put(`${d.name} was started on ${inWords(d.start!)}`);
      if (field === 'stop') return put(`${d.name} was last taken on ${inWords(d.stop!)}`);
      if (field === 'dose') {
        const other = otherUnit(d.dose!, d.unit ?? '');
        return put(
          `the dose of ${d.name} was ${d.dose} ${d.unit}`,
          other && `the dose of ${d.name} was ${other}`,
        );
      }
    }
    if (part === 'reactions' && field === 'onset') {
      const r = c.reactions[Number(i)]!;
      const gap = first && later(first, r.onset!);
      return put(`the ${r.term} began on ${inWords(r.onset!)}`, gap && lead ? `the ${r.term} began ${gap} the first dose of ${lead.name}` : null); // prettier-ignore
    }
    return [s];
  });
  c.drugs.forEach((d, i) => {
    if (d.frequency)
      asked.push({
        kind: 'dose',
        field: `drugs.${i}.frequency`,
        held: true,
        text: `${d.name} was taken ${d.frequency}`,
      });
  });
  return [...asked, ...crossOf(c)];
}
