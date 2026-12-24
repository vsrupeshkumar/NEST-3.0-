/**
 * A stand-in for a Meko server, as its own process: the in-memory Meko behind
 * the same MCP endpoint Meko has, so that separate processes can share it
 * through the real client. It is not Meko. It keeps nothing once it stops, its
 * search is keyword overlap, and everything recorded against it says so.
 */
import { createServer, type Server } from 'node:http';
import { MekoError, type Json, type MekoTools } from './client';
import type { InMemoryMeko } from './inMemory';

export const STAND_IN_NAME = 'contextcourt-stand-in';

export interface StandInOptions {
  /** Runs this tool once and then hangs up without answering: the write happened, and the caller cannot know. */
  loseReplyTo?: { tool: string; after: number };
}

export function standInServer(meko: InMemoryMeko & MekoTools, o: StandInOptions = {}): Server {
  let seen = 0;
  return createServer((req, res) => {
    const send = (status: number, body?: Json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body ? JSON.stringify(body) : '');
    };
    if (req.method !== 'POST') return send(405);
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      void (async () => {
        let m: Json;
        try {
          m = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Json;
        } catch {
          return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } });
        }
        const params = (m.params ?? {}) as Json;
        const ok = (result: unknown) => send(200, { jsonrpc: '2.0', id: m.id, result });
        if (m.method === 'initialize')
          return ok({
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: STAND_IN_NAME, version: '1' },
          });
        if (m.method === 'notifications/initialized') return send(202);
        if (m.method === 'tools/list') return ok({ tools: await meko.listTools() });
        if (m.method !== 'tools/call')
          return send(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Unknown method' } });
        const tool = String(params.name);
        let reply: unknown;
        try {
          reply = await meko.call(tool, (params.arguments ?? {}) as Json);
        } catch (e) {
          // Meko answers its own errors in band.
          reply = {
            error: e instanceof MekoError ? e.code : 'internal',
            detail: e instanceof Error ? e.message : String(e),
          };
        }
        if (o.loseReplyTo?.tool === tool && ++seen === o.loseReplyTo.after) return req.socket.destroy();
        return ok({ content: [{ type: 'text', text: JSON.stringify(reply) }] });
      })();
    });
  });
}
