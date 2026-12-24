/**
 * Serves the stand-in for Meko on a local port, until it is stopped.
 *
 *   npx vite-node scripts/meko-stand-in.ts [port]
 *
 * Not Meko, and nothing it holds outlives it. See src/meko/standIn.ts.
 */
import type { AddressInfo } from 'node:net';
import { InMemoryMeko } from '../src/meko/inMemory';
import { standInServer } from '../src/meko/standIn';

const lose = process.env.STAND_IN_LOSE_REPLY?.split(':');
const server = standInServer(
  new InMemoryMeko({ extract: true }),
  lose ? { loseReplyTo: { tool: lose[0]!, after: Number(lose[1] ?? 1) } } : {},
);
server.listen(Number(process.argv.at(-1)) || 0, '127.0.0.1', () =>
  process.stdout.write(
    `Stand-in for Meko (not Meko) on http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp\n`,
  ),
);
