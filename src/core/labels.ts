/**
 * Human labels on findings, and the precision they imply.
 *
 * The benchmark is synthetic; labels are how a team measures ContextCourt on
 * its OWN data. Each finding gets one current label per person (latest wins);
 * precision is reported per detection type with a 95 % Wilson interval, so a
 * handful of labels is shown as the wide, uncertain estimate it is.
 */
import { wilsonInterval } from './stats';
import type { DetectionType, Finding } from './types';

export type FindingLabel = 'correct' | 'false_alarm';

export interface StoredLabel {
  tenantId: string;
  findingId: string;
  type: DetectionType;
  status: Finding['status'];
  label: FindingLabel;
  labeledBy: string;
  labeledAt: string;
}

export interface PrecisionRow {
  key: string;
  /** Findings with at least one label. */
  n: number;
  correct: number;
  falseAlarms: number;
  precision: number | null;
  interval: { lo: number; hi: number } | null;
}

export interface LabelStats {
  overall: PrecisionRow;
  byType: PrecisionRow[];
  labels: number;
  labelers: number;
}

/** A finding counts as correct when most of its labelers say so (ties count as a false alarm). */
function verdictPerFinding(labels: StoredLabel[]): Map<string, { type: string; correct: boolean }> {
  const by = new Map<string, { type: string; yes: number; no: number }>();
  for (const l of labels) {
    const e = by.get(l.findingId) ?? { type: l.type, yes: 0, no: 0 };
    if (l.label === 'correct') e.yes += 1;
    else e.no += 1;
    by.set(l.findingId, e);
  }
  return new Map([...by].map(([id, e]) => [id, { type: e.type, correct: e.yes > e.no }]));
}

function row(key: string, verdicts: Array<{ correct: boolean }>): PrecisionRow {
  const n = verdicts.length;
  const correct = verdicts.filter((v) => v.correct).length;
  return {
    key,
    n,
    correct,
    falseAlarms: n - correct,
    precision: n ? correct / n : null,
    interval: n ? wilsonInterval(correct, n) : null,
  };
}

export function labelStats(labels: StoredLabel[]): LabelStats {
  const verdicts = verdictPerFinding(labels);
  const all = [...verdicts.values()];
  const types = [...new Set(all.map((v) => v.type))].sort();
  return {
    overall: row('all', all),
    byType: types.map((t) =>
      row(
        t,
        all.filter((v) => v.type === t),
      ),
    ),
    labels: labels.length,
    labelers: new Set(labels.map((l) => l.labeledBy)).size,
  };
}
