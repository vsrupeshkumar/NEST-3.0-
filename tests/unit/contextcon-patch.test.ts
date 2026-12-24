/** The refund service, seven ways. Each runs in a process of its own. */
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contract, digest, runContract, variant } from '../../benchmarks/contextcon/patch';
import { patchView } from '../../src/meko/patch';

const failing = async (name: string, version: 'v1' | 'v2') =>
  (await runContract(variant(name), contract(version))).rows.filter((r) => !r.pass).map((r) => r.cents);
const view = async (name: string, evaluator?: string) =>
  patchView('CLEAR', await runContract(variant(name), contract('v2'), evaluator), {
    source: digest(variant(name)),
    decision: 'R17.v2',
  });

describe.concurrent('a plan that agrees is not a patch that works', () => {
  it('passes the corrected code and a harmless refactor', async () => {
    expect((await view('compliant')).words).toBe('Plan agrees. Code passed all 7 boundary cases.');
    expect((await view('refactored')).code).toBe('passed');
  });
  it('fails the old code on every amount the change moved, and passes it under the old policy', async () => {
    expect(await failing('unchanged', 'v2')).toEqual([250000, 250001, 300000, 499999]);
    expect(await failing('unchanged', 'v1')).toEqual([]);
  });
  it('fails a comparison that misses only the exact amount', async () => {
    expect(await failing('equality-missed', 'v2')).toEqual([250000]);
    expect((await view('equality-missed')).words).toBe(
      'Plan agrees. Code failed 1 of 7 boundary cases, first at $2,500.00 in production: approval required, code says not required.',
    );
  });
  it('fails a check in the wrong environment', async () => {
    expect((await view('wrong-environment')).code).toBe('failed');
  });
  it('never reads a test that did not run as a pass', async () => {
    expect((await view('does-not-load')).code).toBe('not-run');
    expect((await view('compliant', '/nowhere/evaluator.ts')).words).toMatch(
      /has not been tested: the evaluator is missing/,
    );
    expect(patchView('CLEAR', null, { source: '', decision: 'R17.v2' }).words).toBe(
      'Plan agrees. Code has not been tested.',
    );
  });
  it('drops a pass when the code changes afterwards', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'patch-'));
    const file = join(dir, 'refunds.ts');
    copyFileSync(variant('compliant'), file);
    const e = await runContract(file, contract('v2'));
    expect(e.status).toBe('passed');
    writeFileSync(file, '// later edit\n', { flag: 'a' });
    expect(patchView('CLEAR', e, { source: digest(file), decision: 'R17.v2' }).words).toMatch(
      /no longer counts/,
    );
    expect(patchView('CLEAR', e, { source: e.source, decision: 'R17.v3' }).code).toBe('not-run');
    rmSync(dir, { recursive: true });
  });
});
