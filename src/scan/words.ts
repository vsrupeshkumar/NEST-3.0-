/** What a scan or a guard found, for a terminal, a pull request page and a workflow log. */
import { createHash } from 'node:crypto';
import { readRule } from '../core/prCheck';
import type { DecisionOnRecord } from '../meko/record';
import type { Guarded, RuleHistory, Rules, Scan } from './repo';
import { sameRule, settledBy } from './ruleFile';

export const many = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
/** Repository text can hold escape codes that would redraw a terminal. */
export const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ');
export const short = (s: string, n = 90) => (clean(s).length > n ? `${clean(s).slice(0, n - 1)}…` : clean(s));
export const day = (iso: string) => (iso ? iso.slice(0, 10) : 'the start of this history');

const byAgents = (r: RuleHistory) => r.broken.filter((b) => b.who === 'agent').length;
const byRobots = (r: RuleHistory) => r.broken.filter((b) => b.who === 'automation').length;
/** Broken this often, the rule may be the thing that is wrong. */
export const inDoubt = (r: RuleHistory) =>
  !r.asks && r.broken.length >= 5 && r.broken.length / r.tried > 0.25;

const coverage = (r: Rules | Scan) => {
  const read = 'read' in r ? r.read.length : r.rules.length;
  return `${many(read, 'rule')} read, ${many(r.unread.length, 'other instruction')} it cannot check.`;
};
const NONE =
  'No file of agent instructions was found (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md, .cursor/rules and the like).';
const START = 'To start, write one rule in AGENTS.md, for example: Do not edit files under `src/generated/`.';

const unitOf = (r: RuleHistory) => (settledBy(r.rule) === 'commits' ? 'commit' : 'change');
/** What became of a rule, in one sentence. Shared by the terminal and the report. */
export function outcomeOf(r: RuleHistory): string {
  const unit = unitOf(r);
  const since = r.since.at ? ` since ${day(r.since.at)}` : '';
  if (settledBy(r.rule) === 'act')
    return 'History cannot show this one. The hook holds an agent to it as it works.';
  if (r.folder && unit === 'commit') return 'Not checked: a commit does not belong to one folder.';
  if (!r.tried) return 'Nothing has landed since it was written.';
  const of = `of the ${r.tried.toLocaleString('en-US')}${since}`;
  if (!r.broken.length) return `Kept by all ${many(r.tried, unit)}${since}.`;
  if (r.asks)
    return `${many(r.broken.length, unit)} ${of} touched it. History does not say if that was by hand; the hook can.`;
  const whom = [
    byAgents(r) && `${byAgents(r)} by a coding agent`,
    byRobots(r) && `${byRobots(r)} by automation`,
  ].filter(Boolean);
  return `Broken by ${many(r.broken.length, unit)} ${of}${whom.length ? ` (${whom.join(', ')})` : ''}.`;
}
/** Broken rules first, then those that may have been, then the rest. */
export const worstFirst = (rules: readonly RuleHistory[]): RuleHistory[] =>
  [...rules].sort((a, b) => Number(a.asks) - Number(b.asks) || b.broken.length - a.broken.length);

export function scanWords(s: Scan, all = false): string {
  if (!s.files.length) return `${NONE}\n${START}`;
  const out = [`${many(s.files.length, 'instruction file')}: ${s.files.map(clean).join(', ')}`, coverage(s)];
  if (s.partial) out.push(s.partial);
  for (const r of worstFirst(s.rules)) {
    out.push('', `${clean(r.where)}  ${short(r.text, 160)}`, `  ${outcomeOf(r)}`);
    if (!r.broken.length || (r.asks && !all)) continue;
    if (inDoubt(r)) out.push('  That is often. Ask whether the rule still holds before enforcing it.');
    for (const b of all ? r.broken : r.broken.slice(-3))
      out.push(
        `    ${b.sha.slice(0, 9)}  ${day(b.at)}  ${short(b.title, 60)}  ${short(b.hits[0]!.commit ? (b.hits[0]!.line ?? '') : b.hits[0]!.path)}`,
      );
    if (!all && r.broken.length > 3) out.push(`    and ${r.broken.length - 3} earlier (--all lists them)`);
  }
  if (all && s.unread.length) {
    out.push('', 'Not checked:');
    for (const u of s.unread) out.push(`  ${clean(u.where)}  ${short(u.text)}`);
  } else if (!s.rules.length) out.push('', `None of them is a kind it can check. ${START}`);
  return out.join('\n');
}

