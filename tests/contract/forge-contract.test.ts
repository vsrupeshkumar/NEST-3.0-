/**
 * Forge SDK contract tests.
 *
 * Unit tests use fakes; these tests pin the code to the REAL shapes of the
 * Forge platform so a fake can never again hide a production break:
 *   - the manifest passes @forge/manifest validation (what `forge lint` runs);
 *   - storage repositories work against the real @forge/kvs KvsQueryBuilder
 *     (not awaitable; results only via getMany(); cursor pagination);
 *   - Rovo actions accept Forge's documented `(payload, context)` arguments;
 *   - Jira is never called through the anonymous top-level `requestJira`;
 *   - the review queue reports viewer flags for the invoking user.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// The real query builder shipped in @forge/kvs.
import { KvsQueryBuilder } from '@forge/kvs/out/query';
import { KvsAuditRepository } from '../../src/storage/auditStore';
import { KvsCaseRepository } from '../../src/storage/caseStore';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { recordAuditEvent, verifyAuditChain } from '../../src/audit/auditLog';
import { normalizeRovoInvocation, getCaseHandler } from '../../src/rovo/index';
import { listProposalsCore } from '../../src/resolvers/index';
import type { RemediationProposal } from '../../src/core/types';

const ROOT = join(__dirname, '..', '..');

/** In-memory storage API with the exact query contract KvsQueryBuilder uses. */
function realKvs(pageSize = 2) {
  const data = new Map<string, unknown>();
  const storageApi = {
    async query(opts: {
      limit?: number;
      after?: string;
      where?: Array<{ property: string; beginsWith?: string }>;
    }) {
      const prefix = opts.where?.[0]?.beginsWith ?? '';
      const keys = Array.from(data.keys())
        .filter((k) => k.startsWith(prefix))
        .sort();
      const start = opts.after ? Number(opts.after) : 0;
      const size = Math.min(opts.limit ?? pageSize, pageSize); // force pagination
      const slice = keys.slice(start, start + size);
      const next = start + size < keys.length ? String(start + size) : undefined;
      return { results: slice.map((key) => ({ key, value: data.get(key) })), nextCursor: next };
    },
  };
  return {
    data,
    async get(key: string) {
      return data.get(key);
    },
    async set(key: string, value: unknown) {
      data.set(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
    query() {
      return new KvsQueryBuilder(storageApi as never);
    },
  };
}

describe('Forge contract: @forge/kvs query builder', () => {
  it('the real builder is not awaitable (results only via getMany)', () => {
    const b = new KvsQueryBuilder({} as never) as unknown as { then?: unknown };
    expect(b.then).toBeUndefined();
  });

  it('audit ledger appends, paginates and verifies against the real builder', async () => {
    const kvs = realKvs(2);
    const audit = new KvsAuditRepository(kvs as never);
    for (let i = 0; i < 5; i++) {
      await recordAuditEvent(
        audit as never,
        {
          tenantId: 'cloud-1',
          actor: 'u1',
          action: 'analysis_run',
          target: `PAY-${i}`,
          result: 'success',
          linkedEvidenceIds: [],
          requestFingerprint: `fp-${i}`,
        },
        new Date(Date.UTC(2026, 11, 3, 0, 0, i)),
      );
    }
    const events = await audit.readAll('cloud-1');
    expect(events).toHaveLength(5); // spans 3 pages of 2
    expect(await verifyAuditChain(audit as never, 'cloud-1')).toBe(true);
  });

  it('case and proposal repositories list across pages and stay tenant-scoped', async () => {
    const kvs = realKvs(2);
    const cases = new KvsCaseRepository(kvs as never);
    for (const [tenantId, caseId] of [
      ['t1', 'case-a'],
      ['t1', 'case-b'],
      ['t1', 'case-c'],
      ['t2', 'case-x'],
    ] as const) {
      await cases.put({
        caseId,
        tenantId,
        title: caseId,
        status: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        findingIds: [],
        createdAt: '2026-12-03T00:00:00Z',
        updatedAt: '2026-12-03T00:00:00Z',
        owner: 'u1',
      });
    }
    expect((await cases.list('t1')).map((c) => c.caseId).sort()).toEqual(['case-a', 'case-b', 'case-c']);
    expect((await cases.list('t2')).map((c) => c.caseId)).toEqual(['case-x']);

    const proposals = new KvsProposalRepository(kvs as never);
    expect(await proposals.list('t1')).toEqual([]);
  });
});

describe('Forge contract: Rovo action arguments', () => {
  // Shape documented on the Rovo action module reference page.
  const documentedPayload = {
    issueKey: 'PAY-142',
    context: {
      cloudId: '9317b48e-8076-4155-a682-e1914c69bcb7',
      moduleKey: 'contextcourt-investigate-issue',
      jira: { url: 'https://x.atlassian.net/browse/PAY-142', resourceType: 'issue', issueKey: 'PAY-142' },
    },
  };

  it('reads inputs from the top level of payload and tenancy from payload.context', () => {
    const n = normalizeRovoInvocation(documentedPayload, { principal: { accountId: 'acc-1' } });
    expect(n.payload).toEqual({ issueKey: 'PAY-142' });
    expect(n.context.context.cloudId).toBe('9317b48e-8076-4155-a682-e1914c69bcb7');
    expect(n.context.context.accountId).toBe('acc-1');
  });

  it('never takes identity from model-generated inputs', () => {
    const n = normalizeRovoInvocation({ issueKey: 'PAY-1', accountId: 'attacker', cloudId: 'evil' }, {});
    expect(n.context.context.accountId).toBeUndefined();
    expect(n.context.context.cloudId).toBeUndefined();
  });

  it('falls back to the platform issue key when the model omits it', () => {
    const n = normalizeRovoInvocation({ context: documentedPayload.context }, { accountId: 'acc-1' });
    expect(n.payload.issueKey).toBe('PAY-142');
  });

  it('accepts cloudId from an installation ARI', () => {
    const n = normalizeRovoInvocation(
      { issueKey: 'PAY-1' },
      { installContext: 'ari:cloud:jira::site/9317b48e-8076-4155-a682-e1914c69bcb7', accountId: 'a' },
    );
    expect(n.context.context.cloudId).toBe('9317b48e-8076-4155-a682-e1914c69bcb7');
  });

  it('handlers take (payload, context) and refuse without platform identity', async () => {
    const res = await getCaseHandler({ caseId: 'case-pay-142' }, {});
    expect(res.status).toBe('UNAUTHENTICATED');
  });
});

describe('Forge contract: manifest', () => {
  it('passes @forge/manifest validation (forge lint)', async () => {
    const { validate } = await import('@forge/manifest');
    const cwd = process.cwd();
    process.chdir(ROOT);
    try {
      const result = await validate(false, join(ROOT, 'manifest.yml'));
      const errors = (result.errors ?? []).filter((e: { level?: string }) => e.level === 'error');
      // The manifest points at the built Custom UI. CI builds it before testing and stays strict;
      // on a fresh local clone (no `npm run build` yet) only that one missing-resource error is
      // tolerated. Every other manifest error still fails.
      const distMissing = !existsSync(join(ROOT, 'src/frontend/dist'));
      const messages = errors
        .map((e: { message: string }) => e.message)
        .filter(
          (m: string) =>
            !(distMissing && !process.env.CI && /missing resource 'src\/frontend\/dist'/.test(m)),
        );
      expect(messages).toEqual([]);
    } finally {
      process.chdir(cwd);
    }
  });
});

describe('Forge contract: product API identity', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (name === 'dist' || name === 'node_modules') return [];
      return statSync(p).isDirectory() ? sources(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
    });
  }

  it('never imports the anonymous top-level requestJira/requestConfluence', () => {
    const offenders = sources(join(ROOT, 'src')).filter((f) =>
      /import\s*\{[^}]*\b(requestJira|requestConfluence)\b[^}]*\}\s*from\s*'@forge\/api'/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});

