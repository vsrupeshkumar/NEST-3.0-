/** A file of safety cases, checked and told in words: for the command line, and for another agent over MCP. */
import { readCases } from './e2b';
import { patternsOf, patternWords, type Pattern } from './patterns';
import { AGENT_NAMES, draftQuery, type Verdict } from './swarm';
import type { SafetyCase } from './types';
import { checkOne, ranked, tally, type Row } from './worklist';

export interface FileReport {
  verdict: Verdict;
  rows: Row[];
  count: Record<Verdict, number>;
  patterns: Pattern[];
  problems: string[];
}
export function checkCases(cases: readonly SafetyCase[], problems: string[] = []): FileReport {
  const rows = ranked(cases.map((c) => checkOne(c, cases)));
  const count = tally(rows);
  // Nothing read is nothing checked, and a file of which part could not be read is not clear.
  const verdict = count.STOP
    ? 'STOP'
    : count.REVIEW
      ? 'REVIEW'
      : count.UNCHECKED || problems.length || !rows.length
        ? 'UNCHECKED'
        : 'CLEAR';
  return { verdict, rows, count, patterns: patternsOf(rows, {}), problems };
}
export const checkFile = (text: string, today: string): FileReport => {
  const { cases, problems } = readCases(text, today);
  return checkCases(cases, problems);
};

/** `show` has the last word on what is quoted from a report, which can hold anything. */
export function reportWords(r: FileReport, show: (quote: string) => string = (q) => `“${q}”`): string {
  const { STOP, REVIEW, CLEAR, UNCHECKED } = r.count;
  const lines = [
    `${r.rows.length} cases: ${STOP} to stop, ${REVIEW} to review, ${CLEAR} clear, ${UNCHECKED} not checked.`,
  ];
  for (const { case: c, result, due } of r.rows) {
    if (result?.verdict === 'CLEAR') continue;
    lines.push(`\n${result?.verdict ?? 'UNCHECKED'}  ${c.id}${due ? `  (if serious, due ${due})` : ''}`);
    if (!result) lines.push('  A field holds something that cannot be read.');
    for (const f of result?.findings ?? [])
      lines.push(
        `  - ${f.claim} ${Math.round(f.chance * 100)}% sure, says ${AGENT_NAMES[f.agent]}.${f.quote ? ` ${show(f.quote)}` : ''}`,
      );
  }
  if (r.patterns.length) lines.push('\nThe same mistake again and again:', ...r.patterns.map(patternWords));
  if (r.problems.length) lines.push('\nNot read:', ...r.problems);
  lines.push('\nNothing was changed. A person decides what is an error.');
  return lines.join('\n');
}
export const queryFor = (r: Row): string | null =>
  r.result?.findings.length ? draftQuery(r.case, r.result.findings) : null;
