/** Runs a refund-service version against a contract in a process of its own, and binds the result to the bytes it ran on. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ContractRow, PatchEvidence } from '../../src/meko/patch';

const HERE = import.meta.dirname;
export const SERVICE = resolve(HERE, 'fixtures/refund-service');
export const EVALUATOR = resolve(HERE, 'patchRunner.ts');
const VITE_NODE = resolve(HERE, '../../node_modules/.bin/vite-node');
export const digest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
export const variant = (name: string): string => resolve(SERVICE, `variants/${name}.ts`);
export const contract = (version: 'v1' | 'v2'): string => resolve(SERVICE, `contract/${version}.json`);

export async function runContract(
  source: string,
  contractPath: string,
  evaluator = EVALUATOR,
): Promise<PatchEvidence> {
  const c = JSON.parse(readFileSync(contractPath, 'utf8')) as { decision: string; cases: unknown[] };
  const base = {
    source: digest(source),
    contract: digest(contractPath),
    evaluator: existsSync(evaluator) ? digest(evaluator) : '',
    decision: c.decision,
  };
  const none = (problem: string): PatchEvidence => ({ ...base, status: 'not-run', rows: [], problem });
  if (!existsSync(evaluator)) return none('the evaluator is missing');
  let rows: ContractRow[];
  try {
    const { stdout } = await promisify(execFile)(VITE_NODE, [evaluator, source, contractPath], {
      timeout: 30_000,
    });
    rows = JSON.parse(stdout) as ContractRow[];
  } catch {
    return none('the code could not be loaded or the test did not finish');
  }
  if (rows.length !== c.cases.length) return none(`only ${rows.length} of ${c.cases.length} cases ran`);
  if (digest(source) !== base.source) return none('the code changed while it was being tested');
  return { ...base, status: rows.every((r) => r.pass) ? 'passed' : 'failed', rows, problem: null };
}
