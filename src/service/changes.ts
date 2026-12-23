/**
 * Source-change handling ("drift watch").
 *
 * When an issue's context changes (a new comment, an edit), the change is
 * recorded on the issue's decision trace and every applied ruling on the
 * issue is marked due for re-hearing: a settled conflict is re-checked
 * before it is shown as settled again. When a decision page changes, every
 * issue whose record cited that page is marked due the same way. Only the
 * change itself is read here, never content.
 */
import { MemoryService } from '../memory/service';
import type { KvsLike } from '../storage/caseStore';
import { KvsResolutionStore } from '../storage/resolutionStore';

export interface ContextChange {
  tenantId: string;
  issueKey: string;
  /** What happened, e.g. `commented` or `updated`. */
  event: string;
  by: string | null;
}

const ISSUE_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

/** Record an issue's context change and mark its applied rulings due. */
export async function recordContextChange(
  kvsClient: KvsLike,
  change: ContextChange,
  now: Date = new Date(),
): Promise<boolean> {
  if (!change.tenantId || !ISSUE_KEY.test(change.issueKey)) return false;
  await new MemoryService(kvsClient).markContextChanged(
    change.tenantId,
    change.issueKey,
    change.event,
    change.by,
  );
  await new KvsResolutionStore(kvsClient).markDue(change.tenantId, change.issueKey, now);
  return true;
}

/** A decision page changed: mark every issue that cited it due. Returns the issues marked. */
export async function recordPageChange(
  kvsClient: KvsLike,
  tenantId: string,
  pageId: string,
  now: Date = new Date(),
): Promise<string[]> {
  if (!tenantId || !/^\d+$/.test(pageId)) return [];
  const store = new KvsResolutionStore(kvsClient);
  const issues = await store.issuesCitingPage(tenantId, pageId);
  for (const key of issues) await store.markDue(tenantId, key, now);
  return issues;
}
