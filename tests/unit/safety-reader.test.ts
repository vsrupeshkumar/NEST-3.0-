/** The language reader's part in the swarm, with leans written by hand. The model itself is measured in benchmarks. */
import { describe, expect, it } from 'vitest';
import { fieldOf, findingOf, groupOf, READER, signalsOf, weigh } from '../../src/safety/reader';
import { statementsOf } from '../../src/safety/statements';
import { JUDGE, runSwarm, stops, withFix } from '../../src/safety/swarm';
import type { SafetyCase } from '../../src/safety/types';

const c: SafetyCase = {
  id: 'T-1', received: '2026-08-01', patient: { age: 50, sex: 'female' },
  drugs: [{ name: 'naproxen', role: 'suspect', dose: 500, unit: 'mg', frequency: 'twice daily', action: 'withdrawn' }],
  reactions: [{ term: 'Rash', outcome: 'recovered' }],
  serious: false, criteria: {},
  narrative: 'A 50-year-old woman took naproxen 500 mg twice daily. A rash began ten days later. Naproxen was stopped and the rash resolved.',
}; // prettier-ignore
const said = statementsOf(c);
/** A reader that agrees with the record on everything but the statements given. */
const leaning = (odd: Record<string, number> = {}) =>
  signalsOf(
    said,
    said.map((s) => odd[s.text] ?? (s.held ? 3 : -6)),
  );

describe('what the reader is asked', () => {
  it('says each field in one sentence, and the other values the field could have had', () => {
    expect(said.filter((s) => s.held).map((s) => s.text)).toEqual([
      'the patient is 50 years old',
      'the patient is female',
      'naproxen is suspected of causing the reaction',
      'the dose of naproxen was 500 mg twice daily',
      'naproxen was stopped',
      'the patient had Rash',
      'the Rash resolved completely',
    ]);
    expect(said.filter((s) => s.field === 'reactions.0.outcome' && !s.held)).toHaveLength(4);
  });
  it('never puts the narrative or a label into a statement', () => {
    expect(said.some((s) => /ten days later/.test(s.text))).toBe(false);
  });
});

describe('what its answers do', () => {
  it('leaves a case clear when it agrees with the record', () => {
    expect(runSwarm(c, [], JUDGE, leaning())).toMatchObject({ verdict: 'CLEAR', findings: [] });
  });
  it('raises a field that no rule raised, with a quote and a value to put in', () => {
    const r = runSwarm(
      c,
      [],
      JUDGE,
      leaning({ 'naproxen was stopped': -5, 'naproxen was continued at the same dose': 5 }),
    );
    expect(r.findings[0]).toMatchObject({ agent: 'reader', kind: 'action', field: 'drugs.0.action' });
    expect(c.narrative).toContain(r.findings[0]!.quote);
    expect(withFix(c, r.findings[0]!).drugs[0]!.action).toBe('not-changed');
    expect(r.filed.at(-1)).toMatchObject({ agent: 'reader', count: 1 });
  });
  it('says so when something is missing from the record', () => {
    const missing = leaning().find((s) => s.field === 'reactions')!;
    expect(findingOf(c, missing).claim).toMatch(/not on the record/);
  });
  it('leaves its own limits to the fields it read', () => {
    const f = { kind: 'dose' as const, quote: null, chance: (READER.stop + JUDGE.stop) / 2 };
    expect(stops({ ...f, read: 'small' })).toBe(true);
    expect(stops(f)).toBe(false);
  });
  it('is not asked for: the swarm works without it', () => {
    expect(runSwarm(c).filed.some((f) => f.agent === 'reader')).toBe(false);
  });
});

describe('how it is weighed', () => {
  it('grows surer the more a field goes against the report, and with a rule behind it', () => {
    const at = (against: number, rule: number | null) =>
      weigh({ group: 'drugs.action', against, by: 'small' }, rule, {
        ...READER,
        groups: { 'drugs.action': { bias: -2, slope: 1 } },
        rules: { bias: 0, reader: 1, found: 0, chance: 1.5 },
      });
    expect(at(4, null)).toBeGreaterThan(at(0, null));
    expect(at(0, 0.9)).toBeGreaterThan(at(0, null));
    expect(weigh({ group: 'no such group', against: 9, by: 'small' }, 0.7)).toBe(0.7);
  });
  it('knows which fields are read alike', () => {
    expect(['drugs.1.start', 'reactions.0.onset'].map(groupOf)).toEqual(['date', 'date']);
    expect(['tests.2.value', 'patient.age'].map(groupOf)).toEqual(['number', 'number']);
    expect(['drugs.0.frequency', 'tests.1.unit'].map(fieldOf)).toEqual(['drugs.0.dose', 'tests.1.value']);
  });
  it('refuses answers that are not about these statements', () => {
    expect(() => signalsOf(said, [1, 2])).toThrow();
  });
});
