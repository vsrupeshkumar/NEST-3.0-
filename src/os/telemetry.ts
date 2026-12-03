/**
 * Observability from the run record and its event stream. Nothing here is
 * sampled or estimated: every number is computed from stored runs.
 *
 * Spans follow the OpenTelemetry GenAI agent conventions (`invoke_agent`,
 * `execute_tool`, `gen_ai.*` attributes), which are still marked Development,
 * so names may change upstream. `toOtlpJson` emits the OTLP/JSON trace format
 * a collector accepts.
 */
import type { Run, RunEvent } from './engine';
import { fnv } from './store';

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  start: string;
  end: string | null;
  status: 'OK' | 'ERROR' | 'UNSET';
  attributes: Record<string, string | number | boolean>;
}

const hex = (s: string, len: number) => {
  let out = '';
  for (let i = 0; out.length < len; i++) out += fnv(`${s}#${i}`).toString(16).padStart(8, '0');
  return out.slice(0, len);
};

export function runSpans(run: Run): Span[] {
  const traceId = hex(run.id, 32);
  const root = hex(`${run.id}:root`, 16);
  const ends = Object.values(run.steps)
    .map((s) => s.endedAt)
    .filter((x): x is string => !!x)
    .sort();
  const spans: Span[] = [
    {
      traceId,
      spanId: root,
      parentSpanId: null,
      name: `invoke_agent ContextCourt ${run.plan.template}`,
      start: run.createdAt,
      end: ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.state) ? (ends.at(-1) ?? run.updatedAt) : null,
      status: run.state === 'SUCCEEDED' ? 'OK' : run.state === 'FAILED' ? 'ERROR' : 'UNSET',
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': 'ContextCourt',
        'contextcourt.run.id': run.id,
        'contextcourt.run.state': run.state,
        'contextcourt.intent.kind': run.intent.kind,
        'contextcourt.budget.used': run.budget.used,
      },
    },
  ];
  for (const s of Object.values(run.steps)) {
    if (!s.startedAt) continue;
    spans.push({
      traceId,
      spanId: hex(`${run.id}:${s.id}`, 16),
      parentSpanId: root,
      name: `execute_tool ${s.skill}`,
      start: s.startedAt,
      end: s.endedAt,
      status: s.status === 'succeeded' ? 'OK' : ['dead', 'failed'].includes(s.status) ? 'ERROR' : 'UNSET',
      attributes: {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': s.skill,
        'gen_ai.agent.name': s.agent,
        'contextcourt.skill.version': s.skillVersion,
        'contextcourt.step.attempts': s.attempts,
        'contextcourt.step.status': s.status,
        'contextcourt.policy.rules': (s.decision?.ruleIds ?? []).join(','),
        'contextcourt.approved_by': s.approval?.by ?? '',
        ...(s.error ? { 'error.type': s.error.slice(0, 120) } : {}),
      },
    });
  }
  return spans;
}

const nanos = (iso: string | null) => (iso ? `${BigInt(Date.parse(iso)) * 1_000_000n}` : undefined);

/** OTLP/JSON (ExportTraceServiceRequest) for one or more runs. */
export function toOtlpJson(runs: Run[]): unknown {
  const attr = (k: string, v: string | number | boolean) => ({
    key: k,
    value:
      typeof v === 'number'
        ? Number.isInteger(v)
          ? { intValue: String(v) }
          : { doubleValue: v }
        : typeof v === 'boolean'
          ? { boolValue: v }
          : { stringValue: v },
  });
  return {
    resourceSpans: [
      {
        resource: { attributes: [attr('service.name', 'contextcourt-operating-loop')] },
        scopeSpans: [
          {
            scope: { name: 'contextcourt.os', version: '1' },
            spans: runs.flatMap(runSpans).map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
              name: s.name,
              kind: 1,
              startTimeUnixNano: nanos(s.start),
              endTimeUnixNano: nanos(s.end ?? s.start),
              attributes: Object.entries(s.attributes).map(([k, v]) => attr(k, v)),
              status: { code: s.status === 'OK' ? 1 : s.status === 'ERROR' ? 2 : 0 },
            })),
          },
        ],
      },
    ],
  };
}

function pct(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

export interface LoopMetrics {
  runs: number;
  byState: Record<string, number>;
  completionRate: number | null;
  steps: number;
  stepFailureRate: number | null;
  retries: number;
  deadLetters: number;
  humanInterventions: number;
  policyDenials: number;
  toolCalls: number;
  latencyMs: { p50: number | null; p95: number | null };
  bySkill: Array<{ skill: string; calls: number; failures: number; p95: number | null }>;
  /** Run success over the window, against a 95% objective. */
  slo: { objective: number; achieved: number | null; errorBudgetLeft: number | null };
}

export function loopMetrics(runs: Run[], events: RunEvent[]): LoopMetrics {
  const finished = runs.filter((r) => ['SUCCEEDED', 'FAILED'].includes(r.state));
  const steps = runs.flatMap((r) => Object.values(r.steps)).filter((s) => s.attempts > 0);
  const failed = steps.filter((s) => s.status === 'dead');
  const byState: Record<string, number> = {};
  for (const r of runs) byState[r.state] = (byState[r.state] ?? 0) + 1;
  const skills = new Map<string, { calls: number; failures: number; d: number[] }>();
  for (const s of steps) {
    const m = skills.get(s.skill) ?? { calls: 0, failures: 0, d: [] };
    m.calls += s.attempts;
    if (s.status === 'dead') m.failures += 1;
    if (s.durationMs !== null) m.d.push(s.durationMs);
    skills.set(s.skill, m);
  }
  const achieved = finished.length
    ? finished.filter((r) => r.state === 'SUCCEEDED').length / finished.length
    : null;
  const objective = 0.95;
  return {
    runs: runs.length,
    byState,
    completionRate: achieved,
    steps: steps.length,
    stepFailureRate: steps.length ? failed.length / steps.length : null,
    retries: events.filter((e) => e.type === 'step_retry_scheduled').length,
    deadLetters: runs.reduce((t, r) => t + r.deadLetters.length, 0),
    humanInterventions: events.filter((e) =>
      ['step_approved', 'step_rejected', 'run_cancelled'].includes(e.type),
    ).length,
    policyDenials: events.filter((e) => e.type === 'step_denied').length,
    toolCalls: runs.reduce((t, r) => t + r.budget.used, 0),
    latencyMs: {
      p50: pct(
        steps.map((s) => s.durationMs ?? 0),
        50,
      ),
      p95: pct(
        steps.map((s) => s.durationMs ?? 0),
        95,
      ),
    },
    bySkill: [...skills.entries()]
      .map(([skill, m]) => ({ skill, calls: m.calls, failures: m.failures, p95: pct(m.d, 95) }))
      .sort((a, b) => a.skill.localeCompare(b.skill)),
    slo: {
      objective,
      achieved,
      // Share of the allowed failure budget still unspent (1 = untouched, <0 = blown).
      errorBudgetLeft: achieved === null ? null : 1 - (1 - achieved) / (1 - objective),
    },
  };
}
