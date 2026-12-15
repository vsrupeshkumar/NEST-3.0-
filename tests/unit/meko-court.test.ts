/**
 * ContextCourt on Meko (ContextCon): the transport, the in-memory stand-in and
 * the court's invariants. The court must never clear a labelled contradiction,
 * must recognize a plan another agent was already stopped on, and every
 * decision must replay from its trace to the same receipt.
 */
import { describe, expect, it } from 'vitest';
import { MekoClient, MekoError, mekoFromEnv, parseRpcBody, unwrapToolResult } from '../../src/meko/client';
import { InMemoryMeko, overlapScore } from '../../src/meko/inMemory';
import {
  AGENTS,
  memoryHits,
  replayDecision,
  runMekoCourt,
  sortHits,
  type DecisionOnRecord,
} from '../../src/meko/court';
import { renderAuditReport, totals } from '../../src/meko/report';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');

describe('Meko transport', () => {
  it('reads a JSON body and the last event of an SSE body', () => {
    expect(parseRpcBody('{"jsonrpc":"2.0","id":1,"result":{}}', 'application/json')).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {},
    });
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n';
    expect(parseRpcBody(sse, 'text/event-stream')).toEqual({ jsonrpc: '2.0', id: 2, result: { ok: true } });
    expect(() => parseRpcBody('', 'text/event-stream')).toThrow(MekoError);
  });

  it('returns the tool reply and raises Meko in-band errors', () => {
    const ok = { content: [{ type: 'text', text: '{"results":[{"id":"m1"}]}' }] };
    expect(unwrapToolResult('memory_add', ok)).toEqual({ results: [{ id: 'm1' }] });
    const inBand = { content: [{ type: 'text', text: '{"error":"datapack_access_denied","detail":"no"}' }] };
    expect(() => unwrapToolResult('context_search', inBand)).toThrow(/datapack_access_denied/);
    expect(() => unwrapToolResult('x', { isError: true, content: [{ type: 'text', text: 'bad' }] })).toThrow(
      MekoError,
    );
    expect(unwrapToolResult('x', { structuredContent: { result: { a: 1 } } })).toEqual({ a: 1 });
  });

  it('initializes once, sends the bearer token and calls tools over JSON-RPC', async () => {
    const seen: Array<{ method: string; auth: string | null; accept: string | null }> = [];
    const fetchImpl = (async (_url: string, init: { body?: unknown; headers?: Record<string, string> }) => {
      const body = JSON.parse(String(init.body)) as { id: number; method: string; params: { name?: string } };
      const h = new Headers(init.headers);
      seen.push({ method: body.method, auth: h.get('authorization'), accept: h.get('accept') });
      const result =
        body.method === 'initialize'
          ? { protocolVersion: '2025-06-18', serverInfo: { name: 'Meko' } }
          : { content: [{ type: 'text', text: JSON.stringify({ tool: body.params.name }) }] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const client = new MekoClient({ url: 'https://mcp.example/mcp', token: 'tok', fetchImpl });
    expect(await client.call('context_search', { query: 'q' })).toEqual({ tool: 'context_search' });
    expect(await client.call('memory_add', { text: 't' })).toEqual({ tool: 'memory_add' });
    expect(seen.map((s) => s.method)).toEqual(['initialize', 'tools/call', 'tools/call']);
    expect(seen.every((s) => s.auth === 'Bearer tok' && s.accept?.includes('text/event-stream'))).toBe(true);
  });

  it('surfaces HTTP and JSON-RPC errors', async () => {
    const http = new MekoClient({
      url: 'u',
      fetchImpl: (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch,
    });
    await expect(http.call('context_search', {})).rejects.toMatchObject({ code: 'http_401' });
    const rpc = new MekoClient({
      url: 'u',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'no' } }), {
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch,
    });
    await expect(rpc.initialize()).rejects.toMatchObject({ code: 'rpc_-32601' });
  });

  it('is configured only by MEKO_MCP_URL', () => {
    expect(mekoFromEnv({})).toBeNull();
    expect(mekoFromEnv({ MEKO_MCP_URL: ' https://mcp.mekodata.ai/mcp ', MEKO_TOKEN: 'k' })?.endpoint).toBe(
      'https://mcp.mekodata.ai/mcp',
    );
  });
});