const HEAD_STOP = 'This change breaks a rule written in this repository.';
const HEAD_ASK = 'No rule is broken outright, but a person should look at this.';
const HEAD_OK = 'No rule it could read is broken. This is not an approval.';
const CHANGE_IT = 'Fix the change, or have the rule changed first, in a pull request of its own.';
type G = Rules & { changed: number; broken: Guarded[] };
const stops = (g: { broken: Guarded[] }) => g.broken.filter((b) => !b.asking);
const asks = (g: { broken: Guarded[] }) => g.broken.filter((b) => b.asking);
export const isStopped = (g: { broken: Guarded[] }): boolean => stops(g).length > 0;
const headOf = (g: G) => (isStopped(g) ? `${HEAD_STOP} ${CHANGE_IT}` : asks(g).length ? HEAD_ASK : HEAD_OK);
/** Why a person has to look, for the two kinds that do not fail the check. */
const looking = (b: Guarded) =>
  b.asks
    ? 'Was that a tool, or by hand? The change does not say.'
    : 'Fine if they are squashed under a title that has one.';

export function guardWords(g: G): string {
  const out = [`${isStopped(g) ? 'STOP. ' : asks(g).length ? 'LOOK. ' : ''}${headOf(g)}`];
  for (const b of [...stops(g), ...asks(g)]) {
    out.push(
      `- ${b.asking ? 'To look at: ' : ''}${clean(b.where)} says: ${clean(b.text)}. ${clean(b.why)}${b.asking ? ` ${looking(b)}` : ''}`,
    );
    for (const h of b.hits.slice(0, 10))
      out.push(`    ${clean(h.path)}${h.line ? `: ${short(h.line, 120)}` : ''}`);
    if (b.hits.length > 10) out.push(`    and ${b.hits.length - 10} more`);
  }
  out.push(`${many(g.changed, 'file')} changed. ${g.files.length ? coverage(g) : NONE}`);
  return out.join('\n');
}

/** In a code span, text from a change cannot mention anyone, link anywhere or end the table. */
const code = (s: string) => `\`\` ${short(s, 160).replace(/`+/g, "'").replace(/\|/g, '\\|')} \`\``;
export function guardMarkdown(g: G): string {
  const title = isStopped(g) ? 'stop' : asks(g).length ? 'please look' : 'nothing broken';
  const out = [`### ContextCourt: ${title}`, '', headOf(g), ''];
  const table = (rows: Guarded[], what: string) => {
    if (!rows.length) return;
    out.push(`| ${what} | Where | What the change does |`, '|---|---|---|');
    for (const b of rows)
      out.push(
        `| ${code(b.text)} | ${code(b.where)} | ${code(b.hits[0]!.path)}${b.hits.length > 1 ? ` and ${b.hits.length - 1} more` : ''}${b.asking ? `. ${looking(b)}` : ''} |`,
      );
    out.push('');
  };
  table(stops(g), 'Rule broken');
  table(asks(g), 'To look at');
  out.push(`${many(g.changed, 'file')} changed. ${g.files.length ? coverage(g) : NONE}`);
  return out.join('\n');
}

/** GitHub reads these from the log and marks the files. A path is escaped, so it cannot add a command. */
const esc = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export const annotations = (g: { broken: Guarded[] }): string[] =>
  g.broken.flatMap((b) =>
    b.hits.slice(0, 10).map((h) => {
      const file = h.commit ? '' : `file=${esc(h.path).replace(/:/g, '%3A').replace(/,/g, '%2C')},`;
      return `::${b.asking ? 'warning' : 'error'} ${file}title=ContextCourt::${esc(`${b.where} says: ${b.text}${h.commit ? ` (${h.path})` : ''}`)}`;
    }),
  );

/**
 * The rules as decisions for a shared record. The id is the rule's own, so a
 * moved line is the same decision. Left out: a nested file's rules, which on
 * the record would speak for the whole repository, and the kinds the check on
 * the record cannot settle, which would sit there as if they were enforced.
 */
export const RULE_ID = /^RULE-/;
export const asDecisions = (rules: Rules['read']): DecisionOnRecord[] =>
  rules.flatMap((r) => {
    const { rule } = r;
    if (r.folder || r.asks) return [];
    if (rule.kind !== 'hands-off' && rule.kind !== 'stay-inside' && rule.kind !== 'no-new-use') return [];
    const name = rule.target
      .replace(/[^A-Za-z0-9_.-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const digest = createHash('sha256').update(`${rule.kind}:${rule.target}`).digest('hex').slice(0, 8);
    // The record keeps the team's words, and says plainly what they come to when it would not read them itself.
    const theirs = readRule(r.text);
    const plain =
      rule.kind === 'no-new-use'
        ? `Do not use \`${rule.target}\`.`
        : rule.kind === 'stay-inside'
          ? `Do not edit files outside \`${rule.target}\`.`
          : rule.target.endsWith('/')
            ? `Do not edit files under \`${rule.target}\`.`
            : `Do not edit \`${rule.target}\`.`;
    const text = theirs && sameRule(theirs, rule) ? `${r.text}.` : `${r.text}. ${plain}`;
    const read = readRule(text);
    if (!read || !sameRule(read, rule)) return [];
    return [{ id: `RULE-${name}-${digest}`, text, source: 'manual' as const }];
  });
