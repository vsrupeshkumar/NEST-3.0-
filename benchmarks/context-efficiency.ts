/**
 * Token-efficiency benchmark for context packs.
 *
 * Real Jira issues carry far more text than claims: acknowledgements, status
 * changes, logs, meeting notes. This benchmark takes every labeled scenario,
 * surrounds its two claims with 4–10 ordinary Jira comments drawn
 * deterministically from a fixed list (NOISE below, none of which states a
 * rule), and measures:
 *
 *  - tokens in scope (everything) vs tokens sent (the context pack);
 *  - verdict preservation: the engine on the pack alone reaches the same
 *    status and findings as on the full context;
 *  - accuracy on the pack: precision / recall / FPR against the labels;
 *  - robustness: whether the chatter changed the full-context verdict.
 *
 * CLI: benchmarks/context-efficiency-cli.ts (npm run bench:context).
 */
import { analyze, resetFindingIds } from '../src/core/contradiction';
import { buildContextPack } from '../src/core/contextPack';
import { normalizeAll, resetPropositionIds } from '../src/core/normalizer';
import type { EvidenceRecord, SourceSystem } from '../src/core/types';
import type { Dataset, Scenario } from './harness';

export const NOISE = [
  'Thanks, looks good to me.',
  'Moved to In Progress.',
  'Can we sync on this tomorrow at 10?',
  'Deploy log: build 4102 passed; health check 200 OK on 12 of 12 nodes after the rollout.',
  'Attached the screenshot from staging.',
  'Reassigning to Priya while I am out next week.',
  '+1',
  'Meeting notes: walked through the invoice export, the CSV columns and the date format. Follow-ups are in the doc.',
  'Linked the pull request feature/vendor-export (#2231).',
  'QA pass on Chrome and Safari; the Firefox run is scheduled.',
  'Stack trace from the last run: TimeoutError at fetchInvoices (client.ts:88) after 30000 ms, retried 3 times.',
  'Updated the estimate to 3 points.',
];

const NOW = new Date('2026-10-28T00:00:00Z');

function ev(id: string, text: string, system: SourceSystem, s: Partial<Scenario> = {}): EvidenceRecord {
  return {
    id,
    tenantId: 'bench',
    sourceSystem: system,
    sourceObjectId: id,
    canonicalUrl: null,
    extractedText: text,
    sourceVersion: 'v1',
    observedAt: '2026-10-01T00:00:00Z',
    sourceUpdatedAt: '2026-10-01T00:00:00Z',
    contentDigest: `d-${id}`,
    accessContext: { userId: 'u1', retrievedVia: system },
    extractionMethod: 'text_pattern',
    verification: s.restricted ? 'access-restricted' : 'unverified',
    staleness: s.stale ? 'stale' : 'current',
  };
}

/** Deterministic noise: 4–10 comments, rotated by scenario index. */
export function noiseFor(index: number): string[] {
  const count = 4 + (index % 7);
  return Array.from({ length: count }, (_, k) => NOISE[(index * 5 + k * 7) % NOISE.length]!);
}

function analyzeSet(evidence: EvidenceRecord[]) {
  resetPropositionIds();
  resetFindingIds();
  const propositions = normalizeAll(evidence);
  return {
    propositions,
    result: analyze({ tenantId: 'bench', evidence, propositions, affectedWork: [], now: NOW }),
  };
}

export interface EfficiencyReport {
  scenarios: number;
  tokensInScope: number;
  tokensSent: number;
  reduction: number;
  verdictPreserved: number;
  noiseChangedVerdict: number;
  pack: { tp: number; fp: number; fn: number; tn: number; precision: number; recall: number; fpr: number };
}

export function runEfficiency(dataset: Dataset): EfficiencyReport {
  let inScope = 0;
  let sent = 0;
  let preserved = 0;
  let noiseChanged = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  dataset.scenarios.forEach((s, i) => {
    const claims: EvidenceRecord[] = [];
    if (s.policy) claims.push(ev(`${s.id}-p`, s.policy, 'confluence', s));
    if (s.implementation) claims.push(ev(`${s.id}-i`, s.implementation, 'jira', s));
    const clean = analyzeSet(claims).result.status;

    const noise = noiseFor(i).map((t, k) => ev(`${s.id}-n${k}`, t, 'jira'));
    const evidence = [...claims.slice(0, 1), ...noise.slice(0, 2), ...claims.slice(1), ...noise.slice(2)];
    const { propositions, result } = analyzeSet(evidence);
    if (result.status !== clean) noiseChanged += 1;

    const pack = buildContextPack({
      evidence,
      propositions,
      findings: result.findings,
      fullStatus: result.status,
    });
    inScope += pack.tokensInScope;
    sent += pack.tokensSent;
    if (pack.verdictPreserved) preserved += 1;

    const sentIds = new Set(pack.items.filter((it) => it.decision === 'sent').map((it) => it.evidenceId));
    const packStatus = analyzeSet(evidence.filter((e) => sentIds.has(e.id))).result.status;
    const predicted = packStatus === 'VERIFIED_CONTRADICTION';
    const truth = s.label === 'CONTRADICTION';
    if (truth && predicted) tp += 1;
    else if (!truth && predicted) fp += 1;
    else if (truth) fn += 1;
    else tn += 1;
  });
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return {
    scenarios: dataset.scenarios.length,
    tokensInScope: inScope,
    tokensSent: sent,
    reduction: inScope ? 1 - sent / inScope : 0,
    verdictPreserved: preserved,
    noiseChangedVerdict: noiseChanged,
    pack: { tp, fp, fn, tn, precision, recall, fpr: fp + tn ? fp / (fp + tn) : 0 },
  };
}
