/**
 * Context Passport through the Forge resolver path (fake Jira, fake KVS):
 * analyze as one person → another person drafts and seals a passport →
 * sources are re-checked AS THE REQUESTER → the ledger records the seal and
 * never the text → the lifecycle (approve, execute, verify) shows in the
 * passport's state and next action.
 */
import { describe, expect, it } from 'vitest';
import { decideProposalCore, investigateIssueCore } from '../../src/resolvers';
import { forgePassportDeps, installationLabel, type SecretStore } from '../../src/resolvers/passport';
import { draftPassportFor, sealPassportFor } from '../../src/memory/passport';
import { verifyPassport, passportToJson } from '../../src/core/passport';
import { draftProposal } from '../../src/core/remediation';
import { KvsProposalRepository } from '../../src/storage/proposalStore';
import { KvsAuditRepository } from '../../src/storage/auditStore';
import type { Finding } from '../../src/core/types';
import { FakeJiraFetcher, FakeKvs } from '../helpers/fakeKvs';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const DRIFT = 'Clarification from the team: this high-value transfer does not require additional approval.';
const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const jira = new FakeJiraFetcher([
  {
    match: /\/issue\/PAY-142\b/,
    respond: () => ({
      ok: true,
      status: 200,
      json: {
        id: 'PAY-142',
        key: 'PAY-142',
        fields: {
          summary: 'Release the vendor transfer',
          description: adf(
            'High-value transfers require approval from the controller before release, because two unapproved transfers were reversed in Q2.',
          ),
          status: { name: 'In Progress' },
          updated: '2026-12-01T00:00:00.000Z',
          labels: [],
          comment: {
            comments: [
              {
                author: { displayName: 'A' },
                created: '2026-12-02T00:00:00.000Z',
                body: adf(`${DRIFT} Ping me at jane.doe@example.com.`),
              },
            ],
          },
          issuelinks: [],
        },
      },
    }),
  },
  { match: /remotelink/, respond: () => ({ ok: true, status: 200, json: [] }) },
]);

async function analyzed() {
  const kvs = new FakeKvs();
  const r = (await investigateIssueCore(CLOUD, 'analyst', 'PAY-142', {
    jiraFetcher: jira.fetch.bind(jira),
    kvs: kvs as never,
    confluenceFetcher: null,
  })) as Record<string, any>;
  expect(r.status).toBe('VERIFIED_CONTRADICTION');
  return { kvs, analysis: r };
}

const readAll = async () => true;

