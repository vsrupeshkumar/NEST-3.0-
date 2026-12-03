/**
 * Decision Labs end to end over a fake KVS and a scripted Jira:
 *  - experiments: design → self-approval refused → second-person launch →
 *    observations → verified winner → decision → re-analysis flags the loser;
 *  - continuity: analysis captures who stated what; a project scan reads as
 *    the user; the radar and a handover plan come back;
 *  - rooms: a person asks, agents answer with citations, motions need a
 *    different person; the log verifies.
 */
import { describe, expect, it } from 'vitest';
import { investigateIssueCore } from '../../src/resolvers';
import { labsCore } from '../../src/resolvers/labs';
import { FakeJiraFetcher, FakeKvs } from '../helpers/fakeKvs';

const T = 'cloud-labs';
const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const NOW = () => new Date('2026-12-03T10:00:00Z');

function issue(key: string, reporter: string, description: string, comments: Array<[string, string]>) {
  return {
    id: key,
    key,
    fields: {
      summary: `Summary of ${key}`,
      description: adf(description),
      status: { name: 'In Progress' },
      updated: '2026-12-01T00:00:00.000Z',
      labels: [],
      reporter: { displayName: reporter },
      comment: {
        comments: comments.map(([author, body], i) => ({
          author: { displayName: author },
          created: `2026-12-0${i + 2}T00:00:00.000Z`,
          body: adf(body),
        })),
      },
      issuelinks: [],
    },
  };
}

const CONTRACT = {
  flagKey: 'checkout-button',
  subject: 'checkout button',
  hypothesis: 'A green checkout button raises completed checkouts.',
  primaryMetric: 'checkout conversion',
  variants: [
    { key: 'A', description: 'blue', allocation: 0.5 },
    { key: 'B', description: 'green', allocation: 0.5 },
  ],
  guardrails: [{ name: 'refund rate', harm: 'increase' as const }],
  alpha: 0.05,
  power: 0.8,
  baselineRate: 0.1,
  relativeMde: 0.1,
};

describe('Decision Experiments (resolver core)', () => {
  it('runs the governed loop and feeds the decision to the drift engine', async () => {
    const kvs = new FakeKvs();
    const core = labsCore(kvs as never, undefined, NOW);

    const bad = await core.designExperiment(T, 'alice', { contract: { ...CONTRACT, flagKey: 'Bad Key' } });
    expect(bad.status).toBe('INVALID_INPUT');

    const designed = (await core.designExperiment(T, 'alice', {
      contract: CONTRACT,
      linkedIssueKey: 'WEB-9',
    })) as any;
    expect(designed.status).toBe('OK');
    const id = designed.experiment.id as string;
    expect(designed.experiment.state).toBe('PENDING_LAUNCH_APPROVAL');

    // Observations before launch are refused; self-approval is refused.
    expect(
      (
        await core.recordObservations(T, 'alice', {
          experimentId: id,
          observations: { primary: { arms: {} } },
        })
      ).status,
    ).toBe('CONFLICT');
    expect((await core.decideLaunch(T, 'alice', { experimentId: id, decision: 'approve' })).status).toBe(
      'FORBIDDEN',
    );

    const launched = (await core.decideLaunch(T, 'bob', { experimentId: id, decision: 'approve' })) as any;
    expect(launched.status).toBe('OK');
    expect(launched.experiment.state).toBe('RUNNING');
    expect(launched.plan.provider).toBe('in-app');
    expect(launched.plan.contractDigest).toBe(designed.experiment.contractDigest);

    // Bad counts are rejected by the schema.
    expect(
      (
        await core.recordObservations(T, 'carol', {
          experimentId: id,
          observations: { primary: { arms: { A: { n: 10, conversions: 20 } } } },
        })
      ).status,
    ).toBe('INVALID_INPUT');

    await core.recordObservations(T, 'carol', {
      experimentId: id,
      observations: {
        primary: { arms: { A: { n: 20000, conversions: 2000 }, B: { n: 20000, conversions: 2600 } } },
        guardrails: {
          'refund rate': { arms: { A: { n: 20000, conversions: 200 }, B: { n: 20000, conversions: 205 } } },
        },
      },
    });
    const r = (await core.readout(T, { experimentId: id })) as any;
    expect(r.readout.verdict).toBe('VERIFIED_WINNER');
    expect(r.observations.source).toBe('manual_entry');

    expect((await core.decide(T, 'alice', { experimentId: id })).status).toBe('FORBIDDEN');
    const decided = (await core.decide(T, 'bob', { experimentId: id })) as any;
    expect(decided.experiment.state).toBe('DECIDED');

    // The linked issue now drifts: a comment ships the losing variant.
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/WEB-9/,
        respond: () => ({
          ok: true,
          status: 200,
          json: issue('WEB-9', 'Pat', 'Ship the checkout redesign.', [
            ['Sam', 'Update: we are shipping variant A of the checkout button.'],
          ]),
        }),
      },
    ]);
    const analysis = (await investigateIssueCore(T, 'carol', 'WEB-9', {
      jiraFetcher: jira.fetch.bind(jira),
      kvs: kvs as never,
      confluenceFetcher: null,
    })) as any;
    expect(analysis.status).toBe('VERIFIED_CONTRADICTION');
    const f = analysis.findings[0];
    expect(f.type).toBe('incompatible_requirements');
    expect(f.provenance.map((p: any) => p.sourceObjectId).sort()).toEqual(
      [`experiment:${id}`, 'WEB-9:comment:0'].sort(),
    );

    // Every step is in the audit ledger.
    const actions = [...kvs.data.entries()]
      .filter(([k]) => k.startsWith('audit:'))
      .map(([, v]) => (v as { action: string }).action);
    for (const a of [
      'experiment_designed',
      'experiment_launch_approved',
      'experiment_observations_recorded',
      'experiment_decision_recorded',
    ]) {
      expect(actions).toContain(a);
    }
  });
});

