/**
 * Jira product-event triggers (manifest `trigger` module).
 *
 * When an issue gets a new comment or is updated, its context has changed
 * since its last analysis. The trigger records that ("drift watch"), adds
 * a step to the issue's decision trace, and marks every applied ruling on the
 * issue due for re-hearing: a settled conflict is re-checked, as the next
 * viewer, before it is shown as settled again. It reads only the event payload (the
 * issue key and the author) — never issue content — because there is no user
 * to read as here, and analysis always reads as a user.
 */
import { kvs } from '@forge/kvs';
import { MemoryService } from '../memory/service';
import type { KvsLike } from '../storage/caseStore';
import { KvsResolutionStore } from '../storage/resolutionStore';
import { logSecurityEvent, screenRequest } from '../security/guard';

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

const ISSUE_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

export interface ContextChange {
  tenantId: string;
  issueKey: string;
  event: string;
  by: string | null;
}

/** Parse a Forge Jira event. Returns null for anything it cannot attribute safely. */
export function parseJiraEvent(event: unknown, context?: unknown): ContextChange | null {
  const e = asObj(event);
  const ctx = asObj(context);
  const ari = str(ctx.installContext) ?? str(asObj(e.context).installContext) ?? str(e.installContext);
  const tenantId =
    (ari && /::site\/([0-9a-f-]{36})/i.exec(ari)?.[1]) ?? str(asObj(e.context).cloudId) ?? str(ctx.cloudId);
  const issueKey = str(asObj(e.issue).key);
  if (!tenantId || !issueKey || !ISSUE_KEY.test(issueKey)) return null;
  const eventType = str(e.eventType) ?? 'avi:jira:updated:issue';
  const by = str(asObj(asObj(e.comment).author).accountId) ?? str(e.atlassianId) ?? null;
  return { tenantId, issueKey, event: eventType.replace(/^avi:jira:/, '').replace(/:issue$/, ''), by };
}

export async function handleContextChange(
  event: unknown,
  context?: unknown,
  kvsClient: KvsLike = kvs as unknown as KvsLike,
): Promise<ContextChange | null> {
  const change = parseJiraEvent(event, context);
  if (!change) return null;
  await new MemoryService(kvsClient).markContextChanged(
    change.tenantId,
    change.issueKey,
    change.event,
    change.by,
  );
  await new KvsResolutionStore(kvsClient).markDue(change.tenantId, change.issueKey, new Date());
  return change;
}

/** Forge trigger handler. */
export const onIssueContextChanged = async (event: unknown, context?: unknown) => {
  if (screenRequest('event.onIssueContextChanged', { event, context }, undefined)) return;
  await guardedTrigger('event.onIssueContextChanged', () => handleContextChange(event, context));
};

/**
 * A trigger has no caller to answer, so a failure is logged (once, without
 * event content) and rethrown for the platform's retry.
 */
async function guardedTrigger<T>(entry: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    logSecurityEvent({
      event: 'trigger_failed',
      entry,
      error: err instanceof Error ? err.name : typeof err,
    });
    throw err;
  }
}

export interface PageChange {
  tenantId: string;
  pageId: string;
}

/** Parse a Forge Confluence page event. Null for anything not attributable. */
export function parseConfluenceEvent(event: unknown, context?: unknown): PageChange | null {
  const e = asObj(event);
  const ctx = asObj(context);
  const ari = str(ctx.installContext) ?? str(asObj(e.context).installContext) ?? str(e.installContext);
  const tenantId =
    (ari && /::site\/([0-9a-f-]{36})/i.exec(ari)?.[1]) ?? str(asObj(e.context).cloudId) ?? str(ctx.cloudId);
  const content = asObj(e.content ?? e.page);
  const raw = content.id;
  const pageId = typeof raw === 'number' ? String(raw) : str(raw);
  if (!tenantId || !pageId || !/^\d+$/.test(pageId)) return null;
  return { tenantId, pageId };
}

/**
 * A Confluence page changed. Rulings on every issue that read this page are
 * marked due for re-hearing; nothing is read from the page here (there is no
 * user to read as). Returns the issues marked.
 */
export async function handleConfluenceChange(
  event: unknown,
  context?: unknown,
  kvsClient: KvsLike = kvs as unknown as KvsLike,
): Promise<string[]> {
  const change = parseConfluenceEvent(event, context);
  if (!change) return [];
  const store = new KvsResolutionStore(kvsClient);
  const issues = await store.issuesCitingPage(change.tenantId, change.pageId);
  for (const key of issues) await store.markDue(change.tenantId, key, new Date());
  return issues;
}

/** Forge trigger handler for Confluence page edits. */
export const onDecisionPageChanged = async (event: unknown, context?: unknown) => {
  if (screenRequest('event.onDecisionPageChanged', { event, context }, undefined)) return;
  await guardedTrigger('event.onDecisionPageChanged', () => handleConfluenceChange(event, context));
};
