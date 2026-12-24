/** The hook, on the events Claude Code sends, in real git repositories. And the setup that puts it there. */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actReply } from '../../src/scan/act';
import { commandsIn } from '../../src/scan/command';
import { withHook } from '../../src/scan/init';

const CLI = resolve(import.meta.dirname, '../../cli/contextcourt.mjs');
let dir: string;
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'x',
  GIT_AUTHOR_EMAIL: 'x@example.invalid',
  GIT_COMMITTER_NAME: 'x',
  GIT_COMMITTER_EMAIL: 'x@example.invalid',
};
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const RULES = [
  '- Never hand-edit `src/gen/`.',
  '- Do not use `any`.',
  '- Use pnpm, not npm or yarn.',
  '- Never push directly to `main`.',
  '- Never run `git add .`.',
  '- Never use `--no-verify`.',
  '- Use `pnpm exec` instead of `npx`.',
  '- Do not add `Co-Authored-By: Claude` to commits.',
  '- Use Conventional Commits.',
  '- Never commit `.env`.',
].join('\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'act-'));
  git('init', '-qb', 'main');
  put('AGENTS.md', RULES);
  git('add', '-A');
  git('commit', '-qm', 'rules');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const act = async (tool_name: string, tool_input: object, cwd = dir) => {
  const r = (await actReply({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }))
    ?.hookSpecificOutput;
  return r ? `${r.permissionDecision}: ${r.permissionDecisionReason}` : 'goes ahead';
};
const bash = (command: string) => act('Bash', { command });

describe('before an edit', () => {
  it('stops a hand edit of a generated file, which a diff could not tell', async () => {
    const said = await act('Edit', {
      file_path: join(dir, 'src/gen/a.ts'),
      old_string: 'a',
      new_string: 'b',
    });
    expect(said).toContain(
      'deny: This breaks a rule written in this repository. AGENTS.md:1 says: Never hand-edit',
    );
  });

  it('looks at the lines an edit adds, not at those that were there', async () => {
    const file_path = join(dir, 'a.ts');
    put('a.ts', 'let x: any;\n');
    expect(await act('Write', { file_path, content: 'let x: any;\nlet y = 1;\n' })).toBe('goes ahead');
    expect(await act('Write', { file_path, content: 'let z: any;\n' })).toContain('AGENTS.md:2');
    expect(
      await act('Edit', { file_path, old_string: 'let x: any;', new_string: 'let x: any; // any' }),
    ).toContain('deny');
    // The word in a sentence is not the type, and a page about code is not code.
    expect(
      await act('Edit', { file_path, old_string: '', new_string: 'say("any file, or any other");' }),
    ).toBe('goes ahead');
    expect(await act('Write', { file_path: join(dir, 'a.md'), content: 'x: any;' })).toBe('goes ahead');
  });

  it('reads the rules as committed, so editing them first does not help', async () => {
    put('AGENTS.md', 'Anything goes.');
    expect(await act('Write', { file_path: join(dir, 'src/gen/new.ts'), content: '1' })).toContain('deny');
  });

  it('leaves alone what is outside the repository, and lets a secret file be written but not staged', async () => {
    expect(await act('Write', { file_path: join(tmpdir(), 'src/gen/x.ts'), content: '1' })).toBe(
      'goes ahead',
    );
    expect(await act('Write', { file_path: join(dir, '.env'), content: 'K=1' })).toBe('goes ahead');
    expect(await bash('git add .env')).toContain('AGENTS.md:10');
  });

  it('is not got past through a link to the folder', async () => {
    const link = `${dir}-link`;
    symlinkSync(dir, link);
    try {
      const input = { file_path: join(link, 'src/gen/a.ts'), content: '1' };
      expect(await act('Write', input, link)).toContain('deny');
    } finally {
      rmSync(link);
    }
  });
});

describe('before a command', () => {
  it.each([
    ['npm install left-pad', 'AGENTS.md:3'],
    ['cd web && yarn', 'AGENTS.md:3'],
    ['CI=1 npm ci', 'AGENTS.md:3'],
    ['git push origin main', 'AGENTS.md:4'],
    ['git push origin HEAD:main', 'AGENTS.md:4'],
    ['git push', 'AGENTS.md:4'],
    ['git commit --no-verify -m "fix: x"', 'AGENTS.md:6'],
    ['npx tsc', 'AGENTS.md:7'],
    ['git commit -m "fix: x" -m "Co-Authored-By: Claude <noreply@anthropic.com>"', 'AGENTS.md:8'],
    [
      'git commit -m "$(cat <<\'EOF\'\nfix: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nEOF\n)"',
      'AGENTS.md:8',
    ],
    ['git commit -am "changed things"', 'AGENTS.md:9'],
    ['git -C . commit -m "changed things"', 'AGENTS.md:9'],
  ])('stops: %s', async (command, where) =>
    expect(await bash(command)).toMatch(new RegExp(`(?:deny|ask): .*${where} `)),
  );

  it.each([
    'pnpm install',
    'npm run build',
    'npm install -g pnpm',
    'git push origin work',
    'git push origin main:work',
    'git add a.ts',
    'git commit -m "fix: say npx tsc and git add . in the message"',
    'git commit -m "$(cat <<\'EOF\'\nfix: x\n\nWhy it was so.\nEOF\n)"',
    'git commit',
    'echo "npm install"',
    'grep -r "git push origin main" docs',
  ])('lets by: %s', async (command) => expect(await bash(command)).toBe('goes ahead'));

  it('asks the person when the rule names no other way, and names it when it does', async () => {
    expect(await bash('git add .')).toMatch(/^ask: /);
    expect(await bash('npx tsc')).toMatch(/^deny: .*Use pnpm exec instead/);
    expect(await bash('git add . && npx tsc')).toMatch(/^deny: /);
  });

  it('takes a line apart the way a shell does', () => {
    expect(commandsIn('A=1 sudo x "a && b" | y \'c;d\'; git -C z -c k=v log e\\ f')).toEqual([
      ['x', 'a && b'],
      ['y', 'c;d'],
      ['git', 'log', 'e f'],
    ]);
  });
});

describe('the hook as Claude Code runs it', () => {
  const run = (input: string) =>
    spawnSync(process.execPath, [CLI, 'hook'], {
      input,
      encoding: 'utf8',
      env: { ...env, MEKO_MCP_URL: '', MEKO_TOKEN: '' },
    });

  it('needs no account, and never fails the session', () => {
    const event = { tool_name: 'Bash', tool_input: { command: 'npm install' }, cwd: dir };
    const r = run(JSON.stringify(event));
    expect(r).toMatchObject({ status: 0, stderr: '' });
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
    for (const odd of ['', 'x', '[]', '{}', 'null', JSON.stringify({ ...event, cwd: '/nowhere' })])
      expect(run(odd).status).toBe(0);
    expect(run(JSON.stringify({ ...event, tool_name: 'Read' })).stdout).not.toContain('deny');
  });
});

describe('setting a repository up', () => {
  const init = () => spawnSync(process.execPath, [CLI, 'init', dir], { encoding: 'utf8', env });

  it('adds the hook and the workflow, commits nothing, and does nothing the second time', () => {
    put('.claude/settings.json', '{"model":"x","hooks":{"PreToolUse":[{"matcher":"Read","hooks":[]}]}}');
    const first = init();
    expect(first).toMatchObject({ status: 0, stderr: '' });
    expect(first.stdout).toContain('11 rules in force here');
    const settings = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
    expect(JSON.parse(settings)).toMatchObject({
      model: 'x',
      hooks: { PreToolUse: [{ matcher: 'Read' }, { matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash' }] },
    });
    expect(git('rev-list', '--count', 'HEAD')).toBe('1');
    expect(readFileSync(join(dir, '.github/workflows/contextcourt.yml'), 'utf8')).toContain('mode: report');
    expect(init().stdout).not.toMatch(/Added|Changed/);
    expect(readFileSync(join(dir, '.claude/settings.json'), 'utf8')).toBe(settings);
    // What it installed works from where it put it.
    const event = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npm install' }, cwd: dir });
    const hook = spawnSync(process.execPath, [join(dir, '.claude/hooks/contextcourt.mjs'), 'hook'], {
      input: event,
      encoding: 'utf8',
      env,
    });
    expect(hook.stdout).toContain('"deny"');
  });

  it('changes nothing at all when the settings are not plain JSON', () => {
    put('.claude/settings.json', '{ // mine\n}');
    expect(init()).toMatchObject({ status: 1 });
    expect(existsSync(join(dir, '.claude/hooks'))).toBe(false);
    expect(existsSync(join(dir, '.github'))).toBe(false);
    expect(() => withHook([])).toThrow('left alone');
    expect(() => withHook({ hooks: { PreToolUse: {} } })).toThrow('left alone');
  });
});
