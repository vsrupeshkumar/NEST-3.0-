/**
 * The evaluator, run as its own process on one source file and one contract.
 * It knows nothing of the policy engine: it loads the function, calls it with
 * the contract's amounts, and prints what came back.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, contract] = process.argv.slice(-2) as [string, string];
const c = JSON.parse(readFileSync(contract, 'utf8')) as {
  function: string;
  cases: Array<{ cents: number; environment: string; expect: boolean }>;
};
const module = (await import(/* @vite-ignore */ pathToFileURL(resolve(source)).href)) as Record<
  string,
  (cents: number, environment: string) => unknown
>;
const rows = c.cases.map((x) => {
  const got = module[c.function]!(x.cents, x.environment);
  return { ...x, got, pass: got === x.expect };
});
process.stdout.write(`${JSON.stringify(rows)}\n`);
