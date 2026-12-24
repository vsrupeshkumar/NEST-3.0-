/**
 * The swarm's specialists. Each asks one question of a case and files what does not add up. A specialist does not
 * excuse anything: a phrase that was denied, or was about a relative, is filed with that doubt on it, and the
 * challenger (swarm.ts) is the one who throws it out.
 */
import { conceptNamed, conceptOf, eventsIn } from './lexicon';
import {
  ACTION_CUES, CUES, OUTCOME_CUES, agesSaid, amount, datesSaid, daysBetween, doubtsAt, dosesSaid, drugSaid, eventsSaid,
  labOf, labsSaid, quoteAt, readNarrative, routeOf, routesOf, said, sentenceAt, sexSaid, timesADay, waitsSaid, weightsSaid,
  type Doubt, type EventSaid, type Narrative, type Said, type Span,
} from './read'; // prettier-ignore
import { doseAmongPeers, isKnownDrug, knownDrugsIn, seriousChance, sexChance } from './peers';
import type { Action, Criterion, Kind, Outcome, SafetyCase } from './types';

export interface Finding {
  agent: AgentId;
  kind: Kind;
  /** The field that is wrong: `drugs.0.dose`. */
  field: string;
  /** What the field holds now, in words. */
  holds: string;
  /** One sentence: what does not add up. */
  claim: string;
  /** The narrative's own words, and where they stand. None when only fields disagree. */
  quote: string | null;
  at: Span | null;
  doubts: Doubt[];
  /** How plain the clash is, by the specialist's own lights: 0 to 1. */
  strength: number;
  /** The value the narrative supports, when it gives one. */
  fix?: { field: string; value: unknown };
}

export type AgentId =
  | 'seriousness' | 'events' | 'outcome' | 'timeline' | 'dose' | 'action' | 'patient' | 'lab' | 'peers' | 'twin' | 'reader'; // prettier-ignore

export interface Agent {
  id: AgentId;
  name: string;
  asks: string;
  inspect: (c: SafetyCase, n: Narrative) => Finding[];
}

const day = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const list = (xs: string[]): string => xs.join(', ') || 'nothing';
const standing = <T extends Said>(xs: T[]): T[] => xs.filter((x) => !x.doubts.length);
/** The cue to file: one that stands if there is one, else the first. */
const best = <T extends Said>(xs: T[]): T | undefined =>
  standing(xs)[0] ?? xs.find((x) => x.doubts.every((d) => d === 'unsure')) ?? xs[0];

const CRITERION_WORDS: Record<Criterion, string> = {
  death: 'Death', lifeThreatening: 'Life-threatening', hospitalisation: 'Hospitalisation', disability: 'Disability',
  congenital: 'Congenital anomaly', otherImportant: 'Other medically important',
}; // prettier-ignore
export const criterionWords = (k: Criterion): string => CRITERION_WORDS[k];

function seriousness(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const dates = datesSaid(n, c.received);
  const first = c.drugs
    .filter((d) => d.role !== 'concomitant' && d.start)
    .map((d) => d.start!)
    .sort()[0];
  for (const [k, re] of Object.entries(CUES) as Array<[string, RegExp]>) {
    const field = (k === 'hospital' ? 'hospitalisation' : k) as Criterion;
    const cues = said(n, re);
    // A stay that began before the drug did cannot be the drug's doing.
    if (field === 'hospitalisation' && first)
      for (const q of cues) {
        const s = sentenceAt(n, q.start);
        const d =
          dates.find((x) => x.start >= q.start && x.end <= s.end && x.start - q.end < 45) ??
          dates.filter((x) => x.end <= q.start && x.start >= s.start && q.start - x.end < 25).at(-1);
        const next = n.sentences[n.sentences.indexOf(s) + 1]?.text ?? '';
        const whole = s.text.slice(q.start - s.start);
        if (
          /\b(?:admission|stay|operation|surgery|procedure)\b/i.test(next) &&
          /\b(?:booked|planned|scheduled|elective|arranged)\b/i.test(next)
        )
          q.doubts.push('planned');
        if (
          /\b(?:(?:had been|was|were|already) (?:booked|planned|scheduled|arranged)|pre-?booked|elective)\b/i.test(
            whole,
          )
        )
          q.doubts.push('planned');
        if (
          d &&
          !d.loose &&
          d.days.every((x) => x < first || (x === first && /\bfor\b/i.test(n.text.slice(q.end, d.end + 6))))
        )
          q.doubts.push('past');
      }
    // "Hospitalised for a hip replacement": the stay is told with a reason, and the reason is not the reaction.
    if (field === 'hospitalisation')
      for (const q of cues) {
        const s = sentenceAt(n, q.start);
        const why =
          /^\s*(?:to (?:the |our )?(?:\w+ ){0,3}(?:hospital|ward|unit|department|ICU) )?(?:for|with|following|due to|because of|after)\s+([^.;]{3,90})/i
            .exec(n.text.slice(q.end, s.end))?.[1]
            ?.split(/\s(?:who|and (?:who|was|had|developed|received))\s/)[0];
        if (!why) continue;
        const reasons = eventsIn(why);
        const its =
          reasons.some((e) => codedFor(c, e.id) >= 0) ||
          c.reactions.some((r) => wordsOf(r.term).some((w) => why.toLowerCase().includes(w)));
        const elsewhere =
          /\b(?:accident|surgery|surgical|operation|rehabilitation|replacement|transplant\w*|fracture|childbirth|delivery|chemotherapy|COVID-19\S*|cancer|carcinoma|elective)\b/i.test(
            why,
          ) || c.drugs.some((d) => wordsOf(d.indication ?? '').some((w) => why.toLowerCase().includes(w)));
        if (!its && elsewhere) q.doubts.push('other');
      }
    if (!cues.length) continue;
    if (!c.criteria[field]) {
      const cue = best(cues)!;
      const strong =
        field === 'death' ||
        field === 'hospitalisation' ||
        /life|lived|lost|surviv|regained|depend|died|arrest|intubat|permanent|unable|born/i.test(
          n.text.slice(cue.start, cue.end),
        );
      out.push({
        agent: 'seriousness', kind: 'seriousness', field: `criteria.${field}`,
        holds: c.serious ? 'Serious, but not for this reason' : 'Not serious',
        claim: `The narrative describes ${field === 'hospitalisation' ? 'a stay in hospital' : field === 'death' ? 'a death' : `a ${CRITERION_WORDS[field].toLowerCase()} event`}, and ${CRITERION_WORDS[field]} is not ticked.`,
        quote: quoteAt(n, cue), at: cue, doubts: cue.doubts,
        strength: (strong ? 0.8 : 0.5) + Math.min(0.2, 0.1 * (standing(cues).length - 1)),
        fix: { field: `criteria.${field}`, value: true },
      }); // prettier-ignore
    } else if (field === 'hospitalisation' && cues.every((x) => x.doubts.includes('denied'))) {
      const cue = cues[0]!;
      out.push({
        agent: 'seriousness', kind: 'seriousness', field: `criteria.${field}`, holds: 'Ticked',
        claim: 'Hospitalisation is ticked, but the narrative says there was none.',
        quote: quoteAt(n, cue), at: cue, doubts: [], strength: 0.7, fix: { field: `criteria.${field}`, value: false },
      }); // prettier-ignore
    }
  }
  return out;
}

