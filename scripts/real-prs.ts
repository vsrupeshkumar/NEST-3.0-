/**
 * Real pull requests, checked in the order they were opened, on the record of their own project.
 *
 *   npm run demo:prs             on a stand-in for Meko, over HTTP, in a few seconds
 *   npm run demo:prs -- --live   on MEKO_MCP_URL, the first three of each project only
 *
 * The pull requests are benchmarks/realprs/cases.json (AIDev, CC BY 4.0). One datapack a project.
 */
import type { AddressInfo } from 'node:net';
import cases from '../benchmarks/realprs/cases.json';
import { MekoClient, mekoFromEnv, type MekoTools } from '../src/meko/client';
import { putOnRecord } from '../src/meko/clerk';
import { openDatapack } from '../src/meko/desk';
import { InMemoryMeko } from '../src/meko/inMemory';
import { checkPullRequest } from '../src/meko/pullRequest';
import { standInServer } from '../src/meko/standIn';

const live = process.argv.includes('--live');
const server = live ? null : standInServer(new InMemoryMeko({ extract: false }));
if (server) await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const meko: MekoTools | null = server
  ? new MekoClient({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token: 'local' })
  : mekoFromEnv();
if (!meko) throw new Error('Set MEKO_MCP_URL and MEKO_TOKEN, or leave out --live.');
console.log(live ? `Meko: ${meko.endpoint}` : 'A stand-in for Meko (not Meko).');

let wrong = 0;
for (const c of cases) {
  const datapack = `prs-${c.repo.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  const said = `PR-${c.rule.number}`;
  // "This file" means nothing away from the comment, so on the record it carries the file's name.
  const text = c.rule.saidOn ? c.rule.text.replace(/\bthis file\b/i, `\`${c.rule.saidOn}\``) : c.rule.text;
  const { id } = await openDatapack(meko, datapack);
  await putOnRecord(meko, id, [{ id: said, text, source: 'manual' }], new Date(c.rule.at));
  let last = '';
  let known = 0;
  const pulls = live ? c.pulls.slice(0, 3) : c.pulls;
  for (const p of pulls) {
    const r = await checkPullRequest(
      { meko, datapack, now: new Date(p.at) },
      { files: p.files, author: p.agent.toLowerCase(), ref: `${c.repo}#${p.number}` },
    );
    if (r.verdict !== 'STOP') wrong++;
    if (r.tried[0]?.before.length) known++;
    last = r.message;
  }
  console.log(
    `\n${c.repo}: ${pulls.length} ${pulls.length === 1 ? 'pull request' : 'pull requests'} stopped, ${known} told of an earlier one.`,
  );
  if (c === cases[0]) console.log(`The last one was told:\n${last.replace(/^/gm, '  ')}`);
}
server?.close();
if (wrong) {
  console.error(`\n${wrong} were not stopped, and should have been.`);
  process.exitCode = 1;
}
