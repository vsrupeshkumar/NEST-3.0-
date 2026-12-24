/** What a scan or a guard found, for a terminal, a pull request page and a workflow log. */
import { createHash } from 'node:crypto';
import type { DecisionOnRecord } from '../meko/record';
import type { Guarded, RuleHistory, Rules, Scan } from './repo';

const many = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
/** Repository text can hold escape codes that would redraw a terminal. */
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ');
const short = (s: string, n = 90) => (clean(s).length > n ? `${clean(s).slice(0, n - 1)}…` : clean(s));
const day = (iso: string) => (iso ? iso.slice(0, 10) : 'the start of this history');

const byAgents = (r: RuleHistory) => r.broken.filter((b) => b.who === 'agent').length;
const byRobots = (r: RuleHistory) => r.broken.filter((b) => b.who === 'automation').length;
/** Broken this often, the rule may be the thing that is wrong. */
export const inDoubt = (r: RuleHistory) => r.broken.length >= 5 && r.broken.length / r.tried > 0.25;

const coverage = (r: Rules | Scan) => {
  const read = 'read' in r ? r.read.length : r.rules.length;
  return `${many(read, 'rule')} read, ${many(r.unread.length, 'other instruction')} a change alone cannot settle.`;
};
const NONE =
  'No file of agent instructions was found (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md, .cursor/rules and the like).';
const START = 'To start, write one rule in AGENTS.md, for example: Do not edit files under `src/generated/`.';

export function scanWords(s: Scan, all = false): string {
  if (!s.files.length) return `${NONE}\n${START}`;
  const out = [`${many(s.files.length, 'instruction file')}: ${s.files.map(clean).join(', ')}`, coverage(s)];
  if (s.partial) out.push(s.partial);
  const worst = [...s.rules].sort((a, b) => b.broken.length - a.broken.length);
  for (const r of worst) {
    out.push('', `${clean(r.where)}  ${clean(r.text)}`);
    if (!r.tried) {
      out.push('  Nothing has landed since it was written.');
      continue;
    }
    if (!r.broken.length) {
      out.push(`  Kept by all ${many(r.tried, 'change')} since ${day(r.since.at)}.`);
      continue;
    }
    const whom = [
      byAgents(r) && `${byAgents(r)} by a coding agent`,
      byRobots(r) && `${byRobots(r)} by automation`,
    ].filter(Boolean);
    out.push(
      `  Broken by ${many(r.broken.length, 'change')} of the ${r.tried.toLocaleString('en-US')} since ${day(r.since.at)}${whom.length ? ` (${whom.join(', ')})` : ''}.`,
    );
    if (inDoubt(r)) out.push('  That is often. Ask whether the rule still holds before enforcing it.');
    for (const b of all ? r.broken : r.broken.slice(-3))
      out.push(`    ${b.sha.slice(0, 9)}  ${day(b.at)}  ${short(b.title, 60)}  ${short(b.hits[0]!.path)}`);
    if (!all && r.broken.length > 3) out.push(`    and ${r.broken.length - 3} earlier (--all lists them)`);
  }
  if (all && s.unread.length) {
    out.push('', 'Not checked:');
    for (const u of s.unread) out.push(`  ${clean(u.where)}  ${short(u.text)}`);
  } else if (!s.rules.length) out.push('', `None of them is a kind a change can settle. ${START}`);
  return out.join('\n');
}

const HEAD_STOP = 'This change breaks a rule written in this repository.';
const HEAD_OK = 'No rule it could read is broken. This is not an approval.';
const CHANGE_IT = 'Fix the change, or have the rule changed first, in a pull request of its own.';

export function guardWords(g: Rules & { changed: number; broken: Guarded[] }): string {
  const out = [g.broken.length ? `STOP. ${HEAD_STOP} ${CHANGE_IT}` : HEAD_OK];
  for (const b of g.broken) {
    out.push(`- ${clean(b.where)} says: ${clean(b.text)}. ${clean(b.why)}`);
    for (const h of b.hits.slice(0, 10))
      out.push(`    ${clean(h.path)}${h.line ? `: ${short(h.line, 120)}` : ''}`);
    if (b.hits.length > 10) out.push(`    and ${b.hits.length - 10} more`);
  }
  out.push(`${many(g.changed, 'file')} changed. ${g.files.length ? coverage(g) : NONE}`);
  return out.join('\n');
}

/** In a code span, text from a change cannot mention anyone, link anywhere or end the table. */
const code = (s: string) => `\`\` ${short(s, 160).replace(/`+/g, "'").replace(/\|/g, '\\|')} \`\``;
export function guardMarkdown(g: Rules & { changed: number; broken: Guarded[] }): string {
  const out = [
    `### ContextCourt: ${g.broken.length ? 'stop' : 'nothing broken'}`,
    '',
    g.broken.length ? `${HEAD_STOP} ${CHANGE_IT}` : HEAD_OK,
    '',
  ];
  if (g.broken.length) out.push('| Rule | Where | What the change does |', '|---|---|---|');
  for (const b of g.broken)
    out.push(
      `| ${code(b.text)} | ${code(b.where)} | ${code(b.hits[0]!.path)}${b.hits.length > 1 ? ` and ${b.hits.length - 1} more` : ''} |`,
    );
  out.push('', `${many(g.changed, 'file')} changed. ${g.files.length ? coverage(g) : NONE}`);
  return out.join('\n');
}

/** GitHub reads these from the log and marks the files. A path is escaped, so it cannot add a command. */
const esc = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export const annotations = (g: { broken: Guarded[] }): string[] =>
  g.broken.flatMap((b) =>
    b.hits
      .slice(0, 10)
      .map(
        (h) =>
          `::error file=${esc(h.path).replace(/:/g, '%3A').replace(/,/g, '%2C')},title=ContextCourt::${esc(`${b.where} says: ${b.text}`)}`,
      ),
  );

/**
 * The rules as decisions for a shared record. The id is the rule's own, so a
 * moved line is the same decision. A nested file's rules are left out: on the
 * record they would speak for the whole repository.
 */
export const RULE_ID = /^RULE-/;
export const asDecisions = (rules: Rules['read']): DecisionOnRecord[] =>
  rules
    .filter((r) => !r.folder)
    .map((r) => {
      const is = `${r.rule.kind}:${r.rule.target}`;
      const name = r.rule.target
        .replace(/[^A-Za-z0-9_.-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      const digest = createHash('sha256').update(is).digest('hex').slice(0, 8);
      return { id: `RULE-${name}-${digest}`, text: `${r.text}.`, source: 'manual' as const };
    });
