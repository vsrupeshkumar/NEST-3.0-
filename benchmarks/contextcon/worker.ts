/**
 * One step of the incident, in a process of its own. It holds nothing from any
 * other step: what it knows, it reads from the server named by MEKO_MCP_URL
 * through the same client the command line uses. Prints one JSON line.
 *
 *   WORKER_DIE_AFTER=n   kills itself (SIGKILL) after n calls have been answered
 *   WORKER_HIDE=hash     behaves as if that artifact were gone from the datapack
 */
import { readFileSync } from 'node:fs';
import { putOnRecord, readRecord, recordVersions } from '../../src/meko/clerk';
import { MekoError, mekoFromEnv, type Json, type MekoTools } from '../../src/meko/client';
import { memoriesOn, openDatapack } from '../../src/meko/desk';
import { auditDocket, readCourtTurns } from '../../src/meko/docket';
import { checkOnePlan, openRecord } from '../../src/meko/gate';
import { supportSets } from '../../src/meko/impact';
import { decisionOf, tryAgain } from '../../src/meko/caseFile';
import { changeRecord } from '../../src/meko/retrial';
import { resumeChecks, unfinished } from '../../src/meko/resume';
import { inForce, type Amendment } from '../../src/meko/record';
import { wayThroughCase } from '../../src/meko/why';

const client = mekoFromEnv();
if (!client) throw new Error('MEKO_MCP_URL is not set');
const calls: string[] = [];
const dieAfter = Number(process.env.WORKER_DIE_AFTER ?? 0);
const hidden = process.env.WORKER_HIDE;
const meko: MekoTools = {
  endpoint: client.endpoint,
  async call(tool: string, args: Json) {
    if (hidden && tool === 'artifact_get' && args.content_hash === hidden)
      throw new MekoError('artifact_get: not_found', 'not_found');
    const reply = await client.call(tool, args);
    calls.push(tool);
    if (dieAfter && calls.length === dieAfter) process.kill(process.pid, 'SIGKILL');
    return reply;
  },
};
const a = JSON.parse(readFileSync(0, 'utf8')) as {
  step: string;
  datapack: string;
  now: string;
  decisions?: Parameters<typeof putOnRecord>[2];
  plan?: { text: string; author: string };
  change?: { kind: 'add' | 'amend'; id: string; text: string };
  planId?: string;
};
const now = new Date(a.now);
const o = { meko, datapack: a.datapack, now };

const steps: Record<string, () => Promise<Json>> = {
  async record() {
    const { id } = await openDatapack(meko, a.datapack);
    const r = await putOnRecord(meko, id, a.decisions!, now);
    return { version: r.number, hash: r.hash, already: r.alreadyOnFile };
  },
  async check() {
    const r = await checkOnePlan(o, a.plan!);
    const d = r.decision;
    const rescued = d.retrieved.filter((x) => x.score === null).map((x) => x.decisionId);
    return {
      verdict: r.verdict,
      receipt: r.receipt,
      planId: r.planId,
      message: r.message,
      conflicts: d.conflicts,
      followed: d.followed,
      repeatOf: d.repeatOf,
      retrieval: {
        returned: d.retrieved.filter((x) => x.score !== null).map((x) => x.decisionId),
        whole: d.baselineVerdict,
        rescued,
        // Had the search missed what decides the plan, the whole-record check would have added it.
        needed: rescued.length > 0,
      },
      artifact: d.artifactHash,
    };
  },
  async change() {
    const { datapackId } = await openRecord(o);
    const c = a.change!;
    const amendment: Amendment =
      c.kind === 'add'
        ? { kind: 'add', decision: { id: c.id, text: c.text, source: 'manual', from: a.now.slice(0, 10) } }
        : { kind: 'amend', id: c.id, text: c.text };
    const head = async () => (await readRecord(meko, datapackId))!.number;
    const start = await head();
    const preview = await changeRecord(meko, datapackId, amendment, { record: false, now });
    const untouched = (await head()) === start;
    const done = await changeRecord(meko, datapackId, amendment, { record: true, now });
    return {
      tried: done.tried,
      impact: done.impact,
      changed: done.changed,
      versions: [done.before.number, done.after!.number],
      previewWroteNothing: untouched,
      previewMatched: JSON.stringify(preview.impact) === JSON.stringify(done.impact),
    };
  },
  /** Everything a reviewer sees, from Meko alone. */
  async read() {
    const { datapackId, record } = await openRecord(o);
    const audit = await auditDocket(meko, datapackId);
    const shared = [...(await memoriesOn(meko, datapackId, true)).texts.values()];
    const { versions, problems } = await recordVersions(meko, datapackId);
    const today = record.decisions.filter((d) => inForce(d, a.now));
    const cases = [];
    for (const c of audit.cases) {
      const f = c.file;
      const again = f && (await tryAgain(f));
      const way = f && (await wayThroughCase(f));
      cases.push({
        planId: c.planId,
        author: c.author,
        verdict: c.verdict,
        receipt: c.receipt,
        ruledAt: c.ruledAt,
        asOf: f?.as_of ?? null,
        outcome: c.outcome,
        findings: c.findings,
        complete: c.complete,
        resumedFrom: c.resumedFrom,
        plan: f?.plan ?? null,
        conflicts: f?.conflicts ?? [],
        followed: f?.followed ?? [],
        record: f?.record.map((d) => decisionOf(d)) ?? [],
        reproduced: again ? again.ok : null,
        support: f
          ? await supportSets(
              f,
              f.record.map((d) => decisionOf(d)),
            )
          : null,
        way: way && { plan: way.plan, verdict: way.verdict, swaps: way.swaps },
      });
    }
    return {
      server: (await client!.initialize()).serverInfo,
      record: { number: record.number, hash: record.hash, inForce: today },
      versions: versions.map((v) => ({ number: v.number, hash: v.hash, filedAt: v.filedAt })),
      problems: [...audit.problems, ...problems],
      cases,
      shared: shared.filter((t) => /^\[(?:ruling|recall|reinstated) /.test(t)),
      unfinished: unfinished(await readCourtTurns(meko, datapackId)).length,
    };
  },
  async resume() {
    const done = await resumeChecks(o, { idleMs: 0 });
    return { finished: done.map((d) => ({ from: d.from, verdict: d.verdict, problem: d.problem })) };
  },
  /** How often each thing a finished check leaves behind is there. Once each, whatever died on the way. */
  async count() {
    const { datapackId } = await openRecord(o);
    const t = await readCourtTurns(meko, datapackId);
    const of = (turns: typeof t.plans) => turns.filter((x) => x.metadata.plan_id === a.planId).length;
    const own = [...(await memoriesOn(meko, datapackId, false)).texts.values()];
    const shared = [...(await memoriesOn(meko, datapackId, true)).texts.values()];
    return {
      plans: of(t.plans),
      judged: of(t.judged),
      audited: of(t.audited),
      rulings: [...own, ...shared].filter((x) => x.startsWith('[ruling ')).length,
    };
  },
};
const result = await steps[a.step]!();
process.stdout.write(`${JSON.stringify({ pid: process.pid, calls: calls.length, ...result })}\n`);
