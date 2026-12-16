/**
 * The check before a live Meko run (`npm run meko:check`). It must find every
 * call the court makes that Meko would refuse, and it must write nothing: no
 * datapack, no conversation, no memory, nothing metered on the Free plan.
 */
import { describe, expect, it } from 'vitest';
import { MekoClient, MekoError, type Json, type McpTool, type MekoTools } from '../../src/meko/client';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { findDatapack, openDatapack, runMekoCourt } from '../../src/meko/court';
import {
  checkLiveMeko,
  checkTools,
  describeCheck,
  jsonType,
  schemaTypes,
  usageOf,
  type ToolUsage,
} from '../../src/meko/preflight';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');

/** Every call a first court run makes, read from a run on the stand-in, as the check reads them. */
async function courtUsage(): Promise<Map<string, ToolUsage>> {
  const standIn = new InMemoryMeko();
  await runMekoCourt({
    meko: standIn,
    datapackName: 'northwind',
    decisions: NORTHWIND_RECORD,
    plans: NORTHWIND_PLANS,
    now: NOW,
  });
  return usageOf(standIn.calls);
}

/** Meko over HTTP, answered by a stand-in: what the check sees of a live server. */
function liveStandIn(meko: InMemoryMeko, editTools: (tools: McpTool[]) => McpTool[] = (t) => t) {
  const methods: string[] = [];
  const fetchImpl = (async (_url: string, init: { body?: unknown }) => {
    const body = JSON.parse(String(init.body)) as { id?: number; method: string; params?: Json };
    methods.push(body.method);
    const reply = (result: unknown) =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        headers: { 'content-type': 'application/json' },
      });
    if (body.method === 'initialize')
      return reply({ protocolVersion: '2025-06-18', serverInfo: { name: 'Meko', version: '1.2.3' } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return reply({ tools: editTools(await meko.listTools()) });
    const { name, arguments: args } = body.params as { name: string; arguments: Json };
    try {
      return reply({ content: [{ type: 'text', text: JSON.stringify(await meko.call(name, args)) }] });
    } catch (e) {
      const error = e instanceof MekoError ? e.code : 'error';
      return reply({ content: [{ type: 'text', text: JSON.stringify({ error, detail: String(e) }) }] });
    }
  }) as unknown as typeof fetch;
  return { methods, client: new MekoClient({ url: 'https://mcp.example/mcp', fetchImpl }) };
}

const usage = (calls: { tool: string; args: Json }[]) => usageOf(calls);
const tool = (name: string, properties?: Json, required?: string[]): McpTool => ({
  name,
  inputSchema: properties === undefined ? { type: 'object' } : { type: 'object', properties, required },
});

