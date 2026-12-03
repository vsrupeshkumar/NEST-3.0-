/**
 * Collective-memory calls for the UI: the Forge resolvers when live, the
 * in-browser MemoryService when in sandbox. Same shapes either way.
 */
import { invoke } from './bridge';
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

export async function searchMemory(sandbox: boolean, query: string): Promise<MemorySearchView> {
  if (sandbox) return (await sandboxSearchMemory(query)) as unknown as MemorySearchView;
  return invoke<MemorySearchView>('searchMemory', { query });
}

export async function memoryOverview(sandbox: boolean): Promise<MemoryOverviewView> {
  if (sandbox) return (await sandboxMemoryOverview()) as unknown as MemoryOverviewView;
  return invoke<MemoryOverviewView>('memoryOverview');
}

export async function decisionTrace(sandbox: boolean, issueKey: string): Promise<TraceView | null> {
  if (sandbox) return ((await sandboxDecisionTrace(issueKey)) as unknown as TraceView) ?? null;
  const r = await invoke<TraceView & { status: string }>('getDecisionTrace', { issueKey });
  return r.status === 'OK' ? r : null;
}

export async function replayTrace(sandbox: boolean, issueKey: string): Promise<ReplayView | null> {
  if (sandbox) {
    const r = await sandboxReplayTrace(issueKey);
    return r ? { ...r, replayStatus: r.status, status: 'OK' } : null;
  }
  const r = await invoke<ReplayView>('replayDecisionTrace', { issueKey });
  return r.status === 'OK' ? r : null;
}

/** Sandbox only: what the Jira comment trigger does on a live site. */
export async function simulateComment(issueKey: string): Promise<void> {
  await sandboxSimulateComment(issueKey);
}