describe('in-memory Meko', () => {
  it('scores keyword overlap and drops unrelated memories', async () => {
    expect(overlapScore('merchant payout approval', 'merchant payout must be approved')).toBeGreaterThan(0.3);
    expect(overlapScore('merchant payout', 'search service owner')).toBe(0);
    const meko = new InMemoryMeko();
    const pack = (await meko.call('datapack_create', { name: 'pack' })) as { datapack_id: string };
    await meko.call('memory_add', {
      text: 'merchant payout must be approved',
      datapack_id: pack.datapack_id,
    });
    await meko.call('memory_add', { text: 'search service owner', datapack_id: pack.datapack_id });
    const hits = memoryHits(
      await meko.call('context_search', { query: 'merchant payout', datapack_id: pack.datapack_id }),
    );
    expect(hits.map((h) => h.text)).toEqual(['merchant payout must be approved']);
    await expect(meko.call('memory_add', { text: '' })).rejects.toMatchObject({ code: 'messages_missing' });
    await expect(meko.call('memory_promote', { memory_ids: [] })).rejects.toMatchObject({
      code: 'memory_ids_required',
    });
    await expect(meko.call('nope', {})).rejects.toThrow(/unknown tool/);
  });

  it('keeps a conversation to the agent that made it', async () => {
    const meko = new InMemoryMeko();
    const conv = (await meko.call('conversation_create', { agent_id: 'a', session_id: 's' })) as {
      id: string;
    };
    const again = (await meko.call('conversation_create', { agent_id: 'a', session_id: 's' })) as {
      id: string;
    };
    expect(again.id).toBe(conv.id);
    await expect(
      meko.call('conversation_add_message', { agent_id: 'b', conversation_id: conv.id }),
    ).rejects.toMatchObject({
      code: 'agent_id_mismatch',
    });
  });
});

