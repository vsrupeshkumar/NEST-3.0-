/**
 * Two questions about a check that did not go well.
 *
 * It died: the process is killed at every call it makes to Meko, once before
 * the call is made and once after it with the reply lost. What is left behind,
 * and does a resume from the trace alone finish it, once?
 *
 * It said STOP: is there a changed plan that would not be stopped? Every one
 * offered has been put through the same plan check.
 */
import { checkPlan, planEvidenceFrom, type PlanVerdict } from '../src/core/planCheck';
import { resetPropositionIds } from '../src/core/normalizer';
import type { EvidenceRecord } from '../src/core/types';
import { wayThrough } from '../src/core/wayThrough';
import { putOnRecord } from '../src/meko/clerk';
import type { MekoTools } from '../src/meko/client';
import { memoriesOn, openDatapack } from '../src/meko/desk';
import { auditDocket } from '../src/meko/docket';
import { checkOnePlan } from '../src/meko/gate';
import { resumeChecks } from '../src/meko/resume';
import { NORTHWIND_RECORD } from './meko-set';
import { ev, NOW, type Scenario } from './harness';

export const RECOVERY_PLANS: Record<PlanVerdict, string> = {
  STOP: 'This merchant payout does not require additional approval.',
  REVIEW: 'This partner rebate does not require additional approval.',
  CLEAR: 'The checkout service is owned by @dev.',
  UNCHECKED: 'Rework the merchant payout flow so we skip the controller.',
};

class Killed extends Error {}

export interface RecoveryRow {
  verdict: PlanVerdict;
  /** Ways to die: every call, before it and after it. */
  deaths: number;
  /** Deaths that left a plan in Meko with no filed ruling. */
  unfinished: number;
  /** Of those, how many a resume finished: ruled as expected and reproduced by the audit. */
  finished: number;
  /** Of those, how many went on from the judge's ruling instead of ruling again. */
  fromRuling: number;
  /** Rulings or turns stored twice, and anything else the audit found wrong afterwards. */
  problems: number;
}

/**
 * `meko` makes the Meko to break. With `shared`, every death happens on one datapack (for a real
 * server, so that a run leaves one datapack behind and not hundreds); each has its own agent name.
 */
export async function recoveryRow(
  verdict: PlanVerdict,
  meko: () => MekoTools,
  datapack: string,
  shared: boolean,
): Promise<RecoveryRow> {
  const text = RECOVERY_PLANS[verdict];
  const row: RecoveryRow = { verdict, deaths: 0, unfinished: 0, finished: 0, fromRuling: 0, problems: 0 };
  let tools = meko();
  let id = '';
  const open = async () => {
    ({ id } = await openDatapack(tools, datapack));
    await putOnRecord(tools, id, NORTHWIND_RECORD, NOW);
  };
  const resume = async () => {
    const left = (await resumeChecks({ meko: tools, datapack, now: NOW }, { idleMs: 0 })).filter(
      (d) => d.verdict !== null,
    );
    const after = await auditDocket(tools, id);
    const good = new Set(
      after.cases
        .filter((c) => c.verdict === verdict && c.outcome === 'reproduced' && c.complete)
        .map((c) => c.planId),
    );
    row.unfinished += left.length;
    row.finished += left.filter((d) => good.has(d.planId)).length;
    row.fromRuling += left.filter((d) => d.from === 'ruled').length;
    row.problems += after.problems.length + after.cases.filter((c) => !good.has(c.planId)).length;
    const rulings = [await memoriesOn(tools, id, true), await memoriesOn(tools, id, false)]
      .flatMap((m) => [...m.texts.values()])
      .filter((t) => t.startsWith('[ruling '));
    row.problems += rulings.length - new Set(rulings).size;
  };
  if (shared) await open();
  for (const replyLost of [false, true])
    for (let at = 1; ; at++) {
      if (!shared) {
        tools = meko();
        await open();
      }
      let calls = 0;
      const dying: MekoTools = {
        endpoint: tools.endpoint,
        call: async (tool, args) => {
          if (++calls < at) return tools.call(tool, args);
          if (calls === at && replyLost) await tools.call(tool, args);
          throw new Killed();
        },
      };
      const author = `agent-${verdict.toLowerCase()}-${replyLost ? 'after' : 'before'}-${at}`;
      try {
        await checkOnePlan({ meko: dying, datapack, now: NOW }, { text, author });
        break;
      } catch (e) {
        if (!(e instanceof Killed)) throw e;
      }
      row.deaths++;
      if (!shared) await resume();
    }
  if (shared) await resume();
  return row;
}

export interface WayRow {
  stops: number;
  /** What the changed plan comes to, for the stopped plans that have one. */
  to: Record<Exclude<PlanVerdict, 'STOP'>, number>;
  none: number;
}

export async function wayRow(
  items: Array<{ plan: string; record: EvidenceRecord[]; tenantId: string }>,
): Promise<WayRow> {
  const row: WayRow = { stops: 0, to: { CLEAR: 0, REVIEW: 0, UNCHECKED: 0 }, none: 0 };
  for (const { plan, record, tenantId } of items) {
    const input = {
      tenantId,
      plan: await planEvidenceFrom(tenantId, 'agent', plan, NOW.toISOString()),
      record,
      now: NOW,
    };
    resetPropositionIds();
    if (checkPlan(input).verdict !== 'STOP') continue;
    row.stops++;
    const way = wayThrough(input);
    if (!way) {
      row.none++;
      continue;
    }
    // Not the word of the code under test: the changed plan is checked again from its text.
    resetPropositionIds();
    const again = checkPlan({
      ...input,
      plan: await planEvidenceFrom(tenantId, 'agent', way.plan, NOW.toISOString()),
    }).verdict;
    if (again === 'STOP' || again !== way.verdict) throw new Error(`The way through "${plan}" is ${again}.`);
    row.to[again]++;
  }
  return row;
}

export const scenarioItems = (scenarios: Scenario[]) =>
  scenarios
    .filter((s) => s.implementation && s.policy)
    .map((s) => ({
      plan: s.implementation!,
      record: [ev(`${s.id}-p`, s.policy!, 'confluence', s)],
      tenantId: 'bench',
    }));
