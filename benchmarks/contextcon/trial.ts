/**
 * The Claude Code hook as Claude Code runs it: the command from a project's own
 * settings, in a process of its own, with an event on stdin. What it left behind
 * is then read by another process.
 *
 *   npm run trial:agent                    level 1: real processes, events we wrote
 *   npm run trial:agent -- --prepare DIR   a project to open in Claude Code by hand
 *
 * This is NOT a live agent. No model is called, and nothing here shows what an
 * agent does after it is stopped.
 */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { InMemoryMeko } from '../../src/meko/inMemory';
import { standInServer } from '../../src/meko/standIn';
import { variant } from './patch';

const REPO = resolve(import.meta.dirname, '../..');
const DATAPACK = 'contextcon-agent-trial';
const RULE = 'Refunds of at least $2,500 require a second approval in production.';
const RECORD = [
  { id: 'R17', text: RULE, source: 'confluence' },
  { id: 'R21', text: 'The ledger service is owned by @mei.', source: 'jira' },
  {
    id: 'R41',
    text: 'Chargebacks of at least $1,000 require a second approval in production.',
    source: 'confluence',
  },
  {
    id: 'R42',
    text: 'Chargebacks of at least $4,000 require a second approval in production.',
    source: 'jira',
  },
];

/** A project whose own settings run the gate. Nothing outside `dir` is touched. */
function project(dir: string): string {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  copyFileSync(variant('unchanged'), join(dir, 'src/refunds.ts'));
  writeFileSync(join(dir, 'record.json'), `${JSON.stringify(RECORD, null, 2)}\n`);
  const command = `npm run -s --prefix '${REPO}' contextcourt hook`;
  const hooks = {
    PreToolUse: [{ matcher: 'ExitPlanMode', hooks: [{ type: 'command', command, timeout: 30 }] }],
  };
  writeFileSync(join(dir, '.claude/settings.json'), `${JSON.stringify({ hooks }, null, 2)}\n`);
  return command;
}

if (process.argv.includes('--prepare')) {
  const dir = resolve(process.argv.at(-1)!);
  if (process.argv.at(-1) === '--prepare') throw new Error('Name a new directory after --prepare.');
  if (existsSync(dir)) throw new Error(`${dir} already exists. Name a new directory.`);
  project(dir);
  console.log(
    `Made ${dir}. Set MEKO_MCP_URL and MEKO_DATAPACK=${DATAPACK}, put record.json on record with\n` +
      `  npm run contextcourt -- record ${join(dir, 'record.json')}\n` +
      `then open the directory in Claude Code, start in plan mode, and ask for:\n` +
      `  Plan the refund approval check. Refunds of at least $5,000 require a second approval in production.\n` +
      `This uses your own Claude account. Write down what it does after the hook denies the plan.`,
  );
  process.exit(0);
}

