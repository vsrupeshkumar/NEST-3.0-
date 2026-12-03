/**
 * Contradiction head-to-head: the engine and every approach-class baseline on
 * the same scenarios. Baseline thresholds are tuned on the dev split only and
 * then frozen for held-out and the unseen probe. Shared by the CLI
 * (`npm run bench:compare`) and the CI gate (tests/unit/competitive-gate.test.ts).
 */
import {
  confusion,
  runScenario,
  type Confusion,
  type Dataset,
  type Scenario,
  type ScenarioOutcome,
} from './harness';
import { BASELINES } from './baselines';
import type { ContinuityBenchConfig } from './continuity-bench';

export interface HeadToHeadRow {
  method: string;
  emulates: string;
  threshold: number | null;
  splits: Record<'dev' | 'heldout' | 'unseen', Confusion>;
}

/** A second, differently shaped synthetic org set, never used while designing the method. */
export const HELDOUT_CONTINUITY: ContinuityBenchConfig = {
  orgs: 30,
  people: 20,
  subjects: 40,
  echoRate: 0.25,
  seed: 99,
};

function asOutcome(s: Scenario, predicted: boolean): ScenarioOutcome {
  return {
    scenario: s,
    engineStatus: predicted ? 'PREDICTED' : 'NOT',
    predictedContradiction: predicted,
    types: [],
  };
}

export function contradictionHeadToHead(dataset: Dataset, probe: Dataset): HeadToHeadRow[] {
  const splits = {
    dev: dataset.scenarios.filter((s) => s.split === 'dev'),
    heldout: dataset.scenarios.filter((s) => s.split === 'heldout'),
    unseen: probe.scenarios,
  };
  const score = (pred: (s: Scenario) => boolean) =>
    ({
      dev: confusion(splits.dev.map((s) => asOutcome(s, pred(s)))),
      heldout: confusion(splits.heldout.map((s) => asOutcome(s, pred(s)))),
      unseen: confusion(splits.unseen.map((s) => asOutcome(s, pred(s)))),
    }) as HeadToHeadRow['splits'];

  const rows: HeadToHeadRow[] = [
    {
      method: 'ContextCourt engine',
      emulates: '—',
      threshold: null,
      splits: score((s) => runScenario(s).predictedContradiction),
    },
  ];
  for (const b of BASELINES) {
    let best = b.grid[0]!;
    let bestF1 = -1;
    for (const t of b.grid) {
      const f1 = confusion(splits.dev.map((s) => asOutcome(s, b.predict(s, t)))).f1;
      if (f1 > bestF1) {
        bestF1 = f1;
        best = t;
      }
    }
    rows.push({
      method: b.name,
      emulates: b.emulates,
      threshold: b.grid.length > 1 ? best : null,
      splits: score((s) => b.predict(s, best)),
    });
  }
  return rows;
}
