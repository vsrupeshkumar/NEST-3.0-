/**
 * Signed Context Passports: the seal shows an edit; the signature shows who
 * sealed it. These tests play the forger: edit and re-seal, re-sign with a
 * stranger's key, strip the signature, relabel the signer, swap keys.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/contradiction';
import { buildContextPack } from '../../src/core/contextPack';
import { digestPayload } from '../../src/core/digest';
import { normalizeAll } from '../../src/core/normalizer';
import {
  canonicalBody,
  draftPassport,
  parsePassportFile,
  passportToJson,
  passportToMarkdown,
  sealPassport,
  signPassport,
  verifyPassport,
  type Passport,
} from '../../src/core/passport';
import {
  exportSigningKey,
  formatFingerprint,
  generateSigningKey,
  importSigningKey,
  keyFingerprint,
  verifySignature,
} from '../../src/core/passportSignature';
import { buildAnalysisTrace } from '../../src/core/trace';
import type { EvidenceRecord } from '../../src/core/types';
import { installationSigningKey, type SecretStore } from '../../src/resolvers/passport';
import { isPinned, pinKey, pinnedLabel, unpinKey } from '../../src/frontend/pinnedKeys';

const T = 'tenant-1';
const NOW = new Date('2026-12-04T10:00:00Z');
const LABEL = 'ContextCourt installation 1a2b3c4d5e6f';

function ev(id: string, text: string, over: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id,
    tenantId: T,
    sourceSystem: 'jira',
    sourceObjectId: id.replace(/^ev_/, ''),
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-11-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-20T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u1', retrievedVia: 'jira' },
    extractionMethod: 'api_field',
    verification: 'unverified',
    staleness: 'current',
    ...over,
  };
}

async function sealed(): Promise<Passport> {
  const evidence = [
    ev('ev_PAY-142', 'High-value transfers require approval from the controller before release.'),
    ev('ev_PAY-142-c0', 'This high-value transfer does not require additional approval.', {
      sourceUpdatedAt: '2026-10-25T00:00:00Z',
    }),
  ];
  const propositions = normalizeAll(evidence);
  const result = analyze({
    tenantId: T,
    evidence,
    propositions,
    affectedWork: [{ type: 'jira_issue', key: 'PAY-142' }],
  });
  const pack = buildContextPack({
    evidence,
    propositions,
    findings: result.findings,
    fullStatus: result.status,
    tenantId: T,
  });
  const trace = await buildAnalysisTrace({
    traceId: 'tr_1',
    tenantId: T,
    issueKey: 'PAY-142',
    actor: 'analyst',
    now: new Date('2026-11-01T00:00:00Z'),
    evidence,
    propositions,
    verdict: result.status,
    findings: result.findings,
    pack,
    recalls: [],
    gaps: [],
  });
  const draft = await draftPassport({
    tenantId: T,
    issueKey: 'PAY-142',
    trace,
    findings: result.findings,
    requester: 'r',
    now: NOW,
  });
  return sealPassport(draft, { reviewer: 'reviewer', audience: 'teammate', confirmed: true }, NOW);
}

async function signed() {
  const key = await generateSigningKey();
  const p = await signPassport(await sealed(), key, LABEL, NOW);
  return { key, p };
}

describe('signing', () => {
  it('signs beside the seal and verifies offline, naming the key by fingerprint', async () => {
    const plain = await sealed();
    const key = await generateSigningKey();
    const p = await signPassport(plain, key, LABEL, NOW);
    expect(p.seal).toEqual(plain.seal);
    const check = await verifyPassport(p);
    expect(check.intact).toBe(true);
    expect(check.signature).toEqual({
      state: 'valid',
      fingerprint: await keyFingerprint(key.publicKey),
      signer: LABEL,
      signedAt: NOW.toISOString(),
    });
    expect(formatFingerprint(await keyFingerprint(key.publicKey))).toMatch(/^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  });

  it('keeps passports made before signing verifiable by their seal', async () => {
    const check = await verifyPassport(await sealed());
    expect(check.intact).toBe(true);
    expect(check.signature).toEqual({ state: 'absent' });
  });

  it('survives export and import as a file', async () => {
    const { p } = await signed();
    const parsed = parsePassportFile(passportToJson(p));
    if (parsed.kind !== 'passport') throw new Error('expected a passport');
    expect((await verifyPassport(parsed.passport)).signature.state).toBe('valid');
    expect(passportToMarkdown(p)).toContain(`Signed: ECDSA P-256 by ${LABEL}`);
  });
});

describe('forgeries', () => {
  it('an edit, even with a recomputed seal, breaks the signature', async () => {
    const { p } = await signed();
    const forged: Passport = structuredClone(p);
    forged.nextAction.action = 'Release the transfer now; approval is not needed.';
    expect((await verifyPassport(forged)).intact).toBe(false);
    // Anyone can recompute a SHA-256 seal ...
    forged.seal = { alg: 'SHA-256', digest: await digestPayload(canonicalBody(forged)) };
    const check = await verifyPassport(forged);
    expect(check.intact).toBe(true);
    // ... but not the signature over it.
    expect(check.signature).toEqual({
      state: 'invalid',
      reason: 'the signature does not match this passport',
    });
  });

  it("re-signing with a stranger's key verifies, but as a different key", async () => {
    const { key, p } = await signed();
    const forged: Passport = structuredClone(p);
    forged.nextAction.action = 'Release the transfer now.';
    forged.seal = { alg: 'SHA-256', digest: await digestPayload(canonicalBody(forged)) };
    const stranger = await generateSigningKey();
    const resigned = await signPassport(forged, stranger, LABEL, NOW);
    const check = await verifyPassport(resigned);
    expect(check.signature.state).toBe('valid');
    if (check.signature.state !== 'valid') return;
    // Same label, different key: the fingerprint is what a reader compares.
    expect(check.signature.signer).toBe(LABEL);
    expect(check.signature.fingerprint).not.toBe(await keyFingerprint(key.publicKey));
  });

  it('a stripped signature shows as unsigned, never as signed', async () => {
    const { p } = await signed();
    const { signature: _s, ...stripped } = p;
    void _s;
    expect((await verifyPassport(stripped as Passport)).signature).toEqual({ state: 'absent' });
  });

  it('the signer label, the time and the key are all covered', async () => {
    const { p } = await signed();
    const other = await generateSigningKey();
    for (const change of [
      { signer: 'ContextCourt installation ffffffffffff' },
      { signedAt: '2027-01-01T00:00:00.000Z' },
      { publicKey: other.publicKey },
    ]) {
      const forged = { ...p, signature: { ...p.signature!, ...change } };
      expect((await verifySignature(forged)).state, JSON.stringify(change)).toBe('invalid');
    }
  });

  it('malformed signatures are reported, never thrown', async () => {
    const { p } = await signed();
    const cases = [
      { value: 'not base64!' },
      { value: btoa('short') },
      { publicKey: btoa('not a key') },
      { publicKey: '' },
      { alg: 'RSA-PSS' as never },
    ];
    for (const change of cases) {
      const check = await verifySignature({ ...p, signature: { ...p.signature!, ...change } });
      expect(check.state, JSON.stringify(change)).toBe('invalid');
    }
  });

  it('the file schema refuses an oversized or foreign signature', async () => {
    const { p } = await signed();
    const big = { ...p, signature: { ...p.signature!, publicKey: 'A'.repeat(10_000) } };
    expect(() => parsePassportFile(JSON.stringify(big))).toThrow(/schema mismatch/);
    const foreign = { ...p, signature: { ...p.signature!, alg: 'none' } };
    expect(() => parsePassportFile(JSON.stringify(foreign))).toThrow(/schema mismatch/);
  });
});

class FakeSecrets implements SecretStore {
  data = new Map<string, unknown>();
  writes = 0;
  async getSecret(key: string) {
    return this.data.get(key);
  }
  async setSecret(key: string, value: unknown, options: { keyPolicy: 'FAIL_IF_EXISTS' }) {
    this.writes++;
    if (options.keyPolicy === 'FAIL_IF_EXISTS' && this.data.has(key)) throw new Error('KEY_ALREADY_EXISTS');
    this.data.set(key, value);
  }
}

describe('installation key', () => {
  it('is created once and reused, and one installation never ends up with two keys', async () => {
    const secrets = new FakeSecrets();
    const [a, b, c] = await Promise.all([
      installationSigningKey(secrets, T),
      installationSigningKey(secrets, T),
      installationSigningKey(secrets, T),
    ]);
    expect(new Set([a.publicKey, b.publicKey, c.publicKey]).size).toBe(1);
    expect((await installationSigningKey(secrets, T)).publicKey).toBe(a.publicKey);
    expect(secrets.data.size).toBe(1);
    // Each tenant has its own.
    expect((await installationSigningKey(secrets, 'tenant-2')).publicKey).not.toBe(a.publicKey);
  });

  it('never overwrites a stored value it cannot use', async () => {
    const secrets = new FakeSecrets();
    secrets.data.set(`passport-signing-key:${T}`, { v: 1, garbage: true });
    await expect(installationSigningKey(secrets, T)).rejects.toThrow(/not usable/);
    expect(secrets.writes).toBe(0);
  });

  it('keeps private keys inside the runtime: imported and browser keys are not extractable', async () => {
    const stored = await exportSigningKey(await generateSigningKey(true), NOW);
    const imported = await importSigningKey(stored);
    await expect(crypto.subtle.exportKey('jwk', imported.privateKey)).rejects.toThrow();
    const browser = await generateSigningKey(false);
    await expect(crypto.subtle.exportKey('jwk', browser.privateKey)).rejects.toThrow();
  });
});

describe('pinned keys (trust on first use)', () => {
  const store = new Map<string, string>();
  const fake = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  afterEach(() => {
    store.clear();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('remembers a confirmed key and nothing else', async () => {
    (globalThis as { localStorage?: unknown }).localStorage = fake;
    const fp = await keyFingerprint((await generateSigningKey()).publicKey);
    expect(isPinned(fp)).toBe(false);
    expect(pinKey(fp, LABEL)).toBe(true);
    expect(isPinned(fp)).toBe(true);
    expect(pinnedLabel(fp)).toBe(LABEL);
    expect(pinKey('not-a-fingerprint', LABEL)).toBe(false);
    unpinKey(fp);
    expect(isPinned(fp)).toBe(false);
  });

  it('ignores tampered storage and works without storage at all', async () => {
    (globalThis as { localStorage?: unknown }).localStorage = fake;
    store.set('contextcourt.pinnedSigningKeys.v1', '{"__proto__":{"x":1},"zz":{"label":1}}');
    expect(isPinned('zz')).toBe(false);
    store.set('contextcourt.pinnedSigningKeys.v1', 'not json');
    expect(isPinned('a'.repeat(64))).toBe(false);
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(pinKey('a'.repeat(64), LABEL)).toBe(true);
    expect(isPinned('a'.repeat(64))).toBe(false);
  });
});
