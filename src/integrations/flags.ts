/**
 * Feature-flag providers for Decision Experiments.
 *
 * Two providers behind one interface:
 *  - Flagsmith Admin API (REST, `Authorization: Api-Key <org key>`). The read
 *    path (list features, multivariate options) was exercised against the
 *    live API on 2026-12-03; the response fixture in
 *    tests/fixtures/flagsmith-features.json is a redacted copy of that shape.
 *    The write path (mv-option allocation) is IMPLEMENTED — UNVERIFIED LIVE:
 *    it was never run against a real account.
 *  - In-app ("record-only"): the team assigns traffic with its own system and
 *    ContextCourt records the approved plan. No network.
 *
 * Every write is a plan first. A plan is digest-bound to the approved
 * experiment contract and refuses to run without the matching launch binding,
 * so an agent or a stale UI can never move traffic on its own.
 */
import { digestPayload } from '../core/digest';
import type { Experiment } from '../core/experiments';
import type { ApprovalBinding } from '../core/types';

export type HttpFetcher = (
  url: string,
  init: { method: 'GET' | 'PUT' | 'POST'; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type FlagOutcome<T> =
  | { state: 'OK'; data: T }
  | { state: 'NOT_FOUND'; detail: string }
  | { state: 'UNAVAILABLE'; detail: string }
  | { state: 'INVALID_RESPONSE'; detail: string };

export interface FlagVariant {
  key: string;
  /** 0..1 */
  allocation: number;
  /** Provider-specific id of the variant (mv option id), null for control. */
  providerId: number | null;
}

export interface FlagSnapshot {
  provider: 'flagsmith' | 'in-app';
  flagKey: string;
  providerFeatureId: number | null;
  variants: FlagVariant[];
}

export interface FlagWrite {
  method: 'PUT' | 'POST';
  path: string;
  body: Record<string, unknown>;
}

export interface FlagLaunchPlan {
  provider: 'flagsmith' | 'in-app';
  flagKey: string;
  experimentId: string;
  contractDigest: string;
  writes: FlagWrite[];
  /** Digest of the writes; recorded in the audit ledger with the launch. */
  planDigest: string;
}

export class FlagPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlagPlanError';
  }
}

// ---------------------------------------------------------------------------
// Flagsmith
// ---------------------------------------------------------------------------

export const FLAGSMITH_API = 'https://api.flagsmith.com/api/v1';

interface FlagsmithMvOption {
  id: number;
  string_value: string | null;
  key?: string | null;
  default_percentage_allocation: number;
}
interface FlagsmithFeature {
  id: number;
  name: string;
  type: string;
  initial_value: string | null;
  multivariate_options: FlagsmithMvOption[];
}

/** Parse one feature from the Admin API into a snapshot. Never invents variants. */
export function parseFlagsmithFeature(raw: unknown): FlagSnapshot | null {
  const f = raw as Partial<FlagsmithFeature> | null;
  if (
    !f ||
    typeof f.id !== 'number' ||
    typeof f.name !== 'string' ||
    !Array.isArray(f.multivariate_options)
  ) {
    return null;
  }
  const options = f.multivariate_options.filter(
    (o): o is FlagsmithMvOption =>
      typeof o?.id === 'number' && typeof o.default_percentage_allocation === 'number',
  );
  const mvShare = options.reduce((s, o) => s + o.default_percentage_allocation, 0) / 100;
  const control: FlagVariant = {
    key: (f.initial_value ?? 'control').toString(),
    allocation: Math.max(0, 1 - mvShare),
    providerId: null,
  };
  return {
    provider: 'flagsmith',
    flagKey: f.name,
    providerFeatureId: f.id,
    variants: [
      control,
      ...options.map((o) => ({
        key: (o.string_value ?? o.key ?? `option-${o.id}`).toString(),
        allocation: o.default_percentage_allocation / 100,
        providerId: o.id,
      })),
    ],
  };
}

