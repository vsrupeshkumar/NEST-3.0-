/**
 * Runs one engine over the datasets and writes what it ruled, one row per case.
 *
 * It never reads a label: `loadInputs` drops every field that says what the
 * answer should be before the engine sees a case, and only the scorer
 * (score.ts) joins the labels back. The engine is loaded from a folder, so the
 * original engine and the working tree run through exactly the same code here.
 *
 *   vite-node benchmarks/contextcon/predict.ts <engine root> <engine name> <out.jsonl>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const HERE = import.meta.dirname;
export const REPO = resolve(HERE, '../..');
export const AS_OF = '2026-12-23T00:00:00Z';

export interface CaseInput {
  dataset: 'natural' | 'targeted' | 'holdout' | 'transfer' | 'confirm';
  id: string;
  group: string;
  decisions: Array<{ id: string; text: string }>;
  plan: string;
}
export interface Row {
  engine: string;
  dataset: string;
  group: string;
  id: string;
  asOf: string;
  verdict: string;
  /** Decisions quoted against the plan, or that it was found to follow. */
  cited: string[];
  reasons: string[];
  receipt: string;
  ms: number;
  error: string | null;
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

export function loadInputs(): CaseInput[] {
  const legacy = read(resolve(REPO, 'benchmarks/plan-natural-set.json')) as Array<{
    id: string;
    set: 'natural' | 'targeted' | 'holdout';
    category: string;
    decisions: string[];
    plan: string;
  }>;
  const fresh = (['transfer', 'confirm'] as const).flatMap((dataset) =>
    (
      read(resolve(HERE, `fixtures/${dataset}.json`)) as {
        cases: Array<{ id: string; group: string; decisions: CaseInput['decisions']; plan: string }>;
      }
    ).cases.map(({ id, group, decisions, plan }) => ({ dataset, id, group, decisions, plan })),
  );
  return [
    ...legacy.map((c) => ({
      dataset: c.set,
      id: c.id,
      group: c.category,
      decisions: c.decisions.map((text, i) => ({ id: `DEC-${i + 1}`, text })),
      plan: c.plan,
    })),
    ...fresh,
  ];
}

export async function predict(root: string, engine: string): Promise<Row[]> {
  const load = (p: string) => import(/* @vite-ignore */ pathToFileURL(resolve(root, p)).href);
  const { buildPlanEvidence } = (await load(
    'src/core/planCheck.ts',
  )) as typeof import('../../src/core/planCheck');
  const { tryPlan } = (await load('src/meko/caseFile.ts')) as typeof import('../../src/meko/caseFile');
  const { TENANT, evidenceOf, safeDecision } = (await load(
    'src/meko/record.ts',
  )) as typeof import('../../src/meko/record');
  const rows: Row[] = [];
  for (const c of loadInputs()) {
    const base = { engine, dataset: c.dataset, group: c.group, id: c.id, asOf: AS_OF };
    const t = performance.now();
    try {
      const { evidence } = await buildPlanEvidence(TENANT, 'agent', c.plan, AS_OF);
      const { result, receipt } = await tryPlan({
        plan: evidence,
        record: await Promise.all(
          c.decisions.map((d) => evidenceOf(safeDecision({ ...d, source: 'confluence' }))),
        ),
        now: new Date(AS_OF),
      });
      rows.push({
        ...base,
        verdict: result.verdict,
        cited: [
          ...new Set([
            ...result.conflicts.map((x) => x.decisionEvidenceId),
            ...result.disputes.flatMap((x) => x.evidenceIds),
            ...result.followed.map((x) => x.decisionEvidenceId),
            ...result.exceptions.map((x) => x.rule.evidenceId),
          ]),
        ].sort(),
        reasons: result.conflicts.map((x) => `${x.level}: ${x.reason}`),
        receipt,
        ms: Math.round((performance.now() - t) * 1000) / 1000,
        error: null,
      });
    } catch (e) {
      rows.push({
        ...base,
        verdict: 'ERROR',
        cited: [],
        reasons: [],
        receipt: '',
        ms: Math.round((performance.now() - t) * 1000) / 1000,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return rows;
}

if (process.argv[1]?.endsWith('predict.ts') || process.argv.some((a) => a.endsWith('.jsonl'))) {
  const [root, engine, out] = process.argv.slice(-3) as [string, string, string];
  const rows = await predict(resolve(root), engine);
  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  console.log(`${engine}: ${rows.length} rows, ${rows.filter((r) => r.error).length} errors -> ${out}`);
}
