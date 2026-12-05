import { describe, expect, it } from 'vitest';
import {
  buildWeb,
  carryPositions,
  initials,
  neighbourhood,
  personTone,
  settleWeb,
  type WebConflict,
  type WebFact,
} from '../../src/frontend/live/webGraph';
import { rankCommands, type Command } from '../../src/frontend/components/CommandPalette';

const fact = (
  id: string,
  who: string | null,
  subject: string,
  object: string,
  issue: string,
  at: string,
): WebFact => ({
  id,
  subject,
  predicate: 'requiresAdditionalApproval',
  object,
  statedBy: who,
  issueKey: issue,
  validFrom: at,
  provenance: { sourceSystem: 'jira', sourceObjectId: `${issue}:${id}`, statement: `${who} says ${object}` },
});

const F = [
  fact('f1', 'Dana', 'high-value transfers', 'true', 'PAY-142', '2026-10-02T00:00:00Z'),
  fact('f2', 'Kim', 'high-value transfers', 'false', 'PAY-142', '2026-11-30T00:00:00Z'),
  fact('f3', 'Pat', 'high-value transfers', 'false', 'PAY-142', '2026-11-26T00:00:00Z'),
  fact('f4', 'Lee', 'payments service', 'core team', 'OPS-12', '2026-10-15T00:00:00Z'),
];
const C: WebConflict[] = [
  { a: F[1]!, b: F[0]!, rule: 'opposing_polarity' },
  { a: F[2]!, b: F[0]!, rule: 'opposing_polarity' },
];

describe('people web', () => {
  it('links people to subjects to issues, and people to people where they clash', () => {
    const w = buildWeb(F, C);
    const kinds = (k: string) =>
      w.nodes
        .filter((n) => n.kind === k)
        .map((n) => n.label)
        .sort();
    expect(kinds('person')).toEqual(['Dana', 'Kim', 'Lee', 'Pat']);
    expect(kinds('subject')).toEqual(['high-value transfers', 'payments service']);
    expect(kinds('issue')).toEqual(['OPS-12', 'PAY-142']);
    expect(w.edges.filter((e) => e.kind === 'said')).toHaveLength(4);
    expect(w.edges.filter((e) => e.kind === 'about')).toHaveLength(2);
    const clashes = w.edges.filter((e) => e.kind === 'clash');
    expect(clashes.map((e) => [e.source, e.target].sort().join('|')).sort()).toEqual([
      'p:Dana|p:Kim',
      'p:Dana|p:Pat',
    ]);
    expect(w.nodes.find((n) => n.id === 'p:Dana')!.clashes).toBe(2);
    expect(w.nodes.find((n) => n.id === 'p:Lee')!.clashes).toBe(0);
  });

  it('puts a self-contradiction on the person’s own link to the subject', () => {
    const g = fact('f5', 'Dana', 'high-value transfers', 'false', 'PAY-142', '2026-12-01T00:00:00Z');
    const w = buildWeb([F[0]!, g], [{ a: F[0]!, b: g, rule: 'opposing_polarity' }]);
    const clash = w.edges.find((e) => e.kind === 'clash')!;
    expect([clash.source, clash.target].sort()).toEqual(['p:Dana', 's:high-value transfers']);
  });

  it('names unknown authors honestly and shows the latest stance on a link', () => {
    const w = buildWeb([fact('x', null, 'refunds', 'true', 'FIN-300', '2026-11-01T00:00:00Z')], []);
    expect(w.nodes.find((n) => n.kind === 'person')!.label).toBe('unknown author');
    const later = fact('y', 'Ravi', 'refunds', 'false', 'FIN-300', '2026-11-20T00:00:00Z');
    const earlier = fact('z', 'Ravi', 'refunds', 'true', 'FIN-300', '2026-11-02T00:00:00Z');
    const w2 = buildWeb([later, earlier], []);
    expect(w2.edges.find((e) => e.kind === 'said')!.label).toBe('false');
  });

  it('settles deterministically, inside the canvas', () => {
    const a = settleWeb(buildWeb(F, C, 860, 600), 860, 600);
    const b = settleWeb(buildWeb(F, C, 860, 600), 860, 600);
    expect(a.nodes.map((n) => [n.x, n.y])).toEqual(b.nodes.map((n) => [n.x, n.y]));
    for (const n of a.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(46);
      expect(n.x).toBeLessThanOrEqual(860 - 46);
      expect(n.y).toBeGreaterThanOrEqual(46);
      expect(n.y).toBeLessThanOrEqual(600 - 46);
    }
    // Nodes do not pile on top of each other.
    for (let i = 0; i < a.nodes.length; i++)
      for (let j = i + 1; j < a.nodes.length; j++)
        expect(Math.hypot(a.nodes[i]!.x - a.nodes[j]!.x, a.nodes[i]!.y - a.nodes[j]!.y)).toBeGreaterThan(20);
  });

  it('keeps surviving nodes in place when the data changes (time travel morphs)', () => {
    const before = settleWeb(buildWeb(F.slice(0, 2), [], 860, 600), 860, 600);
    const after = carryPositions(buildWeb(F, C, 860, 600), before);
    const dana0 = before.nodes.find((n) => n.id === 'p:Dana')!;
    const dana1 = after.nodes.find((n) => n.id === 'p:Dana')!;
    expect([dana1.x, dana1.y]).toEqual([dana0.x, dana0.y]);
  });

  it('finds a node’s neighbourhood, initials and a stable tone', () => {
    const w = buildWeb(F, C);
    expect([...neighbourhood(w, 'p:Kim')].sort()).toEqual(['p:Dana', 'p:Kim', 's:high-value transfers']);
    expect(initials('Dana')).toBe('DA');
    expect(initials('ravi kumar')).toBe('RK');
    expect(initials('@sandbox-analyst')).toBe('SA');
    expect(personTone('Dana')).toBe(personTone('Dana'));
  });
});

describe('command palette ranking', () => {
  const cmd = (id: string, label: string, hint?: string): Command => ({
    id,
    label,
    hint,
    icon: 'arrow',
    run: () => {},
  });
  const list = [
    cmd('a', 'Courtroom', 'go to'),
    cmd('b', 'Analyze PAY-142', 'Policy vs. comment'),
    cmd('c', 'Web', 'go to'),
  ];

  it('ranks prefix, then word start, then substring, then letters in order', () => {
    expect(rankCommands(list, '').map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(rankCommands(list, 'web').map((c) => c.id)).toEqual(['c']);
    expect(rankCommands(list, 'pay').map((c) => c.id)).toEqual(['b']);
    expect(rankCommands(list, 'anp').map((c) => c.id)).toEqual(['b']);
    expect(rankCommands(list, 'zzz')).toEqual([]);
  });
});
