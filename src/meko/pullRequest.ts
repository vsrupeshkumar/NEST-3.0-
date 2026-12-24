/**
 * The pull request check: a finished change held against the record in Meko.
 *
 * Decisions the change itself can settle (core/prCheck.ts) are tried on the
 * diff. Each check is a turn in one shared conversation, so the next one,
 * whichever agent opened it, can say how often the same decision was broken
 * before. That count is only in Meko: no one agent's session has it.
 *
 * It can stop a pull request; it never approves one, and a decision a diff
 * cannot settle is counted as not read, never as kept.
 */
import { checkPr, readDiff, readRule, type PrFile, type PrResult } from '../core/prCheck';
import { redactPii } from '../security/pii';
import { assertAgentName } from './court';
import { AGENTS, openConversation, putArtifact, readTurns, saveTurn, sha256 } from './desk';
import { openRecord, type GateOptions } from './gate';
import { TENANT, byCodePoint, inForce, quoted } from './record';

export type PrVerdict = 'STOP' | 'CLEAR' | 'UNCHECKED';
export interface DecisionTried {
  id: string;
  text: string;
  outcome: PrResult['outcome'];
  why: string;
  hits: PrResult['hits'];
  /** Other pull requests this decision has already stopped, oldest first. */
  before: string[];
}
export interface PullRequestResult {
  verdict: PrVerdict;
  receipt: string;
  ref: string;
  tried: DecisionTried[];
  /** Decisions in force that a diff cannot settle. */
  unread: number;
  message: string;
  markdown: string;
  alreadyFiled: boolean;
}

/** Shown and stored per decision: enough to act on. The count says how many there are. */
const HITS = 10;
const LINE = 200;

