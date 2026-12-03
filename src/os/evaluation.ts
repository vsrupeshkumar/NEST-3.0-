/**
 * Trajectory evaluation: agents are scored on what they did and what came out,
 * not on generated text.
 *
 * A case states an intent and its expectations: the final run state, skills
 * that must succeed, skills that must not run, and checks on step outputs. The
 * suite runs each case through a real engine (fresh store, the environment's
 * deps), approving waiting steps as a designated evaluation reviewer. That
 * reviewer is a named test identity, and its approvals are recorded as such.
 *
 * Joined with capabilities, the same suite drives rollout. A capability (for
 * example a new skill version) advances only while its score with the
 * capability on is at least its score with it off and above the floor;
 * otherwise it is rolled back to 0% and the reason is recorded.
 *
 * A failed run can be turned into a new case (`caseFromRun`), so a failure
 * becomes a regression test.
 */
import { z } from 'zod';
import type { Run } from './engine';
import { OperatingLoop, type LoopOptions } from './engine';
import { intentSchema } from './planner';
import type { Capability } from './governance';

export const evalCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,60}$/),
  description: z.string().max(200),
  intent: intentSchema,
  expect: z.object({
    state: z.enum(['SUCCEEDED', 'FAILED']),
    succeeded: z.array(z.string()).default([]),
    notRun: z.array(z.string()).default([]),
    checks: z
      .array(
        z.object({
          step: z.string(),
          path: z.string(),
          op: z.enum(['eq', 'lte', 'gte']),
          value: z.union([z.number(), z.string(), z.boolean()]),
        }),
      )
      .default([]),
  }),
  origin: z.enum(['authored', 'from_failure']).default('authored'),
});
export type EvalCase = z.infer<typeof evalCaseSchema>;

export interface CaseResult {
  id: string;
  passed: boolean;
  failures: string[];
  /** Tool selection: expected skills that succeeded / all expected. */
  recall: number;
  /** Skills that ran and were expected (or not forbidden) / all that ran. */
  precision: number;
  runState: string;
  toolCalls: number;
}

export interface SuiteResult {
  cases: CaseResult[];
  score: number;
  passed: number;
  total: number;
}

const EVAL_REVIEWER = 'eval-reviewer';

function at(obj: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
      obj,
    );
}

export function scoreRun(c: EvalCase, run: Run): CaseResult {
  const failures: string[] = [];
  if (run.state !== c.expect.state)
    failures.push(`state ${run.state}, expected ${c.expect.state}${run.outcome ? ` (${run.outcome})` : ''}`);
  const ran = Object.values(run.steps).filter((s) => s.attempts > 0);
  const ok = new Set(
    Object.values(run.steps)
      .filter((s) => s.status === 'succeeded')
      .map((s) => s.skill),
  );
  for (const sk of c.expect.succeeded) if (!ok.has(sk)) failures.push(`${sk} did not succeed`);
  for (const sk of c.expect.notRun)
    if (ran.some((s) => s.skill === sk)) failures.push(`${sk} ran but must not`);
  for (const chk of c.expect.checks) {
    const v = at(run.steps[chk.step]?.output, chk.path);
    const pass =
      chk.op === 'eq'
        ? v === chk.value
        : typeof v === 'number' &&
          typeof chk.value === 'number' &&
          (chk.op === 'lte' ? v <= chk.value : v >= chk.value);
    if (!pass)
      failures.push(
        `${chk.step}.${chk.path} = ${JSON.stringify(v)}, expected ${chk.op} ${JSON.stringify(chk.value)}`,
      );
  }
  const expected = new Set(c.expect.succeeded);
  const recall = expected.size ? [...expected].filter((s) => ok.has(s)).length / expected.size : 1;
  const precision = ran.length
    ? ran.filter((s) => !c.expect.notRun.includes(s.skill)).length / ran.length
    : 1;
  return {
    id: c.id,
    passed: failures.length === 0,
    failures,
    recall,
    precision,
    runState: run.state,
    toolCalls: run.budget.used,
  };
}

/** Run a suite. `makeOptions` must give each case a fresh store so cases cannot leak into each other. */
export async function runSuite(
  cases: EvalCase[],
  makeOptions: () => LoopOptions,
  tenantId = 'eval',
  requester = 'eval-requester',
): Promise<SuiteResult> {
  const results: CaseResult[] = [];
  for (const c of cases) {
    const loop = new OperatingLoop(makeOptions());
    let run = await loop.start(tenantId, requester, c.intent);
    for (let i = 0; i < 6; i++) {
      run = await loop.advance(tenantId, requester, run.id);
      const waiting = Object.values(run.steps).filter((s) => s.status === 'awaiting_approval');
      if (!waiting.length) break;
      for (const w of waiting)
        run = await loop.approve(tenantId, EVAL_REVIEWER, run.id, w.id, true, 'evaluation reviewer');
    }
    results.push(scoreRun(c, run));
  }
  const passed = results.filter((r) => r.passed).length;
  return {
    cases: results,
    passed,
    total: results.length,
    score: results.length ? passed / results.length : 0,
  };
}

/** Turn a failed or surprising run into a regression case expecting success. */
export function caseFromRun(run: Run, id: string): EvalCase {
  return evalCaseSchema.parse({
    id,
    description: `From run ${run.id} (${run.state}): ${run.outcome ?? ''}`.slice(0, 200),
    intent: run.intent,
    expect: {
      state: 'SUCCEEDED',
      succeeded: [...new Set(run.plan.steps.map((s) => s.skill))].filter(
        (sk) => !run.plan.steps.find((s) => s.skill === sk)?.skipIfMissing,
      ),
    },
    origin: 'from_failure',
  });
}

export interface RolloutDecision {
  capability: string;
  on: SuiteResult;
  off: SuiteResult;
  action: 'advanced' | 'rolled_back' | 'held';
  fromPercent: number;
  toPercent: number;
  reason: string;
}

/**
 * Evaluate a capability on vs off, then advance (+25 points), hold at 100, or
 * roll back to 0. The caller persists the returned capability.
 */
export async function evaluateRollout(
  cap: Capability,
  cases: EvalCase[],
  makeOptions: (override: Record<string, boolean>) => LoopOptions,
): Promise<{ decision: RolloutDecision; next: Capability }> {
  const on = await runSuite(cases, () => makeOptions({ [cap.key]: true }));
  const off = await runSuite(cases, () => makeOptions({ [cap.key]: false }));
  let action: RolloutDecision['action'];
  let toPercent = cap.percent;
  let reason: string;
  // Any case that passes without the capability but fails with it is a regression.
  const regressed = on.cases
    .filter((c) => !c.passed && off.cases.find((o) => o.id === c.id)?.passed)
    .map((c) => c.id);
  if (regressed.length || on.score < cap.minScore || on.score < off.score) {
    action = 'rolled_back';
    toPercent = 0;
    reason = regressed.length
      ? `regressed on ${regressed.join(', ')}`
      : on.score < off.score
        ? `regression: ${on.passed}/${on.total} with it on vs ${off.passed}/${off.total} off`
        : `score ${on.score.toFixed(2)} below floor ${cap.minScore}`;
  } else if (cap.percent >= 100) {
    action = 'held';
    reason = `fully rolled out; still passing ${on.passed}/${on.total}`;
  } else {
    action = 'advanced';
    toPercent = Math.min(100, cap.percent + 25);
    reason = `${on.passed}/${on.total} on vs ${off.passed}/${off.total} off`;
  }
  return {
    decision: { capability: cap.key, on, off, action, fromPercent: cap.percent, toPercent, reason },
    next: { ...cap, percent: toPercent },
  };
}
