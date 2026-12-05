/**
 * Release versions: CHANGELOG.md, package.json and package-lock.json agree,
 * sections are newest first, and the notes script reads them the way the
 * release workflow will.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain ESM script without type declarations
import { checkRelease, compareSemver, notesFor, parseChangelog } from '../../scripts/release-notes.mjs';

const ROOT = join(__dirname, '..', '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const changelog = read('CHANGELOG.md');
const pkg = JSON.parse(read('package.json')) as { version: string };
const lock = JSON.parse(read('package-lock.json')) as { version: string };
type Section = { version: string; date: string; body: string };
const sections = parseChangelog(changelog) as Section[];

describe('release versions', () => {
  it('the newest CHANGELOG section is the package version, and the lockfile agrees', () => {
    expect(sections[0]!.version).toBe(pkg.version);
    expect(checkRelease(`v${pkg.version}`, { changelog, pkg, lock })).toEqual([]);
  });

  it('sections run newest first, by version and by date, and none is empty', () => {
    for (let i = 1; i < sections.length; i++) {
      expect(compareSemver(sections[i - 1]!.version, sections[i]!.version)).toBeGreaterThan(0);
      expect(sections[i - 1]!.date >= sections[i]!.date).toBe(true);
    }
    for (const s of sections) expect(s.body).toMatch(/^### (Added|Changed|Fixed|Security|Removed)/);
  });

  it('every version has a compare or tag link', () => {
    for (const s of sections)
      expect(changelog).toMatch(new RegExp(`^\\[${s.version.replace(/\./g, '\\.')}\\]: https://`, 'm'));
  });

  it('notes carry the section and its diff link; unknown tags fail', () => {
    const notes = notesFor(changelog, 'v0.8.0', 'https://example.test/repo') as string;
    expect(notes).toContain('People web');
    expect(notes).toContain('compare/v0.7.0...v0.8.0');
    expect(notes).not.toContain('Context Relay');
    expect(() => notesFor(changelog, 'v9.9.9', 'x')).toThrow(/no section/);
  });

  it('the README names the current release and lists every version', () => {
    const readme = read('README.md');
    expect(readme).toContain(`Current: **v${pkg.version}**`);
    for (const s of sections)
      expect(readme).toMatch(new RegExp(`^\\| ${s.version.replace(/\./g, '\\.')} +\\| ${s.date} `, 'm'));
  });

  it('the check refuses a tag that does not match', () => {
    const problems = checkRelease('v9.9.9', { changelog, pkg, lock }) as string[];
    expect(problems.join(' ')).toMatch(/package.json/);
    expect(problems.join(' ')).toMatch(/CHANGELOG/);
    expect((checkRelease('0.9', { changelog, pkg, lock }) as string[])[0]).toMatch(/not vX.Y.Z/);
  });
});
