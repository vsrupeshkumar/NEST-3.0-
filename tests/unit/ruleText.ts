import { buildPlanEvidence, checkPlan, type PlanCheckResult } from '../../src/core/planCheck';
import { TENANT, evidenceOf } from '../../src/meko/record';

export const NOW = new Date('2026-12-23T00:00:00Z');
/** One plan against decisions given as plain sentences, R1, R2, … */
export async function rule(plan: string, ...decisions: string[]): Promise<PlanCheckResult> {
  const { evidence } = await buildPlanEvidence(TENANT, 'agent', plan, NOW.toISOString());
  return checkPlan({
    tenantId: TENANT,
    plan: evidence,
    record: await Promise.all(
      decisions.map((text, i) => evidenceOf({ id: `R${i + 1}`, text, source: 'confluence' })),
    ),
    now: NOW,
  });
}
