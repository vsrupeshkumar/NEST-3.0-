/**
 * Meko transport: the one MCP endpoint ContextCourt talks to for shared context.
 *
 * Meko (https://mekodata.ai, built on YugabyteDB) serves its tools over the MCP
 * Streamable HTTP transport at `/mcp`: Meko Cloud at https://mcp.mekodata.ai/mcp,
 * a local `meko start` at http://127.0.0.1:7777/mcp. This client speaks plain
 * JSON-RPC over `fetch`, so it needs no SDK and runs in Node 22, in a test, or
 * behind any proxy that `fetch` honors.
 *
 * It follows the transport's handshake whether or not the server keeps sessions:
 * `initialize`, then the `notifications/initialized` notification, then every
 * later request carries the negotiated `mcp-protocol-version` and, when the
 * server named one, its `mcp-session-id`. A server that drops a session answers
 * 404, and the client starts a new one and asks once more.
 *
 * Replies follow Meko's documented shape: the tool's JSON is the text content
 * (and `structuredContent.result`). Errors a caller can act on come back in-band
 * as `{error, detail}`, a few legacy ones as plain `Error: ...` text; those and
 * JSON-RPC errors all become a `MekoError`.
 */

export type Json = Record<string, unknown>;

/** Anything that can run a Meko tool: the real endpoint or the in-memory stand-in. */
export interface MekoTools {
  /** Where calls go, for the report: a URL, or `in-memory`. */
  readonly endpoint: string;
  call(tool: string, args: Json): Promise<unknown>;
}

