/** The reader test's plan and arithmetic, on made-up sessions. No person took part in these. */
import { describe, expect, it } from 'vitest';
import { readers, sheet } from '../../benchmarks/contextcon/readers';
import { assign, STUDY_CASES, type Session } from '../../src/frontend/meko/study';

const made = (reader: number, seconds: number, timedOut = false): Session => ({
  kind: 'contextcon-reader-session',
  reader,
  writesSoftware: 'not said',
  items: assign(reader).map((x, i) => ({
    ...x,
    position: i + 1,
    seconds,
    timedOut,
    answers: ['one', 'two', 'three'],
  })),
});

describe('the reader test', () => {
  it('shows each reader every case once, half in each view', () => {
    for (let r = 1; r <= 12; r++) {
      const a = assign(r);
      expect(new Set(a.map((x) => x.caseId)).size).toBe(6);
      expect(a.filter((x) => x.view === 'A')).toHaveLength(3);
    }
  });
  it('balances every case across views and positions over twelve readers', () => {
    const all = Array.from({ length: 12 }, (_, i) => assign(i + 1));
    for (const c of STUDY_CASES) {
      expect(all.flat().filter((x) => x.caseId === c && x.view === 'A')).toHaveLength(6);
      for (let at = 0; at < 6; at++) expect(all.filter((a) => a[at]!.caseId === c)).toHaveLength(2);
    }
  });
  it('scores without showing the view, and counts slow, late and wrong answers', () => {
    const sessions = [made(1, 90), made(2, 200), made(3, 300, true)];
    const blank = sheet(sessions);
    expect(JSON.stringify(blank)).not.toMatch(/"view"|"reader"/);
    expect(() => readers(sessions, blank)).toThrow(/nobody scored/);
    const r = readers(
      sessions,
      blank.map((s) => ({ ...s, right: [true, true, false] })),
    );
    expect(r.A.inTwoMinutes).toMatchObject({ n: 3, of: 9 });
    expect(r.B.explained).toMatchObject({ n: 6, of: 9 });
    expect(r.B.whatWouldChangeIt.n).toBe(0);
    expect(r.firstCase).toMatchObject({ n: 1, of: 3 });
    expect(() => readers([made(1, 9), made(1, 9)], blank)).toThrow(/same reader/);
  });
});
