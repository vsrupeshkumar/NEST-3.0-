/**
 * The refund incident, start to finish, through the code people use: every step
 * is a process of its own that shares nothing with the others but the server.
 *
 *   npm run demo:judge            against a stand-in server started for the run
 *   MEKO_MCP_URL=… npm run demo:judge    against that Meko, on a new datapack
 *
 * Writes docs/contextcon/incident.json, which the judge page shows as it is.
 * Exits non-zero when an outcome differs from the one written down beforehand.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Impact, SupportSets } from '../../src/meko/impact';
import { STAND_IN_NAME } from '../../src/meko/standIn';
import { patchView } from '../../src/meko/patch';
import { contract, digest, runContract, variant } from './patch';

const HERE = import.meta.dirname;
const REPO = resolve(HERE, '../..');
const VITE_NODE = resolve(REPO, 'node_modules/.bin/vite-node');
type Obj = Record<string, unknown>;

interface Planned {
  id: string;
  title: string;
  author: string;
  plan: string;
}
const incident = JSON.parse(readFileSync(resolve(HERE, 'fixtures/incident.json'), 'utf8')) as {
  before: string;
  after: string;
  record: Obj[];
  changes: Array<{ kind: 'add' | 'amend'; id: string; text: string; why: string }>;
  cases: Array<Planned & { before: string; after: string; effect: string }>;
  afterCases: Array<Planned & { expect: string }>;
};

/** Starts the stand-in and returns its address. */
async function standIn(env: Obj = {}): Promise<{ url: string; process: ChildProcess }> {
  const p = spawn(VITE_NODE, [resolve(REPO, 'scripts/meko-stand-in.ts')], {
    env: { ...process.env, ...(env as Record<string, string>) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = await new Promise<string>((ok, no) => {
    p.stdout.on('data', (b: Buffer) => {
      const u = /http:\S+/.exec(b.toString())?.[0];
      if (u) ok(u);
    });
    p.on('exit', () => no(new Error('the stand-in server stopped')));
  });
  return { url, process: p };
}

interface Ran {
  result: Obj | null;
  signal: string | null;
  error: string;
}
function worker(url: string, input: Obj, env: Record<string, string> = {}): Promise<Ran> {
  return new Promise((ok) => {
    const p = spawn(
      process.execPath,
      [resolve(REPO, 'node_modules/vite-node/dist/cli.mjs'), resolve(HERE, 'worker.ts')],
      {
        env: { ...process.env, MEKO_MCP_URL: url, ...env },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    p.stdout.on('data', (b: Buffer) => (out += b.toString()));
    p.stderr.on('data', (b: Buffer) => (err += b.toString()));
    p.on('close', (_code, signal) =>
      ok({ result: out.trim() ? (JSON.parse(out) as Obj) : null, signal, error: err.trim().slice(0, 400) }),
    );
    p.stdin.end(JSON.stringify(input));
  });
}
async function must(url: string, input: Obj, env?: Record<string, string>): Promise<Obj> {
  const r = await worker(url, input, env);
  if (!r.result) throw new Error(`${String(input.step)} gave no result: ${r.signal ?? r.error}`);
  return r.result;
}
async function pool<T, R>(items: T[], at: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(at, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}

const live = process.env.MEKO_MCP_URL?.trim();
const server = live ? null : await standIn();
const url = live ?? server!.url;
const datapack = `contextcon-incident-${Date.now().toString(36)}`;
const expected: Array<{ what: string; want: unknown; got: unknown }> = [];
const expectThat = (what: string, want: unknown, got: unknown) => expected.push({ what, want, got });
const T1 = { datapack, now: incident.before };
const T2 = { datapack, now: incident.after };
const T3 = { datapack, now: incident.after.replace('T09', 'T11') };

try {
  // Yesterday.
  await must(url, { step: 'record', ...T1, decisions: incident.record });
  const first: Obj[] = [];
  // One at a time, so that the docket has one order.
  for (const c of incident.cases) {
    const r = await must(url, { step: 'check', ...T1, plan: { text: c.plan, author: c.author } });
    expectThat(`case ${c.id} before the change`, c.before, r.verdict);
    first.push({ ...c, ruling: r });
  }

  // The record changes, one decision at a time. Each is previewed first.
  const changes: Obj[] = [];
  const effects = new Map<string, Impact>();
  for (const [i, change] of incident.changes.entries()) {
    const at = { ...T2, now: incident.after.replace('T09:00', `T09:0${i}`) };
    const r = await must(url, { step: 'change', ...at, change });
    expectThat(`change to ${change.id}: the preview wrote nothing`, true, r.previewWroteNothing);
    expectThat(`change to ${change.id}: the preview said what then happened`, true, r.previewMatched);
    for (const x of r.impact as Impact[]) if (x.effect !== 'none') effects.set(x.planId, x);
    changes.push({ ...change, ...r });
  }
  for (const c of first) {
    const id = (c.ruling as Obj).planId as string;
    const now = effects.get(id);
    expectThat(`case ${String(c.id)} after the change: effect`, c.effect, now?.effect ?? 'none');
    expectThat(`case ${String(c.id)} after the change: verdict`, c.after, now?.to ?? c.before);
    c.impact = now ?? null;
  }

  // Today: other agents, each a process that has never seen this record.
  const second: Obj[] = [];
  for (const c of incident.afterCases) {
    const r = await must(url, { step: 'check', ...T3, plan: { text: c.plan, author: c.author } });
    expectThat(`case ${c.id}`, c.expect, r.verdict);
    second.push({ ...c, ruling: r });
  }
  const stale = second.find((c) => c.id === '02')!.ruling as Obj;
  const repeat = await must(url, {
    step: 'check',
    ...T3,
    plan: { text: incident.afterCases[0]!.plan, author: 'windsurf' },
  });
  expectThat('case 13: the same plan from another client is recognised', true, repeat.repeatOf !== null);
  expectThat('case 13: and ruled the same', stale.verdict, repeat.verdict);

  // A reviewer: one clean process, nothing but the address of the server.
  const reviewer = await must(url, { step: 'read', ...T3 });
  const cases = reviewer.cases as Array<Obj & { support: SupportSets | null }>;
  expectThat('every ruling on file is reproduced by a clean process', cases.length, cases.filter((c) => c.reproduced).length); // prettier-ignore
  const shared = reviewer.shared as string[];
  const oldStop = (first.find((c) => c.id === '15')!.ruling as Obj).receipt as string;
  expectThat('case 15: the stop that no longer stands is recalled in shared memory', true, shared.some((s) => s.startsWith(`[recall ${oldStop} `))); // prettier-ignore
  // The same reader, with one case file gone: it has to say so.
  const missing = stale.artifact as string;
  const blind = await must(url, { step: 'read', ...T3 }, { WORKER_HIDE: missing });
  const lost = (blind.cases as Obj[]).filter((c) => c.outcome === 'cannot-check' || c.outcome === 'does-not-add-up'); // prettier-ignore
  expectThat('a reader with a missing case file does not call it reproduced', true, lost.length === 1);

  // The code, tested apart from the plan.
  const plan = 'CLEAR' as const;
  const patches = await pool(
    ['unchanged', 'equality-missed', 'wrong-environment', 'does-not-load', 'compliant', 'refactored'],
    3,
    async (name) => {
      const evidence = await runContract(variant(name), contract('v2'));
      const now = { source: digest(variant(name)), decision: 'R17.v2' };
      return {
        name,
        source: readFileSync(variant(name), 'utf8'),
        evidence,
        view: patchView(plan, evidence, now),
      };
    },
  );
  const status = Object.fromEntries(patches.map((p) => [p.name, p.view.code]));
  expectThat('case 16: code tests', { unchanged: 'failed', 'equality-missed': 'failed', 'wrong-environment': 'failed', 'does-not-load': 'not-run', compliant: 'passed', refactored: 'passed' }, status); // prettier-ignore
  const oldUnderOld = await runContract(variant('unchanged'), contract('v1'));
  expectThat('the old code passed under the old policy', 'passed', oldUnderOld.status);

  // Kill a check after each of its calls in turn, with SIGKILL, and finish it from a clean process.
  const text = 'Refunds of at least $5,000 require a second approval in production.';
  const checkPlan = { text, author: 'claude-code' };
  const fresh = async (name: string) => {
    const pack = { datapack: `${datapack}-${name}`, now: incident.before };
    await must(url, {
      step: 'record',
      ...pack,
      decisions: [{ id: 'R17', text: text.replace('$5,000', '$2,500'), source: 'confluence' }],
    });
    return pack;
  };
  const whole = await must(url, { step: 'check', ...(await fresh('whole')), plan: checkPlan });
  const points = Array.from({ length: Number(whole.calls) }, (_, i) => i + 1);
  const kills = await pool(points, Math.max(2, Math.min(4, cpus().length)), async (n) => {
    const pack = await fresh(`kill-${n}`);
    const died = await worker(url, { step: 'check', ...pack, plan: checkPlan }, { WORKER_DIE_AFTER: String(n) }); // prettier-ignore
    const resumed = await must(url, { step: 'resume', ...pack });
    // A check that died before the plan was saved left nothing to finish: the agent asks again.
    const again = await must(url, { step: 'check', ...pack, plan: checkPlan });
    const left = await must(url, { step: 'count', ...pack, planId: again.planId });
    return {
      after: n,
      killed: died.signal === 'SIGKILL' && died.result === null,
      finished: (resumed.finished as Obj[]).map(
        (f) => f.problem ?? `${String(f.from)} -> ${String(f.verdict)}`,
      ),
      verdict: again.verdict,
      receipt: again.receipt,
      left: { plans: left.plans, judged: left.judged, audited: left.audited, rulings: left.rulings },
    };
  });
  expectThat('every kill was a kill', points.length, kills.filter((k) => k.killed).length);
  expectThat('every killed check ends in the same ruling', points.length, kills.filter((k) => k.verdict === whole.verdict && k.receipt === whole.receipt).length); // prettier-ignore
  expectThat(
    'and leaves one ruling in memory',
    points.length,
    kills.filter((k) => k.left.rulings === 1).length,
  );

  // Two processes submit the same plan at the same moment.
  const race = await fresh('race');
  const [x, y] = await Promise.all([0, 1].map(() => must(url, { step: 'check', ...race, plan: checkPlan })));
  const raced = await must(url, { step: 'count', ...race, planId: x!.planId });
  expectThat('two at once agree', x!.receipt, y!.receipt);

  const info = reviewer.server as { name?: string } | undefined;
  const kind = live && info?.name !== STAND_IN_NAME ? 'Meko' : 'stand-in server (not Meko)';
  const failed = expected.filter((e) => JSON.stringify(e.want) !== JSON.stringify(e.got));
  const out = {
    kind: 'contextcon-incident-run',
    /** What answered: never call a stand-in Meko. */
    server: { kind, name: info?.name ?? null },
    ranAt: new Date().toISOString(),
    fixture: createHash('sha256')
      .update(readFileSync(resolve(HERE, 'fixtures/incident.json')))
      .digest('hex'),
    before: incident.before,
    after: incident.after,
    cases: first,
    changes,
    afterCases: second,
    repeat: { verdict: repeat.verdict, receipt: repeat.receipt, repeatOf: repeat.repeatOf },
    reviewer,
    missing: { artifact: missing, outcome: lost },
    patches,
    recovery: {
      callsPerCheck: Number(whole.calls),
      kills,
      race: {
        receipts: [x!.receipt, y!.receipt],
        left: { judged: raced.judged, audited: raced.audited, rulings: raced.rulings },
      },
    },
    expected: { total: expected.length, failed, all: expected.map((e) => e.what) },
  };
  writeFileSync(resolve(REPO, 'docs/contextcon/incident.json'), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`Ran against: ${kind}.`);
  for (const c of [...first, ...second] as Array<Planned & { ruling: Obj; impact?: Impact | null }>)
    console.log(`${c.id.padEnd(4)} ${String(c.ruling.verdict).padEnd(10)} ${c.impact ? `-> ${c.impact.to} (${c.impact.effect})` : ''}`.padEnd(36) + c.title); // prettier-ignore
  for (const p of patches) console.log(`${p.name.padEnd(18)} ${p.view.words}`);
  console.log(
    `${kills.length} checks killed at every call; raced: ${JSON.stringify(out.recovery.race.left)}`,
  );
  console.log(`${expected.length - failed.length} of ${expected.length} expected outcomes held.`);
  for (const f of failed) console.log(`  NOT AS EXPECTED: ${f.what}: want ${JSON.stringify(f.want)}, got ${JSON.stringify(f.got)}`); // prettier-ignore
  process.exitCode = failed.length ? 1 : 0;
} finally {
  server?.process.kill();
}