/** A tool as the server's `tools/list` describes it. */
export interface McpTool {
  name: string;
  description?: string;
  /** JSON Schema for the tool's arguments: `properties`, and `required` when it has one. */
  inputSchema?: Json;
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

/** Meko was busy or out of reach, so the same call may work later. A refusal is not. */
export const mayPassLater = (e: MekoError): boolean => /^http_(?:408|429|5\d\d)$/.test(e.code);

export interface MekoClientOptions {
  /** The MCP URL, e.g. https://mcp.mekodata.ai/mcp or http://127.0.0.1:7777/mcp. */
  url: string;
  /** A Meko Cloud API key or the local `meko token`. Sent as a bearer token. */
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** The newest MCP revision this client speaks. A server may answer with an older one, which is then used. */
const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_VERSION = '0.14.0';

/** The JSON-RPC messages in an SSE body: one per event, its `data:` lines joined. */
function sseMessages(body: string): Json[] {
  const out: Json[] = [];
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n')
      .trim();
    if (!data) continue;
    try {
      out.push(JSON.parse(data) as Json);
    } catch {
      // Not JSON: a comment or a keep-alive.
    }
  }
  return out;
}

/**
 * Reads the JSON-RPC reply from a JSON body or an SSE body. A stream may carry
 * notifications before the reply, so the reply is the message with the request's
 * `id` when one is given, else the stream's last message.
 */
export function parseRpcBody(body: string, contentType: string | null, id?: number): Json {
  if (contentType?.includes('text/event-stream')) {
    const messages = sseMessages(body);
    const reply =
      (id === undefined ? undefined : messages.find((m) => m.id === id)) ?? messages[messages.length - 1];
    if (!reply) throw new MekoError('Meko sent an empty event stream', 'empty_reply');
    return reply;
  }
  if (!body.trim()) throw new MekoError('Meko sent an empty reply', 'empty_reply');
  try {
    return JSON.parse(body) as Json;
  } catch {
    throw new MekoError(`Meko sent a reply that is not JSON: ${body.slice(0, 120)}`, 'bad_reply');
  }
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
  // A few of Meko Cloud's legacy paths answer an error in plain text.
  if (typeof reply === 'string' && /^error:/i.test(reply.trim())) {
    throw new MekoError(`${tool}: ${reply.trim()}`, 'tool_error');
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
  /** The handshake, shared by every call made while it runs. */
  private handshake: Promise<Json> | null = null;
  /** Named by a server that keeps sessions; Meko's own server is stateless and names none. */
  private sessionId: string | null = null;
  /** The revision the server answered the handshake with. */
  private protocolVersion: string | null = null;

  constructor(opts: MekoClientOptions) {
    this.endpoint = opts.url;
    this.token = opts.token;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private post(payload: Json): Promise<Response> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-meko-client': 'contextcourt',
    };
    if (this.protocolVersion) headers['mcp-protocol-version'] = this.protocolVersion;
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    return this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  private async rpc(method: string, params: Json): Promise<{ result: unknown; res: Response }> {
    const id = this.nextId++;
    const res = await this.post({ jsonrpc: '2.0', id, method, params });
    const body = await res.text();
    if (!res.ok) {
      throw new MekoError(
        `Meko answered HTTP ${res.status} to ${method}: ${body.slice(0, 200)}`,
        `http_${res.status}`,
      );
    }
    const msg = parseRpcBody(body, res.headers.get('content-type'), id);
    if (msg.error) {
      const e = msg.error as Json;
      throw new MekoError(
        `${method}: ${String(e.message ?? 'JSON-RPC error')}`,
        `rpc_${String(e.code ?? '')}`,
      );
    }
    return { result: msg.result, res };
  }

  /** The MCP handshake: `initialize`, then `notifications/initialized`. Runs once; a failed one is tried again on the next call. */
  initialize(): Promise<Json> {
    this.handshake ??= this.shake().catch((e: unknown) => {
      this.handshake = null;
      throw e;
    });
    return this.handshake;
  }

  private async shake(): Promise<Json> {
    this.sessionId = null;
    this.protocolVersion = null;
    const { result, res } = await this.rpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'contextcourt', version: CLIENT_VERSION },
    });
    const init = (result ?? {}) as Json;
    this.sessionId = res.headers.get('mcp-session-id');
    this.protocolVersion = typeof init.protocolVersion === 'string' ? init.protocolVersion : PROTOCOL_VERSION;
    const note = await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const body = await note.text();
    if (!note.ok) {
      throw new MekoError(
        `Meko answered HTTP ${note.status} to notifications/initialized: ${body.slice(0, 200)}`,
        `http_${note.status}`,
      );
    }
    return init;
  }

  /** Runs one request after the handshake. A session the server dropped is replaced once. */
  private async inSession<T>(request: () => Promise<T>): Promise<T> {
    await this.initialize();
    try {
      return await request();
    } catch (e) {
      // A server that keeps sessions answers 404 to one it dropped. The request never ran, so
      // starting a new session and asking again is safe for any tool.
      if (!(e instanceof MekoError && e.code === 'http_404' && this.sessionId)) throw e;
      this.handshake = null;
      await this.initialize();
      return request();
    }
  }

  call(tool: string, args: Json): Promise<unknown> {
    return this.inSession(async () =>
      unwrapToolResult(tool, (await this.rpc('tools/call', { name: tool, arguments: args })).result),
    );
  }

  /** Every tool the server offers, with its argument schema: `tools/list`, page by page. Writes nothing. */
  listTools(): Promise<McpTool[]> {
    return this.inSession(async () => {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      // A bound on pages, in case a server hands back the same cursor forever.
      for (let page = 0; page < 100; page++) {
        const { result } = await this.rpc('tools/list', cursor ? { cursor } : {});
        const r = (result ?? {}) as Json;
        if (Array.isArray(r.tools))
          for (const t of r.tools as Json[]) {
            if (typeof t?.name === 'string')
              tools.push({
                name: t.name,
                description: typeof t.description === 'string' ? t.description : undefined,
                inputSchema:
                  t.inputSchema && typeof t.inputSchema === 'object' ? (t.inputSchema as Json) : undefined,
              });
          }
        cursor = typeof r.nextCursor === 'string' && r.nextCursor ? r.nextCursor : undefined;
        if (!cursor) break;
      }
      return tools;
    });
  }
}

/** Builds the real client from the environment, or returns null when Meko is not configured. */
export function mekoFromEnv(env: Record<string, string | undefined> = process.env): MekoClient | null {
  const url = env.MEKO_MCP_URL?.trim();
  if (!url) return null;
  return new MekoClient({ url, token: env.MEKO_TOKEN?.trim() || undefined });
}
