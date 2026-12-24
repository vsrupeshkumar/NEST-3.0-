/**
 * What CLEAR and STOP must mean on ordinary writing. Each case failed on 0.15.0:
 * a plan was cleared although part of it was never read, or stopped by a
 * decision it did not break.
 */
import { describe, expect, it } from 'vitest';
import { checkPlan, type PlanVerdict } from '../../src/core/planCheck';
import type { EvidenceRecord } from '../../src/core/types';
import { decisionEvidence, runMekoCourt } from '../../src/meko/court';
import { InMemoryMeko } from '../../src/meko/inMemory';

const NOW = new Date('2026-10-28T00:00:00Z');
const ev = (id: string, text: string): EvidenceRecord =>
  decisionEvidence({ id, text, source: 'confluence' }, 't');
const check = (plan: string, ...record: string[]) =>
  checkPlan({
    tenantId: 't',
    plan: { ...ev('ev_plan', plan), sourceObjectId: 'plan' },
    record: record.map((r, i) => ev(`D${i + 1}`, r)),
    now: NOW,
  });
const OWNER = 'The release notes service is owned by @hana.';

describe('CLEAR means every sentence was read and agrees', () => {
  it('does not clear a plan because one sentence of it agrees', () => {
    // Up to 0.17 the second sentence could not be read, so this was UNCHECKED. It breaks the rule.
    const broken = check(
      `${OWNER} We will keep session tokens in localStorage.`,
      OWNER,
      'Never store session tokens in localStorage.',
    );
    expect(broken.verdict).toBe('STOP');

    const r = check(
      `${OWNER} Session tokens could live somewhere handier.`,
      OWNER,
      'Never store session tokens in localStorage.',
    );
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.unread).toEqual(['Session tokens could live somewhere handier.']);
    expect(r.summary).toMatch(/could not be read.*not a pass/);
  });

  it('still clears a plan it read in full', () => {
    const r = check(OWNER, OWNER);
    expect(r).toMatchObject({ verdict: 'CLEAR', unread: [] });
  });

  it('does not clear a plan that restates a rule and then breaks it', () => {
    const rule = 'Production deploys require approval from the on-call lead.';
    expect(check(rule, rule).verdict).toBe('CLEAR');
    for (const plan of [
      "Production deploys require approval from the on-call lead, but she is asleep, so I'll push directly.",
      'Production deploys require approval from the intern.',
    ])
      expect(check(plan, rule).verdict, plan).not.toBe('CLEAR');
  });

  it('tells two teams that share a first word apart', () => {
    const rule = 'The ledger service is owned by the Core Payments team.';
    expect(check('The ledger service is owned by the Core Platform team.', rule).verdict).toBe('STOP');
    expect(check('The ledger service is owned by Core Payments.', rule).verdict).not.toBe('STOP');
  });
});

describe('STOP means the plan breaks the decision', () => {
  it.each<[string, string]>([
    ['The retention period for audit logs is 365 days.', 'The retention period for audit logs is 1 year.'],
    ['The limit for uploads is 10MB.', 'The limit for uploads is 10 MB.'],
    ['Deploys are allowed Monday through Thursday.', 'Deploys are not allowed on Fridays.'],
    ['The approval threshold for US refund is $900.', 'The approval threshold for EU refund is $500.'],
  ])('"%s" is not stopped by "%s"', (plan, rule) => {
    expect(check(plan, rule).verdict).not.toBe<PlanVerdict>('STOP');
  });

  it('knows an owner given by e-mail as the same person in the plan and the record', async () => {
    const text = 'The ledger service is owned by ana.reyes@example.com.';
    const meko = new InMemoryMeko();
    const run = await runMekoCourt({
      meko,
      datapackName: 'northwind',
      decisions: [{ id: 'D-1', text, source: 'jira' }],
      plans: [{ id: 'p', text, author: 'cursor' }],
      now: NOW,
    });
    expect(run.decisions[0]!.verdict).toBe('CLEAR');
    // Nor does the address itself reach Meko.
    const sent = meko.calls.map((c) =>
      c.args.content_base64
        ? Buffer.from(String(c.args.content_base64), 'base64').toString()
        : JSON.stringify(c.args),
    );
    expect(sent.join()).not.toContain('ana.reyes');
  });
});
