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

  // A tool may still rewrite the file, and a diff does not say who did.
  it.each([
    'Do not edit `dist/out.js` by hand.',
    'Never manually edit `yarn.lock`.',
    'Do not edit `yarn.lock` directly.',
    'Do not edit `yarn.lock` unless you add a dependency.',
  ])('leaves alone, and lists: %s', (s) => {
    const r = rulesIn('AGENTS.md', s);
    expect(r.read).toEqual([]);
    expect(r.unread).toHaveLength(1);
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
