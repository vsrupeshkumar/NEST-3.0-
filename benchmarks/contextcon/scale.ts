/**
 * Two questions about reading less than everything.
 *
 * Retrieval: how often a search that returns k decisions brings back enough to
 * rule as the whole record would, as unrelated and look-alike decisions pile
 * up, and how often the whole-record check behind it had to step in. The search
 * is keyword overlap, the stand-in's own. It is not Meko's.
 *
 * Recall: whether the past rulings a change can touch can be found from an
 * index, without trying every one again. The full rescan is the oracle.
 */
import { tokens } from '../../src/core/clauses';
import { buildPlanEvidence, type PlanCheckResult } from '../../src/core/planCheck';
import { missedDecisions, tryPlan } from '../../src/meko/caseFile';
import { impactOf, restsOn } from '../../src/meko/impact';
import { overlapScore } from '../../src/meko/inMemory';
import { TENANT, amendRecord, evidenceOf, type DecisionOnRecord } from '../../src/meko/record';
import { changedIds, retryCase } from '../../src/meko/retry';
import { AS_OF, loadInputs, type CaseInput } from './predict';
import { rate, type Rate } from './score';

const NOW = new Date(AS_OF);
const LATER = new Date('2026-12-24T00:00:00Z');
export const SIZES = [32, 128, 512] as const;
export const KS = [1, 3, 5, 8] as const;

const named = (c: CaseInput): DecisionOnRecord[] =>
  c.decisions.map((d) => ({ id: `${c.id}:${d.id}`, text: d.text, source: 'confluence' as const }));

/** Decisions from other families, look-alikes among them, in an order that does not depend on the run. */
function distractors(all: CaseInput[], c: CaseInput, n: number): DecisionOnRecord[] {
  const mine = new Set(c.decisions.map((d) => d.text));
  const texts = [
    ...new Set(all.filter((x) => x.group !== c.group).flatMap((x) => x.decisions.map((d) => d.text))),
  ].filter((t) => !mine.has(t));
  return Array.from({ length: n }, (_, i) => {
    const text = texts[i % texts.length]!;
    // Past the distinct ones, the same rule for a numbered copy of its subject.
    return {
      id: `X${String(i).padStart(4, '0')}`,
      text: i < texts.length ? text : `Site ${Math.floor(i / texts.length)}: ${text}`,
      source: 'jira' as const,
    };
  });
}

export interface RetrievalRow {
  size: number;
  k: number;
  cases: number;
  /** The search alone came to the whole record's verdict. */
  sameVerdict: Rate;
  /** Every decision the whole-record ruling rests on was returned. */
  complete: Rate;
  /** The whole-record check had to add a decision the search missed. */
  rescued: Rate;
  /** After that, a weaker verdict than the whole record gives. Must be none. */
  weaker: Rate;
}

