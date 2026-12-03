/**
 * Feature-flag debt.
 *
 * A flag that outlives its decision is debt: it keeps serving variants that
 * a person has already ruled on, keeps a code path alive, and lets the
 * product drift from the recorded decision. This scan reads the experiment
 * register (and, where recorded, exposure counts) and lists every flag that
 * has become debt, with the specific reason and how long it has been owed.
 *
 * It cannot see source code. "The flag is still referenced in code" needs a
 * repository scan, which this module does not claim to do.
 */
import type { Experiment } from './experiments';

export type FlagDebtKind =
  /** Decided, but the winning plan was never applied to the flag provider. */
  | 'decided_not_applied'
  /** Stopped without a decision: traffic is split with nobody ruling on it. */
  | 'stopped_undecided'
  /** Running well past the sample its plan needed. */
  | 'running_past_plan'
  /** Launch approval requested and never given. */
  | 'launch_approval_stale'
  /** Two open experiments drive the same flag key: their assignments collide. */
  | 'flag_key_collision';

export interface FlagDebtItem {
  kind: FlagDebtKind;
  experimentId: string;
  flagKey: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  /** Days past the grace period (0 for collisions). */
  daysOwed: number;
  detail: string;
  action: string;
}

export interface FlagDebtReport {
  items: FlagDebtItem[];
  scanned: number;
  summary: Record<FlagDebtKind, number>;
  limits: string;
}

export interface FlagDebtOptions {
  /** Days a decided/stopped/pending experiment may wait before it counts as debt. */
  graceDays?: number;
  /** Running experiments are debt beyond this multiple of their planned sample. */
  overrunFactor?: number;
}

const DAY = 86_400_000;
const OPEN = new Set(['PENDING_LAUNCH_APPROVAL', 'RUNNING', 'STOPPED']);

function daysSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, (now.getTime() - t) / DAY);
}

/**
 * @param samplesPerArm smallest exposed count across arms, per experiment id
 *   (from recorded observations); experiments without counts are not judged
 *   on overrun.
 */
export function scanFlagDebt(
  experiments: Experiment[],
  now: Date = new Date(),
  samplesPerArm: Record<string, number> = {},
  opts: FlagDebtOptions = {},
): FlagDebtReport {
  const grace = opts.graceDays ?? 14;
  const overrun = opts.overrunFactor ?? 1.5;
  const items: FlagDebtItem[] = [];
  const owed = (d: number | null) => (d === null ? null : Math.floor(d - grace));

  for (const e of experiments) {
    const key = e.contract.flagKey;
    if (e.state === 'DECIDED' && e.decision && e.flag && !e.flag.applied) {
      const d = owed(daysSince(e.decision.decidedAt, now));
      if (d !== null && d >= 0)
        items.push({
          kind: 'decided_not_applied',
          experimentId: e.id,
          flagKey: key,
          severity: 'HIGH',
          daysOwed: d,
          detail: `Decided "${e.decision.winner}" but the ${e.flag.provider} flag still serves the old split.`,
          action: `Apply the sealed plan (an approver applies it), then remove the losing code path.`,
        });
    }
    if (e.state === 'STOPPED' && !e.decision) {
      const d = owed(daysSince(e.stoppedAt, now));
      if (d !== null && d >= 0)
        items.push({
          kind: 'stopped_undecided',
          experimentId: e.id,
          flagKey: key,
          severity: 'MEDIUM',
          daysOwed: d,
          detail: 'Stopped, but nobody has decided which variant ships.',
          action: 'Read out and decide, or cancel and remove the flag.',
        });
    }
    if (e.state === 'PENDING_LAUNCH_APPROVAL') {
      const d = owed(daysSince(e.createdAt, now));
      if (d !== null && d >= 0)
        items.push({
          kind: 'launch_approval_stale',
          experimentId: e.id,
          flagKey: key,
          severity: 'LOW',
          daysOwed: d,
          detail: 'Launch approval was requested and never given.',
          action: 'Approve, reject, or cancel the experiment.',
        });
    }
    const n = samplesPerArm[e.id];
    if (
      e.state === 'RUNNING' &&
      n !== undefined &&
      e.plannedSamplePerArm > 0 &&
      n > e.plannedSamplePerArm * overrun
    ) {
      items.push({
        kind: 'running_past_plan',
        experimentId: e.id,
        flagKey: key,
        severity: 'MEDIUM',
        daysOwed: 0,
        detail: `${n.toLocaleString('en-US')} per arm against a plan of ${e.plannedSamplePerArm.toLocaleString('en-US')} (${(n / e.plannedSamplePerArm).toFixed(1)}×).`,
        action: 'Read out: the always-valid test is already powered for this effect.',
      });
    }
  }

  const byKey = new Map<string, Experiment[]>();
  for (const e of experiments)
    if (OPEN.has(e.state)) byKey.set(e.contract.flagKey, [...(byKey.get(e.contract.flagKey) ?? []), e]);
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    for (const e of list)
      items.push({
        kind: 'flag_key_collision',
        experimentId: e.id,
        flagKey: key,
        severity: 'HIGH',
        daysOwed: 0,
        detail: `${list.length} open experiments drive flag "${key}": ${list.map((x) => x.id).join(', ')}.`,
        action: 'Give each experiment its own flag, or cancel all but one.',
      });
  }

  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  items.sort(
    (a, b) =>
      rank[a.severity] - rank[b.severity] ||
      b.daysOwed - a.daysOwed ||
      a.experimentId.localeCompare(b.experimentId),
  );
  const summary: Record<FlagDebtKind, number> = {
    decided_not_applied: 0,
    stopped_undecided: 0,
    running_past_plan: 0,
    launch_approval_stale: 0,
    flag_key_collision: 0,
  };
  for (const i of items) summary[i.kind] += 1;
  return {
    items,
    scanned: experiments.length,
    summary,
    limits: 'Reads the experiment register only; it does not scan source code for flag references.',
  };
}
