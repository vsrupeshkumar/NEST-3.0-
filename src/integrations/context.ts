/**
 * Issue context gathering — "where did the team decide?"
 *
 * For one root issue, collect the related places decisions usually live:
 *   1. the parent issue (epic / parent task),
 *   2. directly linked issues (depth 1),
 *   3. Confluence pages linked from the root issue (remote links) or
 *      referenced by URL in the root or linked issues' text.
 *
 * Bounded (MAX_LINKED_ISSUES, MAX_PAGES) so one analysis stays within Forge
 * invocation limits. Every fetch runs as the invoking user: anything the
 * user cannot read is SKIPPED and counted — never guessed, never fetched
 * with elevated rights. A missing Confluence product or a failing call
 * never fails the analysis; the root issue's own evidence still stands.
 */
import type { JiraAdapter, JiraIssue } from './jira';
import { extractConfluencePageIds, type ConfluenceAdapter, type ConfluencePage } from './confluence';

export const MAX_LINKED_ISSUES = 10;
export const MAX_PAGES = 5;

export interface IssueContext {
  linkedIssues: Array<{ issue: JiraIssue; relation: string }>;
  pages: ConfluencePage[];
  /** Sources that exist but could not be read (permissions, deleted, errors). */
  skipped: Array<{ source: 'jira' | 'confluence'; id: string; reason: string }>;
}

function reasonOf(err: unknown): string {
  const status = (err as { status?: number })?.status;
  if (status === 401 || status === 403) return 'access restricted';
  if (status === 404) return 'not found or not visible to you';
  return err instanceof Error ? err.message : 'unavailable';
}

function textsOf(issue: JiraIssue): string[] {
  return [issue.description ?? '', ...issue.comments.map((c) => c.body)];
}

export async function gatherIssueContext(
  root: JiraIssue,
  jira: JiraAdapter,
  confluence: ConfluenceAdapter | null,
): Promise<IssueContext> {
  const ctx: IssueContext = { linkedIssues: [], pages: [], skipped: [] };

  // 1–2. Parent + linked issues, de-duplicated, bounded, root excluded.
  const wanted: Array<{ key: string; relation: string }> = [];
  if (root.parentKey) wanted.push({ key: root.parentKey, relation: `parent of ${root.key}` });
  for (const link of root.issuelinks) {
    wanted.push({
      key: link.key,
      relation: link.direction === 'blocks' ? `“blocks” link on ${root.key}` : `linked to ${root.key}`,
    });
  }
  const seen = new Set<string>([root.key]);
  for (const { key, relation } of wanted) {
    if (seen.has(key) || ctx.linkedIssues.length >= MAX_LINKED_ISSUES) continue;
    seen.add(key);
    try {
      ctx.linkedIssues.push({ issue: await jira.getIssue(key), relation });
    } catch (err) {
      ctx.skipped.push({ source: 'jira', id: key, reason: reasonOf(err) });
    }
  }

  if (!confluence) return ctx;

  // 3. Confluence pages: remote links first (explicit), then URLs in text.
  const urls: string[] = [];
  try {
    for (const l of await jira.getRemoteLinks(root.key)) urls.push(l.url);
  } catch (err) {
    ctx.skipped.push({ source: 'jira', id: `${root.key}/remotelink`, reason: reasonOf(err) });
  }
  urls.push(...textsOf(root), ...ctx.linkedIssues.flatMap(({ issue }) => textsOf(issue)));
  for (const id of extractConfluencePageIds(urls).slice(0, MAX_PAGES)) {
    try {
      ctx.pages.push(await confluence.getPage(id));
    } catch (err) {
      ctx.skipped.push({ source: 'confluence', id, reason: reasonOf(err) });
    }
  }
  return ctx;
}
