/**
 * Checks a live Meko before the first real run. It writes nothing.
 *
 *   MEKO_MCP_URL=https://mcp.mekodata.ai/mcp MEKO_TOKEN=... npm run meko:check
 *   MEKO_MCP_URL=http://127.0.0.1:7777/mcp MEKO_TOKEN=$(meko token) npm run meko:check
 *
 * It runs the court, a retrial and an audit on the in-memory stand-in to see every call,
 * then asks Meko for its tools (`tools/list`) and compares: a tool Meko does not
 * offer, an argument a tool does not take (Meko Cloud refuses those), a required
 * argument the court leaves out, or a value of a type the tool does not take. It
 * also looks the datapack up by name (`datapack_list`), so you know whether the
 * first run will make one. Neither call writes anything, and neither is metered on
 * Meko's Free plan.
 *
 * Exits non-zero if Meko cannot be reached, refuses the key, or does not take a call
 * the court makes.
 */
import { MekoError, mekoFromEnv } from '../src/meko/client';
import { InMemoryMeko } from '../src/meko/inMemory';
import { runMekoCourt } from '../src/meko/court';
import { auditDocket } from '../src/meko/docket';
import { changeRecord } from '../src/meko/retrial';
import { checkLiveMeko, describeCheck, usageOf } from '../src/meko/preflight';
import { NORTHWIND_PLANS, NORTHWIND_RECORD } from '../benchmarks/meko-set';

const NOW = new Date('2026-10-28T00:00:00Z');

async function main() {
  const meko = mekoFromEnv();
  if (!meko) {
    console.error('Set MEKO_MCP_URL and MEKO_TOKEN to check a live Meko. See docs/CONTEXTCON_SUBMISSION.md.');
    process.exitCode = 1;
    return;
  }
  const datapackName = process.env.MEKO_DATAPACK?.trim() || 'contextcourt-decisions';
  console.log(`Checking Meko at ${meko.endpoint}. Nothing is written.`);

  // Every call the court makes: a first run, a changed decision with its retrials, and an audit.
  const standIn = new InMemoryMeko();
  const { datapackId } = await runMekoCourt({
    meko: standIn,
    datapackName,
    decisions: NORTHWIND_RECORD,
    plans: NORTHWIND_PLANS,
    now: NOW,
  });
  const firstRun = usageOf(standIn.calls);
  await changeRecord(standIn, datapackId, { kind: 'withdraw', id: 'DEC-101' }, { now: NOW, record: true });
  // An ended decision's memory is reworded in place, so this covers memory_update too.
  await auditDocket(standIn, datapackId);
  const usage = usageOf(standIn.calls);
  const count = (tool: string) => firstRun.get(tool)?.calls ?? 0;

  const live = await checkLiveMeko(meko, usage, datapackName);
  console.log(
    `Connected${live.server ? ` to ${live.server}` : ''}, MCP ${live.protocolVersion ?? 'version not given'}.`,
  );
  console.log(`Meko offers ${live.offered} tools. The court uses ${live.checks.length}:`);
  for (const c of live.checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${describeCheck(c)}`);
  console.log(
    live.datapack
      ? `Datapack ${datapackName} exists (${live.datapack}); npm run meko uses it and adds nothing twice.`
      : `Datapack ${datapackName} is not made yet. The first npm run meko makes it, and Meko counts every datapack an account ever makes.`,
  );
  console.log(
    `A first run makes ${count('conversation_add_message')} conversation turns, ${count('context_search')} context searches and ${count('memory_add')} memory adds.`,
  );

  if (!live.ok) {
    const failed = live.checks.filter((c) => !c.ok).length;
    console.error(
      `${failed} of ${live.checks.length} tools do not take what the court sends. Fix them before a live run: one that stops halfway can leave the datapack with part of the record.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(`All ${live.checks.length} tools take what the court sends. Ready for npm run meko.`);
}

main().catch((e: unknown) => {
  if (e instanceof MekoError && /^http_40[13]$/.test(e.code))
    console.error(`Meko refused the key (${e.code.replace('http_', 'HTTP ')}). Check MEKO_TOKEN.`);
  else console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
