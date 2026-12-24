/**
 * The rules a team has already written for its agents, taken from the files
 * agents read: AGENTS.md, CLAUDE.md, Copilot, Cursor, Windsurf and Gemini.
 *
 * The kinds read here are the ones people really write (benchmarks/rulefiles)
 * and that a change or its commits can settle with no judgement. A rule with a
 * condition in it, or standing under a heading about one part of the project,
 * is not read. It is returned as unread, so nobody takes a clean result to
 * mean the whole file was checked. Browser-safe, deterministic, no model.
 */
import { readRule, type PrRule } from '../core/prCheck';

export type Rule =
  | PrRule
  /** Files that must not be in the repository. Deleting one is fine. */
  | { kind: 'never-commit'; target: string }
  /** Another package manager's lockfile. */
  | { kind: 'package-manager'; target: string }
  | { kind: 'commit-format'; target: 'conventional commits' }
  | { kind: 'no-ai-credit'; target: 'AI credit lines' }
  | { kind: 'sign-off'; target: 'Signed-off-by' }
  /** A command, or a flag, that must not be run. Seen only as an agent acts: nothing of it is left in the change. */
  | { kind: 'no-command'; target: string; instead: string | null }
  | { kind: 'no-direct-push'; target: string };
export type RuleKind = Rule['kind'];
/** What settles a rule: the changed files, the commits, or only the moment an agent acts, because nothing is left to see after. */
export const settledBy = (r: Rule): 'files' | 'commits' | 'act' =>
  r.kind === 'no-command' || r.kind === 'no-direct-push'
    ? 'act'
    : r.kind === 'commit-format' || r.kind === 'no-ai-credit' || r.kind === 'sign-off'
      ? 'commits'
      : 'files';

export interface WrittenRule {
  /** `AGENTS.md:12` */
  where: string;
  file: string;
  line: number;
  /** The line as written, for finding when it was added. */
  source: string;
  /** The rule in the team's own words. */
  text: string;
  rule: Rule;
  /** "Not by hand": a tool may still do it, and a diff does not say who did. So a break asks, and never stops. */
  asks: boolean;
  /** The folder the rule file speaks for: '' is the whole repository. */
  folder: string;
}
export interface UnreadRule {
  where: string;
  text: string;
}

const NAMES = /(?:^|\/)(?:AGENTS|CLAUDE|GEMINI)\.md$/i;
const ROOTED =
  /^(?:\.github\/copilot-instructions\.md|\.github\/instructions\/.+\.instructions\.md|\.cursor\/rules\/.+\.mdc?|\.cursorrules|\.windsurfrules|\.windsurf\/rules\/.+\.md)$/i;
export const isRuleFile = (path: string): boolean => NAMES.test(path) || ROOTED.test(path);
/** A nested AGENTS.md speaks for its own folder. The dotted ones speak for the repository. */
const folderOf = (path: string): string =>
  NAMES.test(path) && path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';

const ORDER =
  /\b(?:never|do not|don['’]?t|must|always|avoid|should(?: not|n['’]?t)?|only|required?|prefer)\b|^(?:no|use|follow)\s/i;
/** Words that make a rule hold only sometimes, or only somewhere. */
const SOMETIMES =
  /\b(?:unless|except|if|when|whenever|where|until|while|only|for now|without|outside|inside|within|during|before|after|more than|just|lightly|casually|blindly|bare|public api|always?\s+ask|prefer(?:red|ably)?|encouraged|recommended|optional|ideally|usually|generally|where possible|as an?|for (?!everything|all|commit|every)\w+|in (?!commit|this repo|the repo|new code|any commit|pull requests?\b|prs?\b)\S+)\b/i;
