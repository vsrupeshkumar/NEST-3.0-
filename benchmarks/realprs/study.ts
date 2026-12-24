/**
 * Do rules a maintainer has already stated get broken again by a coding agent,
 * and would checking the change have stopped it? Everything here is real: the
 * comments, the pull requests and, as the label, whether a maintainer objected.
 * See extract.py for where it comes from and README.md for what it shows.
 */
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  addedLines,
  checkPr,
  readRule,
  sameRule,
  type PrFile,
  type PrHit,
  type PrRule,
} from '../../src/core/prCheck';

interface Comment {
  id: number;
  body: string;
  path: string;
  at: string;
  number: number;
  agent: string;
  repo: string;
  half: 'tune' | 'held';
}
type Ruled = Comment & { rule: PrRule };
interface Pull {
  number: number;
  repo: string;
  stars: number;
  agent: string;
  title: string;
  at: string;
  mergedAt: string | null;
  files: Array<{ path: string; status: string; patch: string | null }>;
}

const HERE = import.meta.dirname;
const [step, dir] = process.argv.slice(2);
if (!step || !dir) throw new Error('Use: study.ts rules|score <dir>');
const time = (iso: string) => Date.parse(iso);
const comments = JSON.parse(readFileSync(resolve(dir, 'comments.json'), 'utf8')) as Comment[];
const ruled = comments.flatMap((c): Ruled[] => {
  const rule = readRule(c.body, c.path);
  return rule ? [{ ...c, rule }] : [];
});
/** Each rule once per repository, from the day it was first said. */
const rules: Ruled[] = [];
for (const c of ruled) if (!rules.some((r) => r.repo === c.repo && sameRule(r.rule, c.rule))) rules.push(c);

/** The cases the page shows. `rule` replaces the comment where the team wrote the rule down itself. */
const FEATURED: Array<{
  id: string;
  repo: string;
  from: number;
  written?: { text: string; number: number; at: string };
}> = [
  {
    id: 'generated',
    repo: 'microsoft/aspire',
    from: 9748,
    written: {
      text: "Don't update files under `*/api/*.cs` (e.g. src/Aspire.Hosting/api/Aspire.Hosting.cs) as they are generated.",
      number: 9748,
      at: '2025-06-07T00:25:42Z',
    },
  },
  { id: 'scope', repo: 'microsoft/typespec', from: 7984 },
  { id: 'lockfile', repo: 'microsoft/vscode-pull-request-github', from: 7111 },
  { id: 'old-api', repo: 'box/box-ui-elements', from: 3965 },
  { id: 'checksums', repo: 'tg123/sshpiper', from: 705 },
  { id: 'reversed', repo: 'dotnet/runtime', from: 117519 },
];

/** On a rule about a name, an objection counts only when it mentions a name in the rule. */
const names = (rule: PrRule, said: string) =>
  rule.kind !== 'no-new-use' ||
  said.includes(rule.target) ||
  Boolean(rule.instead && said.includes(rule.instead));

/** A maintainer objecting, on a file the check named. Read by pattern, not by us. */
const OBJECTS =
  /\b(?:revert|undo|restore|don['’]?t|do not|should ?n['’]?t|should not|untouched|(?:auto|automatically)[ -]?(?:generated|updated?))\b/i;