const CAUSE_OF_DRUG =
  /\b(?:for|to treat|treat(?:ment|ed)? (?:of|for)|indicat\w+|because of|due to|diagnosed with|with (?:known )?|after an?)\s+(?:\S+\s+){0,3}$/i;
/** A finding in the blood is part of the organ's own diagnosis, even when that diagnosis is not on the list. */
const ORGANS: Array<[RegExp, RegExp]> = [
  [
    /renal|kidney|nephr|glomerul|haemolytic uraemic|microangiopath/i,
    /^(?:Blood creatinine increased|Renal impairment|Acute kidney injury|Haematuria)$/,
  ],
  [/hepat|liver|cholesta|biliary/i, /^(?:Hepatic enzyme increased|Jaundice|Chromaturia|Hepatitis)$/],
  [
    /microangiopath|haemophagocytic|haemolytic|bone marrow|cytopenia|myelosuppress/i,
    /^(?:Anaemia|Thrombocytopenia|Neutropenia|Pancytopenia|Petechiae)$/,
  ],
  [
    /encephal|delirium|psycho|neurotox|serotonin|mening/i,
    /^(?:Confusional state|Agitation|Coma|Somnolence|Hallucination|Psychotic disorder|Memory impairment|Headache)$/,
  ],
  [
    /cardiomyopath|cardiotox|cardiac|myocard|kounis|coronary/i,
    /^(?:Chest pain|Dyspnoea|Cardiac failure|Syncope|Palpitations|Hypotension|Thrombosis|Shock)$/,
  ],
  [/arrhythm|tachycard|fibrillat|extrasystol|ectop|QT/i, /^(?:Palpitations|Dizziness|Syncope|Presyncope)$/],
  [
    /thyr/i,
    /^(?:Hyperthyroidism|Hypothyroidism|Palpitations|Tachycardia|Weight decreased|Diarrhoea|Tremor|Pyrexia)$/,
  ],
];
/** Which coded reaction a narrative event belongs to, if any. */
function codedFor(c: SafetyCase, id: string): number {
  return c.reactions.findIndex((r) => {
    const own = conceptOf(r.term);
    return (
      own === id ||
      ORGANS.some(([coded, sign]) => coded.test(r.term) && sign.test(id)) ||
      (own !== undefined &&
        (conceptNamed(own)!.explains.has(id) || conceptNamed(id)?.explains.has(own) === true))
    );
  });
}
const wordsOf = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 4)
    .map((w) => w.slice(0, 6));

/** Things that are as often part of another event as an event of their own. */
const SIGN =
  /^(?:Erythema|Swelling|Pain|Pyrexia|Vomiting|Nausea|Fatigue|Pruritus|Chromaturia|Dizziness|Headache|Abdominal pain|Chills|Pallor|Dyspnoea|Oedema)/;

function events(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const all = eventsSaid(n);
  const forDrug = new Set(c.drugs.flatMap((d) => eventsIn(d.indication ?? '').map((e) => e.id)));
  const verbatim = c.reactions.flatMap((r) => eventsIn(r.verbatim ?? '').map((e) => e.id));
  const loose = all.filter((e) => {
    const s = sentenceAt(n, e.start);
    if (
      /^\s(?:unit|ward|clinic|nurse|service|team|leave|packs?|screen|strips?)\b/i.test(
        n.text.slice(e.end, e.end + 9),
      )
    )
      return false;
    if (
      /^\s(?:the|it|them|out)\b/i.test(n.text.slice(e.end, e.end + 5)) &&
      /^flush/i.test(n.text.slice(e.start, e.end))
    )
      return false;
    return !forDrug.has(e.id) && !CAUSE_OF_DRUG.test(s.text.slice(0, e.start - s.start));
  });
  const uncoded = loose.filter((e) => codedFor(c, e.id) < 0);
  const suspects = c.drugs.filter((d) => d.role !== 'concomitant').flatMap((d) => drugSaid(n, d.name));
  const firstNamed = Math.min(...suspects.map((d) => d.start), Infinity);
  for (const e of uncoded) {
    const s = sentenceAt(n, e.start);
    const before = n.text.slice(s.start, e.start);
    // "a syndrome with fever, rash and eosinophilia": the signs of what is coded, listed after its name.
    if (
      /\b(?:triad of|characteri[sz]ed by|manifest\w* (?:as|with|by)|defined by|consisting of|hallmarks? of)\b[^.;]*$/i.test(
        before,
      )
    )
      e.doubts.push('part');
    // "Ileus due to colon cancer": the narrative names a cause, and it is no drug.
    const cause = /^\s*,?\s*(?:due|secondary|attributed) to ([^.;,]{3,60})/i.exec(
      n.text.slice(e.end, s.end),
    )?.[1];
    if (
      cause &&
      /cancer|carcinoma|tumou?r|lymphoma|infection|accident|trauma|Graves/i.test(cause) &&
      !knownDrugsIn(cause).length
    )
      e.doubts.push('other');
    // What someone came in with, told before the drug is named, may well be why they got it.
    if (
      e.start < firstNamed &&
      /\b(?:present(?:ed|ing) (?:with|for)|history|diagnosed with|suffering from)\b[^.;]*$/i.test(before) &&
      !e.doubts.length
    )
      e.doubts.push('unsure');
  }
  const unsaid = c.reactions
    .map((r, i) => ({ r, i, id: conceptOf(r.term) }))
    .filter(({ r, id }) => {
      if (id !== undefined)
        return !all.some(
          (e) => e.id === id || conceptNamed(id)!.explains.has(e.id) || conceptNamed(e.id)?.explains.has(id),
        );
      const text = n.text.toLowerCase();
      return !wordsOf(`${r.term} ${r.verbatim ?? ''}`).some((w) => text.includes(w));
    });

  // A verbatim that means something else than the code is a coding slip, whatever the narrative says.
  c.reactions.forEach((r, i) => {
    const coded = conceptOf(r.term);
    const meant = eventsIn(r.verbatim ?? '');
    if (
      !coded ||
      !meant.length ||
      meant.some(
        (m) =>
          m.id === coded ||
          conceptNamed(coded)!.explains.has(m.id) ||
          conceptNamed(m.id)!.explains.has(coded),
      )
    )
      return;
    const at = all.find((e) => e.id === meant[0]!.id);
    out.push({
      agent: 'events', kind: 'coding', field: `reactions.${i}.term`, holds: r.term,
      claim: `The reporter's words, “${r.verbatim}”, mean ${meant[0]!.id}, not ${r.term}.`,
      quote: at ? quoteAt(n, at) : null, at: at ?? null, doubts: [], strength: 0.85,
      fix: { field: `reactions.${i}.term`, value: meant[0]!.id },
    }); // prettier-ignore
  });

  // What was coded is named once, to say that it did not happen.
  c.reactions.forEach((r, i) => {
    const id = conceptOf(r.term);
    const named = all.filter((e) => e.id === id);
    if (
      !named.length ||
      !named.every((e) => e.doubts.includes('denied')) ||
      out.some((f) => f.field === `reactions.${i}.term`)
    )
      return;
    if (
      all.some((e) => !e.doubts.length && conceptNamed(id!)!.explains.has(e.id)) &&
      !wordsOf(r.verbatim ?? '').length
    )
      return;
    const told = standing(uncoded)[0];
    out.push({
      agent: 'events', kind: 'coding', field: `reactions.${i}.term`, holds: r.term,
      claim: `${r.term} was coded, and the narrative says it did not happen.`,
      quote: quoteAt(n, named[0]!), at: named[0]!, doubts: [], strength: 0.7,
      ...(told ? { fix: { field: `reactions.${i}.term`, value: told.id } } : {}),
    }); // prettier-ignore
  });

  const obscure = c.reactions.some((r) => conceptOf(r.term) === undefined);
  const seen = new Set<string>();
  for (const e of standing(uncoded).concat(uncoded.filter((x) => x.doubts.length))) {
    if (seen.has(e.id) || verbatim.includes(e.id)) continue;
    seen.add(e.id);
    // Another uncoded event already explains this one.
    if (standing(uncoded).some((x) => x.id !== e.id && conceptNamed(x.id)!.explains.has(e.id))) continue;
    const slip = unsaid.find(() => standing(uncoded).length > 0);
    if (slip && !e.doubts.length && !out.some((f) => f.kind === 'coding')) {
      out.push({
        agent: 'events', kind: 'coding', field: `reactions.${slip.i}.term`, holds: slip.r.term,
        claim: `The narrative describes ${e.id} and never ${slip.r.term}, which is what was coded.`,
        quote: quoteAt(n, e), at: e, doubts: e.doubts, strength: slip.r.verbatim ? 0.4 : 0.6,
        fix: { field: `reactions.${slip.i}.term`, value: e.id },
      }); // prettier-ignore
      continue;
    }
    const s = sentenceAt(n, e.start).text;
    const active =
      /\b(?:develop\w*|experienc\w*|notic\w*|began|started|came (?:on|up|out)|appear\w*|report\w*|complain\w*|had|suffer\w*|then|also|later|on|from|felt|found|show\w*|reveal\w*|confirm\w*|diagnos\w*)\b/i.test(
        s,
      );
    // An article lists the complaints first and names the illness after; a coder codes the illness.
    const article = /\b(?:we (?:report|present|describe)|case (?:report|of an?)|the authors)\b/i.test(n.text);
    const named = c.reactions.some((r) => !SIGN.test(r.term));
    const vague =
      /^(?:Malaise|Haemorrhage|Infection|Fatigue|Hypersensitivity|Drug ineffective|Medication error|Anxiety|Hypertension|Asthenia|Depression)$/.test(
        e.id,
      );
    out.push({
      agent: 'events', kind: 'missing-event', field: 'reactions', holds: list(c.reactions.map((r) => r.term)),
      claim: `${e.id} is told in the narrative and is not among the reactions.`,
      quote: quoteAt(n, e), at: e, doubts: e.doubts,
      strength: (vague ? 0.3 : 0.55) - (article && named && SIGN.test(e.id) ? 0.3 : 0) - (obscure && SIGN.test(e.id) ? 0.25 : 0) + (active ? 0.2 : 0) + (/\balso\b|in addition|as well/i.test(s) ? 0.15 : 0),
      fix: { field: 'reactions', value: { term: e.id, outcome: 'unknown' } },
    }); // prettier-ignore
  }
  return out;
}

