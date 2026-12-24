/**
 * The gate: a coding agent's plan is checked before it writes code. Tested at
 * its real edges: the hook's JSON in and out, and the MCP server's messages.
 */
import { describe, expect, it } from 'vitest';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { openDatapack } from '../../src/meko/desk';
import { putOnRecord } from '../../src/meko/clerk';
import { MekoError, type Json } from '../../src/meko/client';
import { checkOnePlan, hookReply } from '../../src/meko/gate';
import { answerMcp } from '../../src/meko/mcpServer';
import { NORTHWIND_RECORD } from '../../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');
const setup = async () => {
  const meko = new InMemoryMeko({ extract: false });
  const { id } = await openDatapack(meko, 'northwind');
  await putOnRecord(meko, id, NORTHWIND_RECORD, NOW);
  return { meko, datapack: 'northwind', now: NOW };
};
const BAD = 'This merchant payout does not require additional approval.';
const event = (plan: string) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'ExitPlanMode',
  tool_input: { plan },
});
const out = (r: Json | null) => r?.hookSpecificOutput as Json;

describe('checking one plan', () => {
  it('stops a plan that breaks a decision, reading the record from Meko', async () => {
    const r = await checkOnePlan(await setup(), { text: BAD, author: 'claude-code' });
    expect(r.verdict).toBe('STOP');
    expect(r.message).toContain('DEC-101');
    expect(r.message).toContain(r.receipt);
  });

  it('shows the decisions that may matter when it could not check the plan', async () => {
    const r = await checkOnePlan(await setup(), {
      text: 'Rework the merchant payout flow so the controller is skipped.',
      author: 'cursor',
    });
    expect(r.verdict).toBe('UNCHECKED');
    expect(r.message).toMatch(/not a pass/i);
    expect(r.message).toContain(NORTHWIND_RECORD.find((d) => d.id === 'DEC-101')!.text);
  });

  it('still stops a plan whose conflict Meko did not return', async () => {
    const s = await setup();
    const blind = {
      endpoint: 'x',
      call: async (tool: string, args: Json) =>
        tool === 'context_search' ? { results: { memory: [], knowledge_base: [] } } : s.meko.call(tool, args),
    };
    const r = await checkOnePlan({ ...s, meko: blind }, { text: BAD, author: 'claude-code' });
    expect(r.verdict).toBe('STOP');
  });

  it('refuses to answer when there is no record, and makes no datapack', async () => {
    const meko = new InMemoryMeko();
    await expect(
      checkOnePlan({ meko, datapack: 'nothing-here', now: NOW }, { text: BAD, author: 'x' }),
    ).rejects.toThrow(/no record/i);
    expect(meko.calls.map((c) => c.tool)).not.toContain('datapack_create');
  });
});

describe('the Claude Code hook', () => {
  it('denies a plan on STOP, and never approves one by itself', async () => {
    const s = await setup();
    const stop = out(await hookReply(s, event(BAD)));
    expect(stop).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(String(stop.permissionDecisionReason)).toContain('DEC-101');
    const unknown = out(await hookReply(s, event('Rename a variable.')));
    expect(unknown.permissionDecision).toBeUndefined();
    expect(String(unknown.additionalContext)).toMatch(/not a pass/i);
  });

  it('says the plan was not checked when Meko is down, and stays out of other tools', async () => {
    const s = await setup();
    const down = {
      endpoint: 'x',
      call: async () => {
        throw new MekoError('refused', 'network');
      },
    };
    const r = await hookReply({ ...s, meko: down }, event(BAD));
    expect(String(r!.systemMessage)).toMatch(/not checked/i);
    expect(out(r)?.permissionDecision).toBeUndefined();
    expect(await hookReply(s, { ...event(BAD), tool_name: 'Bash' })).toBeNull();
  });
});

describe('the MCP server', () => {
  const ask = async (method: string, params?: Json) =>
    answerMcp(await setup(), { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) });
  it('shakes hands, lists its tools and checks a plan', async () => {
    expect(await ask('initialize', { protocolVersion: '2025-06-18' })).toMatchObject({
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
    });
    const list = (await ask('tools/list')) as { result: { tools: Json[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      'contextcourt-check-plan',
      'contextcourt-check-pull-request',
      'contextcourt-preview-change',
      'contextcourt-why',
      'contextcourt-audit',
    ]);
    const r = (await ask('tools/call', { name: 'contextcourt-check-plan', arguments: { plan: BAD } })) as {
      result: { content: Json[]; structuredContent: Json };
    };
    expect(r.result.structuredContent.verdict).toBe('STOP');
    expect(String(r.result.content[0]!.text)).toContain('DEC-101');
  });

  it('answers a bad call with an error, and a notification with nothing', async () => {
    expect(await ask('tools/call', { name: 'contextcourt-check-plan', arguments: {} })).toMatchObject({
      result: { isError: true },
    });
    expect(await ask('nope')).toMatchObject({ error: { code: -32601 } });
    expect(
      await answerMcp(await setup(), { jsonrpc: '2.0', method: 'notifications/initialized' }),
    ).toBeNull();
  });
});
