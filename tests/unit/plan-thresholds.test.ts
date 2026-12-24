/**
 * Two approval rules with different floors disagree on the amounts in between.
 * Up to 0.17 the figure was dropped before the words were compared, so a plan
 * built on last month's $5,000 floor came back CLEAR against today's $2,500.
 */
import { describe, expect, it } from 'vitest';
import { conditionGap, extractCondition, formatCondition } from '../../src/core/conditions';
import { buildPlanEvidence } from '../../src/core/planCheck';
import { wayThrough } from '../../src/core/wayThrough';
import { TENANT, evidenceOf } from '../../src/meko/record';
import { NOW, rule } from './ruleText';

const NEW = 'Refunds of at least $2,500 require a second approval in production.';
const condition = (s: string) => {
  const c = extractCondition(s);
  return c && formatCondition(c.condition);
};

describe('bounds as people write them', () => {
  it.each([
    ['refunds of $2,500 or more', 'amount >= 2500'],
    ['refunds of $2,500 and above', 'amount >= 2500'],
    ['refunds at or above $2,500', 'amount >= 2500'],
    ['refunds of $2.5k or higher', 'amount >= 2500'],
    ['refunds of $500 or less', 'amount <= 500'],
    ['refunds above $2,500', 'amount > 2500'],
    ['refunds above €2,500', 'amount > 2500 eur'],
  ])('%s', (text, want) => expect(condition(text)).toBe(want));
});

describe('the amount two floors disagree on', () => {
  it.each([
    ['amount >= 2500', 'amount >= 5000', 2500],
    ['amount >= 2500', 'amount > 2500', 2500],
    ['amount > 2500', 'amount > 5000', 2500.01],
    ['amount > 2500', 'amount >= 2500', null],
    ['amount >= 2500', 'amount >= 2500', null],
    ['amount >= 5000', 'amount >= 2500', null],
    ['amount >= 2500', 'amount >= 5000 eur', null],
  ])('decision %s, plan %s', (decision, plan, want) =>
    expect(conditionGap(decision, plan)?.witness ?? null).toBe(want),
  );
});

describe('a plan on an old floor', () => {
  it.each([
    'Refunds of at least $5,000 require a second approval in production.',
    'Refunds of $5,000 or more require a second approval in production.',
    'Refunds above $2,500 require a second approval in production.',
    'Refunds of at least $5,000 need a second approval in production.',
    'Set the approval threshold for production refunds to $5,000.',
    'The approval threshold for production refunds is $5,000.',
  ])('is stopped, with an amount that shows why: %s', async (plan) => {
    const r = await rule(plan, NEW);
    expect(r.verdict).toBe('STOP');
    const w = r.conflicts[0]!.witness!;
    expect(w.decisionApplies).toBe(true);
    expect(w.planApplies).toBe(false);
    expect(w.amount).toBeGreaterThanOrEqual(2500);
    expect(w.amount).toBeLessThan(5000);
  });

  it('is clear once it follows the current floor', async () => {
    for (const plan of [
      NEW,
      'Refunds of $2,500 or more require a second approval in production.',
      'Refunds of at least $2.5k require a second approval in production.',
    ])
      expect((await rule(plan, NEW)).verdict, plan).toBe('CLEAR');
  });

  it('is not stopped when it asks for more than the rule, or another sentence covers the gap', async () => {
    expect(
      (await rule('Refunds of at least $1,000 require a second approval in production.', NEW)).verdict,
    ).toBe('UNCHECKED');
    const both = await rule(
      'Refunds of at least $5,000 require a second approval in production. Refunds of at least $2,500 require a second approval in production.',
      NEW,
    );
    expect(both.verdict).not.toBe('STOP');
  });

  it('is not stopped for another environment, another subject or another kind of approval', async () => {
    for (const plan of [
      'Refunds of at least $5,000 require a second approval in staging.',
      'Chargebacks of at least $5,000 require a second approval in production.',
    ])
      expect((await rule(plan, NEW)).verdict, plan).toBe('UNCHECKED');
    const tier = await rule('Refunds of at least $5,000 require finance approval in production.', NEW);
    expect(tier.verdict).not.toBe('STOP');
    expect(tier.verdict).not.toBe('CLEAR');
  });

  it('is not stopped for quoting the old rule while rejecting it', async () => {
    const r = await rule(
      'The old policy said refunds of at least $5,000 require a second approval in production. ' + NEW,
      NEW,
    );
    expect(r.verdict).not.toBe('STOP');
    expect(r.verdict).not.toBe('CLEAR');
  });

  it('is a question for a person when the record holds both floors', async () => {
    const r = await rule(NEW, NEW, 'Refunds of at least $5,000 require a second approval in production.');
    expect(r.verdict).toBe('REVIEW');
    expect(r.disputes).toHaveLength(1);
  });

  it('is never compared across currencies', async () => {
    const r = await rule('Refunds of at least €5,000 require a second approval in production.', NEW);
    expect(['REVIEW', 'UNCHECKED']).toContain(r.verdict);
  });
});

it('does not clear a sentence that changes a figure the engine did not compare', async () => {
  const r = await rule(
    'Refunds above $2,500 require approval within 9 days.',
    'Refunds above $2,500 require approval within 3 days.',
  );
  expect(r.verdict).not.toBe('CLEAR');
});

it('still clears one refund the rule covers', async () => {
  const r = await rule('This refund of $6,000 requires a second approval in production.', NEW);
  expect(r.verdict).not.toBe('STOP');
});

describe('the smallest correction', () => {
  it('changes the figure and keeps the rest of the plan', async () => {
    const plan =
      'Refunds of at least $5,000 require a second approval in production. The ledger service is owned by @mei.';
    const { evidence } = await buildPlanEvidence(TENANT, 'agent', plan, NOW.toISOString());
    const record = await Promise.all(
      [NEW, 'The ledger service is owned by @mei.'].map((text, i) =>
        evidenceOf({ id: `R${i + 1}`, text, source: 'confluence' }),
      ),
    );
    const way = wayThrough({ tenantId: TENANT, plan: evidence, record, now: NOW })!;
    expect(way.verdict).toBe('CLEAR');
    expect(way.plan).toBe(plan.replace('$5,000', '$2,500'));
    expect(way.swaps[0]!.revised).toContain('$2,500');
  });
});