describe('Forge contract: review queue viewer flags', () => {
  it('reports viewerIsActor / viewerIsApprover for the invoking user', async () => {
    const kvs = realKvs(10);
    const repo = new KvsProposalRepository(kvs as never);
    const base = {
      tenantId: 't1',
      caseId: 'case-pay-142',
      target: 'PAY-142',
      targetSystem: 'jira',
      operation: 'add_decision_reference',
      expectedChange: 'x',
      risk: 'LOW',
      createdAt: '2026-12-03T00:00:00Z',
      supportingFindingIds: ['f1'],
      payloadDigest: 'd',
      actor: 'author-1',
    };
    await repo.put({
      ...base,
      id: 'prop_a',
      state: 'APPROVED',
      binding: {
        approverUserId: 'reviewer-1',
        tenantId: 't1',
        target: 'PAY-142',
        payloadDigest: 'd',
        approvedAt: '2026-12-03T00:00:00Z',
        expiresAt: '2099-01-01T00:00:00Z',
      },
    } as unknown as RemediationProposal);

    const asAuthor = (await listProposalsCore('t1', 'author-1', kvs as never)).proposals[0]!;
    expect(asAuthor.viewerIsActor).toBe(true);
    expect(asAuthor.viewerIsApprover).toBe(false);

    const asReviewer = (await listProposalsCore('t1', 'reviewer-1', kvs as never)).proposals[0]!;
    expect(asReviewer.viewerIsActor).toBe(false);
    expect(asReviewer.viewerIsApprover).toBe(true);
  });
});
