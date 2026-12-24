/** Real pull requests by coding agents, from AIDev (CC BY 4.0). The rulings are made here, on this page, by the engine. */
import { checkPr, readRule, type PrFile, type PrResult, type PrRule } from '../../core/prCheck';
import raw from '../../../benchmarks/realprs/cases.json';
import measured from '../../../benchmarks/realprs/results.json';

export interface Pull {
  number: number;
  title: string;
  agent: string;
  at: string;
  merged: boolean;
  /** How many files it changed. `files` keeps the ones that matter and a few that do not. */
  changed: number;
  files: PrFile[];
  objection: { text: string; path: string; at: string } | null;
}
export interface PullCase {
  id: string;
  repo: string;
  stars: number;
  rule: { text: string; saidOn: string | null; number: number; at: string; inInstructionsFile: boolean };
  later: number;
  counts: { STOP: number; CLEAR: number; UNCHECKED: number };
  kept?: { number: number; title: string; files: string[] };
  pulls: Pull[];
  read: PrRule;
}

export const PULL_CASES: PullCase[] = (raw as Array<Omit<PullCase, 'read'>>).map((c) => ({
  ...c,
  read: readRule(c.rule.text, c.rule.saidOn)!,
}));
export const MEASURED = measured;
export const caseNamed = (id: string | undefined): PullCase =>
  PULL_CASES.find((c) => c.id === id) ?? PULL_CASES[0]!;

export const rule = (c: PullCase, p: Pull): PrResult => checkPr(c.read, p.files, c.rule.saidOn);

/** The same pull request with only what broke the rule taken out. */
export function mended(c: PullCase, p: Pull): PrResult {
  const { hits } = rule(c, p);
  const files =
    c.read.kind === 'no-new-use'
      ? p.files.map((f) => ({ ...f, added: f.added?.filter((l) => !hits.some((h) => h.line === l)) ?? null }))
      : p.files.filter((f) => !hits.some((h) => h.path === f.path));
  return checkPr(c.read, files, c.rule.saidOn);
}

export const pullUrl = (repo: string, n: number): string => `https://github.com/${repo}/pull/${n}`;
/** The first one a maintainer objected to, else the first. */
export const firstPull = (c: PullCase): Pull => c.pulls.find((p) => p.objection) ?? c.pulls[0]!;