describe('Knowledge Continuity (resolver core)', () => {
  it('captures authorship during analysis and from a project scan', async () => {
    const kvs = new FakeKvs();
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-1/,
        respond: () => ({
          ok: true,
          status: 200,
          json: issue('PAY-1', 'Dana', 'Refunds above $500 require finance approval.', [
            ['Pat', 'Any update?'],
            ['Pat', 'Bumping this.'],
          ]),
        }),
      },
      {
        match: /\/search\/jql/,
        respond: () => ({
          ok: true,
          status: 200,
          json: {
            issues: [
              issue('OPS-1', 'Lee', 'The payments service is owned by the Core team.', [
                ['Kim', 'Confirmed: the payments service is owned by the Core team.'],
              ]),
              issue('PAY-2', 'Pat', 'Vendor payments flow.', [
                ['Dana', 'Vendor payments require a second approval from procurement.'],
              ]),
            ],
          },
        }),
      },
    ]);
    await investigateIssueCore(T, 'viewer', 'PAY-1', {
      jiraFetcher: jira.fetch.bind(jira),
      kvs: kvs as never,
      confluenceFetcher: null,
    });
    const core = labsCore(kvs as never, jira.fetch.bind(jira), NOW);
    expect((await core.scanKnowledge(T, 'viewer', { projectKey: 'bad key' })).status).toBe('INVALID_INPUT');
    const scan = (await core.scanKnowledge(T, 'viewer', { projectKey: 'OPS' })) as any;
    expect(scan.status).toBe('OK');
    expect(scan.issuesRead).toBe(2);
    expect(jira.calls.some((c) => c.path === '/rest/api/3/search/jql')).toBe(true);

    const radar = ((await core.radar(T)) as any).radar;
    expect(radar.issuesRead).toBe(3);
    const risk = Object.fromEntries(radar.subjects.map((s: any) => [s.subject, s.risk]));
    expect(risk['refund']).toBe('watch');
    expect(risk['payment service']).toBe('healthy');
    expect(risk['payment vendor']).toBe('critical');
    for (const s of radar.subjects) expect(s.knowers.map((k: any) => k.person)).not.toContain('Pat');

    const plan = ((await core.handover(T, 'viewer', { person: 'Dana' })) as any).plan;
    expect(plan.orphanedCount).toBe(2);
    expect(plan.purpose).toMatch(/not a performance measure/i);
  });
});

describe('Case Rooms (resolver core)', () => {
  it('answers with citations, routes motions to a different person, and seals the log', async () => {
    const kvs = new FakeKvs();
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-142/,
        respond: () => ({ ok: true, status: 200, json: FakeJiraFetcher.issueResponse('PAY-142') }),
      },
    ]);
    const a = (await investigateIssueCore(T, 'viewer', 'PAY-142', {
      jiraFetcher: jira.fetch.bind(jira),
      kvs: kvs as never,
      confluenceFetcher: null,
    })) as any;
    expect(a.status).toBe('VERIFIED_CONTRADICTION');
    const core = labsCore(kvs as never, undefined, NOW);

    expect((await core.getRoom(T, { topic: 'not a topic' })).status).toBe('INVALID_INPUT');
    const posted = (await core.postRoom(T, 'alice', {
      topic: 'case-pay-142',
      text: '@investigator @steward @analyst what is going on?',
    })) as any;
    expect(posted.status).toBe('OK');
    const msgs = posted.room.messages;
    expect(msgs.map((m: any) => `${m.author.role ?? m.author.id}:${m.kind}`)).toEqual([
      'alice:say',
      'investigator:finding',
      'investigator:motion',
      'steward:finding',
      'analyst:gap',
    ]);
    expect(msgs[1].citations.length).toBe(2);
    const motionId = posted.room.motions[0].id;
    expect(posted.room.motions[0].sponsor).toBe('alice');

    expect((await core.ruleMotion(T, 'alice', { topic: 'case-pay-142', motionId, grant: true })).status).toBe(
      'FORBIDDEN',
    );
    const ruled = (await core.ruleMotion(T, 'bob', {
      topic: 'case-pay-142',
      motionId,
      grant: true,
      reason: 'agreed',
    })) as any;
    expect(ruled.room.motions[0].state).toBe('GRANTED');

    // A person's motion must cite something the room can read.
    expect(
      (
        await core.fileMotion(T, 'alice', {
          topic: 'case-pay-142',
          motion: { kind: 'handover', target: 'x', summary: 'do it', citations: ['ev_invented'] },
        })
      ).status,
    ).toBe('INVALID_INPUT');

    const room = (await core.getRoom(T, { topic: 'case-pay-142' })) as any;
    expect(room.integrity.valid).toBe(true);
    expect(room.room.messages.length).toBe(6);
  });
});