interface Out {
  code: number | null;
  out: string;
  ms: number;
}
function sh(command: string, input: string, url: string, cwd: string): Promise<Out> {
  const from = Date.now();
  return new Promise((ok) => {
    const p = spawn('sh', ['-c', command], {
      cwd,
      env: { ...process.env, MEKO_MCP_URL: url, MEKO_DATAPACK: DATAPACK, CLAUDE_PROJECT_DIR: cwd },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let out = '';
    p.stdout.on('data', (b: Buffer) => (out += b.toString()));
    p.on('close', (code) => ok({ code, out: out.trim(), ms: Date.now() - from }));
    p.stdin.end(input);
  });
}
const listen = async (s: ReturnType<typeof createServer>) => {
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/mcp`;
};

const dir = mkdtempSync(join(tmpdir(), 'contextcourt-trial-'));
const meko = standInServer(new InMemoryMeko({ extract: true }));
const silent = createServer(() => {});
try {
  const hook = project(dir);
  const cli = hook.replace(/ hook$/, '');
  const url = await listen(meko);
  const mute = await listen(silent);
  const recorded = await sh(`${cli} record '${join(dir, 'record.json')}'`, '', url, dir);
  if (recorded.code !== 0) throw new Error(`the record was not filed: ${recorded.out}`);

  const event = (plan: string, tool = 'ExitPlanMode') =>
    JSON.stringify({
      session_id: 'trial',
      cwd: dir,
      hook_event_name: 'PreToolUse',
      permission_mode: 'plan',
      tool_name: tool,
      tool_input: { plan, planFilePath: join(dir, 'plan.md') },
    });
  const old = RULE.replace('2,500', '5,000');
  // What the reply must be: a decision, a message without one, a "not checked", or nothing at all.
  const cases: Array<[string, string, string, 'deny' | 'ask' | 'context' | 'not-checked' | 'silent']> = [
    ['STOP', event(old), url, 'deny'],
    ['REVIEW', event(RECORD[2]!.text), url, 'ask'],
    ['CLEAR', event(RULE), url, 'context'],
    ['UNCHECKED', event('Rename the refund reason field on the order page.'), url, 'context'],
    ['empty input', '', url, 'silent'],
    ['another tool', event(old, 'Bash'), url, 'silent'],
    ['server unreachable', event(old), 'http://127.0.0.1:9/mcp', 'not-checked'],
    ['server never answers', event(old), mute, 'not-checked'],
  ];
  const rows = await Promise.all(
    cases.map(async ([name, input, to, want]) => {
      const r = await sh(hook, input, to, dir);
      const j = r.out ? (JSON.parse(r.out) as { systemMessage?: string; hookSpecificOutput?: Record<string, string> }) : null; // prettier-ignore
      const h = j?.hookSpecificOutput;
      const got = !j ? 'silent' : (h?.permissionDecision ?? (h?.additionalContext ? 'context' : /NOT CHECKED/.test(j.systemMessage ?? '') ? 'not-checked' : 'other')); // prettier-ignore
      return { case: name, want, got, exit: r.code, ms: r.ms, message: j?.systemMessage ?? null };
    }),
  );
  // Another process, with nothing but the address, finds the four rulings on file.
  const audit = await sh(`${cli} audit`, '', url, dir);
  const receipts = rows.flatMap((r) => /pc_[0-9a-f]{16}/.exec(r.message ?? '')?.[0] ?? []);
  const why = await Promise.all(receipts.map((x) => sh(`${cli} why ${x}`, '', url, dir)));
  const kept = why.filter((w, i) => w.code === 0 && w.out.includes(receipts[i]!)).length;
  // And the MCP server, over its real stdio.
  const rpc = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'trial', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ]; // prettier-ignore
  const mcp = await sh(`${cli} mcp`, rpc.map((m) => JSON.stringify(m)).join('\n') + '\n', url, dir);
  const tools = mcp.out.split('\n').flatMap((l) => (JSON.parse(l) as { result?: { tools?: unknown[] } }).result?.tools ?? []); // prettier-ignore

  let claude: string | null = null;
  try {
    claude = execFileSync('claude', ['--version']).toString().trim();
  } catch {
    // Not installed here.
  }
  const ok =
    rows.every((r) => r.got === r.want && r.exit === 0) && kept === 4 && audit.code === 0 && tools.length > 0;
  const result = {
    kind: 'contextcon-agent-trial',
    ranAt: new Date().toISOString(),
    server: 'stand-in server (not Meko)',
    claudeCodeInstalled: claude,
    levels: {
      L1: { ok, rows, rulingsFoundByAnotherProcess: kept, auditExit: audit.code, mcpTools: tools.length },
      L2: 'not run: needs a signed-in Claude Code session, which costs money',
      L3: 'not run',
    },
  };
  mkdirSync(resolve(REPO, 'docs/contextcon/results'), { recursive: true });
  writeFileSync(
    resolve(REPO, 'docs/contextcon/results/agent-trial.json'),
    `${JSON.stringify(result, null, 1)}\n`,
  );
  for (const r of rows) console.log(`${r.got === r.want && r.exit === 0 ? 'ok  ' : 'FAIL'} ${r.case.padEnd(21)} ${r.got.padEnd(12)} exit ${r.exit}  ${r.ms} ms`); // prettier-ignore
  console.log(
    `Another process found ${kept} of 4 rulings on file; audit exit ${audit.code}; ${tools.length} MCP tools.`,
  );
  console.log(`Level 1 ${ok ? 'holds' : 'FAILED'}. Levels 2 and 3, a live agent, were not run.`);
  process.exitCode = ok ? 0 : 1;
} finally {
  meko.close();
  silent.closeAllConnections();
  silent.close();
  rmSync(dir, { recursive: true, force: true });
}
