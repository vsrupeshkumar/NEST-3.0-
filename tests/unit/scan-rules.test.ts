/** What is read from a team's own instruction files, and what is honestly left alone. */
import { describe, expect, it } from 'vitest';
import { inReach, isRuleFile, rulesIn } from '../../src/scan/ruleFile';

const read = (text: string, file = 'AGENTS.md') => rulesIn(file, text).read.map((r) => r.rule);
const hands = (target: string) => ({ kind: 'hands-off', target });

describe('which files hold rules', () => {
  it.each([
    'AGENTS.md',
    'packages/api/AGENTS.md',
    'CLAUDE.md',
    '.github/copilot-instructions.md',
    '.github/instructions/web.instructions.md',
    '.cursor/rules/style.mdc',
    '.cursorrules',
  ])('%s', (f) => expect(isRuleFile(f)).toBe(true));
  it.each(['README.md', 'docs/AGENTS.md.txt', 'src/agents.ts', 'x/.github/copilot-instructions.md'])(
    'not %s',
    (f) => expect(isRuleFile(f)).toBe(false),
  );
});

describe('reading an instruction file', () => {
  it('reads the three kinds, in lists, bold and numbered steps', () => {
    expect(
      read(
        [
          '# Rules',
          '- **Do not edit `yarn.lock`.**',
          '1. Never touch files under `src/generated/`.',
          '* Use `useIntl` instead of `injectIntl`.',
          '- [ ] Do not edit any files outside of the http-client folder.',
        ].join('\n'),
      ),
    ).toEqual([
      hands('yarn.lock'),
      hands('src/generated/'),
      { kind: 'no-new-use', target: 'injectIntl', instead: 'useIntl' },
      { kind: 'stay-inside', target: 'http-client' },
    ]);
  });

  it('reads one order about several things as one rule each', () => {
    expect(read('- Never edit `a.lock`, `src/gen/**` or `go.sum`.')).toEqual([
      hands('a.lock'),
      hands('src/gen/'),
      hands('go.sum'),
    ]);
  });

  it('takes all of a sentence or none of it', () => {
    const r = rulesIn('AGENTS.md', '- Never edit `yarn.lock` or `config`.');
    expect(r.read).toEqual([]);
    expect(r.unread).toHaveLength(1);
  });

  // A tool may still rewrite the file, and a diff does not say who did. The rule is read, and its breaks ask.
  it.each([
    'Do not edit `yarn.lock` by hand.',
    'Never manually edit `yarn.lock`.',
    'Do not hand-edit `yarn.lock`.',
    'Do not edit `yarn.lock` directly.',
    'Never edit `yarn.lock` — run `yarn` to regenerate it.',
  ])('reads, but never as a sure break: %s', (s) => {
    expect(rulesIn('AGENTS.md', s).read).toMatchObject([{ rule: hands('yarn.lock'), asks: true }]);
  });

  it.each([
    ['Never commit `.env` files, keys or `dist/`.', ['never-commit', '.env'], ['never-commit', 'dist/']],
    [
      'Do not commit build output (`out/`, `coverage/`).',
      ['never-commit', 'out/'],
      ['never-commit', 'coverage/'],
    ],
    ['Use pnpm, not npm.', ['package-manager', 'package-lock.json']],
    ['Package manager: `bun` (never yarn)', ['package-manager', 'yarn.lock']],
    ['Never run `git add .`.', ['no-command', 'git add .']],
    ['NEVER use `--no-verify`.', ['no-command', '--no-verify']],
    ['Use `uv pip install`, never `pip install`.', ['no-command', 'pip install']],
    ['Never push directly to `main` or `master`.', ['no-direct-push', 'main'], ['no-direct-push', 'master']],
    ['Commits: Conventional Commits (`feat:`, `fix:`)', ['commit-format', 'conventional commits']],
    ['Do not add `Co-Authored-By: Claude` to commits.', ['no-ai-credit', 'AI credit lines']],
    ['All commits must be signed off (`git commit -s`).', ['sign-off', 'Signed-off-by']],
    ['No `any` types.', ['no-new-use', 'any']],
    ['A long rule that wraps. Do not\n  edit `go.sum`, ever so slightly.'],
    ['- A rule that wraps: do not\n  touch `go.sum`.', ['hands-off', 'go.sum']],
  ])('%s', (text, ...want) => {
    expect(read(text).map((r) => [r.kind, r.target])).toEqual(want);
  });

  // Each of these was misread, or nearly, in a real instruction file.
  it.each([
    'Do not edit `yarn.lock` unless you add a dependency.',
    'Do not modify the public API in `Contracts/` lightly.',
    'NEVER edit `*.rs` generated files.',
    'PR titles follow the same rules as commit messages (no Conventional Commits, imperative mood).',
    'Conventional Commit prefixes such as `feat:` are preferred.',
    'PR titles must follow Conventional Commits.',
    'The app ships through GitHub Releases (not npm).',
    'Machines often ship Node but not Bun.',
    'Do not use npm directly.',
    'Never `npm publish` it.',
    'Only a human may add the `Signed-off-by` trailer.',
    'Always include `Co-Authored-By` for AI assistance.',
    'Never use `#[serde(deny_unknown_fields)]`, except in tests.',
    'Never run `cmake .` inside `build/`.',
    'Use `Type | None` instead of `Optional[Type]`.',
  ])('does not read: %s', (s) => {
    const r = rulesIn('AGENTS.md', s);
    expect(r.read).toEqual([]);
  });

  it('never cuts a name short', () => {
    expect(read('Never use `#[serde(deny_unknown_fields)]`.').map((r) => r.target)).not.toContain('#[serde]');
  });

  it('does not take a rule about one part for a rule about all', () => {
    const rule = '- Never use `console.log()`.';
    expect(read(`# Repo\n## Style\n${rule}`)).toHaveLength(1);
    expect(read(`# Repo\n## Mobile app\n${rule}`)).toEqual([]);
    expect(read(`In tests:\n${rule}`)).toEqual([]);
    expect(read(`- When writing docs\n  ${rule}`)).toEqual([]);
  });

  it('skips code, headings, comments and front matter', () => {
    const text =
      '---\nname: x\n---\n# Do not edit `a.lock`\n```\nDo not edit `b.lock`\n```\n<!-- Do not edit `c.lock` -->\n';
    expect(rulesIn('AGENTS.md', text)).toEqual({ read: [], unread: [] });
  });

  it('does not try a rule kept to some files by its front matter on all of them', () => {
    const only = '---\napplyTo: "**/*.md"\n---\nDo not edit `yarn.lock`.';
    const all = only.replace('**/*.md', '**');
    const file = '.github/instructions/x.instructions.md';
    expect(rulesIn(file, only)).toMatchObject({ read: [], unread: [{ where: `${file}:4` }] });
    expect(read(all, file)).toEqual([hands('yarn.lock')]);
  });

  it('keeps a nested file to its own folder', () => {
    const [rule] = rulesIn('packages/api/AGENTS.md', 'Do not edit `go.sum`.').read;
    const files = [{ path: 'go.sum' }, { path: 'packages/api/go.sum' }];
    expect(inReach(rule!, files)).toEqual([files[1]]);
  });

  it('says where each rule stands, and says a repeated one once', () => {
    const { read: r } = rulesIn('AGENTS.md', '\r\nDo not edit `go.sum`.\r\nDo not touch `go.sum`.\r\n');
    expect(r.map((x) => x.where)).toEqual(['AGENTS.md:2']);
  });
});