export async function checkPullRequest(
  o: GateOptions,
  pr: { diff?: string; files?: PrFile[]; author: string; ref: string },
): Promise<PullRequestResult> {
  assertAgentName(pr.author);
  if (!/^[\w./#:@-]{1,120}$/.test(pr.ref)) throw new Error('Name the pull request, e.g. --ref acme/app#12.');
  const files = pr.files ?? readDiff(pr.diff ?? '');
  if (files.length === 0)
    throw new Error('There is no change to check: the diff is empty or not a git diff.');
  const now = o.now ?? new Date();
  const { datapackId, record } = await openRecord(o);
  const conversation = await openConversation(o.meko, {
    datapackId,
    agent: AGENTS.judge,
    key: 'pull-requests',
    title: 'Pull requests checked',
  });
  const desk = { datapackId, agent: AGENTS.judge, conversation };
  const past = (await readTurns(o.meko, desk)).filter((t) => t.metadata.kind === 'pull_request');

  const standing = record.decisions.filter((d) => inForce(d, now.toISOString()) && !d.stale && !d.restricted);
  const tried = standing
    .flatMap((d): DecisionTried[] => {
      const rule = readRule(d.text);
      if (!rule) return [];
      const r = checkPr(rule, files);
      const before = past
        .filter((t) => t.metadata.ref !== pr.ref && stoppedBy(t.metadata.stopped).includes(d.id))
        .map((t) => String(t.metadata.ref));
      return [{ id: d.id, text: d.text, ...r, hits: r.hits.map(safeHit), before: [...new Set(before)] }];
    })
    .sort((a, b) => byCodePoint(a.id, b.id));
  const inForceNow = record.decisions.filter((d) => inForce(d, now.toISOString())).length;
  const unread = inForceNow - tried.filter((t) => t.outcome !== 'UNCHECKED').length;
  const verdict: PrVerdict = tried.some((t) => t.outcome === 'STOP')
    ? 'STOP'
    : unread === 0
      ? 'CLEAR'
      : 'UNCHECKED';

  // What was ruled on and what came of it, not how many came before: the same change always gets the same receipt.
  const content = JSON.stringify({
    ref: pr.ref,
    author: pr.author,
    record: record.hash,
    files: files.map((f) => [f.path, f.added === null ? null : sha256(f.added.join('\n'))]).sort(),
    tried: tried.map(({ before: _, ...t }) => t),
    verdict,
  });
  const receipt = `pr_${sha256(content).slice(0, 16)}`;
  const alreadyFiled = past.some((t) => t.metadata.receipt === receipt);
  const result = { verdict, receipt, ref: pr.ref, tried, unread, alreadyFiled };
  const message = wordsFor(result, files.length);
  if (!alreadyFiled) {
    const artifact = await putArtifact(o.meko, {
      ...desk,
      filename: `${receipt}.json`,
      text: JSON.stringify(
        { kind: 'contextcourt-pull-request', version: 1, receipt, content: JSON.parse(content) as unknown },
        null,
        2,
      ),
    });
    await saveTurn(o.meko, desk, {
      input: `Pull request ${pr.ref} by ${pr.author}: ${files.length} files changed.`,
      output: message,
      reasoning: `Tried ${tried.length} of ${inForceNow} decisions in force on the diff; the rest cannot be settled from one.`,
      plan: ['read the record', 'try each decision a diff can settle', 'artifact_put the check'],
      metadata: {
        kind: 'pull_request',
        ref: pr.ref,
        author: pr.author,
        verdict,
        receipt,
        record_version: record.hash,
        stopped: tried.filter((t) => t.outcome === 'STOP').map((t) => t.id),
        artifact_hash: artifact,
      },
      seed: `pull-request:${receipt}`,
    });
  }
  return { ...result, message, markdown: markdownFor(result, files.length) };
}

const stoppedBy = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const safeHit = (h: PrResult['hits'][number]) => ({
  path: h.path,
  line: h.line === null ? null : redactPii(h.line.trim(), TENANT).text.slice(0, LINE),
});

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
type Said = Pick<PullRequestResult, 'verdict' | 'receipt' | 'ref' | 'tried' | 'unread'>;
const HEAD: Record<PrVerdict, string> = {
  STOP: 'This change breaks a decision. Fix the change, or ask whoever owns the decision to change it.',
  CLEAR: 'Every decision in force was tried on the diff and holds. A person still approves it.',
  UNCHECKED: 'Nothing it could read is broken. This is not a pass.',
};
const again = (t: DecisionTried): string =>
  t.before.length
    ? ` It has already stopped other pull requests ${times(t.before.length)}${t.before.length > 3 ? ', most recently' : ''}: ${t.before.slice(-3).join(', ')}.`
    : '';

function wordsFor(r: Said, changed: number): string {
  const lines = [`ContextCourt: ${r.verdict} on ${r.ref}. ${HEAD[r.verdict]}`];
  for (const t of r.tried.filter((x) => x.outcome === 'STOP')) {
    lines.push(`- Decision ${t.id} says ${quoted(t.text)}. ${t.why}${again(t)}`);
    for (const h of t.hits.slice(0, HITS)) lines.push(`    ${h.path}${h.line ? `: ${quoted(h.line)}` : ''}`);
    if (t.hits.length > HITS) lines.push(`    and ${t.hits.length - HITS} more`);
  }
  lines.push(
    `${changed} files changed. ${r.unread} decisions could not be settled from the diff.`,
    `Receipt ${r.receipt}.`,
  );
  return lines.join('\n');
}

/** For a pull request page. Text from the change goes in code spans, so it cannot mention anyone or add a link. */
function markdownFor(r: Said, changed: number): string {
  const code = (s: string) => `\`\`${s.replace(/`+/g, "'").replace(/\s+/g, ' ')} \`\``;
  const lines = [`### ContextCourt: ${r.verdict}`, '', HEAD[r.verdict], ''];
  const stops = r.tried.filter((x) => x.outcome === 'STOP');
  if (stops.length) lines.push('| Decision | What it says | What the change does |', '|---|---|---|');
  for (const t of stops)
    lines.push(
      `| ${t.id} | ${code(quoted(t.text)).replace(/\|/g, '\\|')} | ${code(t.hits[0]!.path).replace(/\|/g, '\\|')}${t.hits.length > 1 ? ` and ${t.hits.length - 1} more` : ''}.${again(t)} |`,
    );
  lines.push(
    '',
    `${changed} files changed. ${r.unread} decisions could not be settled from the diff. Receipt \`${r.receipt}\`.`,
  );
  return lines.join('\n');
}