describe('the check before a live Meko run', () => {
  it('names JSON types as JSON Schema does', () => {
    expect([null, [], 3, 3.5, 'x', true, {}].map(jsonType)).toEqual([
      'null',
      'array',
      'integer',
      'number',
      'string',
      'boolean',
      'object',
    ]);
  });

  it('records what each tool was sent, and which arguments every call carried', () => {
    const u = usage([
      { tool: 'context_search', args: { query: 'a', conversation_id: 'c', limit: 5 } },
      { tool: 'context_search', args: { query: 'b', conversation_id: 'c', limit: undefined } },
      { tool: 'memory_add', args: { text: 't', metadata: '{}' } },
    ]);
    const search = u.get('context_search')!;
    expect(search.calls).toBe(2);
    // An undefined value is never sent, so it does not count as sent.
    expect([...search.args.keys()]).toEqual(['query', 'conversation_id', 'limit']);
    expect([...search.args.get('limit')!]).toEqual(['integer']);
    expect([...search.always].sort()).toEqual(['conversation_id', 'query']);
    expect(u.get('memory_add')!.calls).toBe(1);
  });

  it("reads a property's types from type, a list of types, anyOf and oneOf", () => {
    const types = (s: unknown) => {
      const t = schemaTypes(s);
      return t && [...t].sort();
    };
    expect(types({ type: 'string' })).toEqual(['string']);
    expect(types({ type: ['string', 'null'] })).toEqual(['null', 'string']);
    expect(types({ anyOf: [{ type: 'array' }, { type: 'null' }] })).toEqual(['array', 'null']);
    expect(types({ oneOf: [{ type: 'integer' }, { type: 'string' }] })).toEqual(['integer', 'string']);
    // No type, or one alternative that takes anything, takes anything.
    expect(types({})).toBeNull();
    expect(types({ description: 'any' })).toBeNull();
    expect(types({ anyOf: [{ type: 'string' }, {}] })).toBeNull();
    expect(types(true)).toBeNull();
  });

  it('flags a missing tool, an argument Meko does not take, a required one left out, and a wrong type', () => {
    const u = usage([
      { tool: 'memory_add', args: { text: 't', conversation_id: 'c', seed: 's', toString: 'x' } },
      { tool: 'memory_add', args: { text: 't' } },
      { tool: 'memory_promote', args: { conversation_id: 'c', memory_ids: 'm1' } },
      { tool: 'context_search', args: { query: 'q', conversation_id: 'c', limit: 5 } },
      { tool: 'artifact_get', args: { content_hash: 'h' } },
    ]);
    const checks = checkTools(u, [
      tool('memory_add', { text: { type: 'string' }, conversation_id: { type: 'string' } }, [
        'conversation_id',
      ]),
      tool('memory_promote', {
        conversation_id: { type: 'string' },
        memory_ids: { type: 'array', items: { type: 'string' } },
      }),
      // A whole number is a number too.
      tool('context_search', { query: { type: 'string' }, conversation_id: {}, limit: { type: 'number' } }),
    ]);
    expect(checks.map((c) => c.tool)).toEqual([
      'artifact_get',
      'context_search',
      'memory_add',
      'memory_promote',
    ]);
    const [artifact, search, add, promote] = checks;
    expect(artifact).toMatchObject({ ok: false, missing: true });
    expect(search).toMatchObject({ ok: true, unknown: [], required: [], types: [] });
    // A name every object inherits is still an argument the tool does not take.
    expect(add).toMatchObject({ ok: false, unknown: ['seed', 'toString'], required: ['conversation_id'] });
    expect(promote).toMatchObject({
      ok: false,
      unknown: [],
      types: [{ arg: 'memory_ids', sent: ['string'], takes: ['array'] }],
    });
    expect(describeCheck(artifact!)).toBe('artifact_get: Meko does not offer this tool');
    expect(describeCheck(search!)).toBe('context_search');
    expect(describeCheck(add!)).toBe(
      'memory_add: does not take seed, toString; requires conversation_id, which the court leaves out',
    );
    expect(describeCheck(promote!)).toBe('memory_promote: memory_ids is sent as string; Meko takes array');
  });

  it('says so when a schema lists no arguments, and still checks the required ones', () => {
    const u = usage([{ tool: 'datapack_list', args: { query: 'q' } }]);
    const [listed] = checkTools(u, [tool('datapack_list')]);
    expect(listed).toMatchObject({ ok: true, unlisted: true });
    expect(describeCheck(listed!)).toBe(
      'datapack_list (Meko lists no arguments for it, so they could not be compared)',
    );
    const [strict] = checkTools(u, [
      { name: 'datapack_list', inputSchema: { required: ['conversation_id'] } },
    ]);
    expect(strict).toMatchObject({ ok: false, unlisted: true, required: ['conversation_id'] });
  });

  it("passes everything the court sends against the stand-in's own tool list", async () => {
    const u = await courtUsage();
    const checks = checkTools(u, await new InMemoryMeko().listTools());
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks.some((c) => c.unlisted)).toBe(false);
    // What a first run costs on Meko's Free plan, as the check and the submission guide say.
    expect(u.get('conversation_add_message')!.calls).toBe(1 + 3 * NORTHWIND_PLANS.length);
    expect(u.get('conversation_add_message')!.calls).toBe(43);
    expect(u.get('context_search')!.calls).toBe(NORTHWIND_PLANS.length);
  });

  it('looks the datapack up without making one, and prefers the one this account owns', async () => {
    const meko = new InMemoryMeko();
    expect(await findDatapack(meko, 'northwind')).toBeNull();
    expect(meko.calls.map((c) => c.tool)).toEqual(['datapack_list']);
    const { id } = await openDatapack(meko, 'northwind');
    expect(await findDatapack(meko, 'northwind')).toBe(id);
    expect(await findDatapack(meko, 'north')).toBeNull();
    const shared: MekoTools = {
      endpoint: 'test',
      call: async () => [
        { datapack_id: 'theirs', datapack_name: 'northwind', grant: 'reader' },
        { datapack_id: 'mine', datapack_name: 'northwind', grant: 'owner' },
      ],
    };
    expect(await findDatapack(shared, 'northwind')).toBe('mine');
  });

  it('checks a live Meko over HTTP, and writes nothing to it', async () => {
    const u = await courtUsage();
    const meko = new InMemoryMeko();
    const live = liveStandIn(meko);
    const before = await checkLiveMeko(live.client, u, 'northwind');
    expect(before).toMatchObject({
      server: 'Meko 1.2.3',
      protocolVersion: '2025-06-18',
      offered: (await meko.listTools()).length,
      ok: true,
      datapack: null,
    });
    expect(before.checks.map((c) => c.tool)).toEqual([...u.keys()].sort());
    expect(live.methods).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    // The only tool it calls is the one that lists.
    expect(meko.calls.map((c) => c.tool)).toEqual(['datapack_list']);
    const { id } = await openDatapack(meko, 'northwind');
    expect((await checkLiveMeko(live.client, u, 'northwind')).datapack).toBe(id);
  });

  it('fails a live Meko that would refuse a call the court makes', async () => {
    const u = await courtUsage();
    const live = liveStandIn(new InMemoryMeko(), (tools) =>
      tools
        .filter((t) => t.name !== 'memory_promote')
        .map((t) => {
          if (t.name !== 'conversation_add_message') return t;
          const props = { ...(t.inputSchema!.properties as Json) };
          delete props.seed;
          return {
            ...t,
            inputSchema: { ...t.inputSchema, properties: { ...props, plan: { type: 'string' } } },
          };
        }),
    );
    const report = await checkLiveMeko(live.client, u, 'northwind');
    expect(report.ok).toBe(false);
    expect(report.checks.filter((c) => !c.ok).map(describeCheck)).toEqual([
      'conversation_add_message: does not take seed; plan is sent as array; Meko takes string',
      'memory_promote: Meko does not offer this tool',
    ]);
  });
});
