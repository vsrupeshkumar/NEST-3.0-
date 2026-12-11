/**
 * Request guard for every backend entry point: Custom UI resolvers, Rovo
 * actions and MCP tools, product-event triggers and the Engine API.
 *
 * A resolver payload is written by whoever holds a browser session in the
 * tenant, so it is untrusted input even though the platform authenticated the
 * caller. Before any handler runs, the guard checks the payload's shape
 * without recursion (so it cannot be made to overflow the stack):
 *
 *   - size, depth, node count, string and array length are bounded;
 *   - `__proto__` keys and `constructor.prototype` chains are refused
 *     (prototype pollution), as are values JSON cannot carry;
 *   - the platform-supplied tenant and account ids must look like ids, so a
 *     malformed one can never split a `kind:tenant:id` storage key.
 *
 * Errors leave the backend without internals. A known domain error keeps its
 * message; anything else becomes "internal error (ref …)" and the detail is
 * logged once, under that reference, without payload content or account ids.
 */

export interface GuardLimits {
  /** Approximate serialized size of the payload, in characters. */
  maxBytes: number;
  maxDepth: number;
  /** Values of any kind, counted across the whole payload. */
  maxNodes: number;
  maxStringLength: number;
  maxArrayLength: number;
}

export const DEFAULT_LIMITS: GuardLimits = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxDepth: 32,
  maxNodes: 100_000,
  maxStringLength: 1024 * 1024,
  maxArrayLength: 20_000,
});

export type PayloadVerdict = { ok: true; nodes: number; bytes: number } | { ok: false; reason: string };

const PLAIN_PROTOTYPES = new Set<unknown>([Object.prototype, null]);

/** Check a payload's shape iteratively. Never throws, never recurses. */
export function inspectPayload(value: unknown, limits: GuardLimits = DEFAULT_LIMITS): PayloadVerdict {
  const stack: Array<[unknown, number]> = [[value, 0]];
  const seen = new Set<object>();
  let nodes = 0;
  let bytes = 0;
  const fail = (reason: string): PayloadVerdict => ({ ok: false, reason });
  while (stack.length > 0) {
    const [v, depth] = stack.pop()!;
    if (++nodes > limits.maxNodes) return fail('too many values');
    if (depth > limits.maxDepth) return fail('nested too deeply');
    switch (typeof v) {
      case 'string':
        if (v.length > limits.maxStringLength) return fail('a string is too long');
        bytes += v.length + 2;
        break;
      case 'number':
        if (!Number.isFinite(v)) return fail('a number is not finite');
        bytes += 8;
        break;
      case 'boolean':
      case 'undefined':
        bytes += 5;
        break;
      case 'object': {
        if (v === null) {
          bytes += 4;
          break;
        }
        if (seen.has(v)) return fail('a value refers to itself');
        seen.add(v);
        if (Array.isArray(v)) {
          if (v.length > limits.maxArrayLength) return fail('an array is too long');
          bytes += 2 + v.length;
          for (let i = 0; i < v.length; i++) stack.push([v[i], depth + 1]);
          break;
        }
        if (v instanceof Date) {
          bytes += 26;
          break;
        }
        if (!PLAIN_PROTOTYPES.has(Object.getPrototypeOf(v))) return fail('only plain objects are accepted');
        const obj = v as Record<string, unknown>;
        for (const key of Object.keys(obj)) {
          if (key === '__proto__') return fail('forbidden key "__proto__"');
          const child = obj[key];
          if (
            key === 'constructor' &&
            child !== null &&
            typeof child === 'object' &&
            Object.prototype.hasOwnProperty.call(child, 'prototype')
          )
            return fail('forbidden key "constructor.prototype"');
          bytes += key.length + 4;
          stack.push([child, depth + 1]);
        }
        bytes += 2;
        break;
      }
      default:
        return fail(`unsupported ${typeof v} value`);
    }
    if (bytes > limits.maxBytes) return fail('payload is too large');
  }
  return { ok: true, nodes, bytes };
}

/** Real cloud ids are UUIDs; tests and the sandbox use short slugs. Never a separator. */
const TENANT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Atlassian account ids: 24 hex, or `557058:<uuid>`-style. */
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;

export type ContextVerdict = { ok: true } | { ok: false; reason: string };

/** Ids the platform supplies must look like ids before they become storage keys. */
export function inspectContext(context: unknown): ContextVerdict {
  if (context === undefined || context === null) return { ok: true };
  if (typeof context !== 'object') return { ok: false, reason: 'context is not an object' };
  const c = context as Record<string, unknown>;
  if (c.cloudId !== undefined && c.cloudId !== null && c.cloudId !== '') {
    if (typeof c.cloudId !== 'string' || !TENANT_ID.test(c.cloudId))
      return { ok: false, reason: 'malformed tenant id' };
  }
  if (c.accountId !== undefined && c.accountId !== null && c.accountId !== '') {
    if (typeof c.accountId !== 'string' || !ACCOUNT_ID.test(c.accountId))
      return { ok: false, reason: 'malformed account id' };
  }
  return { ok: true };
}

/**
 * Errors whose message is written for the person who triggered them. Anything
 * else (a TypeError, a storage failure) can carry internals and is replaced.
 */
const PUBLIC_ERRORS = new Set([
  'CircuitOpenError',
  'ConfluenceApiError',
  'DecisionError',
  'FlagPlanError',
  'JiraApiError',
  'LabsError',
  'LoopError',
  'RoomRuleError',
  'TimeoutError',
  'VerificationFailed',
  'GuardError',
]);

