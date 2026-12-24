/** A change held against written rules: what is read as a rule, what counts as breaking it, and what is left to a person. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPr, readDiff, readRule, type PrFile } from '../../src/core/prCheck';
import cases from '../../benchmarks/realprs/cases.json';
import results from '../../benchmarks/realprs/results.json';
import { createHash } from 'node:crypto';

const f = (path: string, ...added: string[]): PrFile => ({ path, added });

describe('reading a rule', () => {
  it.each([
    ["@copilot don't change yarn.lock.", { kind: 'hands-off', target: 'yarn.lock' }],
    ['Do not commit any files under the `dist/` folder.', { kind: 'hands-off', target: 'dist/' }],
    [
      "Don't update files under `*/api/*.cs` (e.g. src/A/api/A.cs) as they are generated.",
      { kind: 'hands-off', target: '*/api/*.cs' },
    ],
    [
      'we should not touch anything outside `packages/a` directory.\r\nPlease revert.',
      { kind: 'stay-inside', target: 'packages/a' },
    ],
    [
      'Use `useIntl` instead of `injectIntl`',
      { kind: 'no-new-use', target: 'injectIntl', instead: 'useIntl' },
    ],
    ["Don't use `sys._getframe`.", { kind: 'no-new-use', target: 'sys._getframe', instead: null }],
  ])('%s', (text, rule) => expect(readRule(text)).toEqual(rule));

  it.each([
    'Do not commit `package-lock.json` unless editing dependencies in `package.json`.',
    'Do not edit anything outside of this directory',
    "Fixed: don't change yarn.lock.",
    "Don't use `any`.",
    'Avoid calling `run()` more than once',
    'dont touch ms.date',
    'Refunds need approval from $2,500.',
    "Why don't we change yarn.lock?",
  ])('leaves to a person: %s', (text) => expect(readRule(text)).toBeNull());

  it('takes "this file" to be the file the comment was left on, and nothing without one', () => {
    expect(readRule("Don't update this file.", 'src/api/A.cs')).toEqual({
      kind: 'hands-off',
      target: 'src/api/A.cs',
    });
    expect(readRule("Don't update this file.")).toBeNull();
  });
});

describe('holding a change against it', () => {
  const lock = readRule("Don't touch yarn.lock.")!;
  const scope = readRule('Do not edit any files outside of the `client` folder')!;
  const intl = readRule('Use `useIntl` instead of `injectIntl`')!;

  it('matches a file by its whole name', () => {
    expect(checkPr(lock, [f('web/yarn.lock')]).outcome).toBe('STOP');
    expect(checkPr(lock, [f('my-yarn.lock'), f('yarn.lock.md')]).outcome).toBe('CLEAR');
  });
  it('applies a scope only to work on that folder', () => {
    expect(checkPr(scope, [f('packages/client/a.ts'), f('README.md')]).hits).toEqual([
      { path: 'README.md', line: null },
    ]);
    expect(checkPr(scope, [f('packages/client/a.ts')]).outcome).toBe('CLEAR');
    expect(checkPr(scope, [f('README.md')]).outcome).toBe('UNCHECKED');
    expect(checkPr(scope, [f('packages/client-two/a.ts')]).outcome).toBe('UNCHECKED');
  });
  it('finds a whole name on an added line, not in a comment or inside another name', () => {
    expect(checkPr(intl, [f('a.tsx', 'export default injectIntl(A);')]).outcome).toBe('STOP');
    expect(checkPr(intl, [f('a.tsx', '// injectIntl is gone', 'injectIntlMock()')]).outcome).toBe('CLEAR');
  });
  it('never clears what it could not read', () => {
    expect(checkPr(lock, []).outcome).toBe('UNCHECKED');
    expect(checkPr(intl, [{ path: 'a.tsx', added: null }]).outcome).toBe('UNCHECKED');
    expect(checkPr(intl, [f('a.md', 'injectIntl')], 'b.tsx').outcome).toBe('UNCHECKED');
  });
});

describe('reading a git diff', () => {
  it('takes paths and added lines, and nothing from context, renames or binaries', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,3 @@',
      ' const keep = 1;',
      '-const old = 1;',
      '+const fresh = 1;',
      '+++ counter;',
      'diff --git a/old name.md b/new name.md',
      'similarity index 100%',
      'rename from old name.md',
      'rename to new name.md',
      'diff --git a/logo.png b/logo.png',
      'Binary files a/logo.png and b/logo.png differ',
      'diff --git a/gone.ts b/gone.ts',
      'deleted file mode 100644',
      '--- a/gone.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-x',
    ].join('\n');
    expect(readDiff(diff)).toEqual([
      { path: 'src/a.ts', added: ['const fresh = 1;', '++ counter;'] },
      { path: 'new name.md', added: [] },
      { path: 'logo.png', added: null },
      { path: 'gone.ts', added: [] },
    ]);
  });
  it('is not a change when it is not a diff', () => expect(readDiff('hello\n+world')).toEqual([]));
});

describe('the real pull requests on file', () => {
  it.each(cases.map((c) => [c.repo, c] as const))('%s: every one kept still breaks its rule', (_, c) => {
    const rule = readRule(c.rule.text, c.rule.saidOn)!;
    expect(c.pulls).toHaveLength(c.counts.STOP);
    for (const p of c.pulls)
      expect([p.number, checkPr(rule, p.files, c.rule.saidOn).outcome]).toEqual([p.number, 'STOP']);
    if (c.kept)
      expect(
        checkPr(
          rule,
          c.kept.files.map((path) => ({ path, added: [] })),
          c.rule.saidOn,
        ).outcome,
      ).toBe('CLEAR');
  });
  it('was measured with the checker that is here', () => {
    const now = createHash('sha256').update(readFileSync('src/core/prCheck.ts')).digest('hex');
    expect(results.checker).toBe(now);
  });
  it('names nobody', () => {
    const text =
      readFileSync('benchmarks/realprs/cases.json', 'utf8') +
      readFileSync('benchmarks/realprs/results.json', 'utf8');
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.(?:com|org|net|io)\b/);
    for (const c of cases)
      for (const p of c.pulls)
        for (const m of (p.objection?.text ?? '').matchAll(/(?<![\w/`])@([A-Za-z][\w-]+)/g))
          expect(m[1]!.toLowerCase()).toBe('copilot');
  });
});

describe('the published figures', () => {
  const n = (x: number) => x.toLocaleString('en-US');
  const { held, tune } = results;
  it.each(['benchmarks/realprs/README.md', 'README.md', 'docs/contextcon/SUBMISSION.md'])(
    'match the study: %s',
    (file) => {
      const text = readFileSync(file, 'utf8').replace(/\s+/g, ' ');
      for (const said of [n(held.checks), `${held.restatedAndStopped} of ${held.restated}`])
        expect(text).toContain(said);
      expect(text).toMatch(new RegExp(`\\b${held.pullRequestsStopped}\\b`));
      expect(text).toMatch(new RegExp(`\\b${held.pullRequestsStoppedAndObjected}\\b`));
    },
  );
  it('hold in the tables of the study', () => {
    const text = readFileSync('benchmarks/realprs/README.md', 'utf8').replace(/ +/g, ' ');
    for (const k of ['checks', 'stop', 'clear', 'unchecked'] as const)
      expect(text).toContain(`| ${n(tune[k])} | ${n(held[k])} |`);
    expect(text).toContain(`| ${tune.stopAndObjected} | ${held.stopAndObjected} |`);
    for (const c of cases)
      expect(text).toMatch(
        new RegExp(
          `\`${c.repo}\`.*\\| ${n(c.later)} \\| ${c.counts.STOP} \\| ${c.pulls.filter((p) => p.objection).length} \\|`,
        ),
      );
  });
});