describe('ContextCourt on Meko', () => {
  it('sorts Meko hits into decisions on record and earlier rulings', () => {
    const byId = new Map<string, DecisionOnRecord>([
      ['DEC-1', { id: 'DEC-1', text: 'x', source: 'confluence' }],
    ]);
    const { retrieved, rulings } = sortHits(
      [
        { id: 'm1', text: '[decision DEC-1] x', score: 0.9 },
        { id: 'm2', text: '[decision DEC-1] x', score: 0.8 },
        { id: 'm3', text: '[decision DEC-9] unknown', score: 0.7 },
        { id: 'm4', text: '[ruling pc_abc123 STOP] The plan says...', score: 0.6 },
        { id: 'm5', text: 'free text', score: 0.5 },
      ],
      byId,
    );
    expect(retrieved).toEqual([{ memoryId: 'm1', decisionId: 'DEC-1', score: 0.9 }]);
    expect(rulings).toEqual([
      { memoryId: 'm4', receipt: 'pc_abc123', verdict: 'STOP', text: 'The plan says...' },
    ]);
  });

  it('checks every plan, never clears a contradiction, and remembers across agents', async () => {
    const meko = new InMemoryMeko();
    let t = 0;
    const run = await runMekoCourt({
      meko,
      datapackName: 'northwind',
      decisions: NORTHWIND_RECORD,
      plans: NORTHWIND_PLANS,
      now: NOW,
      clock: () => (t += 5),
    });
    const s = totals(run);
    expect(s.decisions).toBe(NORTHWIND_PLANS.length);
    expect(s.decisions).toBeGreaterThanOrEqual(10);
    expect(s.contradictionsCleared).toBe(0);
    // Reading Meko's slice never changes the verdict the whole record gives.
    expect(s.agreeWithBaseline).toBe(s.decisions);
    expect(s.tokensSent).toBeLessThan(s.tokensStuffed / 3);
    // Both repeats from a second agent are recognized from the first agent's ruling.
    const repeats = run.decisions.filter((d) => d.repeatOf);
    expect(repeats.map((d) => d.planId)).toEqual(['plan_13', 'plan_14']);
    for (const r of repeats) {
      const first = run.decisions.find((d) => d.receipt === r.repeatOf && !d.repeatOf)!;
      expect(first.author).not.toBe(r.author);
      expect(r.rulingMemoryId).toBeNull();
    }
    // A plan the record does not speak to is UNCHECKED, not CLEAR.
    expect(run.decisions.find((d) => d.planId === 'plan_12')!.verdict).toBe('UNCHECKED');
    // Every STOP that is not a repeat becomes collective memory.
    for (const d of run.decisions.filter((x) => x.verdict === 'STOP' && !x.repeatOf))
      expect(d.promoted).toBe(true);
    expect(s.agents).toEqual(
      expect.arrayContaining([AGENTS.clerk, AGENTS.judge, AGENTS.auditor, 'claude-code', 'cursor', 'codex']),
    );

    const used = new Set(meko.calls.map((c) => c.tool));
    for (const tool of [
      'datapack_create',
      'conversation_create',
      'conversation_add_message',
      'memory_add',
      'memory_promote',
      'context_search',
      'artifact_put',
    ])
      expect(used).toContain(tool);
    const snap = meko.snapshot();
    expect(snap.memories).toBe(NORTHWIND_RECORD.length + s.rulingsRemembered);
    // One receipt file per decision: a repeat's file names its own plan and agent.
    expect(snap.artifacts).toBe(s.decisions);
    // Every judge turn carries its reasoning and the evidence ids it used.
    const judgeTurns = meko.calls.filter(
      (c) => c.tool === 'conversation_add_message' && c.args.agent_id === AGENTS.judge,
    );
    expect(judgeTurns).toHaveLength(s.decisions);
    for (const turn of judgeTurns) {
      expect(String(turn.args.reasoning)).toContain('context_search');
      expect(JSON.parse(String(turn.args.metadata))).toMatchObject({
        kind: 'plan_check',
        receipt: expect.stringMatching(/^pc_/),
      });
    }
  });

  it('replays each decision from its trace to the same receipt, and notices a changed record', async () => {
    const run = await runMekoCourt({
      meko: new InMemoryMeko(),
      datapackName: 'northwind',
      decisions: NORTHWIND_RECORD,
      plans: NORTHWIND_PLANS,
      now: NOW,
    });
    for (const d of run.decisions) {
      const r = await replayDecision(
        { ...d, decisionIds: d.retrieved.map((x) => x.decisionId) },
        NORTHWIND_RECORD,
        NOW,
      );
      expect(r.matches).toBe(true);
      expect(r.verdict).toBe(d.verdict);
    }
    const stop = run.decisions.find((d) => d.verdict === 'STOP')!;
    const changed = NORTHWIND_RECORD.map((x) =>
      x.id === stop.conflicts[0]!.decisionEvidenceId ? { ...x, text: `${x.text} Revised.` } : x,
    );
    const replay = await replayDecision(
      { ...stop, decisionIds: stop.retrieved.map((x) => x.decisionId) },
      changed,
      NOW,
    );
    expect(replay.matches).toBe(false);
  });

  it('writes an audit report from the trace alone, the same every time', async () => {
    const once = async () => {
      let t = 0;
      const run = await runMekoCourt({
        meko: new InMemoryMeko(),
        datapackName: 'northwind',
        decisions: NORTHWIND_RECORD,
        plans: NORTHWIND_PLANS,
        now: NOW,
        clock: () => (t += 5),
      });
      // Meko ids are random; everything else in the report is determined by the inputs.
      return renderAuditReport(run).replace(/`[0-9a-f-]{32,36}`/g, '`id`');
    };
    const a = await once();
    expect(a).toBe(await once());
    expect(a).toContain('Run against the in-memory stand-in, not Meko');
    expect(a).toContain('## Explain this decision');
    expect(a).toContain('Labelled contradictions let through as CLEAR | 0 |');
  });
});
