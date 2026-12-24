/**
 * The rules a team has already written for its agents, taken from the files
 * agents read: AGENTS.md, CLAUDE.md, Copilot, Cursor, Windsurf and Gemini.
 *
 * Only a rule a change can settle by itself is read (see src/core/prCheck.ts).
 * Every other line that gives an order is returned too, as unread, so nobody
 * takes a clean result to mean the whole file was checked.
 */
import { readRule, sameRule, type PrRule } from '../core/prCheck';

export interface WrittenRule {
  /** `AGENTS.md:12` */
  where: string;
  file: string;
  line: number;
  /** The line as written, for finding when it was added. */
  source: string;
  /** The rule on its own, in words the checker reads. */
  text: string;
  rule: PrRule;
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
  /\b(?:never|do not|don['’]?t|must|always|avoid|should(?: not|n['’]?t)?|only|required?|prefer)\b/i;
const NOT = String.raw`(?:do not|don['’]?t|never|avoid|must not|should not)`;
const EDIT = String.raw`(?:ever )?(?:touch|edit|chang|modify|updat|commit)(?:e|ing|ying)?`;
/** "Never edit `a.lock`, `gen/` or `x/y`": one order about several things in code marks. */
const SEVERAL = new RegExp(
  String.raw`^${NOT}\s+${EDIT}\s+(?:the |any |to |files? |anything |code |generated |under |in |inside )*((?:\x60[^\x60\s]+\x60(?:,? (?:or|and|nor) |, ?|\/| )?)+)(?:files?|folders?|director(?:y|ies))?$`,
  'i',
);

/**
 * A sentence, put the way the checker reads it. "Do not edit X by hand" is left
 * alone on purpose: a tool may still rewrite X, and a diff does not say who did.
 */
function plainly(sentence: string): string[] {
  const s = sentence
    .replace(/^[A-Z][\w ]{0,30}:\s+(?=(?:do not|don|never|avoid|use)\b)/i, '')
    .replace(
      /\s*(?:[-–—:;,]|\()\s*(?:it|they|these|this|those)(?:['’]s|['’]re| is| are) (?:auto-?\s?)?generated\b.*$/i,
      '',
    );
  const m = SEVERAL.exec(s);
  if (!m) return [s];
  return [...m[1]!.matchAll(/`([^`]+)`/g)].map(([, t]) =>
    // A folder is written with a closing slash or as a glob over everything under it.
    /\/(?:\*\*?(?:\/\*)?)?$/.test(t!)
      ? `Do not edit files under \`${t!.replace(/\/(?:\*\*?(?:\/\*)?)?$/, '')}/\``
      : `Do not edit \`${t!.replace(/^\*\*\//, '')}\``,
  );
}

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
  let fenced = false;
  lines.forEach((source, i) => {
    if (i < from) return;
    if (/^\s*(?:```|~~~)/.test(source)) {
      fenced = !fenced;
      return;
    }
    if (fenced || /^\s*(?:#|<!--|\|)/.test(source)) return;
    const said = source
      .replace(/^\s*(?:[-*+>]|\d+[.)])\s+(?:\[[ x]\]\s+)?/, '')
      .replace(/\*\*|__/g, '')
      .trim();
    if (!said) return;
    const where = `${file}:${i + 1}`;
    // Split where a new sentence starts with a capital, so "e.g. src/x" stays whole.
    for (const sentence of said.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
      const orders = narrowed ? [] : plainly(sentence.replace(/[.!\s]+$/, ''));
      const found = orders.map((text) => ({ text, rule: readRule(text) }));
      // All of a sentence or none of it: half a rule must not pass for the rule.
      if (found.length && found.every((f) => f.rule)) {
        for (const f of found)
          if (!read.some((r) => sameRule(r.rule, f.rule!)))
            read.push({
              where,
              file,
              line: i + 1,
              source,
              text: f.text,
              rule: f.rule!,
              folder: folderOf(file),
            });
      } else if (ORDER.test(sentence)) unread.push({ where, text: sentence });
    }
  });
  return { read, unread };
}

/** The files a rule speaks for. A nested AGENTS.md says nothing about the rest of the repository. */
export const inReach = <T extends { path: string }>(
  rule: Pick<WrittenRule, 'folder'>,
  files: readonly T[],
): T[] => (rule.folder ? files.filter((f) => f.path.startsWith(rule.folder)) : [...files]);