export async function retrieval(): Promise<RetrievalRow[]> {
  const all = loadInputs();
  const cases = all.filter((c) => c.dataset === 'transfer' || c.dataset === 'confirm');
  const evidence = new Map<string, Awaited<ReturnType<typeof evidenceOf>>>();
  const ev = async (d: DecisionOnRecord) => {
    const key = `${d.id}\n${d.text}`;
    const got = evidence.get(key) ?? (await evidenceOf(d));
    evidence.set(key, got);
    return got;
  };
  const out: RetrievalRow[] = [];
  for (const size of SIZES) {
    const tally = KS.map(() => ({ same: 0, complete: 0, with: 0, rescued: 0, weaker: 0 }));
    for (const c of cases) {
      const record = [...named(c), ...distractors(all, c, size - c.decisions.length)];
      const { evidence: plan } = await buildPlanEvidence(TENANT, 'agent', c.plan, AS_OF);
      const run = async (ds: DecisionOnRecord[]): Promise<PlanCheckResult> =>
        (await tryPlan({ plan, record: await Promise.all(ds.map(ev)), now: NOW })).result;
      const whole = await run(record);
      const needs = [...new Set(restsOn(whole).map((r) => r.id))];
      const ranked = record
        .map((d) => ({ d, s: overlapScore(c.plan, d.text) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || (a.d.id < b.d.id ? -1 : 1));
      for (const [i, k] of KS.entries()) {
        const t = tally[i]!;
        const got = ranked.slice(0, k).map((x) => x.d);
        const alone = await run(got);
        const ids = new Set(got.map((d) => d.id));
        if (alone.verdict === whole.verdict) t.same++;
        if (needs.length) t.with++;
        if (needs.length && needs.every((id) => ids.has(id))) t.complete++;
        const missed = missedDecisions(whole, alone.verdict, ids);
        if (missed.length) {
          t.rescued++;
          const then = await run(record.filter((d) => ids.has(d.id) || missed.includes(d.id)));
          if (missedDecisions(whole, then.verdict, new Set()).length) t.weaker++;
        }
      }
    }
    KS.forEach((k, i) => {
      const t = tally[i]!;
      const n = cases.length;
      out.push({ size, k, cases: n, sameVerdict: rate(t.same, n), complete: rate(t.complete, t.with), rescued: rate(t.rescued, n), weaker: rate(t.weaker, n) }); // prettier-ignore
    });
  }
  return out;
}

export interface RecallRow {
  size: number;
  changes: number;
  /** Rulings the full rescan found changed, in verdict or in reason, over all changes. */
  affected: number;
  /** Of those, found through the index alone. */
  byRead: Rate;
  byWords: Rate;
  /** How much of the docket the index still has to try. */
  tried: Rate;
  /** Affected rulings the index would have missed. */
  missed: string[];
}

/** Every past ruling a change can touch: it read the decision, or shares a content word with its old or new text. */
export function mayBeAffected(
  past: { read: ReadonlySet<string>; words: ReadonlySet<string> },
  changed: ReadonlySet<string>,
  texts: ReadonlySet<string>,
): { read: boolean; words: boolean } {
  return {
    read: [...changed].some((id) => past.read.has(id)),
    words: [...texts].some((w) => past.words.has(w)),
  };
}

export async function recall(): Promise<RecallRow[]> {
  const inputs = loadInputs().filter((c) => c.dataset === 'transfer' || c.dataset === 'confirm');
  const groups = [...new Set(inputs.map((c) => c.group))];
  const first = (g: string) => inputs.find((c) => c.group === g)!.decisions[0]!.text;
  const record: DecisionOnRecord[] = groups.map((g) => ({ id: g, text: first(g), source: 'confluence' }));
  const judge = async (i: number, on: DecisionOnRecord[]) => {
    const c = inputs[i % inputs.length]!;
    const { evidence: plan } = await buildPlanEvidence(TENANT, 'agent', c.plan, AS_OF);
    const seen = on
      .map((d) => ({ d, s: overlapScore(c.plan, d.text) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 5)
      .map((x) => x.d);
    const { result, receipt } = await tryPlan({
      plan,
      record: await Promise.all(seen.map(evidenceOf)),
      now: NOW,
    });
    return {
      file: {
        plan_id: `p${i}`,
        author: 'agent',
        plan: plan.extractedText,
        verdict: result.verdict,
        receipt,
        vocabulary: 'team' as const,
        as_of: AS_OF,
        but_for: null,
        conflicts: result.conflicts,
        followed: result.followed,
        disputes: result.disputes,
        record: seen,
      },
      read: new Set(seen.map((d) => d.id)),
      words: tokens(plan.extractedText),
    };
  };
  const out: RecallRow[] = [];
  for (const size of SIZES) {
    const docketOn = (on: DecisionOnRecord[]) =>
      Promise.all(Array.from({ length: size }, (_, i) => judge(i, on)));
    const whole = await docketOn(record);
    let affected = 0;
    let byRead = 0;
    let byWords = 0;
    let tried = 0;
    const missed: string[] = [];
    const changes = groups.flatMap((g) => {
      // The family's own second decision when it has one, else the rule is withdrawn.
      const other = inputs.find((c) => c.group === g && c.decisions.length > 1)?.decisions[1]?.text;
      return [
        { kind: 'withdraw' as const, id: g },
        // The family's rule arrives only now: no ruling can have read it.
        { kind: 'add' as const, decision: record.find((d) => d.id === g)! },
        ...(other && other !== first(g) ? [{ kind: 'amend' as const, id: g, text: other }] : []),
      ];
    });
    for (const change of changes) {
      const id = change.kind === 'add' ? change.decision.id : change.id;
      const before = change.kind === 'add' ? record.filter((d) => d.id !== id) : record;
      const docket = change.kind === 'add' ? await docketOn(before) : whole;
      const next = amendRecord(before, change, LATER);
      const changed = changedIds(before, next);
      const texts = new Set(
        [...before, ...next].filter((d) => changed.has(d.id)).flatMap((d) => [...tokens(d.text)]),
      );
      for (const past of docket) {
        const now = await retryCase(past.file as never, changed, next, LATER);
        const effect = impactOf(past.file as never, now).effect;
        const hit = mayBeAffected(past, changed, texts);
        if (hit.read || hit.words) tried++;
        if (effect === 'none') continue;
        affected++;
        if (hit.read) byRead++;
        if (hit.read || hit.words) byWords++;
        else missed.push(`${past.file.plan_id} after ${change.kind} ${id}`);
      }
    }
    out.push({ size, changes: changes.length, affected, byRead: rate(byRead, affected), byWords: rate(byWords, affected), tried: rate(tried, size * changes.length), missed }); // prettier-ignore
  }
  return out;
}

if (process.argv.includes('--scale-part')) {
  const part = process.argv.at(-1);
  process.stdout.write(JSON.stringify(part === 'recall' ? await recall() : await retrieval()));
}