/** An error that is safe to show: its message is the whole story. */
export class GuardError extends Error {
  constructor(
    message: string,
    readonly ref: string,
  ) {
    super(message);
    this.name = 'GuardError';
  }
}

// eslint-disable-next-line no-control-regex -- removing control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;

function newRef(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const id = c?.randomUUID
    ? c.randomUUID()
    : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return id.replace(/-/g, '').slice(0, 12);
}

/** 32-bit FNV-1a, hex: lets logs correlate one account without naming it. */
export function pseudonymize(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export interface SecurityEvent {
  event: string;
  entry: string;
  reason?: string;
  ref?: string;
  tenant?: string;
  user?: string;
  error?: string;
}

/** Where security events go. Replaceable for tests; defaults to one JSON line. */
export let securityLogSink: (e: SecurityEvent & { at: string }) => void = (e) => {
  console.warn(JSON.stringify({ level: 'warn', source: 'contextcourt.guard', ...e }));
};

export function setSecurityLogSink(sink: typeof securityLogSink): () => void {
  const previous = securityLogSink;
  securityLogSink = sink;
  return () => {
    securityLogSink = previous;
  };
}

export function logSecurityEvent(e: SecurityEvent): void {
  try {
    securityLogSink({ ...e, at: new Date().toISOString() });
  } catch {
    // Logging must never change the outcome of a request.
  }
}

function principal(context: unknown): { tenant?: string; user?: string } {
  if (!context || typeof context !== 'object') return {};
  const c = context as Record<string, unknown>;
  return {
    tenant: typeof c.cloudId === 'string' && TENANT_ID.test(c.cloudId) ? c.cloudId : undefined,
    user: typeof c.accountId === 'string' ? pseudonymize(c.accountId) : undefined,
  };
}

/**
 * The error a caller may see. Domain errors keep their (cleaned, bounded)
 * message; everything else is replaced and logged under a reference.
 */
export function toPublicError(err: unknown, entry: string, context?: unknown): GuardError {
  const ref = newRef();
  if (isPublicError(err)) return new GuardError(clean(err.message), ref);
  logInternal(err, entry, ref, context);
  return new GuardError(
    `ContextCourt hit an internal error (ref ${ref}). Nothing was changed by the failed step.`,
    ref,
  );
}

/** True for an error whose message was written for the person who caused it. */
export function isPublicError(err: unknown): err is Error {
  return err instanceof Error && PUBLIC_ERRORS.has(err.name);
}

const clean = (message: string) => message.replace(CONTROL, ' ').slice(0, 300);

function logInternal(err: unknown, entry: string, ref: string, context?: unknown): void {
  logSecurityEvent({
    event: 'internal_error',
    entry,
    ref,
    error: `${err instanceof Error ? err.name : typeof err}: ${err instanceof Error ? err.message.replace(CONTROL, ' ').slice(0, 200) : ''}`,
    ...principal(context),
  });
}

/**
 * For handlers that turn a caught error into a status object: the message a
 * caller may read. A domain error keeps its message; anything else becomes
 * `fallback (ref …)` and its detail goes to the log only.
 */
export function publicMessage(err: unknown, fallback: string, entry = 'backend', context?: unknown): string {
  if (isPublicError(err)) return clean(err.message);
  const ref = newRef();
  logInternal(err, entry, ref, context);
  return `${fallback} (ref ${ref})`;
}

export interface Refusal {
  status: 'INVALID_INPUT' | 'UNAUTHENTICATED';
  error: string;
}

/** Check a request; null when it may proceed, otherwise the refusal to return. */
export function screenRequest(
  entry: string,
  payload: unknown,
  context: unknown,
  limits: GuardLimits = DEFAULT_LIMITS,
): Refusal | null {
  const shape = inspectPayload(payload, limits);
  if (!shape.ok) {
    logSecurityEvent({ event: 'payload_rejected', entry, reason: shape.reason, ...principal(context) });
    return { status: 'INVALID_INPUT', error: `request rejected: ${shape.reason}` };
  }
  const ids = inspectContext(context);
  if (!ids.ok) {
    logSecurityEvent({ event: 'context_rejected', entry, reason: ids.reason });
    return { status: 'UNAUTHENTICATED', error: 'tenant context rejected' };
  }
  return null;
}

type ResolverRequest = { payload?: unknown; context?: unknown };
type ResolverFn = (request: ResolverRequest) => unknown;

/** Wrap one resolver function with the guard. */
export function guardResolverFunction(entry: string, fn: ResolverFn, limits: GuardLimits = DEFAULT_LIMITS) {
  return async (request: ResolverRequest): Promise<unknown> => {
    const req = request && typeof request === 'object' ? request : {};
    const refusal = screenRequest(entry, req.payload, req.context, limits);
    if (refusal) return refusal;
    try {
      return await fn(req);
    } catch (err) {
      throw toPublicError(err, entry, req.context);
    }
  };
}

interface Definable {
  // Method syntax keeps the parameter bivariant, so @forge/resolver's typed define fits.
  define(functionKey: string, cb: never): unknown;
}

/**
 * Make every later `resolver.define(...)` guarded, including definitions made
 * by register* helpers in other modules. Call once, before the first define.
 */
export function hardenResolver<R extends Definable>(resolver: R, limits: GuardLimits = DEFAULT_LIMITS): R {
  const define = resolver.define.bind(resolver) as (key: string, cb: ResolverFn) => unknown;
  Object.defineProperty(resolver, 'define', {
    configurable: false,
    writable: false,
    value: (key: string, cb: ResolverFn) => {
      define(key, guardResolverFunction(key, cb, limits));
      return resolver;
    },
  });
  return resolver;
}
