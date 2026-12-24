/**
 * A pull request held against the rules a team has already written down.
 *
 * The plan check reads sentences. This reads the change itself: the files it
 * touches and the lines it adds. Only three kinds of rule can be settled that
 * way with no judgement, and only those are read:
 *
 *   hands-off    "Don't touch yarn.lock." "Do not update files under `src/api/`."
 *   stay-inside  "Do not edit any files outside of the http-client-csharp folder."
 *   no-new-use   "Use `useIntl` instead of `injectIntl`."
 *
 * A rule with a condition in it ("unless you change package.json"), or one said
 * about a single place ("not here"), is not read. It comes back as null and
 * stays with a person. Browser-safe, deterministic, no model.
 */
export type PrRule =
  | { kind: 'hands-off'; target: string }
  | { kind: 'stay-inside'; target: string }
  | { kind: 'no-new-use'; target: string; instead: string | null };

export interface PrFile {
  path: string;
  /** Lines the change adds, without the leading plus. Null when the diff was not available. */
  added: string[] | null;
}
export interface PrHit {
  path: string;
  /** The added line that breaks the rule. Null when touching the file is what breaks it. */
  line: string | null;
}
export type PrOutcome = 'STOP' | 'CLEAR' | 'UNCHECKED';
export interface PrResult {
  outcome: PrOutcome;
  hits: PrHit[];
  why: string;
}

const CONDITION =
  /\b(?:unless|except|if|when|where|until|while|only|for now|yet|here|this (?:pr|time|change|case|test|line|method|function|class)|in (?:this|these|that)|more than|anymore|without|because of this|directly|as the|as a|in (?:the )?(?:test|tests|name|title))\b/i;
/** Someone reporting what they did, not stating a rule. */
const REPORT = /^(?:fixed|done|addressed|updated|changed|good|thanks|thank|yes|no,|ok|sure|valid|agreed|i )/i;
const NOT = String.raw`(?:do not|don['’]?t|never|avoid|(?:we )?(?:should not|shouldn['’]?t|must not|don['’]?t|do not))`;
const EDIT = String.raw`(?:touch|edit|chang|modify|updat|commit)(?:e|ing|ying)?`;
const FILE = String.raw`[\w.*/@-]*\.[A-Za-z][A-Za-z0-9]{0,9}`;
const FOLDER = String.raw`[\w./@*-]*[\w@*]`;