describe('context passport (live resolver path)', () => {
  it('drafts and seals from stored state, and the ledger records the seal, not the text', async () => {
    const { kvs } = await analyzed();
    const deps = forgePassportDeps(kvs as never, readAll);
    const d = await draftPassportFor(deps, CLOUD, 'newcomer', { issueKey: 'PAY-142' });
    expect(d.status).toBe('OK');
    const s = await sealPassportFor(deps, CLOUD, 'newcomer', {
      issueKey: 'PAY-142',
      audience: 'teammate',
      confirmed: true,
    });
    if (s.status !== 'OK') throw new Error(s.error);
    const p = s.passport;
    expect((await verifyPassport(p)).intact).toBe(true);
    expect(p.decision.statements[0]!.statement).toMatch(/require approval from the controller/);
    expect(p.reason.statements[0]!.statement).toMatch(/because two unapproved transfers/);
    expect(p.currentState.resolution).toBe('unresolved');
    // PII was redacted at ingestion and again at the passport boundary.
    expect(passportToJson(p)).not.toContain('jane.doe@example.com');

    const events = await new KvsAuditRepository(kvs as never).readAll(CLOUD);
    const sealedEv = events.find((e) => e.action === 'passport_sealed')!;
    expect(sealedEv.actor).toBe('newcomer');
    expect(sealedEv.target).toBe('PAY-142');
    expect(JSON.stringify(sealedEv)).not.toMatch(/approval|transfer/);
  });

  it('re-checks every source as the requester and withholds what they cannot read', async () => {
    const { kvs } = await analyzed();
    // The requester can read nothing on PAY-142 (e.g. a restricted project).
    const deps = forgePassportDeps(kvs as never, async () => false);
    const s = await sealPassportFor(deps, CLOUD, 'outsider', {
      issueKey: 'PAY-142',
      audience: 'external',
      confirmed: true,
    });
    if (s.status !== 'OK') throw new Error(s.error);
    expect(s.passport.evidence).toEqual([]);
    expect(s.passport.withheld.every((w) => w.reason === 'not readable for the requester')).toBe(true);
    expect(passportToJson(s.passport)).not.toMatch(/controller|does not require/);
    expect(s.passport.decision.gap).toBeTruthy();
  });

  it('refuses without review, rejects bad input and is tenant-isolated', async () => {
    const { kvs } = await analyzed();
    const deps = forgePassportDeps(kvs as never, readAll);
    const nr = await sealPassportFor(deps, CLOUD, 'u', { issueKey: 'PAY-142', audience: 'teammate' });
    expect(nr.status).toBe('NOT_REVIEWED');
    expect(
      (await new KvsAuditRepository(kvs as never).readAll(CLOUD)).some((e) => e.action === 'passport_sealed'),
    ).toBe(false);
    expect((await draftPassportFor(deps, CLOUD, 'u', { issueKey: 'pay 142' })).status).toBe('INVALID_INPUT');
    expect((await draftPassportFor(deps, CLOUD, 'u', { issueKey: 'PAY-999' })).status).toBe('NOT_FOUND');
    expect((await draftPassportFor(deps, OTHER, 'u', { issueKey: 'PAY-142' })).status).toBe('NOT_FOUND');
  });

  it('follows the lifecycle: awaiting approval, then fixed and verified', async () => {
    const { kvs, analysis } = await analyzed();
    const deps = forgePassportDeps(kvs as never, readAll);
    const finding = (await kvs.get(`finding:${CLOUD}:${analysis.findings[0].findingId}`)) as Finding;
    const draft = await draftProposal({
      tenantId: CLOUD,
      caseId: analysis.caseId,
      finding,
      operation: 'add_decision_reference',
      expectedChange: 'Comment citing the decision',
      actor: 'analyst',
      now: new Date(),
    });
    const repo = new KvsProposalRepository(kvs as never);
    await repo.put({ ...draft.proposal, state: 'PENDING_APPROVAL', binding: null });
    const seal = async () => {
      const s = await sealPassportFor(deps, CLOUD, 'newcomer', {
        issueKey: 'PAY-142',
        audience: 'teammate',
        confirmed: true,
      });
      if (s.status !== 'OK') throw new Error(s.error);
      return s.passport;
    };
    expect((await seal()).currentState.resolution).toBe('awaiting-approval');
    expect((await seal()).nextAction.who).toMatch(/second reviewer/);

    await decideProposalCore(CLOUD, 'reviewer', draft.proposal.id, 'approve', null, kvs as never);
    expect((await seal()).currentState.resolution).toBe('approved-not-executed');

    await repo.put({
      ...(await repo.get(CLOUD, draft.proposal.id))!,
      state: 'EXECUTED',
      verification: {
        outcome: 'VERIFIED',
        detail: 'found',
        evidenceRef: 'c-1',
        verifiedAt: new Date().toISOString(),
      },
    });
    const done = await seal();
    expect(done.currentState.resolution).toBe('fixed-verified');
    expect(done.nextAction.action).toMatch(/No action needed/);
  });

  it('signs every sealed passport with the installation key, the same key each time', async () => {
    const { kvs } = await analyzed();
    const secrets = new Map<string, unknown>();
    const store: SecretStore = {
      getSecret: async (k) => secrets.get(k),
      setSecret: async (k, v, o) => {
        if (o.keyPolicy === 'FAIL_IF_EXISTS' && secrets.has(k)) throw new Error('KEY_ALREADY_EXISTS');
        secrets.set(k, v);
      },
    };
    const deps = forgePassportDeps(kvs as never, readAll, store);
    const seal = async (who: string) => {
      const s = await sealPassportFor(deps, CLOUD, who, {
        issueKey: 'PAY-142',
        audience: 'external',
        confirmed: true,
      });
      if (s.status !== 'OK') throw new Error(s.error);
      return s.passport;
    };
    const [a, b] = [await seal('newcomer'), await seal('another-teammate')];
    const [ca, cb] = [await verifyPassport(a), await verifyPassport(b)];
    expect(ca.intact && cb.intact).toBe(true);
    if (ca.signature.state !== 'valid' || cb.signature.state !== 'valid')
      throw new Error('expected signatures');
    expect(ca.signature.fingerprint).toBe(cb.signature.fingerprint);
    expect(ca.signature.signer).toBe(await installationLabel(CLOUD));
    // The label names the installation without its cloud id, even for an external audience.
    expect(passportToJson(a)).not.toContain(CLOUD);
    // The private key is stored as a secret and never appears in a passport.
    const stored = [...secrets.values()][0] as { privateJwk: { d: string } };
    expect(passportToJson(a)).not.toContain(stored.privateJwk.d);
  });

  it('seals unsigned, and says so, when the signing key is unavailable', async () => {
    const { kvs } = await analyzed();
    const broken: SecretStore = {
      getSecret: async () => {
        throw new Error('secret storage unavailable');
      },
      setSecret: async () => undefined,
    };
    const s = await sealPassportFor(forgePassportDeps(kvs as never, readAll, broken), CLOUD, 'newcomer', {
      issueKey: 'PAY-142',
      audience: 'teammate',
      confirmed: true,
    });
    if (s.status !== 'OK') throw new Error(s.error);
    const check = await verifyPassport(s.passport);
    expect(check.intact).toBe(true);
    expect(check.signature).toEqual({ state: 'absent' });
  });
});
