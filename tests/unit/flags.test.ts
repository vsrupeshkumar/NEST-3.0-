import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertPlanAuthorized,
  FlagPlanError,
  FlagsmithAdapter,
  InAppFlagProvider,
  parseFlagsmithFeature,
  type HttpFetcher,
} from '../../src/integrations/flags';
import {
  approveLaunch,
  designExperiment,
  requestLaunch,
  type ExperimentContract,
} from '../../src/core/experiments';

const NOW = new Date('2026-12-03T00:00:00Z');
const live = JSON.parse(readFileSync(join(__dirname, '../fixtures/flagsmith-features.json'), 'utf8')) as {
  results: unknown[];
};

const CONTRACT: ExperimentContract = {
  flagKey: 'hello_dealcheck_v2',
  subject: 'deal check copy',
  hypothesis: 'Outcome-focused copy raises deal checks.',
  primaryMetric: 'deal check rate',
  variants: [
    { key: 'control', description: 'current copy', allocation: 0.5 },
    { key: 'outcome_copy', description: 'outcome copy', allocation: 0.5 },
  ],
  guardrails: [],
  alpha: 0.05,
  power: 0.8,
  baselineRate: 0.2,
  relativeMde: 0.1,
};

function fetcherFor(body: unknown, status = 200) {
  const calls: Array<{ url: string; method: string; body?: string; auth?: string }> = [];
  const fetcher: HttpFetcher = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, auth: init.headers.Authorization });
    return { ok: status < 400, status, json: async () => body };
  };
  return { fetcher, calls };
}

describe('Flagsmith adapter (live response shape)', () => {
  it('parses the captured live feature: control + one multivariate option', () => {
    const snap = parseFlagsmithFeature(live.results[0]);
    expect(snap).not.toBeNull();
    expect(snap!.variants.map((v) => v.key)).toEqual(['control', 'outcome_copy']);
    expect(snap!.variants[0]!.allocation).toBe(1);
    expect(snap!.variants[1]!.providerId).toBe(36432);
  });

  it('getFlag requires an exact name match and sends the Api-Key header', async () => {
    const { fetcher, calls } = fetcherFor(live);
    const a = new FlagsmithAdapter(fetcher, 1, 'k');
    expect((await a.getFlag('hello_dealcheck_v2')).state).toBe('OK');
    expect((await a.getFlag('hello_dealcheck')).state).toBe('NOT_FOUND');
    expect(calls[0]!.auth).toBe('Api-Key k');
    expect(calls[0]!.method).toBe('GET');
  });

  it('reports refusals and outages instead of inventing flags', async () => {
    expect((await new FlagsmithAdapter(fetcherFor({}, 401).fetcher, 1, 'k').getFlag('x')).state).toBe(
      'UNAVAILABLE',
    );
    expect((await new FlagsmithAdapter(fetcherFor({ nope: true }).fetcher, 1, 'k').getFlag('x')).state).toBe(
      'INVALID_RESPONSE',
    );
  });

  it('plans a 50 % allocation on the existing option, and only applies it with the matching approval', async () => {
    const { fetcher, calls } = fetcherFor(live);
    const a = new FlagsmithAdapter(fetcher, 1, 'k');
    const draft = await designExperiment({
      id: 'exp_f',
      tenantId: 't',
      contract: CONTRACT,
      author: 'alice',
      now: NOW,
    });
    const snap = parseFlagsmithFeature(live.results[0])!;
    const plan = await a.planLaunch(draft, snap);
    expect(plan.writes).toEqual([
      {
        method: 'PUT',
        path: '/projects/1/features/301647/mv-options/36432/',
        body: { type: 'unicode', string_value: 'outcome_copy', default_percentage_allocation: 50 },
      },
    ]);
    // No approval → refused, nothing sent.
    await expect(a.applyLaunch(plan, null, NOW)).rejects.toBeInstanceOf(FlagPlanError);
    expect(calls).toHaveLength(0);

    const launched = approveLaunch(requestLaunch(draft), 'bob', NOW);
    // A tampered plan is refused.
    const tampered = {
      ...plan,
      writes: [{ ...plan.writes[0]!, body: { ...plan.writes[0]!.body, default_percentage_allocation: 100 } }],
    };
    await expect(assertPlanAuthorized(tampered, launched.launchBinding, NOW)).rejects.toThrow(/modified/);
    // An expired approval is refused.
    await expect(
      assertPlanAuthorized(plan, launched.launchBinding, new Date('2026-12-05T00:00:00Z')),
    ).rejects.toThrow(/expired/);

    const out = await a.applyLaunch(plan, launched.launchBinding, NOW);
    expect(out).toEqual({ state: 'OK', data: { applied: 1 } });
    expect(calls[0]!.method).toBe('PUT');
  });

  it('refuses a plan when the flag does not match the experiment', async () => {
    const a = new FlagsmithAdapter(fetcherFor(live).fetcher, 1, 'k');
    const draft = await designExperiment({
      id: 'exp_g',
      tenantId: 't',
      contract: {
        ...CONTRACT,
        variants: [CONTRACT.variants[0]!, { key: 'other', description: 'x', allocation: 0.5 }],
      },
      author: 'alice',
      now: NOW,
    });
    await expect(a.planLaunch(draft, parseFlagsmithFeature(live.results[0]))).rejects.toThrow(
      /no multivariate option/,
    );
  });

  it('plans a feature creation when none exists; the in-app provider records only', async () => {
    const draft = await designExperiment({
      id: 'exp_h',
      tenantId: 't',
      contract: CONTRACT,
      author: 'alice',
      now: NOW,
    });
    const plan = await new FlagsmithAdapter(fetcherFor(live).fetcher, 1, 'k').planLaunch(draft, null);
    expect(plan.writes[0]!.method).toBe('POST');
    const inApp = await new InAppFlagProvider().planLaunch(draft);
    expect(inApp.provider).toBe('in-app');
    expect(inApp.contractDigest).toBe(draft.contractDigest);
  });
});

describe('Flagsmith through the labs service', () => {
  it('approval reads and seals a plan; only the approver can apply it', async () => {
    const { LabsService } = await import('../../src/labs/service');
    const { FakeKvs } = await import('../helpers/fakeKvs');
    const { flagsmithFromEnv } = await import('../../src/integrations/flags');
    expect(flagsmithFromEnv({})).toBeNull();
    expect(flagsmithFromEnv({ FLAGSMITH_API_KEY: 'k', FLAGSMITH_PROJECT_ID: 'nope' })).toBeNull();

    const { fetcher, calls } = fetcherFor(live);
    const svc = new LabsService({
      kvs: new FakeKvs() as never,
      now: () => NOW,
      flagsmith: new FlagsmithAdapter(fetcher, 1, 'k'),
    });
    const e = await svc.design('t', 'alice', CONTRACT, null);
    const { experiment, plan } = await svc.decideLaunch('t', 'bob', e.id, true);
    expect(plan!.provider).toBe('flagsmith');
    expect(experiment.flag).toMatchObject({ provider: 'flagsmith', applied: false });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);

    await expect(svc.applyFlagPlan('t', 'alice', e.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const applied = await svc.applyFlagPlan('t', 'bob', e.id);
    expect(applied.flag!.applied).toBe(true);
    expect(calls.at(-1)!.method).toBe('PUT');
    await expect(svc.applyFlagPlan('t', 'bob', e.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
