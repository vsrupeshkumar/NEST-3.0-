/**
 * The ContextCourt command line. Needs MEKO_MCP_URL and MEKO_TOKEN; the datapack
 * is MEKO_DATAPACK, or contextcourt-decisions.
 *
 *   record <file.json>          put decisions on file: [{ "id", "text", "source" }]
 *   check [file] [--author x]   check a plan from a file or stdin; exit 2 on STOP, 3 on REVIEW, 4 on UNCHECKED
 *   pr [diff] --ref x [--author x] [--markdown]    check a change (git diff, from a file or stdin); same exit codes
 *   why [plan|receipt|last]     why it was ruled that way, in plain words, from Meko alone
 *   resume [--now]              finish the checks that died partway, from the trace in Meko
 *   audit                       rebuild every ruling from Meko and try it again; exit 1 if any does not add up
 *   preview add|amend <id> <text>, preview withdraw <id>    which rulings would flip
 *   change  add|amend <id> <text>, change  withdraw <id>    make the change and file the retrials
 *   recall                      try every past plan again on the record as it stands, and file what flipped
 *   hook                        Claude Code PreToolUse hook on ExitPlanMode (event on stdin)
 *   mcp                         MCP server on stdio
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { mekoFromEnv } from '../src/meko/client';
import { putOnRecord } from '../src/meko/clerk';
import { openDatapack } from '../src/meko/desk';
import { OUTCOME_WORDS, auditDocket, docketTotals, readCourtTurns } from '../src/meko/docket';
import { checkOnePlan, hookReply, openRecord, type GateOptions } from '../src/meko/gate';
import { answerMcp, overdueWords, retrialWords, toAmendment } from '../src/meko/mcpServer';
import { checkPullRequest } from '../src/meko/pullRequest';
import { resumeChecks, unfinished } from '../src/meko/resume';
import { changeRecord } from '../src/meko/retrial';
import { whyCase } from '../src/meko/why';

const say = (s: string) => process.stdout.write(`${s}\n`);
const EXIT = { CLEAR: 0, STOP: 2, REVIEW: 3, UNCHECKED: 4 } as const;
const recordFile = z.array(
  z.object({
    id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
    text: z.string().min(1),
    source: z.enum(['confluence', 'jira', 'manual']).default('manual'),
    stale: z.boolean().optional(),
    restricted: z.boolean().optional(),
    from: z.string().optional(),
    until: z.string().optional(),
    cite: z.string().optional(),
  }),
);

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  const meko = mekoFromEnv();
  const datapack = process.env.MEKO_DATAPACK?.trim() || 'contextcourt-decisions';
  if (!meko) {
    const why = 'Set MEKO_MCP_URL and MEKO_TOKEN.';
    // The hook must never break the session it runs in.
    if (command === 'hook') say(JSON.stringify({ systemMessage: `ContextCourt: plan NOT CHECKED. ${why}` }));
    else process.stderr.write(`${why}\n`);
    return command === 'hook' ? 0 : 1;
  }
  const o: GateOptions = { meko, datapack };
  switch (command) {
    case 'record': {
      const decisions = recordFile.parse(JSON.parse(readFileSync(args[0] ?? 0, 'utf8')));
      const { id } = await openDatapack(meko, datapack);
      const r = await putOnRecord(meko, id, decisions as Parameters<typeof putOnRecord>[2], new Date());
      say(
        r.alreadyOnFile
          ? `Already on file: version ${r.number}.`
          : `Version ${r.number} filed: ${r.added.length} added, ${r.changed.length} changed, ${r.removed.length} taken off.`,
      );
      if (!r.alreadyOnFile && r.number > 1)
        say('Past plans were not tried again. To do that: contextcourt recall');
      return 0;
    }
    case 'check': {
      const at = args.indexOf('--author');
      const author = at >= 0 ? (args.splice(at, 2)[1] ?? 'cli') : 'cli';
      const r = await checkOnePlan(o, { text: readFileSync(args[0] ?? 0, 'utf8'), author });
      say(r.message);
      return EXIT[r.verdict];
    }
    case 'pr': {
      const take = (flag: string) => {
        const at = args.indexOf(flag);
        return at >= 0 ? args.splice(at, 2)[1] : undefined;
      };
      const ref = take('--ref');
      const author = take('--author') ?? 'cli';
      const markdown = args.includes('--markdown');
      const from = args.find((a) => !a.startsWith('--'));
      if (!ref) throw new Error('Name the pull request: --ref acme/app#12');
      const r = await checkPullRequest(o, { diff: readFileSync(from ?? 0, 'utf8'), author, ref });
      say(markdown ? r.markdown : r.message);
      return EXIT[r.verdict];
    }
    case 'audit': {
      const { datapackId } = await openRecord(o);
      const a = await auditDocket(meko, datapackId);
      if (a.record) say(`Record version ${a.record.number}: ${a.record.decisions} decisions.`);
      for (const c of a.cases) {
        say(`${c.planId.padEnd(18)} ${c.verdict.padEnd(9)} ${OUTCOME_WORDS[c.outcome]}`);
        for (const f of c.findings) say(`    ${f}`);
      }
      for (const p of a.problems) say(`! ${p}`);
      if (unfinished(await readCourtTurns(meko, datapackId)).length)
        say('Some checks died before they were done. To finish them: contextcourt resume');
      for (const line of overdueWords(await changeRecord(meko, datapackId, null, { record: false })))
        say(line);
      const bad = a.cases.filter((c) => c.outcome === 'does-not-add-up').length;
      const same = a.cases.filter((c) => c.outcome === 'reproduced' || c.outcome === 'record-changed').length;
      say(`${same} of ${a.cases.length} rulings reproduced from Meko alone; ${bad} do not add up.`);
      const t = docketTotals(a);
      say(
        `${t.complete} of ${t.rulings} have every handoff on file; ${t.resumed} were finished after the check died.`,
      );
      say(
        `About ${t.tokensRead} tokens read, ${t.tokensWhole} for the whole record each time; no model was called` +
          (t.medianMs === null
            ? '.'
            : `; from plan to filed case ${t.medianMs} ms median, ${t.slowestMs} ms slowest.`),
      );
      return bad || a.problems.length ? 1 : 0;
    }
    case 'why': {
      const { datapackId } = await openRecord(o);
      say(await whyCase(await auditDocket(meko, datapackId), args[0] ?? 'last'));
      return 0;
    }
    case 'resume': {
      let young = 0;
      const done = await resumeChecks(o, {
        ...(args.includes('--now') ? { idleMs: 0 } : {}),
        waiting: (n) => (young = n),
      });
      for (const d of done)
        say(
          `${d.planId} (${d.author}), ${d.from} when it died: ` +
            (d.problem ? `not finished, ${d.problem}` : `${d.verdict}. ${d.sentence}`),
        );
      const failed = done.filter((d) => d.problem).length;
      say(`${done.length - failed} finished${failed ? `; ${failed} could not be` : ''}.`);
      if (young)
        say(
          `${young} began less than two minutes ago and may still be running. To finish them anyway: contextcourt resume --now`,
        );
      return failed ? 1 : 0;
    }
    case 'preview':
    case 'change': {
      const [kind = '', id = '', ...words] = args;
      if (!['add', 'amend', 'withdraw'].includes(kind) || !id)
        throw new Error(`Use: ${command} add|amend <id> <text>, or ${command} withdraw <id>`);
      const change = toAmendment({ kind, id, text: words.join(' ') });
      const { datapackId } = await openRecord(o);
      say(retrialWords(await changeRecord(meko, datapackId, change, { record: command === 'change' })));
      return 0;
    }
    case 'recall': {
      const { datapackId } = await openRecord(o);
      say(retrialWords(await changeRecord(meko, datapackId, null, { record: true })));
      return 0;
    }
    case 'hook': {
      let event: unknown;
      try {
        event = JSON.parse(readFileSync(0, 'utf8'));
      } catch {
        return 0;
      }
      const r = await hookReply(o, event);
      // Leave at once: a call Meko never answered would keep the process past the hook's own limit.
      await new Promise<void>((done) =>
        process.stdout.write(r ? `${JSON.stringify(r)}\n` : '', () => done()),
      );
      return process.exit(0);
    }
    case 'mcp': {
      // One at a time: two checks of one plan must not race to file it.
      for await (const line of createInterface({ input: process.stdin })) {
        if (!line.trim()) continue;
        let r: unknown;
        try {
          r = await answerMcp(o, JSON.parse(line));
        } catch {
          r = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } };
        }
        if (r) say(JSON.stringify(r));
      }
      return 0;
    }
    default:
      process.stderr.write(
        'Commands: record, check, pr, why, resume, audit, preview, change, recall, hook, mcp. See docs/GATE.md.\n',
      );
      return 1;
  }
}

main().then(
  (code) => (process.exitCode = code),
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
