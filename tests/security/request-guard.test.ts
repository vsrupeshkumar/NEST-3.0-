import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Resolver from '@forge/resolver';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  GuardError,
  hardenResolver,
  inspectContext,
  inspectPayload,
  publicMessage,
  setSecurityLogSink,
  type SecurityEvent,
} from '../../src/security/guard';
import { handler } from '../../src/resolvers';
import { getCaseHandler, investigateIssueHandler } from '../../src/rovo';
import { onDecisionPageChanged, onIssueContextChanged } from '../../src/events';

/**
 * The request guard sits in front of every backend entry point. These tests
 * attack it the way a tenant user with devtools open could: hand-written
 * resolver payloads, not the ones the UI sends.
 */

let events: SecurityEvent[] = [];
let restore: () => void = () => undefined;
beforeEach(() => {
  events = [];
  restore = setSecurityLogSink((e) => events.push(e));
});
afterEach(() => restore());

function nested(depth: number): unknown {
  let v: unknown = 'leaf';
  for (let i = 0; i < depth; i++) v = [v];
  return v;
}

describe('payload inspection', () => {
  it('accepts what the UI actually sends', () => {
    for (const p of [
      {},
      { issueKey: 'PAY-142' },
      { caseId: 'case-pay-142', findingId: 'f_1', rationale: 'Security sign-off is on file.' },
      { query: 'approval', limit: 20, filters: { kinds: ['decision', 'ruling'] } },
      { observedAt: new Date('2026-12-01T00:00:00Z') },
    ]) {
      expect(inspectPayload(p)).toMatchObject({ ok: true });
    }
  });

  it('refuses prototype pollution, whatever the depth', () => {
    expect(inspectPayload(JSON.parse('{"__proto__":{"isAdmin":true}}'))).toEqual({
      ok: false,
      reason: 'forbidden key "__proto__"',
    });
    expect(inspectPayload(JSON.parse('{"a":[{"b":{"__proto__":{"x":1}}}]}'))).toMatchObject({ ok: false });
    expect(inspectPayload(JSON.parse('{"constructor":{"prototype":{"isAdmin":true}}}'))).toEqual({
      ok: false,
      reason: 'forbidden key "constructor.prototype"',
    });
    // A field that merely carries the word is fine.
    expect(inspectPayload({ constructor: 'Acme', prototype: 'v2' })).toMatchObject({ ok: true });
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });

  it('refuses deep nesting without recursing (100,000 levels)', () => {
    expect(inspectPayload(nested(DEFAULT_LIMITS.maxDepth))).toMatchObject({ ok: true });
    expect(inspectPayload(nested(DEFAULT_LIMITS.maxDepth + 1))).toEqual({
      ok: false,
      reason: 'nested too deeply',
    });
    expect(inspectPayload(nested(100_000))).toEqual({ ok: false, reason: 'nested too deeply' });
  });

  it('bounds strings, arrays, values and total size', () => {
    expect(inspectPayload({ s: 'x'.repeat(DEFAULT_LIMITS.maxStringLength + 1) })).toEqual({
      ok: false,
      reason: 'a string is too long',
    });
    expect(inspectPayload({ a: new Array(DEFAULT_LIMITS.maxArrayLength + 1).fill(0) })).toEqual({
      ok: false,
      reason: 'an array is too long',
    });
    const wide = Array.from({ length: 25 }, () => new Array(5_000).fill(0));
    expect(inspectPayload(wide)).toEqual({ ok: false, reason: 'too many values' });
    const big = Array.from({ length: 3 }, () => 'y'.repeat(DEFAULT_LIMITS.maxStringLength));
    expect(inspectPayload(big)).toEqual({ ok: false, reason: 'payload is too large' });
  });

  it('refuses values JSON cannot carry and objects that are not plain', () => {
    expect(inspectPayload({ n: NaN })).toMatchObject({ ok: false });
    expect(inspectPayload({ n: Infinity })).toMatchObject({ ok: false });
    expect(inspectPayload({ f: () => 1 })).toMatchObject({ ok: false });
    expect(inspectPayload({ b: BigInt(1) })).toMatchObject({ ok: false });
    expect(inspectPayload({ s: Symbol('x') })).toMatchObject({ ok: false });
    expect(inspectPayload({ m: new Map() })).toEqual({
      ok: false,
      reason: 'only plain objects are accepted',
    });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(inspectPayload(loop)).toEqual({ ok: false, reason: 'a value refers to itself' });
  });
});

describe('platform ids', () => {
  it('accepts real and test tenant ids and Atlassian account ids', () => {
    for (const ctx of [
      { cloudId: '9317b48e-8076-4155-a682-e1914c69bcb7', accountId: '5b10ac8d82e05b22cc7d4ef5' },
      { cloudId: 'tenant-a', accountId: '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077' },
      {},
      undefined,
    ]) {
      expect(inspectContext(ctx)).toEqual({ ok: true });
    }
  });

  it('refuses ids that could split a storage key or smuggle text', () => {
    for (const cloudId of ['tenant-a:finding', 'a/b', 'a b', '../x', 'x'.repeat(129), 'é', '-leading']) {
      expect(inspectContext({ cloudId })).toEqual({ ok: false, reason: 'malformed tenant id' });
    }
    expect(inspectContext({ cloudId: 'tenant-a', accountId: 'user\nadmin' })).toEqual({
      ok: false,
      reason: 'malformed account id',
    });
    expect(inspectContext({ cloudId: 42 })).toMatchObject({ ok: false });
  });
});

