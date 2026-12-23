/**
 * Reading one issue's record, shared by the full investigation and the plan
 * check so both see exactly the same evidence.
 */
import { buildContextEvidence, buildIssueEvidence } from '../integrations/evidence';
import { ConfluenceAdapter, type ConfluenceFetcher } from '../integrations/confluence';
import { gatherIssueContext } from '../integrations/context';
import type { JiraAdapter } from '../integrations/jira';
import type { LabsService } from '../labs/service';

/**
 * Everything one issue's record holds, read as the invoking user: the issue's
 * description and comments, its parent / linked issues, linked Confluence
 * decision pages (when a Confluence transport is given), and experiment
 * decisions recorded against it. Unreadable sources are skipped and reported
 * in `context.skipped`, never guessed.
 */
export async function readIssueRecord(
  cloudId: string,
  userId: string,
  issueKey: string,
  adapter: JiraAdapter,
  confluenceFetcher: ConfluenceFetcher | null,
  labs: Pick<LabsService, 'decisionEvidence'>,
) {
  const issue = await adapter.getIssue(issueKey);
  const own = await buildIssueEvidence(cloudId, userId, issue);
  const context = await gatherIssueContext(
    issue,
    adapter,
    confluenceFetcher ? new ConfluenceAdapter(confluenceFetcher) : null,
  );
  const contextual = await buildContextEvidence(cloudId, userId, context);
  // Experiment decisions linked to this issue are decision evidence too: a
  // comment that ships the losing variant is drift like any other.
  const decided = await labs.decisionEvidence(cloudId, issue.key, userId).catch(() => []);
  const built = [...own, ...contextual];
  return { issue, context, built, evidence: built.map((b) => b.evidence).concat(decided) };
}