const OUTCOME_WORDS: Record<Outcome, string> = {
  recovered: 'recovered', recovering: 'recovering', 'not-recovered': 'not recovered',
  'recovered-with-sequelae': 'recovered with lasting effects', fatal: 'fatal', unknown: 'unknown',
}; // prettier-ignore
/** How far apart two outcomes are. Next to each other is a matter of judgement; opposite is not. */
function gap(a: Outcome, b: Outcome): number {
  if (a === b || a === 'unknown' || b === 'unknown') return 0;
  if (a === 'fatal' || b === 'fatal') return 1;
  const pair = [a, b].sort().join('|');
  if (pair === 'not-recovered|recovered') return 1;
  if (pair === 'recovered|recovering') return 0.75;
  if (pair === 'recovered|recovered-with-sequelae') return 0.8;
  return 0.35;
}

function outcome(c: SafetyCase, n: Narrative): Finding[] {
  const cues = OUTCOME_CUES.flatMap(([o, re]) => said(n, re).map((s) => ({ ...s, o })))
    .filter(
      (x, _i, all) =>
        !all.some(
          (y) => y !== x && y.start <= x.start && y.end >= x.end && y.end - y.start > x.end - x.start,
        ),
    )
    .filter((x) => x.o === 'not-recovered' || !x.doubts.includes('denied'))
    .map((x) => (x.o === 'not-recovered' ? { ...x, doubts: x.doubts.filter((d) => d !== 'denied') } : x))
    .filter((x) => !x.doubts.some((d) => ['past', 'relative', 'planned', 'general'].includes(d)))
    .sort((a, b) => a.start - b.start);
  const all = eventsSaid(n);
  const out: Finding[] = [];
  const illness = c.drugs
    .flatMap((d) => wordsOf(d.indication ?? ''))
    .filter((w) => !c.reactions.some((r) => wordsOf(r.term).includes(w)));
  const dead = standing(said(n, CUES.death)).length > 0;
  c.reactions.forEach((r, i) => {
    if (!r.outcome || r.outcome === 'unknown' || (r.outcome === 'fatal' && dead)) return;
    const id = conceptOf(r.term);
    const mine = all.filter(
      (e) =>
        e.id === id || (id !== undefined && c.reactions.length === 1 && conceptNamed(id)!.explains.has(e.id)),
    );
    const others = all.filter((e) => e.id !== id && codedFor(c, e.id) !== i);
    const about = cues
      .filter((q) => {
        const s = sentenceAt(n, q.start);
        const near = (es: EventSaid[]): number =>
          Math.min(
            ...es.filter((e) => e.start >= s.start && e.end <= s.end).map((e) => Math.abs(e.start - q.start)),
            Infinity,
          );
        const [own, other] = [near(mine), near(others)];
        // The acne is better: that is what the drug was for.
        if (own === Infinity && illness.some((w) => s.text.toLowerCase().includes(w))) return false;
        if (own < Infinity) return own <= other;
        if (other < Infinity) return false;
        if (
          q.o !== 'recovered-with-sequelae' &&
          /\b(?:drug|treatment|therapy|tablets?|dose|medic\w+|taking)\b/i.test(
            n.text.slice(q.start - 24, q.end + 18),
          ) &&
          !/symptom|event|reaction|patient|she|he/i.test(s.text)
        )
          return false;
        return (
          c.reactions.length === 1 ||
          /\b(?:all|both|everything|symptoms|patient|she|he|events?|reactions?|made)\b/i.test(s.text)
        );
      })
      .at(-1);
    if (!about) return;
    const far = gap(r.outcome, about.o);
    if (far < 0.5) return;
    const direct = mine.some((e) => {
      const s = sentenceAt(n, about.start);
      return e.start >= s.start && e.end <= s.end;
    });
    out.push({
      agent: 'outcome', kind: 'outcome', field: `reactions.${i}.outcome`, holds: OUTCOME_WORDS[r.outcome],
      claim: `${r.term} is coded as ${OUTCOME_WORDS[r.outcome]}; the narrative's last word on it is ${OUTCOME_WORDS[about.o]}.`,
      quote: quoteAt(n, about), at: about, doubts: about.doubts,
      strength: far * (direct ? 0.95 : 0.75), fix: { field: `reactions.${i}.outcome`, value: about.o },
    }); // prettier-ignore
  });
  const died = standing(said(n, CUES.death))[0];
  const lead = c.reactions.findIndex((r) => r.outcome !== undefined && r.outcome !== 'fatal');
  if (died && !c.reactions.some((r) => r.outcome === 'fatal') && lead >= 0)
    out.push({
      agent: 'outcome', kind: 'outcome', field: `reactions.${lead}.outcome`, holds: OUTCOME_WORDS[c.reactions[lead]!.outcome!],
      claim: 'The narrative reports a death, and no reaction has a fatal outcome.',
      quote: quoteAt(n, died), at: died, doubts: [], strength: 0.85, fix: { field: `reactions.${lead}.outcome`, value: 'fatal' },
    }); // prettier-ignore
  return out;
}

