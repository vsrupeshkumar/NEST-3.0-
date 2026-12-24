/**
 * One written rule held against what a change did: its files, or its commits.
 * The three kinds a pull request comment states are settled in src/core; the
 * ones only instruction files state are settled here. Browser-safe, no model.
 */
import { checkPr, type PrFile, type PrHit } from '../core/prCheck';
import { isRuleFile, type Rule } from './ruleFile';

export interface ChangedFile extends PrFile {
  /** Added, modified or deleted. Not known when all there is is the text of a diff. */
  status?: 'A' | 'M' | 'D';
}
export interface CommitText {
  sha: string;
  title: string;
  body: string;
  /** Written by automation, which cannot vouch for anything. */
  robot: boolean;
}
export interface Hit extends PrHit {
  /** Set when a commit breaks the rule and not a file. */
  commit?: string;
}

/** Pages about code name things without using them. */
const PROSE = /\.(?:mdx?|mdc|txt|rst|adoc|html?|svg|lock|snap)$/i;
const TS = /\.[cm]?tsx?$/i;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `any` and `print` are words too: only a type, and only a call, counts. */
function usedIn(target: string): { files: RegExp | null; line: RegExp | null } {
  if (target === 'any')
    return { files: TS, line: /(?::|\bas|<|,|\||&|=>)\s*(?:readonly\s+)?any\b\s*(?:[;,)>=|&[{\]]|$)/ };
  if (target === 'Any') return { files: /\.pyi?$/i, line: /(?::|->|\[|,|\|)\s*(?:typing\.)?Any\b/ };
  if (target.endsWith('()'))
    return { files: null, line: new RegExp(String.raw`(?<![\w$])${escape(target.slice(0, -2))}\s*\(`) };
  return { files: null, line: null };
}

export interface Checked {
  hits: Hit[];
  why: string;
}
export function checkFiles(rule: Rule, files: readonly ChangedFile[]): Checked | null {
  if (rule.kind === 'never-commit' || rule.kind === 'package-manager') {
    const landed = files.filter((f) =>
      rule.kind === 'package-manager' ? (f.status ?? 'A') === 'A' : f.status !== 'D',
    );
    const found = landed.length ? checkPr({ kind: 'hands-off', target: rule.target }, landed).hits : [];
    return found.length
      ? {
          hits: found,
          why:
            rule.kind === 'package-manager'
              ? `It adds ${found[0]!.path}, the lockfile of a package manager the team does not use.`
              : `It commits ${found[0]!.path}.`,
        }
      : null;
  }
  if (rule.kind !== 'hands-off' && rule.kind !== 'stay-inside' && rule.kind !== 'no-new-use') return null;
  let about = [...files];
  if (rule.kind === 'no-new-use') {
    const { files: kind, line } = usedIn(rule.target);
    about = about
      .filter((f) => (kind ? kind.test(f.path) : !PROSE.test(f.path)) && !isRuleFile(f.path))
      .map((f) => ({ ...f, added: line ? (f.added?.filter((l) => line.test(l)) ?? null) : f.added }));
  }
  if (!about.length) return null;
  const r = checkPr(rule, about);
  return r.outcome === 'STOP' ? { hits: r.hits, why: r.why } : null;
}

/** By address, not by name: people are called Claude and Devin. */
const AI_CREDIT =
  /^\s*(?:(?:co-authored|assisted|generated)-by:.*(?:@anthropic\.com|cursoragent@cursor\.com|copilot(?:-swe-agent\[bot\])?@users\.noreply\.github\.com|devin-ai-integration|@openai\.com|gemini-code-assist|google-labs-jules|openhands@all-hands\.dev)|(?:🤖\s*)?generated (?:with|by) \[?(?:claude|codex|copilot|cursor|gemini)\b)/i;
const CONVENTIONAL =
  /^(?:(?:\p{Extended_Pictographic}\uFE0F?|:\w+:)\s*)?[A-Za-z][\w-]*(?:\([^)]*\))?!?:\s*\S/u;
/** Git writes these itself. */
const BY_GIT = /^(?:Merge |Revert "|Reapply "|fixup! |squash! |amend! )/;

export function checkCommits(rule: Rule, commits: readonly CommitText[]): Checked | null {
  const hits: Hit[] = [];
  for (const c of commits) {
    const hit = (line: string) => hits.push({ path: `commit ${c.sha.slice(0, 9)}`, line, commit: c.sha });
    if (rule.kind === 'no-ai-credit') {
      const line = c.body.split('\n').find((l) => AI_CREDIT.test(l));
      if (line) hit(line.trim());
    } else if (rule.kind === 'commit-format') {
      if (!BY_GIT.test(c.title) && !CONVENTIONAL.test(c.title)) hit(c.title);
    } else if (rule.kind === 'sign-off') {
      if (!c.robot && !/^\s*signed-off-by:\s*\S/im.test(c.body)) hit(c.title);
    }
  }
  if (!hits.length) return null;
  const n = hits.length === 1 ? 'One commit' : `${hits.length} commits`;
  const why = {
    'no-ai-credit': `${n} credit${hits.length === 1 ? 's' : ''} an AI.`,
    'commit-format': `${n} without a type, such as "fix: ".`,
    'sign-off': `${n} not signed off. To add it: git commit -s`,
  }[rule.kind as 'no-ai-credit' | 'commit-format' | 'sign-off'];
  return { hits, why };
}
