/** A whole file of cases, checked in this tab and put in the order a person should take them. */
import { useEffect, useId, useRef, useState } from 'react';
import { readCases } from '../../safety/e2b';
import { AGENT_NAMES, draftQuery } from '../../safety/swarm';
import type { SafetyCase } from '../../safety/types';
import {
  checkOne,
  keyOf,
  ranked,
  tally,
  toCsv,
  type Decision,
  type Decisions,
  type Row,
} from '../../safety/worklist';
import { Icon } from '../components/Icon';
import { downloadFile } from '../download';
import { VerdictChip } from '../components/VerdictChip';

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Cases checked before the page gets to breathe. */
const BATCH = 20;
const BIGGEST = 50_000_000;
const SHOWN = 25;

export function Worklist() {
  const [name, setName] = useState('');
  const [cases, setCases] = useState<SafetyCase[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [decided, setDecided] = useState<Decisions>({});
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(SHOWN);
  const pick = useRef<HTMLInputElement>(null);
  const id = useId();
  const busy = rows.length < cases.length;

  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => {
      const next = cases.slice(rows.length, rows.length + BATCH).map((c) => checkOne(c, cases));
      setRows((r) => [...r, ...next]);
    });
    return () => clearTimeout(t);
  }, [busy, cases, rows.length]);

  const take = (file: string, text: string) => {
    const read = readCases(text, new Date().toISOString().slice(0, 10));
    setName(file);
    setRows([]);
    setCases(read.cases);
    setProblems(read.problems);
    setDecided({});
    setOpen(null);
    setMore(SHOWN);
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > BIGGEST) {
      take(file.name, '[]');
      return setProblems(['This file is over 50 MB. Split it and check the parts.']);
    }
    take(file.name, await file.text());
  };
  const example = async () =>
    take('example-cases.xml', (await import('../../safety/data/example-cases.xml?raw')).default);
  const decide = (c: string, key: string, d: Decision) =>
    setDecided((all) => {
      const mine = { ...all[c] };
      if (mine[key] === d) delete mine[key];
      else mine[key] = d;
      return { ...all, [c]: mine };
    });
  // The mark at the start tells a spreadsheet that the file is UTF-8.
  const save = () => downloadFile('safety-worklist.csv', `\uFEFF${toCsv(ranked(rows), decided)}`, 'text/csv');

  const n = tally(rows);
  const list = ranked(rows);
  const all = rows.reduce((sum, r) => sum + (r.result?.findings.length ?? 0), 0);
  const done = rows.reduce(
    (sum, r) => sum + (r.result?.findings.filter((f) => decided[r.case.id]?.[keyOf(f)]).length ?? 0),
    0,
  );
  return (
    <section className="card pr-measured sf-work" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>Check a whole file</h2>
      <p>
        Choose the file your safety database exports, as E2B(R2) XML or JSON. The cases that need a person
        come first. The file is read in this tab and is not sent anywhere.
      </p>
      <div className="sf-work-do">
        <button className="button primary" onClick={() => pick.current?.click()}>
          <Icon name="evidence" size={18} /> Choose a file
        </button>
        <button className="button subtle" onClick={() => void example()}>
          Use the example file
        </button>
        {rows.length > 0 && !busy && (
          <button className="button subtle" onClick={save}>
            Download the list
          </button>
        )}
        <input
          ref={pick}
          type="file"
          accept=".xml,.json"
          hidden
          aria-label="File of cases"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <p role="status" className="sf-work-said">
        {busy
          ? `Checked ${rows.length} of ${cases.length} cases.`
          : rows.length > 0 &&
            `${name}: ${rows.length} cases. ${n.STOP} to stop, ${n.REVIEW} to review, ${n.CLEAR} clear${n.UNCHECKED ? `, ${n.UNCHECKED} not checked` : ''}. ${done} of ${all} findings decided.`}
      </p>
      {problems.length > 0 && (
        <ul className="pr-files">
          {problems.slice(0, 10).map((p) => (
            <li key={p} className="hit">
              {p}
            </li>
          ))}
          {problems.length > 10 && <li>And {problems.length - 10} more.</li>}
        </ul>
      )}
      {!busy && rows.length > 0 && (
        <ol className="sf-list">
          {list.slice(0, more).map((r) => (
            <Line
              key={r.case.id}
              r={r}
              open={open === r.case.id}
              onOpen={() => setOpen(open === r.case.id ? null : r.case.id)}
              said={decided[r.case.id] ?? {}}
              onSay={(k, d) => decide(r.case.id, k, d)}
            />
          ))}
        </ol>
      )}
      {!busy && list.length > more && (
        <button className="button subtle" onClick={() => setMore((x) => x + 100)}>
          Show more ({list.length - more} left)
        </button>
      )}
    </section>
  );
}

function Line({
  r,
  open,
  onOpen,
  said,
  onSay,
}: {
  r: Row;
  open: boolean;
  onOpen: () => void;
  said: Record<string, Decision>;
  onSay: (key: string, d: Decision) => void;
}) {
  const { case: c, result } = r;
  const found = result?.findings ?? [];
  const kept = found.filter((f) => said[keyOf(f)] !== 'not');
  return (
    <li>
      <button className="sf-line" aria-expanded={open} onClick={onOpen}>
        <VerdictChip verdict={result?.verdict ?? 'UNCHECKED'} />
        <span>
          <strong>{c.id}</strong> {c.drugs[0]!.name}, {c.reactions.map((x) => x.term).join(', ')}
        </span>
        {r.due && <small>If serious, due {r.due}</small>}
      </button>
      {open && (
        <div className="sf-open">
          {!result && <p>A field holds something it cannot read, so this case was not checked.</p>}
          {result && result.standard.length > 0 && (
            <p>Standard checks: {result.standard.map((e) => `${e.field}: ${e.message}`).join(' ')}</p>
          )}
          <ul className="pr-files">
            {found.map((f) => {
              const k = keyOf(f);
              return (
                <li key={k} className="hit">
                  {f.claim} {pct(f.chance)} sure, says {AGENT_NAMES[f.agent]}.
                  {f.quote && <code>“{f.quote}”</code>}
                  <span className="sf-say" role="group" aria-label={`Decide: ${f.claim}`}>
                    <button
                      className="button subtle"
                      aria-pressed={said[k] === 'real'}
                      onClick={() => onSay(k, 'real')}
                    >
                      Real error
                    </button>
                    <button
                      className="button subtle"
                      aria-pressed={said[k] === 'not'}
                      onClick={() => onSay(k, 'not')}
                    >
                      Not an error
                    </button>
                  </span>
                </li>
              );
            })}
            {result && !found.length && <li className="fine">The swarm found nothing to settle.</li>}
          </ul>
          <blockquote>{c.narrative || 'No narrative.'}</blockquote>
          {kept.length > 0 && (
            <pre className="pr-try-run sf-query">
              <code>{draftQuery(c, kept)}</code>
            </pre>
          )}
        </div>
      )}
    </li>
  );
}