/** A heading or a lead-in that ties what follows to one part of the project, or shows what is wrong. */
const PART =
  /[`/]|\b(?:when|if|for|tests?|testing|e2e|examples?|bad|wrong|docs?|documentation|frontend|backend|server|client|api|ui|web|mobile|ios|android|cli|sdk|plugins?|release|migration|legacy|review(?:ing|s)?|checklist|questions?|faq|known|history|changelog)\b/i;

const NARROW = /\b(?:in|when|if|for|tests?|only|non-\w+)\b/i;

const NEG = String.raw`(?:(?:you |we |agents? )?(?:must not|should not|do not|don['’]?t|never|cannot)(?: ever)?|avoid)`;
const TICK = '`[^`]+`';
const LIST = String.raw`${TICK}(?:(?:\s*,\s*(?:or |and )?|\s*\/\s*|\s+(?:or|and|nor)\s+)${TICK})*`;
const FILLER = String.raw`(?:(?:the|any|to|a|an|files?|anything|code|under|in|inside|folders?|director(?:y|ies)|contents? of|generated|vendored|compiled|build|output|artifacts?|your|local)\s+)*`;
const END = String.raw`(?:\s+(?:files?|folders?|director(?:y|ies)|types?|calls?|output|artifacts?))?`;
const HANDS = String.raw`(?:manually |directly |hand-?\s?)`;
const EDITS = new RegExp(
  String.raw`^${NEG}\s+(${HANDS})?(?:touch|edit|chang|modify|updat|alter)(?:e|ing|ying)?\s+${FILLER}(${LIST})${END}(\s+(?:by hand|manually|directly))?$`,
  'i',
);
const COMMITS = new RegExp(
  String.raw`^${NEG}\s+(?:commit|check in|stage)(?:ting|ing)?\s+${FILLER}(${LIST})${END}(?:\s+to (?:git|the repo(?:sitory)?))?$`,
  'i',
);
const NOTHING_ELSE =
  /^(?:[\s,/]|\b(?:and|or|any|all|the|a|other|auto|generated|vendored|compiled|build|output|outputs|artifacts?|files?|folders?|director(?:y|ies)|code|content|contents|under|in|inside|like|such|as|etc)\b|[-.])*$/i;
const SEVERAL = new RegExp(String.raw`^${NEG}\s+(commit|check in|edit|modify|touch)\s+(.*${TICK}.*)$`, 'i');
const RUNS = new RegExp(
  String.raw`^(?:${NEG}\s+(?:run|us|invok|execut|call|pass)(?:e|ing)?|no)\s+(?:the )?(${LIST})(?: commands?)?$`,
  'i',
);
const PUSHES =
  /^(?:(?:do not|don['’]?t|never|must not)(?: ever)?)\s+(?:force[- ])?(?:push|commit)(?:\s+(?:or|and|\/)\s+(?:push|commit))?\s+(?:directly\s+)?to\s+(?:the\s+)?`?(main|master|develop|trunk)`?(?:\s*(?:\/|or|and)\s*`?(main|master|develop|trunk)`?)?(?:\s+(?:branch|directly))?$/i;
const USES = new RegExp(
  String.raw`^(?:${NEG}\s+(?:us|call|import|introduc|writ)(?:e|ing)?|no)\s+(?:new |raw |bare |the |any )?(${LIST})${END}(?:\s+in new code)?$`,
  'i',
);
const NOT_THAT = new RegExp(
  String.raw`^(?:always )?use\s+(${LIST})${END},?\s+(?:not|never|instead of|rather than)\s+(?:use |raw |bare |the )?(${LIST})${END}$`,
  'i',
);

const LOCKS: Readonly<Record<string, string[]>> = {
  npm: ['package-lock.json'],
  yarn: ['yarn.lock'],
  pnpm: ['pnpm-lock.yaml'],
  bun: ['bun.lock', 'bun.lockb'],
};
const MANAGER = String.raw`(?:\x60(?:npm|yarn|pnpm|bun)\x60|(?<!\x60)\b(?:npm|yarn|pnpm|bun)\b(?![\x60\w@/.-]))`;
/** The managers a sentence rules out: bare names, never a command such as `npm publish`. */
const NOT_NPM = new RegExp(
  String.raw`(?:^|[\s(;,—–-])(?:not|never|no|don['’]?t|instead of|rather than)\s+(?:use\s+)?(${MANAGER}(?:(?:\s*,\s*(?:or |and )?|\s*\/\s*|\s+(?:or|and|nor)\s+)${MANAGER})*)(?=\)?$|\)|\s*[,;.(—–]|\s+-\s|\s+(?:in this repo|here|for (?:everything|all|installs?|package|dependenc|js))\b)`,
  'i',
);

const managers = (s: string): string[] => s.toLowerCase().match(/npm(?!\w)|yarn|pnpm|bun/g) ?? [];
const ticks = (s: string): string[] => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());

const EXTENSION =
  /\.(?:lockb?|json[c5]?|ya?ml|toml|mdx?|txt|sum|mod|cfg|ini|xml|props|targets|config|[cm]?[jt]sx?|css|scss|html|vue|svelte|py|pyi|ipynb|rb|go|rs|java|kts?|cs|fs|vb|cc?|cpp|hh?|hpp|php|swift|sh|ps1|sql|proto|graphql|gradle|plist|pbxproj|snap|csproj|sln|env|pem|key|db|sqlite3?|log|map|min\.js)$/i;
const FOLDERS =
  /^(?:node_modules|dist|build|target|vendor|coverage|out|bin|obj|\.env|\.venv|venv|__pycache__|\.next|\.idea|\.vscode|\.DS_Store)$/i;
/** What a path in code marks means: a folder ends in a slash. Null when it may not be a path at all. */
function asPath(t: string): string | null {
  if (/\s|[(){}<>=;$|"']|:\/\/|^@|^~|\.\./.test(t)) return null;
  const folder = t.replace(/\/(?:\*\*?(?:\/\*)?)?$/, '');
  if (folder !== t) return folder ? `${folder}/` : null;
  if (/^\.env(?:\.[\w*]+)?$/.test(t) || EXTENSION.test(t)) return t.replace(/^\*\*\//, '');
  if (FOLDERS.test(t)) return `${t}/`;
  // `src/gen` may be a folder or a file: a slash alone does not say, so it is taken as a folder only without a dot.
  return /^[\w-]+(?:\/[\w-]+)+$/.test(t) ? `${t}/` : null;
}
/** "`*.rs` generated files" is about some of them, and which ones is not said. */
const narrow = (t: string): string | null => (/^(?:\*\*\/)?\*\.(?:[a-z]{1,5})$/i.test(t) ? null : asPath(t));
/** A name that cannot turn up by chance in a line that does not use it. */
function asName(t: string): string | null {
  if (t === 'any' || t === 'Any') return t;
  if (/\s/.test(t) || t.length > 60 || /^[-/.~]*$/.test(t) || /^--?\w/.test(t) || asPath(t)) return null;
  if (/^[\w$.]+\(\)$/.test(t)) return /[a-z]{2}/i.test(t) ? t : null;
  // `Optional[Type]` and `sleep(for:)` stand for a use of it; none is ever written that way.
  if (/[*…]|\.\.\.|<>|:\)$|[[<](?:Type|T|X)[\]>]|^@(?:latest|main|master)$/.test(t)) return null;
  return /[A-Za-z]{3}/.test(t) && (/[a-z][A-Z]|[^\w\s-]|_/.test(t.slice(1)) || /^@\w/.test(t)) ? t : null;
}
const HEADS =
  /^(?:git|gh|npm|npx|pnpm|pnpx|yarn|bun|bunx|deno|node|pip3?|pipx|python3?|uv|poetry|conda|pytest|cargo|rustc|rustfmt|go|gofmt|make|cmake|ninja|docker(?:-compose)?|kubectl|helm|terraform|dotnet|msbuild|mvn|gradle|bazel|swift|xcodebuild|flutter|dart|rake|bundle|gem|rspec|composer|php|artisan|mix|sbt|tsc|jest|vitest|eslint|prettier|black|ruff|mypy|turbo|nx|sed|rm|curl|wget|sudo|just|task)$/;
/** A command someone could type. `make` or `go` alone is a word as well, but not in code marks after "never run". */
function asCommand(t: string): string | null {
  if (/[<>|;&…]|\.\.\./.test(t) || t.length > 80) return null;
  if (/^--[a-z][\w-]+$/.test(t)) return t;
  return HEADS.test(t.split(/\s+/)[0]!) || /^\.\/[\w./-]+(?:\s|$)/.test(t) ? t.replace(/\s+/g, ' ') : null;
}
const all = <T>(list: string[], f: (t: string) => T | null): T[] | null => {
  const got = list.map(f);
  return got.length && got.every((x) => x !== null) ? (got as T[]) : null;
};

/** Everything one sentence orders that can be held against a change, or null. All of it or none: half a rule is not the rule. */
function readSentence(sentence: string): { rules: Rule[]; asks: boolean } | null {
  const label = /^([A-Z][^:`.]{0,40}):\s+(?=\S)/.exec(sentence);
  if (label && NARROW.test(label[1]!)) return null;
  let s = sentence.slice(label?.[0].length ?? 0).trim();
  s = s.replace(/^(?:critical|important|must|always|please|note)[:,]\s*/i, '');

  const about = commitRule(s, sentence);
  if (about) return { rules: [about], asks: false };
  const npm =
    s.length < 160 &&
    !/\b(?:unless|except|if|when|prefer|directly|distribut\w*|publish\w*|releases?)\b/i.test(s)
      ? NOT_NPM.exec(s)
      : null;
  if (npm) {
    const uses = managers(s.slice(0, npm.index));
    const banned = [...new Set(managers(npm[1]!))].filter((m) => !uses.includes(m));
    // "Runs on Workers, not Bun" is a remark: an order says so, or names the manager to use.
    if (banned.length && (uses.length || /^(?:do not|don['’]?t|never|no|must not|avoid)\b/i.test(s)))
      return {
        rules: banned.flatMap((m) => LOCKS[m]!.map((target): Rule => ({ kind: 'package-manager', target }))),
        asks: false,
      };
  }

  // What follows a dash, a semicolon or a bracket is a reason, unless it takes something back.
  // Code marks are set aside first, so nothing is cut inside one. "(`a`, `b`)" names the things meant.
  const kept: string[] = [];
  const bare = s
    .replace(/`[^`]*`/g, (t) => `\uE000${kept.push(t) - 1}\uE001`)
    .replace(/\((\uE000[^()]*\uE001)\)/, '$1');
  const whole = (x: string) => x.replace(/\uE000(\d+)\uE001/g, (_, n: string) => kept[Number(n)]!);
  const cut =
    /\s+[—–-]+\s+|\s*—\s*|\s*[;:]\s+|\s+\(|,\s+(?=use |it |they |as |because |since )|\s+(?=because |since |as (?:it|they) )/.exec(
      bare,
    );
  const order = whole(cut ? bare.slice(0, cut.index) : bare);
  const reason = cut ? whole(bare.slice(cut.index)) : '';
  // "Do not edit any files outside of `web/`" is one of the three core kinds, and "outside" is its point.
  if (/\boutside\b/i.test(order) && !takesBack(reason)) {
    const stay = readRule(order);
    if (stay?.kind === 'stay-inside') return { rules: [stay], asks: false };
  }
  if (SOMETIMES.test(order.replace(/`[^`]*`/g, '``')) || takesBack(reason)) return null;
  const tidy = order.replace(/[\s,.:;]+$/, '');

  let m: RegExpExecArray | null = PUSHES.exec(tidy);
  if (m)
    return {
      rules: m
        .slice(1, 3)
        .flatMap((b): Rule[] => (b ? [{ kind: 'no-direct-push', target: b.toLowerCase() }] : [])),
      asks: false,
    };
  m = RUNS.exec(tidy);
  if (m) {
    const list = ticks(m[1]!);
    const commands = list.every((t) => LOCKS[t]) ? null : all(list, asCommand);
    if (commands) {
      const instead = /^\W*use\s+(?:only )?(`[^`]+`)/i.exec(reason)?.[1]?.slice(1, -1) ?? null;
      return { rules: commands.map((target) => ({ kind: 'no-command', target, instead })), asks: false };
    }
  }
  m = EDITS.exec(tidy);
  if (m) {
    const paths = all(ticks(m[2]!), narrow);
    const asks =
      Boolean(m[1] || m[3]) || /\bre-?(?:generat|run|build|creat)|\brun\b|\bsource\b|\bhand\b/i.test(reason);
    return paths && { rules: paths.map((target) => ({ kind: 'hands-off', target })), asks };
  }
  m = COMMITS.exec(tidy);
  if (m) {
    const paths = all(ticks(m[1]!), asPath);
    return paths && { rules: paths.map((target) => ({ kind: 'never-commit', target })), asks: false };
  }
  // "Never commit `.env`, keys or build output": each thing named is ruled out by itself, so the paths among them count.
  m = /\b(?:to|from|via|with|using|against|on|through|by|or (?!generated)\w+ing)\b/i.test(
    tidy.replace(/`[^`]*`/g, '``'),
  )
    ? null
    : SEVERAL.exec(tidy);
  if (m) {
    const kind = /^(?:commit|check)/i.test(m[1]!) ? 'never-commit' : 'hands-off';
    const paths = ticks(m[2]!).flatMap((t) => narrow(t) ?? []);
    // "The version in `package.json`" is not all of package.json, so an edit rule may say little else.
    if (kind === 'hands-off' && !NOTHING_ELSE.test(m[2]!.replace(/`[^`]*`/g, ' '))) return null;
    return paths.length ? { rules: paths.map((target) => ({ kind, target })), asks: false } : null;
  }
  m = USES.exec(tidy);
  if (m) {
    const list = ticks(m[1]!);
    if (list.every((t) => LOCKS[t]))
      return {
        rules: list.flatMap((t) => LOCKS[t]!.map((target): Rule => ({ kind: 'package-manager', target }))),
        asks: false,
      };
    const names = all(list, asName);
    return (
      names && { rules: names.map((target) => ({ kind: 'no-new-use', target, instead: null })), asks: false }
    );
  }
  m = NOT_THAT.exec(tidy);
  if (m) {
    const theirs = ticks(m[2]!);
    const ours = ticks(m[1]!)[0]!;
    const commands =
      asCommand(ours) && !theirs.some((t) => ours.startsWith(t)) ? all(theirs, asCommand) : null;
    if (commands)
      return {
        rules: commands.map((target) => ({ kind: 'no-command', target, instead: ours })),
        asks: false,
      };
    const names = all(theirs, asName);
    const instead = ticks(m[1]!)[0]!;
    if (!names || names.some((n) => instead.includes(n.replace(/\(\)$/, '')))) return null;
    return { rules: names.map((target) => ({ kind: 'no-new-use', target, instead })), asks: false };
  }
  const core = readRule(order);
  if (!core || !s.includes(core.target.replace(/\/$/, ''))) return null;
  if (core.kind === 'no-new-use' && !asName(core.target)) return null;
  if (core.kind === 'hands-off' && /\bcommit/i.test(order))
    return { rules: [{ kind: 'never-commit', target: core.target }], asks: false };
  return { rules: [core], asks: false };
}
const takesBack = (reason: string): boolean =>
  /\b(?:unless|except|exceptions?|only|but|however|when|if|allowed|ok(?:ay)?|fine|without|inside)\b/i.test(
    reason,
  );

/** The three rules about commits that turn up again and again. */
function commitRule(s: string, sentence: string): Rule | null {
  if (s.length > 260) return null;
  const words = s.replace(/`[^`]*`/g, '``').replace(/\([^)]*\)/g, '');
  const not = /\b(?:not|never|no|don['’]?t|omit|without|avoid)\b/i.test(words);
  if (
    /co-?author(?:ed-?by|ship|\b)|\b(?:ai|claude|agent|tool)[ /-](?:\w+ )?(?:attribution|credit)|generated (?:with|by) \W*(?:claude|ai\b)/i.test(
      s,
    )
  ) {
    const banned =
      /^(?:(?:you |agents? )?(?:do not|don['’]?t|never|must not)\s+(?:an? |ai )?(?:add|includ|put|append|`?co-?author)|no\s|omit\s)/i.test(
        s,
      ) ||
      /\b(?:do not|don['’]?t|never|must not)\s+(?:add|include|put|append)\b[^.]{0,30}(?:co-?authored|attribution)/i.test(
        s,
      );
    const links = /\blinks?\b/i.test(s) && !/co-?author|generated/i.test(s);
    return banned && !links && !/\b(?:unless|except|if|when|instead|human)\b/i.test(words)
      ? { kind: 'no-ai-credit', target: 'AI credit lines' }
      : null;
  }
  if (
    not ||
    /\b(?:prefer|optional|encouraged|recommended|ideally|if|when|unless|except|only|most|example|preferred|favou?rs?|version bumps?)\b/i.test(
      words,
    ) ||
    /\b(?:no|not|never|without)\s+(?:\w+\s+)?conventional/i.test(s)
  )
    return null;
  if (/\bconventional[ -]commits?\b/i.test(s)) {
    const says =
      /^(?:(?:always |please )?(?:use|follow|write)|conventional[ -]commits?|\[conventional commits?\]|(?:all |every |the )?(?:git )?(?:commits?|commit messages?|commit titles?|pr titles?|pull request titles?|we |this (?:repo|project))\b)/i.test(
        s,
      );
    // A title is not in the history, and what is there may not have been it.
    if (
      /titles?/i.test(sentence) &&
      !/commit (?:messages?|titles?|subjects?)|commits and|and commits|for (?:all )?commits/i.test(s)
    )
      return null;
    return says ? { kind: 'commit-format', target: 'conventional commits' } : null;
  }
  if (/signed-off-by|\bsign(?:ed)?[ -]?off\b|commit -s\b|--signoff|`-s` flag/i.test(s))
    return /\bcommits?\b/i.test(s) &&
      /\b(?:must|always|all|every|required?|requires|sign[ -]?off|use)\b/i.test(s) &&
      !/\bhuman|agents?\b/i.test(s)
      ? { kind: 'sign-off', target: 'Signed-off-by' }
      : null;
  return null;
}

interface Block {
  /** The text, wrapped lines joined, and where in it each line starts. */
  text: string;
  lines: Array<{ at: number; n: number }>;
  indent: number;
  item: boolean;
}

export const sameRule = (a: Rule, b: Rule): boolean =>
  a.kind === b.kind && a.target.toLowerCase() === b.target.toLowerCase();

export function rulesIn(file: string, markdown: string): { read: WrittenRule[]; unread: UnreadRule[] } {
  const read: WrittenRule[] = [];
  const unread: UnreadRule[] = [];
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  let from = 0;
  let narrowed = false;
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      from = end + 1;
      const only = /^(?:applyTo|globs):\s*["']?([^"'\s]+)/m.exec(lines.slice(1, end).join('\n'))?.[1];
      narrowed = Boolean(only && !/^\*\*?(?:\/\*)?$/.test(only));
    }
  }

  let headings: string[] = [];
  let lead: string | null = null;
  let parents: Block[] = [];
  let block: Block | null = null;
  const close = () => {
    const b = block;
    block = null;
    if (!b) return;
    if (!b.item) {
      parents = [];
      lead = /:\s*$/.test(b.text) ? b.text : null;
    } else parents = parents.filter((p) => p.indent < b.indent);
    // Read under what it stands: "In tests:" and "## Mobile" narrow everything below them.
    const context = [...headings.slice(1), ...(b.item && lead ? [lead] : []), ...parents.map((p) => p.text)];
    const scoped = narrowed || context.some((c) => PART.test(c));
    let at = 0;
    for (const raw of b.text.split(/(?<=[.!?])\s+(?=[A-Z`*[])/)) {
      const start = b.text.indexOf(raw, at);
      at = start + raw.length;
      const n = b.lines.filter((l) => l.at <= start).at(-1)!.n;
      const sentence = raw
        .replace(/\*\*|__/g, '')
        .trim()
        .replace(/[.!\s]+$/, '');
      if (!sentence) continue;
      const where = `${file}:${n + 1}`;
      const found = scoped ? null : readSentence(sentence);
      if (found) {
        for (const rule of found.rules)
          if (!read.some((r) => sameRule(r.rule, rule)))
            read.push({
              where,
              file,
              line: n + 1,
              source: lines[n]!,
              text: sentence,
              rule,
              asks: found.asks,
              folder: folderOf(file),
            });
      } else if (ORDER.test(sentence)) unread.push({ where, text: sentence });
    }
    if (b.item) parents.push(b);
  };
  let fenced = false;
  lines.forEach((source, n) => {
    if (n < from) return;
    if (/^\s*(?:```|~~~)/.test(source)) {
      close();
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const heading = /^\s{0,3}(#{1,6})\s+(.*)/.exec(source);
    if (heading) {
      close();
      headings = [...headings.slice(0, heading[1]!.length - 1), heading[2]!];
      while (headings.length < heading[1]!.length) headings.splice(-1, 0, '');
      lead = null;
      parents = [];
      return;
    }
    if (!source.trim() || /^\s*(?:<!--|\||<\/?\w+)/.test(source)) return close();
    const item = /^(\s*)(?:[-*+>]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)/.exec(source);
    if (item) {
      close();
      block = { text: item[2]!.trim(), lines: [{ at: 0, n }], indent: item[1]!.length, item: true };
    } else if (block) {
      block.lines.push({ at: block.text.length + 1, n });
      block.text += ` ${source.trim()}`;
    } else block = { text: source.trim(), lines: [{ at: 0, n }], indent: 0, item: false };
  });
  close();
  return { read, unread };
}

/** The files a rule speaks for. A nested AGENTS.md says nothing about the rest of the repository. */
export const inReach = <T extends { path: string }>(
  rule: Pick<WrittenRule, 'folder'>,
  files: readonly T[],
): T[] => (rule.folder ? files.filter((f) => f.path.startsWith(rule.folder)) : [...files]);