describe('error hygiene', () => {
  it('keeps a domain error message and replaces anything else with a reference', () => {
    const domain = Object.assign(new Error('launch approval expired'), { name: 'FlagPlanError' });
    expect(publicMessage(domain, 'failed')).toBe('launch approval expired');
    const internal = new TypeError(
      "Cannot read properties of undefined (reading 'fields') at kvs:finding:tenant-a",
    );
    const msg = publicMessage(internal, 'analysis failed', 'test', {
      cloudId: 'tenant-a',
      accountId: 'acct-1',
    });
    expect(msg).toMatch(/^analysis failed \(ref [0-9a-f]{12}\)$/);
    expect(msg).not.toContain('kvs');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'internal_error', entry: 'test', tenant: 'tenant-a' });
    expect(msg).toContain(events[0]!.ref!);
    // The log names the account only by pseudonym.
    expect(JSON.stringify(events[0])).not.toContain('acct-1');
  });
});

describe('hardened resolver', () => {
  const invoke = (
    r: Resolver,
    functionKey: string,
    payload: unknown,
    context: Record<string, unknown> = {},
  ) =>
    r.getDefinitions()(
      { call: { functionKey, payload }, context: { cloudId: 'tenant-a', ...context } } as never,
      {
        principal: { accountId: '5b10ac8d82e05b22cc7d4ef5' },
      },
    );

  it('guards definitions made after hardening, including by helpers', async () => {
    const r = hardenResolver(new Resolver());
    let ran = 0;
    r.define('echo', async (req: { payload: unknown }) => {
      ran++;
      return { echoed: req.payload };
    });
    await expect(invoke(r, 'echo', { ok: 1 })).resolves.toEqual({ echoed: { ok: 1 } });
    await expect(invoke(r, 'echo', JSON.parse('{"__proto__":{"admin":true}}'))).resolves.toEqual({
      status: 'INVALID_INPUT',
      error: 'request rejected: forbidden key "__proto__"',
    });
    await expect(invoke(r, 'echo', {}, { cloudId: 'tenant-a:evil' })).resolves.toEqual({
      status: 'UNAUTHENTICATED',
      error: 'tenant context rejected',
    });
    expect(ran).toBe(1);
    expect(events.map((e) => e.event)).toEqual(['payload_rejected', 'context_rejected']);
  });

  it('turns a crash into a reference and never leaks the internal message', async () => {
    const r = hardenResolver(new Resolver());
    r.define('crash', async () => {
      throw new Error('kvs.get failed for key finding:tenant-a:f_secret');
    });
    const err = await invoke(r, 'crash', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GuardError);
    expect((err as GuardError).message).toMatch(/internal error \(ref [0-9a-f]{12}\)/);
    expect((err as GuardError).message).not.toContain('kvs');
    expect(events[0]).toMatchObject({
      event: 'internal_error',
      entry: 'crash',
      ref: (err as GuardError).ref,
    });
  });

  it('cannot be un-hardened by redefining define', () => {
    const r = hardenResolver(new Resolver());
    expect(() => {
      (r as unknown as { define: unknown }).define = () => r;
    }).toThrow(TypeError);
  });
});

describe('every production entry point is guarded', () => {
  const resolverKeys = readdirSync(join(__dirname, '../../src/resolvers'))
    .filter((f) => f.endsWith('.ts'))
    .flatMap((f) => {
      const src = readFileSync(join(__dirname, '../../src/resolvers', f), 'utf8');
      const literal = [...src.matchAll(/\.define\(\s*['"]([A-Za-z0-9_]+)['"]/g)].map((m) => m[1]!);
      const viaHelper = [...src.matchAll(/^\s*on\(\s*'([A-Za-z0-9_]+)'/gm)].map((m) => m[1]!);
      return [...literal, ...viaHelper];
    });

  it('finds every resolver the app defines', () => {
    expect(new Set(resolverKeys).size).toBe(resolverKeys.length);
    expect(resolverKeys.length).toBeGreaterThanOrEqual(60);
  });

  it('every resolver refuses a poisoned payload before its own code runs', async () => {
    const poisoned = JSON.parse('{"issueKey":"PAY-1","__proto__":{"isAdmin":true}}');
    for (const functionKey of resolverKeys) {
      const res = await handler(
        { call: { functionKey, payload: poisoned }, context: { cloudId: 'tenant-a' } } as never,
        { principal: { accountId: '5b10ac8d82e05b22cc7d4ef5' } },
      );
      expect(res, functionKey).toEqual({
        status: 'INVALID_INPUT',
        error: 'request rejected: forbidden key "__proto__"',
      });
    }
    expect(events).toHaveLength(resolverKeys.length);
  });

  it('Rovo actions refuse hostile input and forged tenants', async () => {
    await expect(
      getCaseHandler({ caseId: nested(500) }, { cloudId: 'tenant-a', accountId: 'a' }),
    ).resolves.toEqual({
      status: 'INVALID_INPUT',
      error: 'request rejected: nested too deeply',
    });
    await expect(
      investigateIssueHandler(
        { issueKey: 'PAY-1', context: { cloudId: 'tenant-a:other' } },
        { accountId: 'a' },
      ),
    ).resolves.toEqual({ status: 'UNAUTHENTICATED', error: 'tenant context rejected' });
  });

  it('event triggers drop hostile events without touching storage', async () => {
    await expect(
      onIssueContextChanged(JSON.parse('{"issue":{"key":"PAY-1"},"__proto__":{}}')),
    ).resolves.toBeUndefined();
    await expect(onDecisionPageChanged({ content: { id: nested(1000) } })).resolves.toBeUndefined();
    expect(events.map((e) => e.event)).toEqual(['payload_rejected', 'payload_rejected']);
  });
});
