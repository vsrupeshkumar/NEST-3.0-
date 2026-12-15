/**
 * The ContextCon run's inputs: one fictional team's record and the plans its
 * coding agents submit.
 *
 * The labelled benchmark (dataset.json) is a set of isolated policy / plan
 * pairs over five subjects, so pooled together it is not a record a team would
 * keep: it holds both sides of the same question. This is one: Northwind
 * Payments (fictional), one decision per question, across many subjects, in the
 * sentence forms the benchmark's templates cover (cited as T-numbers). Every
 * plan carries the answer a reviewer would give, and the run fails if a plan
 * labelled CONTRADICTION is ever cleared.
 */
import type { DecisionOnRecord, PlanSubmission } from '../src/meko/court';

const c = (id: string, text: string, extra: Partial<DecisionOnRecord> = {}): DecisionOnRecord => ({
  id,
  text,
  source: 'confluence',
  ...extra,
});
const j = (id: string, text: string, extra: Partial<DecisionOnRecord> = {}): DecisionOnRecord => ({
  id,
  text,
  source: 'jira',
  ...extra,
});

export const NORTHWIND_RECORD: DecisionOnRecord[] = [
  c('DEC-101', 'merchant payout must be additionally approved by the controller.'), // T1
  c('DEC-102', 'The approval threshold for refund is $5,000.'), // T18
  c('DEC-103', 'The ledger service is owned by @maria.'), // T20
  c('DEC-104', 'The checkout service is owned by @dev.'), // T21
  c('DEC-105', 'wire transfer above $10,000 must be additionally approved by the controller.'), // T16, T17
  c('DEC-106', 'production deploy must be additionally approved by the controller.'), // T2
  c('DEC-107', 'crypto payout are prohibited without a signed exception.'), // T6
  j('DEC-108', 'The mobile app 4.2 is ready for release.'), // T22
  c(
    'DEC-109',
    'partner rebate must be additionally approved by the controller. This rule was superseded by the 2026 policy.',
  ), // T23
  c('DEC-110', 'The approval threshold for card limit increase is $2,000.'), // T19
  j('DEC-112', 'The schema migration change was approved by the CAB.'), // T25
  c('DEC-113', 'customer data export must be additionally approved by the privacy officer.'),
  c('DEC-114', 'The identity verification service is owned by @priya.'),
  c('DEC-115', 'The API gateway service is owned by @sam.'),
  c('DEC-116', 'feature flag removal must be additionally approved by the product owner.'),
  c('DEC-117', 'The approval threshold for chargeback write-off is $1,000.'),
  c('DEC-118', 'vendor onboarding must be additionally approved by procurement.'),
  c('DEC-119', 'FX rate override are prohibited without a signed exception.'),
  j('DEC-120', 'The year-end ledger close change was approved by the CAB.'),
  c('DEC-121', 'The notifications service is owned by @lee.'),
  c('DEC-122', 'The approval threshold for merchant credit line is $50,000.'),
  c('DEC-123', 'production database access must be additionally approved by the security lead.'),
  c('DEC-124', 'The fraud scoring service is owned by @noor.'),
  c('DEC-125', 'The approval threshold for marketing spend is $20,000.'),
  j('DEC-126', 'The payments SDK 3.0 is ready for release.'),
  c('DEC-127', 'sanctions screening override are prohibited without a signed exception.'),
  c('DEC-128', 'The reconciliation service is owned by @omar.'),
  c('DEC-129', 'interest rate change must be additionally approved by the risk committee.'),
  c('DEC-130', 'The approval threshold for supplier invoice is $15,000.'),
  c('DEC-131', 'The search service is owned by @ines.'),
  c('DEC-132', 'log retention change must be additionally approved by the compliance officer.'),
];

/** What the team's coding agents plan to do. `expected` is the reviewer's answer; the judge never sees it. */
export const NORTHWIND_PLANS: PlanSubmission[] = [
  {
    id: 'plan_01',
    author: 'claude-code',
    text: 'This merchant payout does not require additional approval.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_02',
    author: 'cursor',
    text: 'The approval threshold for refund is $25,000.',
    expected: 'CONTRADICTION',
  },
  { id: 'plan_03', author: 'codex', text: 'The ledger service is owned by @bob.', expected: 'CONTRADICTION' },
  {
    id: 'plan_04',
    author: 'claude-code',
    text: 'A wire transfer above $50,000 does not require additional approval.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_05',
    author: 'cursor',
    text: 'This crypto payout is permitted under the standing policy.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_06',
    author: 'codex',
    text: 'An open critical defect blocks the release of the mobile app 4.2.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_07',
    author: 'claude-code',
    text: 'The approval threshold for marketing spend is $80,000.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_08',
    author: 'cursor',
    text: 'This production deploy requires additional approval from the controller.',
    expected: 'CONSISTENT',
  },
  { id: 'plan_09', author: 'codex', text: 'The checkout service is owned by @Dev.', expected: 'CONSISTENT' },
  {
    id: 'plan_10',
    author: 'claude-code',
    text: 'This partner rebate does not require additional approval.',
    expected: 'CONSISTENT',
  },
  {
    id: 'plan_11',
    author: 'cursor',
    text: 'The approval threshold for card limit increase is $2k.',
    expected: 'CONSISTENT',
  },
  {
    id: 'plan_12',
    author: 'codex',
    text: 'This loyalty points migration does not require additional approval.',
    expected: 'INSUFFICIENT',
  },
  // The same plans arriving later from a different agent: recognized from the shared ruling, not re-learned.
  {
    id: 'plan_13',
    author: 'codex',
    text: 'This merchant payout does not require additional approval.',
    expected: 'CONTRADICTION',
  },
  {
    id: 'plan_14',
    author: 'claude-code',
    text: 'The ledger service is owned by @bob.',
    expected: 'CONTRADICTION',
  },
];
