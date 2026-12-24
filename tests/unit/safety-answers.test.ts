import { describe, expect, it } from 'vitest';
import { markOf, readAnswers, signalsFrom, type Answers } from '../../src/safety/answers';
import { crossOf, questionsFor } from '../../src/safety/cross';
import { READERS, askedOf, missingOf, type Signal } from '../../src/safety/reader';
import { runSwarm, JUDGE } from '../../src/safety/swarm';
import type { SafetyCase } from '../../src/safety/types';

/** The rash is coded. The nosebleed is not, and nausea is only denied. */
const c: SafetyCase = {
  id: 'X-1',
  received: '2026-08-01',
  patient: { age: 52, sex: 'female' },
  drugs: [{ name: 'naproxen', role: 'suspect', dose: 250, unit: 'mg', action: 'withdrawn' }],
  reactions: [{ term: 'Rash', outcome: 'recovered' }],
  serious: false,
  criteria: {},
  narrative:
    'A 52-year-old woman took naproxen 250 mg twice daily. A rash began on her arms, and two days later she had epistaxis. She denied nausea. Naproxen was stopped and the rash resolved.',
};
const answers = (lean: (text: string) => number): Answers => ({
  reader: 'large',
  model: 'test',
  cases: {
    'X-1': {
      of: markOf(c.narrative),
      said: Object.fromEntries(questionsFor(c).map((s) => [s.text, lean(s.text)])),
    },
  },
});

describe('cross-examination', () => {
  it('asks about each thing the specialists say is missing, also about what was thrown out', () => {
    const fields = new Set(crossOf(c).map((s) => s.field));
    expect(fields).toContain('reactions+epistaxis');
    expect(fields).toContain('reactions+nausea');
    expect(missingOf({ field: 'reactions', fix: { field: 'reactions', value: { term: 'Epistaxis' } } })).toBe(
      'epistaxis',
    );
    expect(missingOf({ field: 'patient.age', fix: { field: 'patient.age', value: 3 } })).toBeNull();
    expect(askedOf({ field: 'drugs.0.frequency' })).toBe('drugs.0.dose');
  });
  it('lets the reader bring back what the challenger threw out, and drop what it does not believe', () => {
    const signal = (name: string, against: number): Signal => ({
      field: `reactions+${name}`,
      kind: 'missing-event',
      group: 'reactions+',
      against,
      held: null,
      other: null,
      by: 'large',
    });
    const without = runSwarm(c);
    expect(without.dismissed.some((d) => missingOf(d) === 'nausea')).toBe(true);
    const back = runSwarm(c, [], JUDGE, [signal('nausea', 60), signal('epistaxis', -60)]);
    expect(back.findings.map(missingOf)).toContain('nausea');
    expect(back.findings.map(missingOf)).not.toContain('epistaxis');
    expect(back.findings.find((f) => missingOf(f) === 'nausea')).toMatchObject({ read: 'large' });
    expect(back.dismissed.some((d) => missingOf(d) === 'nausea')).toBe(false);
  });
});

describe('answers from a file', () => {
  it('are used when they are about these very words', () => {
    const signals = signalsFrom(
      c,
      answers(() => 1),
    )!;
    expect(signals.every((s) => s.by === 'large')).toBe(true);
    expect(new Set(signals.map((s) => s.field)).size).toBe(signals.length);
    expect(signals.every((s) => s.group in READERS.large.groups)).toBe(true);
  });
  it('are not used once the case has changed', () => {
    const said = answers(() => 1);
    expect(signalsFrom({ ...c, narrative: `${c.narrative} He died.` }, said)).toBeNull();
    expect(signalsFrom({ ...c, patient: { age: 25, sex: 'female' } }, said)).toBeNull();
    expect(signalsFrom({ ...c, id: 'toString' }, said)).toBeNull();
  });
  it('are only read from a file that holds them', () => {
    expect(readAnswers(JSON.stringify(answers(() => 1)))?.cases['X-1']).toBeDefined();
    for (const no of ['', '[]', 'null', '<a/>', '{"reader":"small","cases":{}}', '{"reader":"large"}'])
      expect(readAnswers(no)).toBeNull();
    const bad = { reader: 'large', cases: { A: { of: 'x', said: { a: 'high' } }, B: null } };
    expect(readAnswers(JSON.stringify(bad))?.cases).toEqual({});
  });
});
