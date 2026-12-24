/**
 * A repository's own history, held against its own rules.
 *
 * Each rule is tried on every change that landed after the rule was written:
 * one commit on the main line, or the whole of a merge. Reads git and nothing
 * else: no network, no account, and it changes nothing. People are not named.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { checkPr, readDiff, type PrFile, type PrHit } from '../core/prCheck';
import { inReach, isRuleFile, rulesIn, type UnreadRule, type WrittenRule } from './ruleFile';

const MARK = '\u0001';
/** Said outright, because a person's own git settings may say otherwise, and a diff in another shape reads as empty. */
const PLAIN = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--no-color',
  '--no-relative',
  '--submodule=short',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];
/** One landed change a commit, and the merge itself rather than what it brought in. */
const LANDED = ['--first-parent', '--diff-merges=first-parent', '--no-show-signature', ...PLAIN];

async function* lines(dir: string, args: string[]): AsyncGenerator<string> {
  const git = spawn('git', ['-c', 'core.quotePath=false', '-C', dir, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
  });
  let error = '';
  git.stderr.on('data', (d: Buffer) => (error = (error + d.toString()).slice(-500)));
  const ended = new Promise<number>((done, fail) => {
    git.on('error', () => fail(new Error('git could not be started.')));
    git.on('close', (code) => done(code ?? 1));
  });
  ended.catch(() => undefined);
  for await (const line of createInterface({ input: git.stdout, crlfDelay: Infinity })) yield line;
  if ((await ended) !== 0) throw new Error(error.trim() || `git ${args[0]} failed.`);
}
async function git(dir: string, ...args: string[]): Promise<string> {
  const out: string[] = [];
  for await (const l of lines(dir, args)) out.push(l);
  return out.join('\n');
}
/** A name from the command line must never be read as an option. */
async function commit(dir: string, name: string): Promise<string> {
  try {
    return await git(dir, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`);
  } catch {
    throw new Error(`There is no commit called ${name} here.`);
  }
}

export interface Rules {
  files: string[];
  read: WrittenRule[];
  unread: UnreadRule[];
}
/** The rules as they stand at a commit, not as they lie in the working folder. */
export async function rulesAt(dir: string, at = 'HEAD'): Promise<Rules> {
  const sha = await commit(dir, at);
  const files = (await git(dir, 'ls-tree', '-r', '--name-only', '--full-tree', sha))
    .split('\n')
    .filter(isRuleFile);
  const all = await Promise.all(
    files.map(async (f) => rulesIn(f, await git(dir, 'cat-file', 'blob', `${sha}:${f}`))),
  );
  return { files, read: all.flatMap((r) => r.read), unread: all.flatMap((r) => r.unread) };
}

export type Who = 'agent' | 'automation' | 'person';
const AGENTS: ReadonlyArray<[RegExp, string]> = [
  [/copilot/i, 'Copilot'],
  [/claude|anthropic/i, 'Claude'],
  [/cursor/i, 'Cursor'],
  [/devin/i, 'Devin'],
  [/codex|openai/i, 'Codex'],
  [/google-labs-jules|gemini-code/i, 'Google'],
];
/** From the author and any Co-authored-by lines. An agent that left no mark counts as a person. */
export function whoMade(signature: string): { who: Who; agent: string | null } {
  const agent = AGENTS.find(([is]) => is.test(signature))?.[1] ?? null;
  if (agent) return { who: 'agent', agent };
  return {
    who: /\[bot\]|github-actions|renovate|dependabot/i.test(signature) ? 'automation' : 'person',
    agent,
  };
}

interface Landed {
  sha: string;
  at: string;
  title: string;
  who: Who;
  agent: string | null;
}
export interface Break extends Landed {
  hits: PrHit[];
}
export interface RuleHistory extends WrittenRule {
  since: { sha: string; at: string };
  /** Changes since that the rule could be tried on. */
  tried: number;
  broken: Break[];
}
export interface Scan extends Omit<Rules, 'read'> {
  head: string;
  rules: RuleHistory[];
  /** Landed changes looked at. */
  changes: number;
  /** Set when history was cut short, by a shallow clone or by the limit. */
  partial: string | null;
}

/** The change that first landed the line. Null when it is not on the main line, as in a shallow clone. */
async function writtenOn(
  dir: string,
  head: string,
  r: WrittenRule,
): Promise<{ sha: string; at: string } | null> {
  const log = await git(
    dir,
    'log',
    ...LANDED,
    '--reverse',
    `--format=%H %cI`,
    `-S${r.source.trim()}`,
    head,
    '--',
    `:(top,literal)${r.file}`,
  );
  const [sha, at] = (log.split('\n')[0] ?? '').split(' ');
  return sha && at ? { sha, at } : null;
}

const regex = (s: string) => s.replace(/\(\)$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every landed change, oldest last, as its files. With `names`, only changes that add or drop one, with their lines. */
async function* landed(
  dir: string,
  head: string,
  limit: number,
  names: string[],
): AsyncGenerator<Landed & { files: PrFile[] }> {
  const what = names.length ? ['-p', '-U0', '-E', `-G${names.map(regex).join('|')}`] : ['--name-only'];
  const format = `--format=${MARK}%H%x09%cI%x09%an %ae %(trailers:key=Co-authored-by,valueonly,separator=%x20)%x09%s`;
  let now: Landed | null = null;
  let body: string[] = [];
  const done = () => ({
    ...now!,
    files: names.length
      ? readDiff(body.join('\n'))
      : body.filter(Boolean).map((path) => ({ path: unquote(path), added: [] })),
  });
  for await (const line of lines(dir, ['log', ...LANDED, `--max-count=${limit}`, format, ...what, head])) {
    if (!line.startsWith(MARK)) {
      if (now) body.push(line);
      continue;
    }
    if (now) yield done();
    const [sha = '', at = '', signature = '', ...title] = line.slice(1).split('\t');
    now = { sha, at, title: title.join(' '), ...whoMade(signature) };
    body = [];
  }
  if (now) yield done();
}
const unquote = (p: string) =>
  p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(["\\])/g, '$1') : p;

export async function scanRepo(dir: string, o: { limit?: number; at?: string } = {}): Promise<Scan> {
  const limit = o.limit ?? 5000;
  const head = await commit(dir, o.at ?? 'HEAD');
  const { files, read, unread } = await rulesAt(dir, head);
  const order = new Map<string, number>();
  for await (const sha of lines(dir, ['rev-list', '--first-parent', `--max-count=${limit}`, head]))
    order.set(sha, order.size);
  const total = Number(await git(dir, 'rev-list', '--first-parent', '--count', head));
  const shallow = (await git(dir, 'rev-parse', '--is-shallow-repository')) === 'true';
  const partial = shallow
    ? 'This is a shallow clone, so older changes are missing. For all of them: git fetch --unshallow'
    : total > limit
      ? `Only the latest ${limit} of ${total} changes were looked at.`
      : null;

  const rules = await Promise.all(
    read.map(async (r): Promise<RuleHistory & { until: number }> => {
      const since = await writtenOn(dir, head, r);
      return {
        ...r,
        since: since ?? { sha: '', at: '' },
        // A rule older than what was looked at is tried on all of it.
        until: (since && order.get(since.sha)) ?? (since || shallow ? order.size : 0),
        tried: 0,
        broken: [],
      };
    }),
  );
  const tryOn = (r: (typeof rules)[number], c: Landed & { files: PrFile[] }) => {
    const mine = inReach(r, c.files);
    if (!mine.length) return;
    const result = checkPr(r.rule, mine);
    if (result.outcome === 'STOP') {
      const { sha, at, title, who, agent } = c;
      r.broken.push({ sha, at, title, who, agent, hits: result.hits });
    }
  };
  const aboutFiles = rules.filter((r) => r.rule.kind !== 'no-new-use');
  const aboutNames = rules.filter((r) => r.rule.kind === 'no-new-use');
  const pass = async (of: typeof rules, names: string[]) => {
    if (!of.length) return;
    for await (const c of landed(dir, head, limit, names))
      for (const r of of) if ((order.get(c.sha) ?? Infinity) < r.until) tryOn(r, c);
  };
  await Promise.all([
    pass(aboutFiles, []),
    pass(
      aboutNames,
      aboutNames.map((r) => r.rule.target),
    ),
  ]);
  return {
    head,
    files,
    unread,
    changes: order.size,
    partial,
    rules: rules.map(({ until, ...r }) => ({ ...r, tried: until, broken: r.broken.reverse() })),
  };
}

export interface Guarded extends WrittenRule {
  why: string;
  hits: PrHit[];
}
/**
 * A change held against the rules in force before it. The rules are read at
 * the base, so a change cannot get past a rule by deleting it.
 */
export async function guard(
  dir: string,
  base: string,
  head = 'HEAD',
): Promise<Rules & { changed: number; broken: Guarded[] }> {
  const [b, h] = await Promise.all([commit(dir, base), commit(dir, head)]);
  let from: string;
  try {
    from = await git(dir, 'merge-base', b, h);
  } catch {
    throw new Error('The two commits share no history here. Fetch more of it: fetch-depth: 0');
  }
  const [rules, diff] = await Promise.all([rulesAt(dir, b), git(dir, 'diff', ...PLAIN, '-U0', from, h)]);
  const files = readDiff(diff);
  const broken = rules.read.flatMap((r): Guarded[] => {
    const mine = inReach(r, files);
    const result = mine.length ? checkPr(r.rule, mine) : null;
    return result?.outcome === 'STOP' ? [{ ...r, why: result.why, hits: result.hits }] : [];
  });
  return { ...rules, changed: files.length, broken };
}
