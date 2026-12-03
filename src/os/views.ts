/**
 * PRESENT: intent-driven interface composition.
 *
 * The loop never generates markup or code. It composes a view spec from a
 * fixed registry of components, validated by schema; the UI renders only
 * registered components, and every action inside one goes through the same
 * gated calls as everywhere else. An unknown or malformed component is
 * dropped, never rendered.
 */
import { z } from 'zod';
import type { Run } from './engine';

export const componentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('run_monitor'), runId: z.string() }),
  z.object({ type: z.literal('approval'), runId: z.string(), stepId: z.string() }),
  z.object({ type: z.literal('fact_timeline'), subject: z.string(), at: z.string().optional() }),
  z.object({ type: z.literal('conflicts'), runId: z.string(), stepId: z.string() }),
  z.object({ type: z.literal('source_quality'), runId: z.string(), stepId: z.string() }),
  z.object({ type: z.literal('repair_plan'), runId: z.string(), stepId: z.string() }),
  z.object({ type: z.literal('health'), runId: z.string() }),
  z.object({ type: z.literal('trace'), runId: z.string() }),
]);
export type ViewComponent = z.infer<typeof componentSchema>;

export interface ViewSpec {
  title: string;
  layout: 'workspace' | 'review' | 'monitor' | 'timeline';
  components: ViewComponent[];
}

/** Keep only valid, registered components. */
export function validateView(raw: {
  title: string;
  layout: ViewSpec['layout'];
  components: unknown[];
}): ViewSpec {
  return {
    title: raw.title.slice(0, 120),
    layout: raw.layout,
    components: raw.components.flatMap((c) => {
      const r = componentSchema.safeParse(c);
      return r.success ? [r.data] : [];
    }),
  };
}

/** The most useful view for this run, given what it is for and where it stands. */
export function composeView(run: Run): ViewSpec {
  const waiting = Object.values(run.steps).filter((s) => s.status === 'awaiting_approval');
  const has = (id: string) => run.steps[id]?.status === 'succeeded';
  const parts: unknown[] = [];
  // A decision waiting on a person comes first: that is what the reader must act on.
  for (const w of waiting) parts.push({ type: 'approval', runId: run.id, stepId: w.id });
  switch (run.intent.kind) {
    case 'investigate':
      parts.push({ type: 'run_monitor', runId: run.id });
      if (has('repair')) parts.push({ type: 'repair_plan', runId: run.id, stepId: 'repair' });
      if (has('context')) parts.push({ type: 'conflicts', runId: run.id, stepId: 'context' });
      if (has('quality')) parts.push({ type: 'source_quality', runId: run.id, stepId: 'quality' });
      parts.push({ type: 'trace', runId: run.id });
      return validateView({
        title: `Investigation of ${run.intent.issueKey}`,
        layout: waiting.length ? 'review' : 'workspace',
        components: parts,
      });
    case 'history':
      parts.push({
        type: 'fact_timeline',
        subject: run.intent.subject,
        ...(run.intent.at ? { at: run.intent.at } : {}),
      });
      if (has('context')) parts.push({ type: 'conflicts', runId: run.id, stepId: 'context' });
      return validateView({
        title: `History of “${run.intent.subject}”`,
        layout: 'timeline',
        components: parts,
      });
    case 'health':
      parts.push({ type: 'health', runId: run.id }, { type: 'run_monitor', runId: run.id });
      return validateView({ title: 'Health', layout: 'monitor', components: parts });
    case 'repair':
      parts.push({ type: 'run_monitor', runId: run.id });
      if (has('repair')) parts.push({ type: 'repair_plan', runId: run.id, stepId: 'repair' });
      return validateView({ title: 'Repair the record', layout: 'workspace', components: parts });
  }
}
