/** The kept answers of the language reader (read-cases.ts), checked to be about the very cases they are used for. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { signalsOf, type Signal } from '../../src/safety/reader';
import { statementsOf } from '../../src/safety/statements';
import type { Labelled } from './score';

export function readSet(name: string): Array<{ row: Labelled; signals: Signal[] }> {
  const text = readFileSync(`benchmarks/safety/blind/${name}.json`, 'utf8');
  const path = `benchmarks/safety/readings/${name}.json`;
  if (!existsSync(path)) throw new Error(`${name} has not been read yet: scripts/safety/read-cases.ts`);
  const kept = JSON.parse(readFileSync(path, 'utf8')) as { of: string; leans: Record<string, number[]> };
  if (kept.of !== createHash('sha256').update(text).digest('hex'))
    throw new Error(`${name} changed since it was read`);
  return (JSON.parse(text) as Labelled[]).map((row) => ({
    row,
    signals: signalsOf(statementsOf(row.case), kept.leans[row.case.id] ?? []),
  }));
}
