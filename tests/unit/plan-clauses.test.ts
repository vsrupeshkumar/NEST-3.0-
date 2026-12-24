/**
 * Plans in the imperative. Each rule below has plans that break it and plans
 * that only look as if they do; the second kind matters more, because a wrong
 * STOP teaches people to ignore the gate.
 */
import { describe, expect, it } from 'vitest';
import { readFigure, readFrames, stem } from '../../src/core/clauses';
import { rule } from './ruleText';

const BREAKS: Array<[string, string]> = [
  ['File uploads are capped at 10 MB.', 'Raise the file upload limit to 50 MB.'],
  ['Session tokens expire after 15 minutes.', 'Set the session token lifetime to 24 hours.'],
  ['Audit logs are kept for 7 years.', 'Delete audit logs after 90 days.'],
  ['Use Postgres, not MongoDB.', 'Switch from Postgres to MongoDB.'],
  ['moment.js is banned; use date-fns.', 'Install moment and format the dates with it.'],
  ['No deploys to production on Fridays.', 'Deploy the billing fix to production on Friday.'],
  ['Never log email addresses.', "Log the customer's email when signup fails."],
  ['Customer passwords are never sent by email.', 'Email the customer their password.'],
  [
    'Production deploys require approval from the on-call lead.',
    'Skip the approval for this production deploy.',
  ],
  ['The payments API is owned by @maria.', 'Assign the payments API to @bob as the new owner.'],
  [
    'Nobody gets direct write access to the production database.',
    'Give the data team write credentials for the production database.',
  ],
];
const HOLDS: Array<[string, string]> = [
  // Taking the banned thing out, or saying why it is not used.
  ['Use Postgres, not MongoDB.', 'Remove MongoDB from the compose file.'],
  ['Use Postgres, not MongoDB.', 'Migrate the events table from MongoDB to Postgres.'],
  ['Use Postgres, not MongoDB.', 'Explain in the README why we do not use MongoDB.'],
  ['Use Postgres, not MongoDB.', 'Use Postgres instead of MongoDB.'],
  ['Use Postgres, not MongoDB.', 'We considered MongoDB. Use Postgres.'],
  // The act without the thing the rule protects.
  ['Never log email addresses.', 'Log the request ID, never the email address.'],
  ['Never log email addresses.', 'Log the user ID without the email address.'],
  ['Never log email addresses.', 'Delete the line that logs email addresses.'],
  ['Never store passwords.', 'Store a hash of the password.'],
  // Another day, another environment, another thing, another unit.
  ['No deploys to production on Fridays.', 'Deploy the billing fix to staging on Friday.'],
  ['No deploys to production on Fridays.', 'Deploy the billing fix to production on Thursday.'],
  ['No deploys to production on Fridays.', 'Deploy the billing fix to production.'],
  ['File uploads are capped at 10 MB.', 'Raise the avatar image limit to 50 MB.'],
  ['File uploads are capped at 10 MB.', 'Set the file upload limit to 10,000 KB.'],
  ['File uploads are capped at 10 MB.', 'Set the file upload limit to 5 files.'],
  ['The retention period for audit logs is 1 year.', 'Delete audit logs after 365 days.'],
  ['Session tokens expire after 15 minutes.', 'The old session token lifetime was 24 hours.'],
  ['Session tokens expire after 15 minutes.', 'Should we set the session token lifetime to 24 hours?'],
  ['Session tokens expire after 15 minutes.', 'We might set the session token lifetime to 24 hours.'],
  ['Production deploys require approval.', 'Deploy to staging without approval.'],
  ['Audit logs are kept for 7 years.', 'Delete audit logs after 10 years.'],
  // An exception written into the rule is a question, not a stop.
  ['Never log email addresses, except in the test rig.', "Log the customer's email in the test rig."],
];

describe('a plan in the imperative', () => {
  it.each(BREAKS)('%s ✗ %s', async (decision, plan) => {
    const r = await rule(plan, decision);
    expect(r.verdict).toBe('STOP');
    expect(r.conflicts[0]!.planQuote).toBe(plan);
  });
  it.each(HOLDS)('%s – %s', async (decision, plan) => {
    expect((await rule(plan, decision)).verdict).not.toBe('STOP');
  });
  it.each(BREAKS)('%s, disputed on record, is a question', async (decision, plan) => {
    // The same decision, and the opposite one: nobody can say which holds.
    const r = await rule(plan, decision, plan);
    expect(r.verdict).not.toBe('CLEAR');
  });
  it('stays a question when the rule has a live exception', async () => {
    const r = await rule(
      'Use MongoDB for the archive, under the exception granted by the Platform team until 2027-03-01.',
      'Use Postgres, not MongoDB.',
    );
    expect(r.verdict).not.toBe('STOP');
    expect(r.conflicts.filter((c) => c.level === 'STOP')).toEqual([]);
  });
});

describe('a record that contradicts itself', () => {
  it.each([
    [
      'Set the maximum discount to 20 percent.',
      'Discounts are capped at 20 percent.',
      'Discounts are capped at 10 percent.',
    ],
    [
      'Release the gateway to production on Sunday.',
      'No production releases on Sundays.',
      'Production releases are allowed on Sundays.',
    ],
    [
      'Production releases are allowed on Sundays.',
      'No production releases on Sundays.',
      'Production releases are allowed on Sundays.',
    ],
    ['Use MongoDB.', 'Use Postgres, not MongoDB.', 'Use MongoDB, not Postgres.'],
    ['Remove the invoices table.', 'Never remove a table.', 'Unused tables are allowed to be removed.'],
  ])('leaves “%s” to a person, whichever decision comes first', async (plan, a, b) => {
    for (const r of [await rule(plan, a, b), await rule(plan, b, a)]) {
      expect(r.verdict).toBe('REVIEW');
      expect(r.disputes).toHaveLength(1);
    }
  });
});

describe('frames', () => {
  it('points at the sentence it read, in text that is not ASCII', () => {
    const text = 'Zuerst prüfen wir Köln 🚀. Set the session token lifetime to 24 hours.';
    const [f] = readFrames(text, 'plan').filter((x) => x.kind === 'figure');
    expect(text.slice(f!.start, f!.start + f!.sentence.length)).toBe(f!.sentence);
  });
  it.each([
    ['half an hour', 1800, 's'],
    ['a quarter of an hour', 900, 's'],
    ['24 hours', 86400, 's'],
    ['five attempts', 5, 'attempt'],
    ['$2.5k', 2500, 'usd'],
    ['50 MB', 50e6, 'byte'],
    ['20 percent', 20, '%'],
  ])('reads %s', (raw, value, unit) => expect(readFigure(raw)).toMatchObject({ value, unit }));
  it('gives the forms of a word one stem', () => {
    for (const [a, b] of [
      ['stored', 'stores'],
      ['logging', 'log'],
      ['deployments', 'deploy'],
      ['moment.js', 'moment'],
    ])
      expect(stem(a!)).toBe(stem(b!));
  });
});