const HANDS_OFF = new RegExp(
  String.raw`^${NOT}\s+(?:be )?${EDIT}\s+(?:the |any |to )?[\x60'"]?(${FILE})[\x60'"]?(?: files?)?$`,
  'i',
);
const HANDS_OFF_FOLDER = new RegExp(
  String.raw`^${NOT}\s+(?:be )?${EDIT}\s+(?:any |the )*(?:files?|anything|code)\s+(?:under|inside|in)\s+(?:the |any )*[\x60'"]?(${FOLDER})/?[\x60'"]?(?: (?:folders?|director(?:y|ies)|dirs?))?$`,
  'i',
);
const THIS_FILE = new RegExp(String.raw`^${NOT}\s+(?:be )?${EDIT}\s+(?:this|that|the) file$`, 'i');
const STAY_INSIDE = new RegExp(
  String.raw`^${NOT}\s+(?:be )?${EDIT}\s+(?:any |other )*(?:files?|anything|code)\s+outside(?: of)?\s+(?:the )?[\x60'"]?(${FOLDER})/?[\x60'"]?(?: (?:folder|directory|dir|package))?$`,
  'i',
);
const INSTEAD = /^use\s+`([^`]{2,60})`\s+(?:instead of|rather than|not)\s+`([^`]{2,60})`$/i;
const NO_USE = new RegExp(String.raw`^${NOT}\s+(?:us|call|import)(?:e|ing)?\s+\x60([^\x60]{2,60})\x60$`, 'i');

/** `ms.date` is a field, not a file. */
const looksLikeFile = (t: string): boolean =>
  /[/*]/.test(t) ||
  /^\.\w+$/.test(t) ||
  /\.(?:lock|json|ya?ml|toml|mdx?|txt|sum|mod|cfg|ini|xml|props|config|[cm]?[jt]sx?|css|html|py|rb|go|rs|java|kt|cs|fs|vb|cc?|cpp|hh?|hpp|php|swift|sh|ps1|sql)$/i.test(
    t,
  );

const sentences = (text: string): string[] =>
  text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s*\([^()]*\)/g, (m) => (/^\(\)$/.test(m.trim()) ? m : ''))
    .split(/\r?\n|(?<=[.!?;])\s+|,\s+(?=but |and |please |it |it['’]s |its )/)
    .map((s) =>
      s
        .replace(/^[\s>*-]*(?:nit:?\s*)?/i, '')
        .replace(/^@[\w-]+[,:]?\s*(?:-\s*)?/, '')
        .replace(/^(?:please|pls),?\s+/i, '')
        .replace(/[\s,]*(?:please|as well|either|@[\w-]+|🙏)\s*[.!]*$/i, '')
        .replace(/[.!;\s]+$/, '')
        .replace(/\s+(?:as|because|since) (?:they|it|this) (?:is|are) (?:auto-?\s?)?generated$/i, '')
        .trim(),
    )
    .filter(Boolean);

/** A bare word such as `any` or `config` turns up in lines that do not use it that way, so it is not read. */
const tellsApart = (t: string): boolean => /[A-Z]|[^\w\s]|_/.test(t.slice(1)) && /[A-Za-z]{3}/.test(t);

/**
 * The one rule a sentence states that a change can be held against, or null.
 * `saidOn` is the file a review comment was left on: "this file" means that one.
 */
export function readRule(text: string, saidOn: string | null = null): PrRule | null {
  if (REPORT.test(text.trim())) return null;
  for (const s of sentences(text)) {
    if (CONDITION.test(s.replace(/`[^`]*`/g, ''))) continue;
    let m = HANDS_OFF.exec(s);
    if (m && looksLikeFile(m[1]!)) return { kind: 'hands-off', target: m[1]! };
    m = HANDS_OFF_FOLDER.exec(s);
    if (m)
      return {
        kind: 'hands-off',
        target:
          /\*\.\w+$/.test(m[1]!) || (!m[1]!.includes('/') && looksLikeFile(m[1]!)) ? m[1]! : `${m[1]!}/`,
      };
    if (saidOn && THIS_FILE.test(s)) return { kind: 'hands-off', target: saidOn };
    m = STAY_INSIDE.exec(s);
    if (m && !/^(?:this|that|these|those|it)$/i.test(m[1]!)) return { kind: 'stay-inside', target: m[1]! };
    m = INSTEAD.exec(s);
    if (m && tellsApart(m[2]!) && !m[1]!.includes(m[2]!))
      return { kind: 'no-new-use', target: m[2]!, instead: m[1]! };
    m = NO_USE.exec(s);
    if (m && tellsApart(m[1]!)) return { kind: 'no-new-use', target: m[1]!, instead: null };
  }
  return null;
}

export const sameRule = (a: PrRule, b: PrRule): boolean =>
  a.kind === b.kind && normal(a.target) === normal(b.target);
const normal = (t: string) => t.toLowerCase().replace(/^\.?\/|\(\)$/g, '');

const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** `yarn.lock` is that file in any folder; a path with a slash is that path, or one ending in it. */
function matchesFile(path: string, target: string): boolean {
  if (target.endsWith('/')) return isInside(path, target.slice(0, -1));
  const pattern = escape(target.replace(/^\.?\//, '')).replace(/\*+/g, '[^/]*');
  return new RegExp(`(?:^|/)${pattern}$`, 'i').test(path);
}
const isInside = (path: string, folder: string): boolean =>
  `/${path.toLowerCase()}`.includes(`/${folder.toLowerCase().replace(/^\.?\//, '')}/`);

/** The name as a whole word, so `Lazy<T>` finds `Lazy<T>` and `useIntl` does not find `useIntlFoo`. */
function uses(line: string, target: string): boolean {
  const name = target.replace(/\(\)$/, '');
  return new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(line);
}
/** Someone writing about a name is not using it. */
const isComment = (line: string): boolean =>
  /^\s*(?:\/\/|\/?\*|#(?!\[|include|if|define)|<!--|--\s)/.test(line);

const extension = (path: string): string => /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

/**
 * `saidOn` is the file the rule was written about, when that is known: a rule
 * about a name in C# says nothing about a Markdown page that mentions it.
 */
export function checkPr(rule: PrRule, files: readonly PrFile[], saidOn: string | null = null): PrResult {
  if (files.length === 0)
    return { outcome: 'UNCHECKED', hits: [], why: 'The list of changed files is empty.' };
  if (rule.kind === 'hands-off') {
    const hits = files
      .filter((f) => matchesFile(f.path, rule.target))
      .map((f) => ({ path: f.path, line: null }));
    return hits.length
      ? { outcome: 'STOP', hits, why: `It changes ${hits[0]!.path}, which the team said to leave alone.` }
      : { outcome: 'CLEAR', hits, why: `None of the ${files.length} changed files is ${rule.target}.` };
  }
  if (rule.kind === 'stay-inside') {
    const inside = files.filter((f) => isInside(f.path, rule.target));
    // The rule is about work on that folder. A change that never enters it is someone else's work.
    if (inside.length === 0)
      return {
        outcome: 'UNCHECKED',
        hits: [],
        why: `The change is not about ${rule.target}, so the rule may not apply.`,
      };
    const hits = files
      .filter((f) => !isInside(f.path, rule.target))
      .map((f) => ({ path: f.path, line: null }));
    return hits.length
      ? {
          outcome: 'STOP',
          hits,
          why: `${hits.length} of ${files.length} changed files are outside ${rule.target}.`,
        }
      : { outcome: 'CLEAR', hits, why: `All ${files.length} changed files are inside ${rule.target}.` };
  }
  const ext = saidOn ? extension(saidOn) : '';
  const about = ext ? files.filter((f) => extension(f.path) === ext) : files;
  if (about.length === 0)
    return { outcome: 'UNCHECKED', hits: [], why: `No .${ext} file changed, so the rule may not apply.` };
  const hits = about.flatMap((f) =>
    (f.added ?? [])
      .filter((l) => !isComment(l) && uses(l, rule.target))
      .map((line) => ({ path: f.path, line })),
  );
  if (hits.length)
    return {
      outcome: 'STOP',
      hits,
      why: `It adds ${rule.target}${rule.instead ? `; the team uses ${rule.instead}` : ''}.`,
    };
  const unread = about.filter((f) => f.added === null).length;
  return unread
    ? {
        outcome: 'UNCHECKED',
        hits,
        why: `The diff of ${unread} ${unread === 1 ? 'file was' : 'files were'} not available.`,
      }
    : { outcome: 'CLEAR', hits, why: `No added line uses ${rule.target}.` };
}

/** The added lines of a unified diff's hunks. */
export const addedLines = (patch: string): string[] =>
  patch
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++ '))
    .map((l) => l.slice(1));

/** The files and added lines of a `git diff`. A binary file has no lines to read, so its `added` is null. */
export function readDiff(diff: string): PrFile[] {
  const files: PrFile[] = [];
  let f: PrFile | null = null;
  let inHunk = false;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(line);
      f = { path: m?.[2] ?? line.slice(11), added: [] };
      files.push(f);
      inHunk = false;
    } else if (!f) continue;
    else if (line.startsWith('@@')) inHunk = true;
    else if (inHunk && line.startsWith('+')) f.added?.push(line.slice(1));
    else if (!inHunk && line.startsWith('+++ b/')) f.path = line.slice(6).replace(/\t.*$/, '');
    else if (!inHunk && /^(?:Binary files |GIT binary patch)/.test(line)) f.added = null;
  }
  return files;
}