if (step === 'rules') {
  const repos: Record<string, boolean> = Object.fromEntries(FEATURED.map((f) => [f.repo, false]));
  for (const r of rules) repos[r.repo] = (repos[r.repo] ?? false) || r.rule.kind === 'no-new-use';
  writeFileSync(resolve(dir, 'repos.json'), JSON.stringify(repos));
  console.log(
    `${comments.length} comments, ${ruled.length} state a rule, ${rules.length} rules, ${Object.keys(repos).length} repositories`,
  );
} else {
  const pulls: Pull[] = [];
  for await (const line of createInterface({ input: createReadStream(resolve(dir, 'prs.ndjson')) }))
    pulls.push(JSON.parse(line) as Pull);
  const byRepo = Map.groupBy(pulls, (p) => p.repo);
  const objections = Map.groupBy(
    comments.filter((c) => OBJECTS.test(c.body)),
    (c) => `${c.repo}#${c.number}`,
  );
  const files = new Map<Pull, PrFile[]>();
  const filesOf = (p: Pull): PrFile[] => {
    let f = files.get(p);
    if (!f) {
      const by = new Map<string, PrFile>();
      for (const x of p.files) {
        const g = by.get(x.path) ?? { path: x.path, added: [] };
        if (x.patch === null && x.status !== 'removed' && x.status !== 'renamed') g.added = null;
        else if (g.added && x.patch) g.added.push(...addedLines(x.patch));
        by.set(x.path, g);
      }
      files.set(p, (f = [...by.values()]));
    }
    return f;
  };
  const run = (r: { repo: string; rule: PrRule; at: string; path: string | null }) =>
    (byRepo.get(r.repo) ?? [])
      .filter((p) => time(p.at) > time(r.at))
      .map((p) => {
        const result = checkPr(r.rule, filesOf(p), r.path);
        const said = objections.get(`${p.repo}#${p.number}`) ?? [];
        const objection =
          said.find((c) => result.hits.some((h) => h.path === c.path) && names(r.rule, c.body)) ?? null;
        const restated = ruled.some(
          (c) => c.repo === p.repo && c.number === p.number && sameRule(c.rule, r.rule),
        );
        return { p, result, objection, restated };
      });

  const total = (of: Ruled[]) => {
    const t = {
      rules: of.length,
      checks: 0,
      stop: 0,
      clear: 0,
      unchecked: 0,
      stopAndObjected: 0,
      restated: 0,
      restatedAndStopped: 0,
    };
    const stopped = new Set<string>();
    const objected = new Set<string>();
    for (const r of of)
      for (const x of run(r)) {
        t.checks++;
        if (x.result.outcome === 'STOP') {
          t.stop++;
          stopped.add(`${x.p.repo}#${x.p.number}`);
          if (x.objection || x.restated) {
            t.stopAndObjected++;
            objected.add(`${x.p.repo}#${x.p.number}`);
          }
        } else if (x.result.outcome === 'CLEAR') t.clear++;
        else t.unchecked++;
        if (x.restated) t.restated++;
        if (x.restated && x.result.outcome === 'STOP') t.restatedAndStopped++;
      }
    return { ...t, pullRequestsStopped: stopped.size, pullRequestsStoppedAndObjected: objected.size };
  };

  /** Enough of a change to try it again: the files that break the rule, then a few that do not. */
  const some = (all: PrFile[], hits: readonly PrHit[]): PrFile[] => {
    const hit = new Set(hits.map((h) => h.path));
    return [
      ...all.filter((f) => hit.has(f.path)).slice(0, 8),
      ...all.filter((f) => !hit.has(f.path)).slice(0, 4),
    ];
  };
  const cases = FEATURED.map((f) => {
    const said = f.written ? null : ruled.find((c) => c.repo === f.repo && c.number === f.from);
    const text = f.written?.text ?? said!.body;
    const rule = readRule(text, said?.path ?? null);
    if (!rule) throw new Error(`${f.repo}: the rule was not read`);
    const at = f.written?.at ?? said!.at;
    const all = run({ repo: f.repo, rule, at, path: f.written ? null : said!.path });
    const stopped = all.filter((x) => x.result.outcome === 'STOP');
    const kept = all.findLast(
      (x) => x.result.outcome === 'CLEAR' && x.p.mergedAt && filesOf(x.p).length <= 12,
    )?.p;
    return {
      id: f.id,
      repo: f.repo,
      stars: byRepo.get(f.repo)![0]!.stars,
      rule: {
        text: text.trim(),
        saidOn: said?.path ?? null,
        number: f.from,
        at,
        inInstructionsFile: !!f.written,
      },
      later: all.length,
      counts: Object.fromEntries(
        ['STOP', 'CLEAR', 'UNCHECKED'].map((o) => [o, all.filter((x) => x.result.outcome === o).length]),
      ),
      kept: kept && { number: kept.number, title: kept.title, files: filesOf(kept).map((x) => x.path) },
      pulls: stopped.map(({ p, result, objection }) => ({
        number: p.number,
        title: p.title,
        agent: p.agent,
        at: p.at,
        merged: p.mergedAt !== null,
        // Every path it changed. Of its lines, only the ones that name what the rule is about.
        changed: filesOf(p).length,
        files: some(filesOf(p), result.hits).map((x) => ({
          path: x.path,
          added:
            x.added === null
              ? null
              : result.hits
                  .filter((h) => h.path === x.path && h.line)
                  .map((h) => h.line!.trim().slice(0, 160)),
        })),
        objection: objection && { text: objection.body.trim(), path: objection.path, at: objection.at },
      })),
    };
  });
  const digest = createHash('sha256')
    .update(readFileSync(resolve(HERE, '../../src/core/prCheck.ts')))
    .digest('hex');
  const results = {
    source: {
      dataset: 'hao-li/AIDev',
      revision: 'bca8e3b64560e12556e53cf36fef6e1c24303797',
      licence: 'CC BY 4.0',
      cutoff: '2026-03-31',
    },
    checker: digest,
    comments: comments.length,
    stateARule: ruled.length,
    repositories: new Set(rules.map((r) => r.repo)).size,
    tune: total(rules.filter((r) => r.half === 'tune')),
    held: total(rules.filter((r) => r.half === 'held')),
    rules: rules.map((r) => {
      const all = run(r);
      const stop = all.filter((x) => x.result.outcome === 'STOP');
      return {
        repo: r.repo,
        half: r.half,
        number: r.number,
        rule: r.rule,
        checks: all.length,
        stop: stop.map((x) => x.p.number),
        objected: stop.filter((x) => x.objection || x.restated).map((x) => x.p.number),
      };
    }),
  };
  writeFileSync(resolve(HERE, 'results.json'), `${JSON.stringify(results, null, 1)}\n`);
  writeFileSync(resolve(HERE, 'cases.json'), `${JSON.stringify(cases, null, 1)}\n`);
  console.log(results.tune, results.held);
  for (const c of cases)
    console.log(
      c.id,
      c.repo,
      c.later,
      c.counts,
      'objected',
      c.pulls
        .filter((p) => p.objection)
        .map((p) => p.number)
        .join(' '),
    );
}
