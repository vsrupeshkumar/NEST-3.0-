/**
 * Collective-memory calls for the UI: the MemoryService of the local engine,
 * running in this tab.
 */
import {
  sandboxDecisionTrace,
  sandboxMemoryOverview,
  sandboxReplayTrace,
  sandboxSearchMemory,
  sandboxSimulateComment,
} from './sandbox/sandboxEngine';
import type { MemoryTotalsView, PrecedentView, TraceView } from './types';

export interface MemoryHitView {
  precedent: PrecedentView;
  relevance: number;
  matchedTerms: string[];
}
export interface MemorySearchView {
  query: string;
  hits: MemoryHitView[];
  gap: string | null;
}
export interface MemoryOverviewView {
  stats: MemoryTotalsView;
  shared: number;
  private: number;
  precedents: PrecedentView[];
  drift: Array<{ issueKey: string; changedAt: string; event: string; by: string | null }>;
}
export interface ReplayView {
  traceId: string;
  snapshotIntact: boolean;
  reproduced: boolean;
  findingCount: number;
  replayStatus?: string;
  status: string;
}

export async function searchMemory(query: string): Promise<MemorySearchView> {
  return (await sandboxSearchMemory(query)) as unknown as MemorySearchView;
}

export async function memoryOverview(): Promise<MemoryOverviewView> {
  return (await sandboxMemoryOverview()) as unknown as MemoryOverviewView;
}

export async function decisionTrace(issueKey: string): Promise<TraceView | null> {
  return ((await sandboxDecisionTrace(issueKey)) as unknown as TraceView) ?? null;
}

export async function replayTrace(issueKey: string): Promise<ReplayView | null> {
  const r = await sandboxReplayTrace(issueKey);
  return r ? { ...r, replayStatus: r.status, status: 'OK' } : null;
}

/** What a new comment on a case does: the drift watch re-weighs it. */
export async function simulateComment(issueKey: string): Promise<void> {
  await sandboxSimulateComment(issueKey);
}
