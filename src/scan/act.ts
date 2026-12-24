/**
 * An agent's next step, held against the written rules before it is taken.
 *
 * A diff cannot say who edited a generated file or which command was run. The
 * moment of acting can, so the rules a pull request leaves open are settled
 * here: "never by hand", "never run `x`", "never push to main". Answers a
 * Claude Code PreToolUse event. Local, no account, no model.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { checkCommand, checkEdit, isAsk, reasonFor, type Found } from './command';
import { rulesAt } from './repo';

export const ACTS = 'Edit|Write|MultiEdit|NotebookEdit|Bash';

const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const str = (x: unknown): string => (typeof x === 'string' ? x : '');

/** The lines an edit brings in that were not there. */
function addedBy(tool: string, input: Record<string, unknown>, path: string): string[] {
  const lines = (s: string) => s.split(/\r?\n/);
  const fresh = (now: string, was: string) => {
    const had = new Set(lines(was));
    return lines(now).filter((l) => !had.has(l));
  };
  if (tool === 'Write') {
    let was = '';
    try {
      was = readFileSync(path, 'utf8');
    } catch {
      // A new file: all of it is new.
    }
    return fresh(str(input.content), was);
  }
  const edits = Array.isArray(input.edits) ? input.edits.map(obj) : [input];
  return edits.flatMap((e) => fresh(str(e.new_string) || str(e.new_source), str(e.old_string)));
}

const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};
/** The real place of a path whose last parts may not exist yet. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

export interface ActReply {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse';
    permissionDecision: 'deny' | 'ask';
    permissionDecisionReason: string;
  };
}
/** Null lets the step go ahead, as it does for anything that is not a step in a repository with rules. */
export async function actReply(event: unknown): Promise<ActReply | null> {
  const e = obj(event);
  const input = obj(e.tool_input);
  const tool = str(e.tool_name);
  if (!ACTS.split('|').includes(tool)) return null;
  const cwd = str(e.cwd) || process.cwd();
  const file = tool === 'Bash' ? '' : resolve(cwd, str(input.file_path) || str(input.notebook_path));
  let home = file ? dirname(file) : cwd;
  while (file && home !== dirname(home) && !git(home, 'rev-parse', '--git-dir')) home = dirname(home);
  const root = git(home, 'rev-parse', '--show-toplevel');
  if (!root || !git(root, 'rev-parse', '--verify', '--quiet', 'HEAD')) return null;
  // As committed: an agent cannot get past a rule by editing it first.
  const { read } = await rulesAt(root);
  let found: Found[];
  if (tool === 'Bash') {
    const ours = read.filter((r) => !r.folder);
    const branch = git(cwd, 'branch', '--show-current');
    found = ours.length ? checkCommand(ours, str(input.command), branch) : [];
  } else {
    const path = relative(real(root), real(file)).split(sep).join('/');
    if (!path || path.startsWith('../') || isAbsolute(path)) return null;
    const change = [{ path, added: addedBy(tool, input, file), status: 'M' as const }];
    found = checkEdit(read, change);
  }
  if (!found.length) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: isAsk(found) ? 'ask' : 'deny',
      permissionDecisionReason: reasonFor(found),
    },
  };
}
