/** The safety case swarm: what it raises, what it must not, and that nobody but a person changes a case. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { seriousChance, doseAmongPeers } from '../../src/safety/peers';
import {
  agesSaid,
  amount,
  datesSaid,
  dosesSaid,
  labsSaid,
  readNarrative,
  timesADay,
} from '../../src/safety/read';
import { SAMPLES, sampleNamed } from '../../src/safety/samples';
import { standardChecks } from '../../src/safety/standard';
import { draftQuery, runSwarm, withFix } from '../../src/safety/swarm';
import { compare } from '../../src/safety/twins';
import { load, score } from '../../scripts/safety/score';
import type { SafetyCase } from '../../src/safety/types';

const base: SafetyCase = {
  id: 'T-1', received: '2026-08-01', patient: { age: 50, sex: 'female', weightKg: 60 },
  drugs: [{ name: 'naproxen', role: 'suspect', dose: 500, unit: 'mg', frequency: 'twice daily', route: 'oral', start: '2026-06-01', action: 'withdrawn' }],
  reactions: [{ term: 'Rash', onset: '2026-06-10', outcome: 'recovered' }],
  serious: false, criteria: {},
  narrative: 'A 50-year-old woman took naproxen 500 mg twice daily by mouth from 1 June 2026. A rash began on 10 June 2026. Naproxen was stopped and the rash resolved.',
}; // prettier-ignore
const told = (narrative: string, more: Partial<SafetyCase> = {}): SafetyCase => ({
  ...base,
  ...more,
  narrative,
});
const plus = (words: string): SafetyCase => told(`${base.narrative} ${words}`);
const kinds = (c: SafetyCase): string[] => runSwarm(c).findings.map((f) => f.kind);

describe('a case whose fields and narrative agree', () => {
  it('is clear', () => {
    expect(runSwarm(base)).toMatchObject({ verdict: 'CLEAR', findings: [] });
  });
  it.each([
    ['denied', 'She did not require hospitalisation.', /did not happen/],
    ['about a relative', 'Her father died of a stroke.', /relative/],
    ['long before the drug', 'She was hospitalised in 2012 for pneumonia.', /before the drug/],
    ['planned for something else', 'She was admitted for a planned knee replacement.', /planned/],
  ])('stays clear when a stay or a death is %s, and says why', (_what, words, why) => {
    const r = runSwarm(plus(words));
    expect(r.verdict).toBe('CLEAR');
    expect(r.dismissed.some((d) => why.test(d.why))).toBe(true);
  });
  it.each([
    [
      'says what a drug can do',
      'Naproxen is widely used, and it can cause fatal bleeding and seizures.',
      /general knowledge/,
    ],
    [
      'names a protein after a death',
      'He had once been given a programmed cell death protein 1 inhibitor.',
      null,
    ],
    [
      'gives another reason for the stay',
      'She was hospitalized for a hip replacement.',
      /another reason|planned/,
    ],
    ['gives a cause that is no drug', 'She developed ileus due to colon cancer.', /another reason/],
  ])('stays clear when a sentence of a published report %s', (_what, words, why) => {
    const r = runSwarm(plus(words));
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('CLEAR');
    if (why) expect(r.dismissed.some((d) => why.test(d.why))).toBe(true);
  });
  it('still hears of a death that is told with a "not"', () => {
    expect(kinds(plus('On 20 June she could not be saved and passed away.'))).toContain('seriousness');
  });
  it('is not called clear when there is no narrative to read', () => {
    expect(runSwarm(told('Rash.')).verdict).toBe('UNCHECKED');
  });
});

describe('a case that passes the standard checks and is wrong', () => {
  it('hides a stay in hospital', () => {
    const c = plus('She was admitted to hospital on 11 June for two nights.');
    expect(standardChecks(c)).toEqual([]);
    const r = runSwarm(c);
    expect(r.verdict).toBe('STOP');
    expect(r.findings[0]).toMatchObject({ kind: 'seriousness', field: 'criteria.hospitalisation' });
    expect(c.narrative).toContain(r.findings[0]!.quote!);
  });
  it('hides a dose ten times too large', () => {
    const c = { ...base, drugs: [{ ...base.drugs[0]!, dose: 5000 }] };
    expect(runSwarm(c).findings.some((f) => f.field === 'drugs.0.dose')).toBe(true);
  });
  it('hides another event, a wrong outcome, a wrong sex and a wrong date', () => {
    expect(kinds(plus('She then also developed jaundice.'))).toContain('missing-event');
    expect(kinds(told(base.narrative.replace('the rash resolved', 'the rash has not resolved')))).toContain(
      'outcome',
    );
    expect(kinds({ ...base, patient: { ...base.patient, sex: 'male' } })).toContain('patient');
    expect(kinds({ ...base, reactions: [{ ...base.reactions[0]!, onset: '2026-07-10' }] })).toContain(
      'timeline',
    );
  });
});

describe('the narrative reader', () => {
  const read = (t: string) => readNarrative(told(t));
  it('knows one amount written two ways', () => {
    expect(amount(0.4, 'mg').value).toBeCloseTo(amount(400, 'micrograms').value);
    expect(dosesSaid(read('Took 1 g of paracetamol.'))[0]).toMatchObject({ value: 1000, scale: 'mg' });
  });
  it('reads how often', () => {
    expect(['once daily', 'bd', 'every 8 hours', 'once weekly', 'q6 months'].map(timesADay)).toEqual([
      1,
      2,
      3,
      1 / 7,
      1 / 180,
    ]);
  });
  it('does not take a date for a laboratory value', () => {
    expect(labsSaid(read('Creatine kinase on 24 August was 2400 U/L.')).map((l) => l.value)).toEqual([2400]);
    expect(labsSaid(read('Sodium on 03/02/2026 was 136 mmol/L.')).map((l) => l.value)).toEqual([136]);
  });
  it('keeps both days a date in figures could be', () => {
    expect(datesSaid(read('Seen on 03/04/2026.'), '2026-08-01')[0]!.days.sort()).toEqual([
      '2026-03-04',
      '2026-04-03',
    ]);
  });
  it('reads ages in months and leaves relatives out', () => {
    expect(agesSaid(read('A girl aged 8 months old.'))[0]!.years).toBeCloseTo(8 / 12);
    expect(
      agesSaid(read('Her mother, aged 80, called.')).every(
        (a) => a.doubts.includes('relative') || a.years === 80,
      ),
    ).toBe(true);
  });
});

describe('the peers', () => {
  const of = (term: string): SafetyCase => ({ ...base, reactions: [{ term }] });
  it('learned from real reports that a kidney injury is graver than a nausea', () => {
    expect(seriousChance(of('Acute kidney injury'))!.chance).toBeGreaterThan(
      seriousChance(of('Nausea'))!.chance,
    );
    expect(seriousChance(of('Not a term'))).toBeNull();
  });
  it('know a slipped unit from a high dose', () => {
    expect(doseAmongPeers('metformin', 500_000)).toMatchObject({ more: true });
    expect(doseAmongPeers('metformin', 1000)).toBeNull();
    expect(doseAmongPeers('no such drug', 5)).toBeNull();
  });
});

describe('the reading of numbers in published reports', () => {
  it('knows an age in words', () => {
    const n = readNarrative(told('A fifty-four-year-old man was seen.'));
    expect(agesSaid(n).map((a) => a.years)).toEqual([54]);
  });
  it('keeps a dose by body size apart from a plain one', () => {
    expect(amount(1, 'g/m2')).toEqual({ value: 1000, scale: 'mg/m2' });
    expect(dosesSaid(readNarrative(told('Capecitabine 1,000 mg/m2 was given.')))[0]).toMatchObject({
      value: 1000,
      scale: 'mg/m2',
    });
  });
});

describe('what a person gets', () => {
  it.each(SAMPLES.map((s) => [s.id, s] as const))('sample %s passes the standard checks', (_id, s) => {
    expect(standardChecks(s.case)).toEqual([]);
    expect(runSwarm(s.case, s.onFile).verdict === 'CLEAR').toBe(s.id === 'trap');
  });
  it('is a correction that settles the case, on a copy', () => {
    for (const s of SAMPLES.filter((x) => !x.onFile && x.id !== 'trap')) {
      const was = structuredClone(s.case);
      const mended = runSwarm(s.case).findings.reduce((c, f) => withFix(c, f), s.case);
      expect(runSwarm(mended).verdict, s.id).toBe('CLEAR');
      expect(s.case).toEqual(was);
    }
  });
  it('is a question that quotes the report and does not give the answer away', () => {
    const { case: c } = sampleNamed('dose');
    const q = draftQuery(c, runSwarm(c).findings);
    expect(q).toContain('Methotrexate 10 mg once weekly');
    expect(q).toContain('Please confirm the dose');
  });
  it('finds the same case sent in twice, and not two people on one drug', () => {
    const { case: c, onFile } = sampleNamed('twice');
    expect(runSwarm(c, onFile).findings[0]).toMatchObject({ kind: 'duplicate' });
    const other: SafetyCase = {
      ...onFile![0]!,
      patient: { age: 31, sex: 'female', weightKg: 80 },
      reactions: [{ term: 'Rash', onset: '2026-02-01' }],
    };
    expect(compare(c, other)!.score).toBeLessThan(0.6);
  });
});

it('the held-out cases are the ones that were frozen', () => {
  const frozen = JSON.parse(readFileSync('benchmarks/safety/frozen.json', 'utf8')) as Record<string, string>;
  expect(Object.keys(frozen)).toHaveLength(8);
  for (const [path, hash] of Object.entries(frozen))
    expect(
      createHash('sha256')
        .update(readFileSync(`benchmarks/safety/${path}`))
        .digest('hex'),
    ).toBe(hash);
});

it.each([
  ['published', ['real-3', 'real-4']],
  ['written', ['j', 'k']],
  ['firstRound', ['c', 'd']],
  ['newPublished', ['real-5']],
  ['newWritten', ['m']],
] as const)('the published figures for the held-out set "%s" are the ones the swarm gets', (name, sets) => {
  const { blind } = JSON.parse(readFileSync('benchmarks/safety/results.json', 'utf8')) as {
    blind: Record<string, { fullSwarm: object }>;
  };
  const held = load(sets.map((k) => `benchmarks/safety/blind/heldout-${k}.json`));
  expect(blind[name]!.fullSwarm).toMatchObject(score(held, (r) => runSwarm(r.case).findings));
});