export class FlagsmithAdapter {
  constructor(
    private readonly fetcher: HttpFetcher,
    private readonly projectId: number,
    private readonly apiKey: string,
    private readonly base: string = FLAGSMITH_API,
  ) {
    if (!Number.isInteger(projectId) || projectId <= 0)
      throw new Error('Flagsmith project id must be a positive integer');
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Api-Key ${this.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  async getFlag(flagKey: string): Promise<FlagOutcome<FlagSnapshot>> {
    const url = `${this.base}/projects/${this.projectId}/features/?search=${encodeURIComponent(flagKey)}&page_size=20`;
    let res;
    try {
      res = await this.fetcher(url, { method: 'GET', headers: this.headers() });
    } catch (e) {
      return { state: 'UNAVAILABLE', detail: `Flagsmith unreachable: ${String(e)}` };
    }
    if (res.status === 401 || res.status === 403)
      return { state: 'UNAVAILABLE', detail: `Flagsmith refused the key (${res.status})` };
    if (!res.ok) return { state: 'UNAVAILABLE', detail: `Flagsmith returned ${res.status}` };
    const body = (await res.json()) as { results?: unknown[] } | null;
    if (!body || !Array.isArray(body.results))
      return { state: 'INVALID_RESPONSE', detail: 'no results array' };
    // `search` is a substring match: require the exact name.
    const exact = body.results.find((r) => (r as { name?: unknown })?.name === flagKey);
    if (!exact) return { state: 'NOT_FOUND', detail: `no Flagsmith feature named ${flagKey}` };
    const snap = parseFlagsmithFeature(exact);
    return snap
      ? { state: 'OK', data: snap }
      : { state: 'INVALID_RESPONSE', detail: 'feature shape not recognized' };
  }

  /**
   * Plan the launch writes for an experiment. With no existing feature the
   * plan creates a multivariate feature; with one, it sets the treatment's
   * allocation on the matching option. Variant keys must match exactly.
   */
  async planLaunch(e: Experiment, existing: FlagSnapshot | null): Promise<FlagLaunchPlan> {
    const [control, treatment] = e.contract.variants;
    if (!control || !treatment) throw new FlagPlanError('experiment needs two variants');
    const pct = Math.round(treatment.allocation * 100);
    const writes: FlagWrite[] = [];
    if (!existing) {
      writes.push({
        method: 'POST',
        path: `/projects/${this.projectId}/features/`,
        body: {
          name: e.contract.flagKey,
          type: 'MULTIVARIATE',
          initial_value: control.key,
          default_enabled: true,
          description: `ContextCourt experiment ${e.id}: ${e.contract.hypothesis}`.slice(0, 500),
          multivariate_options: [
            { type: 'unicode', string_value: treatment.key, default_percentage_allocation: pct },
          ],
        },
      });
    } else {
      if (existing.variants[0]?.key !== control.key) {
        throw new FlagPlanError(
          `flag control value is "${existing.variants[0]?.key}", experiment expects "${control.key}"`,
        );
      }
      const opt = existing.variants.find((v) => v.key === treatment.key && v.providerId !== null);
      if (!opt || existing.providerFeatureId === null) {
        throw new FlagPlanError(`flag has no multivariate option "${treatment.key}"`);
      }
      writes.push({
        method: 'PUT',
        path: `/projects/${this.projectId}/features/${existing.providerFeatureId}/mv-options/${opt.providerId}/`,
        body: { type: 'unicode', string_value: treatment.key, default_percentage_allocation: pct },
      });
    }
    return sealPlan('flagsmith', e, writes);
  }

  /** Apply a plan. Refuses unless the binding approves this exact contract and flag. */
  async applyLaunch(
    plan: FlagLaunchPlan,
    binding: ApprovalBinding | null,
    now: Date,
  ): Promise<FlagOutcome<{ applied: number }>> {
    await assertPlanAuthorized(plan, binding, now);
    let applied = 0;
    for (const w of plan.writes) {
      let res;
      try {
        res = await this.fetcher(`${this.base}${w.path}`, {
          method: w.method,
          headers: this.headers(),
          body: JSON.stringify(w.body),
        });
      } catch (err) {
        return { state: 'UNAVAILABLE', detail: `write ${applied + 1} failed: ${String(err)}` };
      }
      if (!res.ok) return { state: 'UNAVAILABLE', detail: `write ${applied + 1} returned ${res.status}` };
      applied += 1;
    }
    return { state: 'OK', data: { applied } };
  }
}

// ---------------------------------------------------------------------------
// In-app (record-only)
// ---------------------------------------------------------------------------

export class InAppFlagProvider {
  async planLaunch(e: Experiment): Promise<FlagLaunchPlan> {
    return sealPlan('in-app', e, [
      {
        method: 'PUT',
        path: `in-app/${e.contract.flagKey}`,
        body: { variants: e.contract.variants.map((v) => ({ key: v.key, allocation: v.allocation })) },
      },
    ]);
  }
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

async function sealPlan(
  provider: FlagLaunchPlan['provider'],
  e: Experiment,
  writes: FlagWrite[],
): Promise<FlagLaunchPlan> {
  return {
    provider,
    flagKey: e.contract.flagKey,
    experimentId: e.id,
    contractDigest: e.contractDigest,
    writes,
    planDigest: await digestPayload({
      provider,
      flagKey: e.contract.flagKey,
      contractDigest: e.contractDigest,
      writes,
    }),
  };
}

export async function assertPlanAuthorized(
  plan: FlagLaunchPlan,
  binding: ApprovalBinding | null,
  now: Date,
): Promise<void> {
  if (!binding) throw new FlagPlanError('launch requires a second-person approval binding');
  if (binding.operation !== 'launch_experiment') throw new FlagPlanError('binding is not a launch approval');
  if (binding.target !== plan.flagKey) throw new FlagPlanError('binding approves a different flag');
  if (binding.payloadDigest !== plan.contractDigest)
    throw new FlagPlanError('binding approves a different contract');
  if (new Date(binding.expiresAt) <= now) throw new FlagPlanError('launch approval expired');
  const recomputed = await digestPayload({
    provider: plan.provider,
    flagKey: plan.flagKey,
    contractDigest: plan.contractDigest,
    writes: plan.writes,
  });
  if (recomputed !== plan.planDigest) throw new FlagPlanError('plan was modified after it was sealed');
}

/**
 * Flagsmith, only when the operator configured it with environment variables
 * (`FLAGSMITH_API_KEY`, `FLAGSMITH_PROJECT_ID`). The key never reaches the UI.
 */
export function flagsmithFromEnv(
  env: Record<string, string | undefined> = process.env,
  http: typeof fetch = fetch,
): FlagsmithAdapter | null {
  const key = env.FLAGSMITH_API_KEY;
  const project = Number(env.FLAGSMITH_PROJECT_ID);
  if (!key || !Number.isInteger(project) || project <= 0) return null;
  const fetcher: HttpFetcher = async (url, init) => {
    const res = await http(url, { method: init.method, headers: init.headers, body: init.body });
    return { ok: res.ok, status: res.status, json: () => res.json() };
  };
  return new FlagsmithAdapter(fetcher, project, key);
}
