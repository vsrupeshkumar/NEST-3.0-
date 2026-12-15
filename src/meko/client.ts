/**
 * Meko transport: the one MCP endpoint ContextCourt talks to for shared context.
 *
 * Meko (https://mekodata.ai, built on YugabyteDB) serves its tools over the MCP
 * Streamable HTTP transport, stateless, at `/mcp`: Meko Cloud at
 * https://mcp.mekodata.ai/mcp, a local `meko start` at http://127.0.0.1:7777/mcp.
 * This client speaks plain JSON-RPC over `fetch`, so it needs no SDK and runs in
 * Node 22, in a test, or behind any proxy that `fetch` honors.
 *
 * Replies follow Meko's documented shape: the tool's JSON is the text content
 * (and `structuredContent.result`). Errors a caller can act on come back in-band
 * as `{error, detail}`; both those and JSON-RPC errors become a `MekoError`.
 */

export type Json = Record<string, unknown>;

/** Anything that can run a Meko tool: the real endpoint or the in-memory stand-in. */
export interface MekoTools {
  /** Where calls go, for the report: a URL, or `in-memory`. */
  readonly endpoint: string;
  call(tool: string, args: Json): Promise<unknown>;
}

export class MekoError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'MekoError';
  }
}

export interface MekoClientOptions {
  /** The MCP URL, e.g. https://mcp.mekodata.ai/mcp or http://127.0.0.1:7777/mcp. */
  url: string;
  /** A Meko Cloud API key or the local `meko token`. Sent as a bearer token. */
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const PROTOCOL_VERSION = '2025-06-18';

/** Reads a JSON-RPC message from a JSON body or from the last `data:` event of an SSE body. */
export function parseRpcBody(body: string, contentType: string | null): Json {
  if (contentType?.includes('text/event-stream')) {
    const events = body
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    const last = events[events.length - 1];
    if (!last) throw new MekoError('Meko sent an empty event stream', 'empty_reply');
    return JSON.parse(last) as Json;
  }
  return JSON.parse(body) as Json;
}

/** Turns a `tools/call` result into the tool's reply, raising Meko's in-band errors. */
export function unwrapToolResult(tool: string, result: unknown): unknown {
  const r = (result ?? {}) as Json;
  const content = Array.isArray(r.content) ? (r.content as Json[]) : [];
  const text = content
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('');
  let reply: unknown = text;
  if (text) {
    try {
      reply = JSON.parse(text);
    } catch {
      reply = text;
    }
  } else if (r.structuredContent && typeof r.structuredContent === 'object') {
    reply = (r.structuredContent as Json).result ?? r.structuredContent;
  }
  if (r.isError === true) {
    throw new MekoError(
      `${tool} failed: ${typeof reply === 'string' ? reply : JSON.stringify(reply)}`,
      'tool_error',
    );
  }
  if (
    reply &&
    typeof reply === 'object' &&
    !Array.isArray(reply) &&
    typeof (reply as Json).error === 'string'
  ) {
    const e = reply as Json;
    throw new MekoError(
      `${tool}: ${String(e.error)}${e.detail ? ` (${String(e.detail)})` : ''}`,
      String(e.error),
    );
  }
  return reply;
}

export class MekoClient implements MekoTools {
  readonly endpoint: string;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private nextId = 1;
  private initialized = false;

  constructor(opts: MekoClientOptions) {
    this.endpoint = opts.url;
    this.token = opts.token;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async rpc(method: string, params: Json): Promise<unknown> {
    const id = this.nextId++;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL_VERSION,
      'x-meko-client': 'contextcourt',
    };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const body = await res.text();
    if (!res.ok) {
      throw new MekoError(
        `Meko answered HTTP ${res.status} to ${method}: ${body.slice(0, 200)}`,
        `http_${res.status}`,
      );
    }
    const msg = parseRpcBody(body, res.headers.get('content-type'));
    if (msg.error) {
      const e = msg.error as Json;
      throw new MekoError(
        `${method}: ${String(e.message ?? 'JSON-RPC error')}`,
        `rpc_${String(e.code ?? '')}`,
      );
    }
    return msg.result;
  }

  /** The handshake. Meko's server is stateless, so this is a version check, not a session. */
  async initialize(): Promise<Json> {
    const result = (await this.rpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'contextcourt', version: '0.14.0' },
    })) as Json;
    this.initialized = true;
    return result;
  }

  async call(tool: string, args: Json): Promise<unknown> {
    if (!this.initialized) await this.initialize();
    const result = await this.rpc('tools/call', { name: tool, arguments: args });
    return unwrapToolResult(tool, result);
  }
}

/** Builds the real client from the environment, or returns null when Meko is not configured. */
export function mekoFromEnv(env: Record<string, string | undefined> = process.env): MekoClient | null {
  const url = env.MEKO_MCP_URL?.trim();
  if (!url) return null;
  return new MekoClient({ url, token: env.MEKO_TOKEN?.trim() || undefined });
}
