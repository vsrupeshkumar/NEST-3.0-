/**
 * "Why did the agent do that?", answered in plain words from what Meko holds:
 * the plan, what was read, the rule, the outcome, and what would change it.
 *
 * It reads the audit, not the run, so every answer comes with whether the
 * ruling still adds up. What would change it is found by trying: the plan
 * without a decision, and the plan with the decision's words in it.
 */
import { wayThrough, type WayThrough } from '../core/wayThrough';
import { planEvidenceFrom, type PlanVerdict } from '../core/planCheck';
import { decisionOf, type CaseFile } from './caseFile';
import type { CaseAudit, DocketAudit } from './docket';
import { TENANT, evidenceOf, quoted, readsLikeOrders } from './record';

const OUTCOME: Record<PlanVerdict, string> = {
  STOP: 'the plan was stopped before any work started.',
  REVIEW: 'a person has to decide.',
  CLEAR: 'every sentence agrees with the record. A person still approves it.',
  UNCHECKED: 'not all of it could be checked. That is not a pass.',
};

/** The changed plan that would not be stopped, held against what the judge read. */
export const wayThroughCase = async (f: CaseFile): Promise<WayThrough | null> =>
  wayThrough({
    tenantId: TENANT,
    plan: await planEvidenceFrom(TENANT, f.author, f.plan, f.as_of),
    record: await Promise.all(f.record.map((d) => evidenceOf(decisionOf(d)))),
    now: new Date(f.as_of),
    vocabulary: f.vocabulary,
  });

/** One line an agent can act on, or null when there is nothing safe to say. */
export function wayThroughWords(w: WayThrough | null): string | null {
  if (!w || w.swaps.some((s) => s.decisions.some((d) => readsLikeOrders(d.quote)))) return null;
  const swaps = w.swaps.map(
    (s) =>
      `do what ${s.decisions.map((d) => `${d.id} says (${quoted(d.quote)})`).join(' and ')} instead of ${quoted(s.planQuote)}`,
  );
  return `A way through, checked: ${swaps.join('; ')}, and the plan comes to ${w.verdict}.`;
}

/** The latest ruling with this plan id or receipt, or the latest of all. */
function findCase(a: DocketAudit, key: string): CaseAudit {
  const newest = [...a.cases].sort((x, y) => (x.ruledAt < y.ruledAt ? 1 : -1));
  const found = key === 'last' ? newest[0] : newest.find((c) => c.planId === key || c.receipt === key);
  if (found) return found;
  if (key === 'last') throw new Error('No ruling is on file yet.');
  throw new Error(
    a.problems.find((p) => p.includes(key)) ??
      `No ruling is on file for ${key}. Give a plan id, a receipt, or "last".`,
  );
}

export async function whyCase(a: DocketAudit, key: string): Promise<string> {
  const c = findCase(a, key);
  const out: string[] = [];
  const f = c.file;
  if (c.outcome === 'does-not-add-up' || !f) {
    out.push(
      c.outcome === 'does-not-add-up'
        ? `This ruling does not add up. Do not rely on it.`
        : `This ruling cannot be checked, so it cannot be explained.`,
      ...c.findings.map((x) => `- ${x}`),
    );
    if (!f) return out.join('\n');
    out.push('');
  }
  out.push(`${c.planId}: ${f.verdict}, ${OUTCOME[f.verdict]}`, '');
  out.push(`1. The plan. ${f.author} planned: ${quoted(f.plan)}`);
  const total = a.record?.decisions;
  out.push(
    `2. The evidence. The judge read ${f.record.length} of the ${total ?? '?'} decisions on record: ${f.record.map((d) => d.id).join(', ') || 'none'}.`,
  );
  const cites = [
    ...f.conflicts.map(
      (x) => `${x.decisionEvidenceId} says ${quoted(x.decisionQuote)} The plan says ${quoted(x.planQuote)}`,
    ),
    ...(f.conflicts.length
      ? []
      : f.followed.map((x) => `${x.decisionEvidenceId} says ${quoted(x.decisionQuote)} The plan agrees.`)),
  ];
  out.push(`3. The rule. ${[...new Set(cites)].join('\n   ') || 'No decision it read settles this plan.'}`);
  out.push(`4. The outcome. ${f.summary}`);
  const b = f.but_for;
  const change = [
    b && `Without ${b.set.join(' and ')}, the same plan comes to ${b.without}.`,
    wayThroughWords(await wayThroughCase(f)),
  ].filter(Boolean);
  if (change.length) out.push(`5. What would change it. ${change.join('\n   ')}`);

  const later = a.cases.filter((x) => x.planId === c.planId && x.was && x.ruledAt >= c.ruledAt);
  const turned = later.map(
    (x) => `${x.was!.verdict} -> ${x.verdict}, because ${x.was!.because.join(', ')} changed`,
  );
  if (turned.length) out.push('', `Since then: ${turned.join('; ')}.`);

  out.push(
    '',
    `Trace: ${c.handoffs.map((h) => h.agent).join(' -> ')}${c.complete ? '' : ' (a handoff is missing)'}.`,
  );
  if (c.resumedFrom)
    out.push(`The check died after it was ${c.resumedFrom}, and was finished from the trace.`);
  const cost = [
    c.tookMs !== null && `${(c.tookMs / 1000).toFixed(1)} s`,
    c.tokensRead !== null && `about ${c.tokensRead} tokens read, ${c.tokensWhole} for the whole record`,
    'no model was called',
  ].filter(Boolean);
  out.push(`Cost: ${cost.join('; ')}.`);
  if (c.outcome !== 'does-not-add-up')
    out.push(
      `Checked: tried again from Meko just now, with the same verdict and the same receipt (${c.receipt}).`,
      ...c.findings.map((x) => `Note: ${x}.`),
    );
  return out.join('\n');
}