const START =
  /\b(?:start(?:ed|ing)?|began|begun|commenc\w+|initiat\w+|since|from|first (?:\S+ ){0,5}?(?:dose|tablet|injection|infusion|capsule|pen)|prescribed|put on|given|received|introduced|added|start:?)\b/i;
/** The date belongs to a change of dose, not to the first or last day. */
const CHANGE =
  /\b(?:halv|reduc|lower|cut|increas|rais|doubl|leave out|left out|restart|resum|switch|re-?challeng)\w*\b/i;
const STOP =
  /\b(?:stop(?:ped)?|discontinu\w+|withdrawn|ceased|last (?:dose|tablet|injection|vial|capsule|infusion|pill|cycle|patch)|until|came off|finished|to)\b/i;

function timeline(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const dates = datesSaid(n, c.received);
  const all = eventsSaid(n);
  const off = (field: string | undefined, days: string[]): number =>
    field ? Math.min(...days.map((d) => Math.abs(daysBetween(field, d)))) : 0;
  const file = (
    field: string,
    value: string,
    what: string,
    d: (typeof dates)[number],
    strength: number,
  ): void => {
    const by = off(value, d.days);
    if (by <= (d.loose ? 6 : 0)) return;
    out.push({
      agent: 'timeline', kind: 'timeline', field, holds: day(value),
      claim: `${what} is recorded as ${day(value)}; the narrative puts it on ${day(d.days[0]!)}, ${by} ${by === 1 ? 'day' : 'days'} apart.`,
      quote: quoteAt(n, d), at: d, doubts: d.doubts.filter((x) => x !== 'denied'), strength: strength - (by === 1 ? 0.15 : 0) - (d.days.length > 1 ? 0.1 : 0),
      fix: { field, value: d.days[0] },
    }); // prettier-ignore
  };
  /** The words between the last date (or the sentence's start) and this one say what this date is. */
  const lead = (d: (typeof dates)[number]): string => {
    const s = sentenceAt(n, d.start);
    const prev = dates.filter((x) => x.end <= d.start && x.start >= s.start).at(-1);
    return n.text.slice(prev?.end ?? s.start, d.start);
  };
  c.drugs.forEach((drug, i) => {
    const names = drugSaid(n, drug.name);
    const alone = c.drugs.length === 1;
    const near = dates.filter((d) => {
      const s = sentenceAt(n, d.start);
      if (knownDrugsIn(lead(d)).some((k) => !c.drugs.some((x) => x.name.toLowerCase().includes(k.name))))
        return false;
      const inside = c.drugs.map(
        (x) =>
          drugSaid(n, x.name)
            .filter((m) => m.start >= s.start && m.end <= d.start)
            .at(-1)?.start ?? -1,
      );
      const nearest = inside.indexOf(Math.max(...inside));
      return names.length > 0 && (Math.max(...inside) >= 0 ? nearest === i : alone);
    });
    const starts = near.filter((d) => {
      const words = lead(d);
      const m = [...words.matchAll(new RegExp(START.source, 'gi'))].at(-1);
      const e = eventsIn(words).at(-1);
      const x = [...words.matchAll(new RegExp(STOP.source, 'gi'))].at(-1);
      const words2 = words.slice(m?.index ?? 0);
      // "since" and "from" need the drug beside them; "started" does not.
      if (!m || CHANGE.test(words) || words2.length > 70) return false;
      if (/^(?:since|from)$/i.test(m[0]) && !new RegExp(`\\b${escapeName(drug.name)}`, 'i').test(words))
        return false;
      return (
        drugSaid(n, drug.name).some((q) => Math.abs(q.start - d.start) < 160) &&
        !(e && e.start > m.index) &&
        !(x && x.index > m.index)
      );
    });
    if (drug.start && starts.length && starts.every((d) => off(drug.start, d.days) > (d.loose ? 6 : 0)))
      file(`drugs.${i}.start`, drug.start, `The first day of ${drug.name}`, starts[0]!, 0.85);
    const stops = near.filter((d) => {
      const m = [...lead(d).matchAll(new RegExp(STOP.source.replace('|to)', ')'), 'gi'))].at(-1);
      return (
        m &&
        !CHANGE.test(lead(d)) &&
        lead(d).length - m.index < 60 &&
        !/[,;]\s|\band\b/.test(lead(d).slice(m.index)) &&
        !eventsIn(lead(d).slice(m.index)).length
      );
    });
    if (drug.stop && stops.length && stops.every((d) => off(drug.stop, d.days) > (d.loose ? 6 : 0)))
      file(`drugs.${i}.stop`, drug.stop, `The last day of ${drug.name}`, stops[0]!, 0.8);
  });
  const first = c.drugs
    .filter((d) => d.role !== 'concomitant' && d.start)
    .map((d) => d.start!)
    .sort()[0];
  c.reactions.forEach((r, i) => {
    if (!r.onset) return;
    const id = conceptOf(r.term);
    const mine = all.filter((e) => e.id === id && !e.doubts.length);
    const near = dates.filter((d) => {
      const s = sentenceAt(n, d.start);
      const e = mine.find((x) => x.start >= s.start && x.end <= s.end);
      if (!e) return false;
      const words = lead(d);
      const other =
        OUTCOME_CUES.some(([, re]) => new RegExp(re.source, 'i').test(words)) ||
        new RegExp(STOP.source.replace('|to)', ')'), 'i').test(words) ||
        /\b(?:seen|discharged|admitted|biops|test|report|died|passed away|death|by the|by\s*$|review|last seen|still|until|healed|gone|settled|clinic|bloods?|level)/i.test(
          words,
        );
      const after = n.text.slice(d.end, d.end + 40);
      if (!eventsIn(words).length && !eventsIn(after).length) return false;
      if (/^[^.;]{0,60}\b(?:days?|weeks?|months?) later\b/i.test(n.text.slice(d.end, s.end))) return false;
      const begun = [...words.matchAll(new RegExp(START.source, 'gi'))].at(-1)?.index ?? -1;
      const lastEvent = eventsIn(words).at(-1)?.start ?? -1;
      const drugFirst =
        (begun > lastEvent &&
          lastEvent >= 0 &&
          c.drugs.some((x) =>
            words.slice(lastEvent).toLowerCase().includes(x.name.toLowerCase().split(' ')[0]!),
          )) ||
        (START.test(words) &&
          c.drugs.some((x) => words.toLowerCase().includes(x.name.toLowerCase().split(' ')[0]!)) &&
          !eventsIn(words).length);
      return !other && !drugFirst;
    });
    if (
      near.length &&
      near.every((d) => off(r.onset, d.days) > (d.loose ? 6 : 0) && (!r.end || off(r.end, d.days) > 0))
    )
      file(
        `reactions.${i}.onset`,
        r.onset,
        `The start of ${r.term}`,
        near[0]!,
        dates.some((d) => off(r.onset, d.days) === 0) ? 0.5 : 0.75,
      );

    // "no difficulty until the evening of 17 June" gives the day it began.
    const until =
      c.reactions.length === 1 &&
      dates.find((d) =>
        /\b(?:no|not|without|never|fine|well)\b[^.;]*\b(?:until|before)\b[^.;\d]{0,24}$/i.test(
          n.text.slice(sentenceAt(n, d.start).start, d.start),
        ),
      );
    if (until && !out.some((f) => f.field === `reactions.${i}.onset`))
      file(`reactions.${i}.onset`, r.onset, `The start of ${r.term}`, until, 0.8);

    // "ten days after the first dose", worked out from the two dates on file.
    if (!first) return;
    const wait = daysBetween(first, r.onset);
    for (const w of waitsSaid(n)) {
      const s = sentenceAt(n, w.start);
      const own =
        mine.some((e) => e.start >= s.start && e.end <= s.end) ||
        (c.reactions.length === 1 && eventsIn(s.text).length === 0);
      if (
        !own ||
        w.doubts.some((d) => d !== 'planned') ||
        (w.from === 'story' &&
          (mine[0] === undefined ||
            w.start > mine[0].end + 40 ||
            /stop|discontinu|withdr|resolv|recover|settl|clear|discharg/i.test(s.text)))
      )
        continue;
      if (/stop|discontinu|withdr/i.test(n.text.slice(w.start, w.end + 25))) continue;
      const slack = Math.max(1.5, w.days * 0.25);
      const by = Math.abs(wait - w.days);
      if (by <= slack || out.some((f) => f.field === `reactions.${i}.onset`)) continue;
      out.push({
        agent: 'timeline', kind: 'timeline', field: `reactions.${i}.onset`, holds: day(r.onset),
        claim: `The dates on file put ${r.term} ${wait < 0 ? `${-wait} days before` : `${wait} days after`} the first dose; the narrative says ${n.text.slice(w.start, w.end)}.`,
        quote: quoteAt(n, w), at: w, doubts: [], strength: Math.min(0.9, (w.from === 'drug' ? 0.55 : 0.4) + Math.min(0.35, by / (w.days + 5) / 2)),
      }); // prettier-ignore
    }
  });
  return out;
}

