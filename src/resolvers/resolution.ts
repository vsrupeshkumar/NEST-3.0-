/**
 * Forge wiring for closed-loop resolution (0.10.0).
 *
 *  - getRulingOptions: a finding's two sides, which one should stand and why;
 *  - prepareRuling:    a person rules; a proposal awaits a SECOND person;
 *  - listRulings:      every ruling on an issue with its latest certificate
 *                      (rulings marked due by the trigger are re-heard first);
 *  - rehearCase:       re-hear an applied ruling now;
 *  - getResolution:    one ruling with its certificate history.
 *
 * Approval stays in decideProposal; execution of a ruling goes through
 * executeProposal, which delegates to the service (fresh read first).
 * Every read runs as the requesting user.
 */
import { kvs } from '@forge/kvs';
import type Resolver from '@forge/resolver';
import { z } from 'zod';
import { consumeRateLimitToken, type RateLimitStore } from '../core/rateLimit';
import type { ConfluenceFetcher } from '../integrations/confluence';
import type { JiraFetcher } from '../integrations/jira';
import { ResolutionService } from '../resolution/service';
import type { AuditSinkLike } from '../storage/auditStore';
import type { KvsLike } from '../storage/caseStore';

type Ctx = { payload?: unknown; context?: { cloudId?: string; accountId?: string } };

const findingId = z.string().regex(/^[A-Za-z0-9_:.-]{1,120}$/);
const proposalId = z.string().regex(/^prop_[A-Za-z0-9_-]+$/);
const issueKey = z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/);

export const prepareRulingSchema = z.object({
  caseId: z.string().regex(/^[A-Za-z0-9_-]+$/),
  findingId,
  upheldSide: z.union([z.literal(0), z.literal(1)]),
  kind: z.enum(['uphold', 'exception']),
  action: z.enum(['record_ruling', 'correct_requirement']),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  rationale: z.string().trim().min(1).max(500),
  replacement: z.string().trim().max(500).nullish(),
});

export interface ResolutionWiring {
  jira: JiraFetcher;
  confluence: ConfluenceFetcher | null;
  readBack?: JiraFetcher;
  store?: KvsLike & AuditSinkLike;
}

export function resolutionService(w: ResolutionWiring): ResolutionService {
  return new ResolutionService({
    kvs: w.store ?? (kvs as unknown as KvsLike & AuditSinkLike),
    jira: w.jira,
    confluence: w.confluence,
    readBack: w.readBack,
  });
}

function who(ctx: unknown) {
  const c = ctx as Ctx;
  const cloudId = c.context?.cloudId;
  const accountId = c.context?.accountId;
  return cloudId && accountId
    ? { cloudId, accountId, payload: (c.payload ?? {}) as Record<string, unknown> }
    : null;
}

const UNAUTH = { status: 'UNAUTHENTICATED', error: 'tenant context missing' } as const;

export function registerResolutionResolvers(resolver: Resolver, w: ResolutionWiring): void {
  const svc = () => resolutionService(w);
  const limited = async (cloudId: string, accountId: string) =>
    consumeRateLimitToken({
      store: (w.store ?? kvs) as unknown as RateLimitStore,
      tenantId: cloudId,
      userId: accountId,
      action: 'analyze',
      clock: { now: () => Date.now() },
    });

  resolver.define('getRulingOptions', async (ctx: unknown) => {
    const id = who(ctx);
    if (!id) return UNAUTH;
    const f = findingId.safeParse(id.payload.findingId);
    if (!f.success) return { status: 'INVALID_INPUT', error: 'valid findingId required' };
    return svc().options(id.cloudId, id.accountId, f.data);
  });

  resolver.define('prepareRuling', async (ctx: unknown) => {
    const id = who(ctx);
    if (!id) return UNAUTH;
    const input = prepareRulingSchema.safeParse(id.payload);
    if (!input.success)
      return { status: 'INVALID_INPUT', error: input.error.issues[0]?.message ?? 'invalid ruling' };
    const rl = await limited(id.cloudId, id.accountId);
    if (!rl.allowed) return { status: 'RATE_LIMITED', error: `retry in ${rl.retryAfterSeconds}s` };
    return svc().prepare(id.cloudId, id.accountId, input.data);
  });

  resolver.define('listRulings', async (ctx: unknown) => {
    const id = who(ctx);
    if (!id) return UNAUTH;
    const k = issueKey.safeParse(id.payload.issueKey);
    if (!k.success) return { status: 'INVALID_INPUT', error: 'valid issueKey required' };
    const rulings = await svc().forIssue(id.cloudId, id.accountId, k.data, true);
    return { status: 'OK', rulings };
  });

  resolver.define('rehearCase', async (ctx: unknown) => {
    const id = who(ctx);
    if (!id) return UNAUTH;
    const p = proposalId.safeParse(id.payload.proposalId);
    if (!p.success) return { status: 'INVALID_INPUT', error: 'valid proposalId required' };
    const rl = await limited(id.cloudId, id.accountId);
    if (!rl.allowed) return { status: 'RATE_LIMITED', error: `retry in ${rl.retryAfterSeconds}s` };
    return svc().rehear(id.cloudId, id.accountId, p.data);
  });

  resolver.define('getResolution', async (ctx: unknown) => {
    const id = who(ctx);
    if (!id) return UNAUTH;
    const p = proposalId.safeParse(id.payload.proposalId);
    if (!p.success) return { status: 'INVALID_INPUT', error: 'valid proposalId required' };
    const r = await svc().get(id.cloudId, p.data);
    return r ? { status: 'OK', ...r } : { status: 'NOT_FOUND', error: 'ruling not found for this tenant' };
  });
}
