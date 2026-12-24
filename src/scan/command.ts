/**
 * One step an agent is about to take, a command or an edit, held against the
 * written rules. Browser-safe: src/scan/act.ts answers Claude Code with it,
 * and the pull requests page runs the same code. Deterministic, no model.
 */
import { checkCommits, checkFiles, type ChangedFile } from './check';
import { inReach, settledBy, type WrittenRule } from './ruleFile';

export interface Found {
  rule: WrittenRule;
  why: string;
}

/** The commands of a shell line, each as its words. Text in quotes is one word, so what is quoted is never taken for a command. */
export function commandsIn(line: string): string[][] {
  const all: string[][] = [[]];
  let word: string | null = null;
  let quote = '';
  const end = () => {
    if (word !== null) all.at(-1)!.push(word);
    word = null;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && i + 1 < line.length) word += line[++i]!;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (c === '\\' && i + 1 < line.length) {
      const next = line[++i]!;
      if (next !== '\n') word = (word ?? '') + next;
    } else if (/[;&|\n()]/.test(c)) {
      end();
      all.push([]);
    } else if (/\s/.test(c)) end();
    else word = (word ?? '') + c;
  }
  end();
  return all.map(plain).filter((w) => w.length > 0);
}
/** Without what comes before the command, and without git's own options before the subcommand. */
function plain(words: string[]): string[] {
  let w = words;
  while (w.length && (/^\w+=/.test(w[0]!) || /^(?:sudo|env|time|command|exec|nohup)$/.test(w[0]!)))
    w = w.slice(1);
  while (w[0] === 'git' && /^-[Cc]$/.test(w[1] ?? '')) w = ['git', ...w.slice(3)];
  return w;
}

const isFlag = (w: string) => w.startsWith('-');
const hasFlag = (words: string[], flag: string) =>
  words.some(
    (w) =>
      w === flag ||
      w.startsWith(`${flag}=`) ||
      (/^-\w$/.test(flag) && /^-\w+$/.test(w) && w.includes(flag[1]!)),
  );
function runs(words: string[], target: string): boolean {
  const t = target.split(' ');
  const said = words.filter((w) => !isFlag(w));
  return (
    t.filter((x) => !isFlag(x)).every((x, i) => said[i] === x) &&
    t.filter(isFlag).every((f) => hasFlag(words, f))
  );
}

const INSTALLS = /^(?:install|i|ci|add|update|up|upgrade|remove|rm|uninstall)$/;
const MANAGER: Record<string, string> = {
  'package-lock.json': 'npm',
  'yarn.lock': 'yarn',
  'pnpm-lock.yaml': 'pnpm',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
};

/** The message a `git commit` would carry. Null when it is not on the command line. */
function messageOf(words: string[]): string | null {
  const parts: string[] = [];
  words.forEach((w, i) => {
    if (/^-\w*m$/.test(w) || w === '--message') parts.push(words[i + 1] ?? '');
    else if (w.startsWith('--message=')) parts.push(w.slice(10));
  });
  if (!parts.length) return null;
  // The usual way to pass several lines: -m "$(cat <<'EOF' ... EOF)"
  return parts
    .map((p) => p.replace(/^\$\(cat <<-?\s*['"]?\w+['"]?\n/, '').replace(/\n\s*\w+\s*\n?\)$/, ''))
    .join('\n\n')
    .trim();
}

export function checkCommand(rules: WrittenRule[], line: string, branch: string): Found[] {
  const found: Found[] = [];
  for (const words of commandsIn(line)) {
    const said = words.filter((w) => !isFlag(w));
    const committing = said[0] === 'git' && said[1] === 'commit';
    const message = committing ? messageOf(words) : null;
    for (const rule of rules) {
      const r = rule.rule;
      const add = (why: string) => {
        if (!found.some((f) => f.rule === rule)) found.push({ rule, why });
      };
      if (r.kind === 'no-command') {
        if (runs(words, r.target))
          add(`It runs \`${r.target}\`${r.instead ? `. Use ${r.instead} instead` : ''}.`);
      } else if (r.kind === 'package-manager') {
        const m = MANAGER[r.target];
        const installs = said[1] ? INSTALLS.test(said[1]) : said[0] === 'yarn';
        if (said[0] === m && installs && !hasFlag(words, '-g') && !hasFlag(words, '--global'))
          add(`It installs with ${m}.`);
      } else if (r.kind === 'no-direct-push') {
        const to = said.slice(3).map((x) => x.replace(/^\+/, '').split(':').at(-1)!);
        const pushes =
          said[0] === 'git' &&
          said[1] === 'push' &&
          (to.length ? to.map((x) => (x === 'HEAD' ? branch : x.replace(/^refs\/heads\//, ''))) : [branch]);
        if (pushes && pushes.includes(r.target)) add(`It pushes to ${r.target}.`);
        else if (committing && branch === r.target && /\bcommit/i.test(rule.text))
          add(`It commits on ${r.target}.`);
      } else if (settledBy(r) === 'commits' && committing) {
        if (r.kind === 'sign-off' && (hasFlag(words, '--signoff') || hasFlag(words, '-s'))) continue;
        if (message === null) continue;
        const [title = '', ...body] = message.split('\n');
        const broken = checkCommits(r, [{ sha: '', title, body: body.join('\n'), robot: false }]);
        if (broken) add(broken.why);
      } else if (r.kind === 'never-commit' && said[0] === 'git' && said[1] === 'add') {
        const paths = said.slice(2).filter((p) => p !== '.');
        const broken = checkFiles(
          r,
          paths.flatMap((path) => [
            { path, added: null },
            // `git add dist` puts the whole folder in.
            { path: `${path.replace(/\/$/, '')}/x`, added: null },
          ]),
        );
        if (broken) add(`It stages ${r.target}.`);
      }
    }
  }
  return found;
}

export function checkEdit(rules: WrittenRule[], change: ChangedFile[]): Found[] {
  return rules.flatMap((rule) => {
    // Writing a file is not committing it.
    if (settledBy(rule.rule) !== 'files' || /^(?:never-commit|package-manager)$/.test(rule.rule.kind))
      return [];
    const broken = inReach(rule, change).length ? checkFiles(rule.rule, change) : null;
    return broken ? [{ rule, why: broken.why }] : [];
  });
}

/** With no other way named, whether this once is fine is for the person to say. */
export const isAsk = (found: Found[]): boolean =>
  found.every((f) => f.rule.rule.kind === 'no-command' && !f.rule.rule.instead);
export const reasonFor = (found: Found[]): string =>
  `This breaks a rule written in this repository. ${found
    .map((f) => `${f.rule.where} says: ${f.rule.text}. ${f.why}`)
    .join(' ')}${
    isAsk(found) ? '' : ' Do it the way the rule says. If the rule is wrong, ask the person to change it.'
  }`;