function dose(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const doses = dosesSaid(n);
  const owner = (at: number): number => {
    const s = sentenceAt(n, at);
    let who = -1;
    let from = -1;
    c.drugs.forEach((d, i) => {
      const m = drugSaid(n, d.name)
        .filter((x) => x.start >= s.start && x.start < at)
        .at(-1);
      if (m && m.start > from) [who, from] = [i, m.start];
    });
    if (who < 0) {
      if (knownDrugsIn(n.text.slice(s.start, at)).length) return -1;
      const after = c.drugs.findIndex((d) =>
        drugSaid(n, d.name).some((x) => x.start >= at && x.start < Math.min(s.end, at + 45)),
      );
      return after >= 0 ? after : c.drugs.length === 1 ? 0 : -1;
    }
    // Another medicine is named between the drug and the dose, so the dose is that one's.
    if (who < 0) return -1;
    return knownDrugsIn(n.text.slice(from + 4, at)).some(
      (k) => !c.drugs.some((d) => d.name.toLowerCase().startsWith(k.name)),
    )
      ? -1
      : who;
  };
  c.drugs.forEach((d, i) => {
    if (d.dose !== undefined && d.unit) {
      const own = amount(d.dose, d.unit);
      const freq = d.frequency ? timesADay(d.frequency) : null;
      const mine = doses.filter(
        (x) =>
          x.scale === own.scale &&
          !x.doubts.includes('past') &&
          !x.doubts.includes('relative') &&
          owner(x.start) === i,
      );
      const loose = doses.filter((x) => x.scale === own.scale && [i, -1].includes(owner(x.start)));
      const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.02 * Math.max(a, b);
      const same = loose.some(
        (x) =>
          near(x.value, own.value) ||
          near(x.value * x.count, own.value) ||
          (freq !== null &&
            (near(x.value, own.value * freq) ||
              (x.perDay !== null && near(x.value * x.count * x.perDay, own.value * freq)))),
      );
      const split = new RegExp(
        `(\\d[\\d.]*) ?(mg|mcg|g|units?)? (?:in the morning|each morning|mane|am)[^.;\\d]{1,12}(\\d[\\d.]*) ?(?:mg|mcg|g|units?)? (?:at night|in the evening|nocte|at bedtime|pm)`,
        'i',
      ).exec(n.text);
      if (split && split[1] !== split[3] && freq === 2 && mine.some((x) => x.start === split.index)) {
        const x = mine.find((q) => q.start === split.index)!;
        out.push({
          agent: 'dose', kind: 'dose', field: `drugs.${i}.dose`, holds: `${d.dose} ${d.unit}, ${d.frequency}`,
          claim: `${d.name} is entered as the same dose twice a day; the narrative gives two different ones.`,
          quote: quoteAt(n, x), at: x, doubts: x.doubts.filter((q) => q !== 'planned'), strength: 0.8,
        }); // prettier-ignore
      }
      const first = mine.find((x) => !x.changed);
      if (first && !same) {
        const x = first;
        const ratio = Math.max(x.value, own.value) / Math.min(x.value, own.value);
        const slip = [10, 100, 1000].some((k) => near(ratio, k));
        const words = n.text.slice(x.start, x.end);
        out.push({
          agent: 'dose', kind: 'dose', field: `drugs.${i}.dose`, holds: `${d.dose} ${d.unit}`,
          claim: `${d.name} is entered as ${d.dose} ${d.unit}; the narrative says ${words}${slip ? `, ${Math.round(ratio)} times ${x.value > own.value ? 'more' : 'less'}` : ''}.`,
          quote: quoteAt(n, x), at: x, doubts: x.doubts.filter((q) => q !== 'planned'), strength: slip ? 0.95 : 0.8,
          fix: { field: `drugs.${i}.dose`, value: own.scale === 'mg' ? x.value / amount(1, d.unit).value : x.value },
        }); // prettier-ignore
      } else if (freq !== null) {
        const told = mine.filter((x) => x.perDay !== null && !x.total);
        // A changed dose is told with its own frequency, so any match will do.
        if (
          told.length &&
          !told.some((x) => near(x.perDay!, freq) || near(x.value * x.count * x.perDay!, own.value * freq))
        ) {
          const x = told[0]!;
          out.push({
            agent: 'dose', kind: 'dose', field: `drugs.${i}.frequency`, holds: d.frequency!,
            claim: `${d.name} is entered as ${d.frequency}; the narrative gives another rhythm.`,
            quote: quoteAt(n, x), at: x, doubts: x.doubts.filter((q) => q !== 'planned'), strength: 0.8,
          }); // prettier-ignore
        }
      }
    }
    if (d.route) {
      const own = routeOf(d.route);
      const spots = drugSaid(n, d.name)
        .filter((x) => !x.doubts.length)
        .map((x) => {
          const s = sentenceAt(n, x.start);
          const next =
            [...c.drugs.flatMap((o) => (o === d ? [] : drugSaid(n, o.name))), ...knownDrugsIn(n.text)]
              .map(
                (o) =>
                  o.start -
                  (/(?:oral|topical|intravenous|inhaled|iv|sc)\s$/i.exec(n.text.slice(0, o.start))?.[0]
                    .length ?? 0),
              )
              .filter((o) => o > x.end)
              .sort((a, b) => a - b)[0] ?? Infinity;
          return {
            x,
            text: n.text
              .slice(Math.max(s.start, x.start - 14), Math.min(s.end, x.end + 60, next))
              .replace(x.start - 14 > s.start ? /^\S*\s/ : '', ''),
          };
        });
      const told = spots
        .map((s) => ({ ...s, route: routeOf(s.text), own: own !== null && routesOf(s.text).includes(own) }))
        .filter((s) => s.route);
      if (own && told.length && told.every((s) => !s.own))
        out.push({
          agent: 'dose', kind: 'dose', field: `drugs.${i}.route`, holds: d.route,
          claim: `${d.name} is entered as ${d.route}; the narrative says ${told[0]!.route}.`,
          quote: quoteAt(n, told[0]!.x), at: told[0]!.x, doubts: [], strength: 0.7, fix: { field: `drugs.${i}.route`, value: told[0]!.route },
        }); // prettier-ignore
    }
  });

  // A medicine that is told as being taken, and is nowhere in the list.
  for (const k of knownDrugsIn(n.text)) {
    if (
      c.drugs.some(
        (d) => d.name.toLowerCase().includes(k.name) || k.name.includes(d.name.toLowerCase().split(' ')[0]!),
      )
    )
      continue;
    if (out.some((f) => f.kind === 'drug' && f.claim.toLowerCase().startsWith(k.name))) continue;
    const s = sentenceAt(n, k.start);
    const before = s.text.slice(0, k.start - s.start);
    const cure =
      /\b(?:treated|managed|swap\w+|given|gave|receiv\w+|administered|prescribed|responded|relie\w+|settled|improved|started on|switched|changed|replaced|substitut\w+|instead|rescue|injection of|infusion of|stat)\b/i.test(
        before.slice(-170),
      );
    const early = datesSaid(n, c.received).some(
      (d) =>
        d.start >= s.start &&
        d.end <= s.end &&
        c.reactions.every((r) => r.onset && d.days.every((x) => x < r.onset!)),
    );
    const taking =
      /\b(?:had|been) prescribed\s+$/i.test(before) ||
      /\balso\s+$/i.test(before) ||
      (early && cure) ||
      /\b(?:continued (?:her|his|the|on)|also (?:takes?|taking|on|uses?|had|been)|other (?:medic\w+|drugs?|tablets?)|con ?meds?|concomitant\w*|regular\w*|long-?term|still uses|takes|was (?:also )?(?:on|taking)|alongside|together with|usual|additionally|as well as|over the counter|maintenance|(?:home|current|usual|daily) (?:medications?|drugs?|medicines?)|co-?medic\w+|been (?:on|taking))\b/i.test(
        before,
      ) ||
      /\b(?:for years|since|as well|long-?term|daily for|also)\b/i.test(s.text.slice(k.end - s.start));
    const course = /\b(?:successfully|was|were) (?:\w+ )?(?:treated|managed)\b/i.test(before);
    const told = eventsSaid(n).find((e) => codedFor(c, e.id) >= 0)?.start ?? Infinity;
    /** Named with the suspect, before anything had gone wrong. */
    const beside =
      k.start < told &&
      /\b(?:receiv\w+|underwent|undergoing|treat(?:ed|ment) with|therapy with|chemotherapy|regimen|combin\w+|plus|administered)\b/i.test(
        before,
      );
    if (course && !beside && k.start > told) continue;
    if (cure && !taking && !beside) continue;
    const words = n.text.slice(k.start, k.end);
    out.push({
      agent: 'dose', kind: 'drug', field: 'drugs', holds: list(c.drugs.map((d) => d.name)),
      claim: `${words} is told as being taken and is not in the list of drugs.`,
      quote: quoteAt(n, k), at: k, doubts: doubtsAt(n, k), strength: taking ? 0.85 : beside ? 0.65 : 0.4,
      fix: { field: 'drugs', value: { name: words, role: 'concomitant' } },
    }); // prettier-ignore
  }
  // Blame laid on a drug that is listed as a bystander.
  c.drugs.forEach((d, i) => {
    if (d.role !== 'concomitant') return;
    const name = escapeName(d.name);
    const blame = standing(
      said(
        n,
        new RegExp(
          `\\b(?:(?:due|related|attributed|secondary) to|attribut\\w+ (?:\\w+ ){1,4}to|caused by|(?:was|as) the suspect(?:ed)?|suspect(?:s|ed)?(?: drug)?(?: was| is|:)?|blam\\w+|induced by|(?:adverse (?:effects?|reactions?|events?)|toxicity|side effects?) (?:of|to|from)|(?:hypersensitivity|allergy|allergic|reaction) to(?: both)?(?: \\w+ and)?)\\s+(?:the\\s+)?${name}|${name}(?:\\s*\\([^)]{1,20}\\))?(?:[- ](?:induced|related|associated)|\\s+(?:was|is)\\s+(?:the\\s+)?(?:suspected|to blame|the cause|the suspect|considered the))`,
          'gi',
        ),
      ),
    )[0];
    if (blame)
      out.push({
        agent: 'dose', kind: 'drug', field: `drugs.${i}.role`, holds: 'concomitant',
        claim: `The reporter holds ${d.name} responsible, and it is listed as concomitant.`,
        quote: quoteAt(n, blame), at: blame, doubts: [], strength: 0.85, fix: { field: `drugs.${i}.role`, value: 'suspect' },
      }); // prettier-ignore
  });
  // One the reporter clears by name, listed as a suspect; or two blamed together, and one of them listed as a bystander.
  c.drugs.forEach((d, i) => {
    if (out.some((f) => f.field === `drugs.${i}.role`)) return;
    for (const m of drugSaid(n, d.name)) {
      const s = sentenceAt(n, m.start);
      const cleared =
        /\b(?:not (?:suspected|(?:thought|considered|believed|felt) (?:to be )?(?:responsible|related|the cause|relevant|involved))|no (?:allegation|suspicion|blame)|does not suspect|not to blame|exonerated|has no part|had no part|unrelated to the event)\b/i.exec(
          s.text.slice(m.end - s.start),
        );
      const blamed =
        /\b(?:both (?:implicated|suspected|suspect|responsible|to blame|blamed)|interaction between|(?:two|both) (?:medicines|drugs)(?: \w+){0,3} (?:responsible|to blame|suspected)|co-?suspect)\b/i.test(
          s.text,
        );
      if (d.role === 'concomitant' ? !blamed || Boolean(cleared) : !cleared) continue;
      out.push({
        agent: 'dose', kind: 'drug', field: `drugs.${i}.role`, holds: d.role,
        claim: d.role === 'concomitant' ? `The reporter holds ${d.name} responsible as well, and it is listed as concomitant.` : `The reporter does not suspect ${d.name}, and it is listed as a suspect.`,
        quote: quoteAt(n, m), at: m, doubts: [], strength: 0.8, fix: { field: `drugs.${i}.role`, value: d.role === 'concomitant' ? 'suspect' : 'concomitant' },
      }); // prettier-ignore
      break;
    }
  });
  return out;
}
const escapeName = (s: string): string => s.split(/\s/)[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ACTION_WORDS: Record<Action, string> = {
  withdrawn: 'stopped', 'dose-reduced': 'reduced', 'dose-increased': 'increased', 'not-changed': 'continued unchanged',
  'not-applicable': 'not applicable', unknown: 'unknown',
}; // prettier-ignore
function action(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const cues = ACTION_CUES.flatMap(([a, re]) => said(n, re).map((s) => ({ ...s, a })))
    .filter(
      (x, _i, all) =>
        !all.some(
          (y) => y !== x && y.start <= x.start && y.end >= x.end && y.end - y.start > x.end - x.start,
        ),
    )
    .filter(
      (x) =>
        !(x.a !== 'not-changed' && x.doubts.includes('denied')) &&
        !x.doubts.some((d) => d === 'past' || d === 'relative' || d === 'general'),
    )
    .sort((a, b) => a.start - b.start);
  c.drugs.forEach((d, i) => {
    if (!d.action || d.action === 'unknown' || d.action === 'not-applicable') return;
    const mine = cues.filter((q) => {
      const s = sentenceAt(n, q.start);
      const words = n.text.slice(Math.max(s.start, q.start - 45), Math.min(s.end, q.end + 45));
      const named = c.drugs.map(
        (x) =>
          drugSaid(n, x.name)
            .filter((m) => m.start >= s.start && m.end <= s.end)
            .map((m) => Math.abs(m.start - q.start))
            .sort((a, b) => a - b)[0] ?? Infinity,
      );
      if (Math.min(...named) < Infinity) return named.indexOf(Math.min(...named)) === i;
      if (knownDrugsIn(words).length) return false;
      if (
        eventsIn(n.text.slice(q.start, Math.min(s.end, q.end + 25))).length &&
        !/tablet|dose|drug|medic|treatment|therapy|course|\bit\b/i.test(words)
      )
        return false;
      const suspects = c.drugs.filter((x) => x.role !== 'concomitant');
      return (
        d.role !== 'concomitant' &&
        suspects[0] === d &&
        /\b(?:drug|medic\w+|treatment|therapy|tablets?|capsules?|it|them|taking|dose|course|injections?|infusions?|patch|pen|\d+ ?mg)\b/i.test(
          words,
        )
      );
    });
    if (!mine.length) return;
    const told = new Set(mine.map((q) => q.a));
    // "Continued, at 25 mg instead of 50" is a change of dose, whatever else was said about continuing.
    const changed =
      d.action === 'not-changed' ? mine.filter((q) => q.a.startsWith('dose-') && !q.doubts.length) : [];
    if (told.has(d.action) && !changed.length) return;
    const last = changed.at(-1) ?? mine.at(-1)!;
    const plain = drugSaid(n, d.name).some((m) => Math.abs(m.start - last.start) < 60);
    const stopped = d.stop !== undefined;
    out.push({
      agent: 'action', kind: 'action', field: `drugs.${i}.action`, holds: ACTION_WORDS[d.action],
      claim: `${d.name} is recorded as ${ACTION_WORDS[d.action]}; the narrative says it was ${ACTION_WORDS[last.a]}.`,
      quote: quoteAt(n, last), at: last, doubts: last.doubts.filter((x) => x !== 'denied'),
      strength: Math.max(0.2, (last.a === 'withdrawn' || d.action === 'withdrawn' ? 0.75 : 0.6) + (plain ? 0.15 : 0) + (told.size > 1 ? -0.2 : 0) - (stopped && last.a === 'not-changed' ? 0.15 : 0)),
      fix: { field: `drugs.${i}.action`, value: last.a },
    }); // prettier-ignore
  });
  return out;
}

function patient(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const { age, ageUnit = 'year', sex, weightKg } = c.patient;
  if (age !== undefined) {
    const years = age * { year: 1, month: 1 / 12, week: 7 / 365, day: 1 / 365 }[ageUnit];
    const told = agesSaid(n).filter((a) => !a.doubts.includes('relative') && !a.doubts.includes('past'));
    if (
      told.length &&
      told.every((a) => Math.abs(a.years - years) > a.slack + (ageUnit === 'year' ? 0 : 0.15 * years))
    ) {
      const a = told[0]!;
      out.push({
        agent: 'patient', kind: 'patient', field: 'patient.age', holds: `${age} ${ageUnit}s`,
        claim: `The age is entered as ${age} ${ageUnit}s; the narrative says ${n.text.slice(a.start, a.end)}.`,
        quote: quoteAt(n, a), at: a, doubts: a.doubts.filter((d) => d !== 'denied' && d !== 'planned' && d !== 'general'), strength: Math.abs(a.years - years) <= 1 ? 0.6 : 0.85,
        ...(ageUnit === 'year' && Number.isInteger(a.years) ? { fix: { field: 'patient.age', value: a.years } } : {}),
      }); // prettier-ignore
    }
  }
  const s = sexSaid(n);
  if (sex && s && s.sex !== sex)
    out.push({
      agent: 'patient', kind: 'patient', field: 'patient.sex', holds: sex,
      claim: `The sex is entered as ${sex}; the narrative is about ${s.sex === 'female' ? 'a woman or girl' : 'a man or boy'}.`,
      quote: quoteAt(n, s), at: s, doubts: [], strength: 0.9 * s.sure, fix: { field: 'patient.sex', value: s.sex },
    }); // prettier-ignore
  const w = weightsSaid(n).filter((x) => !x.doubts.includes('past') && !x.doubts.includes('relative'));
  if (weightKg !== undefined && w.length && w.every((x) => Math.abs(x.kg - weightKg) > Math.max(1, weightKg * 0.03)))
    out.push({
      agent: 'patient', kind: 'patient', field: 'patient.weightKg', holds: `${weightKg} kg`,
      claim: `The weight is entered as ${weightKg} kg; the narrative says ${n.text.slice(w[0]!.start, w[0]!.end)}.`,
      quote: quoteAt(n, w[0]!), at: w[0]!, doubts: [], strength: 0.85, fix: { field: 'patient.weightKg', value: Math.round(w[0]!.kg * 10) / 10 },
    }); // prettier-ignore
  return out;
}

/** What one unit is worth in the other, for units that are used side by side. */
const PER: Record<string, Array<[RegExp, number]>> = {
  creatinine: [[/mol/i, 1], [/mg/i, 88.4]], glucose: [[/mmol/i, 1], [/mg/i, 1 / 18]], bilirubin: [[/mol/i, 1], [/mg/i, 17.1]],
  haemoglobin: [[/g\/l/i, 1], [/g\/dl|g%/i, 10]], calcium: [[/mmol/i, 1], [/mg/i, 0.25]],
}; // prettier-ignore
const unitKey = (u: string): string =>
  u
    .toLowerCase()
    .replace(/[µμ]/g, 'u')
    .replace(/\s/g, '')
    .replace('meq', 'mmol')
    .replace('iu', 'u')
    .replace('micromol', 'umol')
    .replace('units', 'u');
function lab(c: SafetyCase, n: Narrative): Finding[] {
  const out: Finding[] = [];
  const every = labsSaid(n);
  const told = every.filter((l) => !l.doubts.includes('past') && !l.doubts.includes('relative'));
  (c.tests ?? []).forEach((t, i) => {
    const key = labOf(t.name);
    const mine = told.filter((l) => l.lab === key);
    const known = (c.tests ?? []).filter((x) => labOf(x.name) === key);
    // A degree of fever is under three in a hundred, and still a different fever.
    const near = (a: number, b: number): boolean =>
      Math.abs(a - b) <= (key === 'temperature' ? 0.002 : 0.03) * Math.max(Math.abs(a), Math.abs(b));
    const scale = (u: string): number | null => PER[key]?.find(([re]) => re.test(u))?.[1] ?? null;
    const agree = (l: (typeof mine)[number], x: typeof t): boolean => {
      const [a, b] = [scale(l.unit), scale(x.unit)];
      if (l.unit && a !== null && b !== null) return near(l.value * a, x.value * b);
      return (
        near(l.value, x.value) ||
        [1000, 1e6].some((k) => near(l.value, x.value * k) && !unitKey(l.unit).startsWith(unitKey(x.unit)))
      );
    };
    if (mine.length && !every.some((l) => l.lab === key && agree(l, t))) {
      const l = mine.find((x) => !known.some((k) => agree(x, k))) ?? null;
      if (l) {
        const unitOnly = near(l.value, t.value);
        out.push({
          agent: 'lab', kind: 'lab', field: `tests.${i}.${unitOnly ? 'unit' : 'value'}`, holds: `${t.value} ${t.unit}`,
          claim: `${t.name} is entered as ${t.value} ${t.unit}; the narrative says ${l.value}${l.unit ? ` ${l.unit}` : ''}.`,
          quote: quoteAt(n, l), at: l, doubts: l.doubts.filter((d) => d !== 'denied' && d !== 'planned'), strength: 0.85,
          fix: { field: `tests.${i}.${unitOnly ? 'unit' : 'value'}`, value: unitOnly ? l.unit : l.value },
        }); // prettier-ignore
        return;
      }
    }
    // Said to be high, entered as low.
    const side =
      t.high !== undefined && t.value > t.high
        ? 'high'
        : t.low !== undefined && t.value < t.low
          ? 'low'
          : t.high !== undefined && t.low !== undefined
            ? 'normal'
            : null;
    const spoken = LAB_SIDE.flatMap(([sideSaid, words]) => {
      const named = told.find((l) => l.lab === key);
      const spots = named ? [named] : labWords(n, key);
      return spots.flatMap((sp) => {
        const s = sentenceAt(n, sp.start);
        const text = n.text.slice(
          Math.max(s.start, sp.start - 30),
          Math.min(s.end, sp.start + t.name.length + 45),
        );
        return words.test(text) &&
          !/range|limit|reference|normal (?:below|above|up)|\((?:normal|ref)/i.test(text)
          ? [{ side: sideSaid, at: sp }]
          : [];
      });
    });
    const sides = new Set(spoken.map((x) => x.side));
    if (side && spoken.length && !sides.has(side) && sides.size === 1)
      out.push({
        agent: 'lab', kind: 'lab', field: `tests.${i}.value`, holds: `${t.value} ${t.unit}`,
        claim: `${t.name} is ${side} as entered (${t.value} ${t.unit}); the narrative calls it ${spoken[0]!.side}.`,
        quote: quoteAt(n, spoken[0]!.at), at: spoken[0]!.at, doubts: [], strength: 0.6,
      }); // prettier-ignore
  });
  return out;
}
const LAB_SIDE: Array<['high' | 'low' | 'normal', RegExp]> = [
  ['high', /\b(?:raised|elevated|high|increased|rose|risen|climbed|above)\b/i],
  ['low', /\b(?:low|reduced|decreased|fell|fallen|dropped|below)\b/i],
  ['normal', /\b(?:was|were|is|remained|stayed) (?:entirely |completely )?(?:normal|unremarkable)\b/i],
];
const labWords = (n: Narrative, key: string): Said[] => {
  const re = new RegExp(`\\b${key.replace(/[^a-z0-9 ]/g, '')}\\b`, 'gi');
  return standing(said(n, re));
};

function peers(c: SafetyCase): Finding[] {
  const out: Finding[] = [];
  if (!c.serious) {
    const p = seriousChance(c);
    if (p !== null && p.chance >= 0.95)
      out.push({
        agent: 'peers', kind: 'seriousness', field: 'serious', holds: 'Not serious',
        claim: `Of real reports that look like this one (${p.because}), about ${Math.round(p.chance * 100)}% are serious. This one is not.`,
        quote: null, at: null, doubts: [], strength: p.chance * 0.7,
      }); // prettier-ignore
  }
  c.drugs.forEach((d, i) => {
    if (d.dose === undefined || !d.unit) return;
    const a = amount(d.dose, d.unit);
    const odd = a.scale === 'mg' ? doseAmongPeers(d.name, a.value) : null;
    if (odd)
      out.push({
        agent: 'peers', kind: 'dose', field: `drugs.${i}.dose`, holds: `${d.dose} ${d.unit}`,
        claim: `${d.dose} ${d.unit} of ${d.name} is ${odd.times} times ${odd.more ? 'more' : 'less'} than the usual ${odd.usual} mg in ${odd.reports.toLocaleString('en-US')} real reports.`,
        quote: null, at: null, doubts: [], strength: Math.min(0.9, 0.5 + Math.log10(odd.times) / 5),
      }); // prettier-ignore
  });
  if (c.patient.sex) {
    const p = sexChance(c);
    if (p && p.sex !== c.patient.sex)
      out.push({
        agent: 'peers', kind: 'patient', field: 'patient.sex', holds: c.patient.sex,
        claim: `${p.because} is reported for a ${p.sex} patient in ${Math.round(p.chance * 100)}% of real reports.`,
        quote: null, at: null, doubts: [], strength: 0.6,
      }); // prettier-ignore
  }
  return out;
}

export const AGENTS: readonly Agent[] = [
  { id: 'seriousness', name: 'Seriousness', asks: 'Does the story meet a reason to call it serious that is not ticked?', inspect: seriousness },
  { id: 'events', name: 'Events', asks: 'Is every event in the story coded, and coded as what it was?', inspect: events },
  { id: 'outcome', name: 'Outcome', asks: 'Did it end the way the field says?', inspect: outcome },
  { id: 'timeline', name: 'Timeline', asks: 'Do the dates on file tell the same story in the same order?', inspect: timeline },
  { id: 'dose', name: 'Medicines', asks: 'Are the medicines, doses, rhythms and routes the ones that were taken?', inspect: dose },
  { id: 'action', name: 'Action taken', asks: 'Was the drug stopped, changed or continued, as recorded?', inspect: action },
  { id: 'patient', name: 'Patient', asks: 'Is this the same person: age, sex and weight?', inspect: patient },
  { id: 'lab', name: 'Lab results', asks: 'Are the results and units the ones in the story?', inspect: lab },
  { id: 'peers', name: 'Peers', asks: 'Does the case look like real reports of its kind?', inspect: (c) => peers(c) },
]; // prettier-ignore

export const specialists = (c: SafetyCase): Array<{ agent: Agent; found: Finding[] }> => {
  const n = readNarrative(c);
  return AGENTS.map((agent) => ({ agent, found: agent.inspect(c, n) }));
};
export { isKnownDrug };
