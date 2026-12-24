/** A whole file of cases, checked in this tab and put in the order a person should take them. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { readAnswers, signalsFrom, type Answers } from '../../safety/answers';
import { readCases } from '../../safety/e2b';
import type { LanguageModel } from '../../safety/language-model';
import { patternsOf, patternWords } from '../../safety/patterns';
import { signalsOf, type Signal } from '../../safety/reader';
import { statementsOf } from '../../safety/statements';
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
import { SelfTest } from '../components/SelfTest';
import { downloadFile } from '../download';
import { VerdictChip } from '../components/VerdictChip';

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Cases checked before the page gets to breathe. */
const BATCH = 20;
const BIGGEST = 50_000_000;
const SHOWN = 25;
const EXAMPLE = 'example-cases.xml';
/** What the language reader leaned to, by case. */
type Readings = Record<string, number[]>;
/** Null when the case was not read, or was read as something else than it is now. */
const signalsFor = (c: SafetyCase, readings: Readings, answers: Answers | null): Signal[] | null => {
  const large = answers && signalsFrom(c, answers);
  if (large) return large;
  const said = statementsOf(c);
  const leans = readings[c.id];
  return leans?.length === said.length ? signalsOf(said, leans) : null;
};
type Reader = 'none' | 'no graphics card' | 'loading' | 'reading' | 'failed';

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
  const [readings, setReadings] = useState<Readings>({});
  /** What the large reader said, from a file. It is the better one, so it goes first. */
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [reader, setReader] = useState<Reader>('none');
  const [share, setShare] = useState(0);
  const model = useRef<LanguageModel | null>(null);
  /** The file on screen. A reading that comes back for an earlier file is dropped. */
  const file = useRef<SafetyCase[]>([]);

  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => {
      const next = cases
        .slice(rows.length, rows.length + BATCH)
        .map((c) => checkOne(c, cases, signalsFor(c, readings, answers)));
      setRows((r) => [...r, ...next]);
    });
    return () => clearTimeout(t);
  }, [busy, cases, rows.length, readings, answers]);

  const take = (named: string, text: string, read0: Readings = {}, answers0: Answers | null = null) => {
    const read = readCases(text, new Date().toISOString().slice(0, 10));
    setName(named);
    setRows([]);
    setCases(read.cases);
    file.current = read.cases;
    setReadings(read0);
    setAnswers(answers0);
    setReader('none');
    setProblems(read.problems);
    setDecided({});
    setOpen(null);
    setMore(SHOWN);
  };
  const choose = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > BIGGEST) {
      take(picked.name, '[]');
      return setProblems(['This file is over 50 MB. Split it and check the parts.']);
    }
    const text = await picked.text();
    const said = readAnswers(text);
    if (!said) return take(picked.name, text);
    if (!cases.length)
      return setProblems(['These are answers of the language reader. Choose the file of cases first.']);
    // The cases stay as they are, and so does what was decided about them.
    setAnswers(said);
    setRows([]);
    setProblems(
      cases.some((c) => signalsFrom(c, said))
        ? []
        : ['These answers are about other cases, or the cases have changed since.'],
    );
  };
  const example = async () => {
    const [xml, read] = await Promise.all([
      import('../../safety/data/example-cases.xml?raw'),
      import('../../safety/data/example-readings.json'),
    ]);
    take(EXAMPLE, xml.default, read.default as Readings);
  };
  /** Case by case, the most urgent first, so the list gets better while it is being worked. */
  const read = async () => {
    const now = cases;
    try {
      if (!model.current) {
        const { graphicsCard, loadLanguageModel } = await import('../../safety/language-model');
        if (!(await graphicsCard())) return setReader('no graphics card');
        setReader('loading');
        model.current = await loadLanguageModel(setShare);
      }
      setReader('reading');
      for (const { case: c } of ranked(rows)) {
        if (file.current !== now) return;
        if (signalsFor(c, readings, answers)) continue;
        const leans = await model.current.read(c, statementsOf(c));
        if (file.current !== now) return;
        const row = checkOne(c, now, signalsOf(statementsOf(c), leans));
        setReadings((all) => ({ ...all, [c.id]: leans }));
        setRows((all) => all.map((r) => (r.case.id === c.id ? row : r)));
      }
      setReader('none');
    } catch {
      setReader('failed');
    }
  };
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
  const unread = useMemo(
    () => cases.filter((c) => !signalsFor(c, readings, answers)).length,
    [cases, readings, answers],
  );
  const working = reader === 'loading' || reader === 'reading';
  const list = ranked(rows);
  const patterns = busy ? [] : patternsOf(rows, decided);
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
        {rows.length > 0 && !busy && unread > 0 && (
          <button className="button subtle" disabled={working} onClick={() => void read()}>
            Add the language reader
          </button>
        )}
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
      {!busy && rows.length > 0 && (
        <p role="status">
          {reader === 'loading'
            ? `Downloading the language reader: ${pct(share)} of about 1.5 GB. The browser keeps it if there is room.`
            : reader === 'reading'
              ? `The language reader has read ${cases.length - unread} of ${cases.length} cases.`
              : reader === 'failed'
                ? 'The language reader stopped. The list still holds what the other agents found.'
                : reader === 'no graphics card'
                  ? 'The language reader needs a graphics card that this browser can use (WebGPU), and there is none here. The list holds what the other agents found.'
                  : unread === 0
                    ? answers
                      ? 'The large language reader has read every case.'
                      : `The language reader has read every case.${name === EXAMPLE ? ' Its answers for this example were worked out beforehand.' : ''}`
                    : 'The language reader is an open model that catches what the rules miss. It is a download of about 1.5 GB, and it runs on this computer.'}
          {!working && !answers && (
            <>
              {' '}
              A larger one finds more and needs no graphics card: run{' '}
              <code>npm run read:cases -- your-file.xml answers.json</code> and choose answers.json here.
            </>
          )}
        </p>
      )}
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
      {!busy && rows.length > 0 && !working && <SelfTest key={name} rows={rows} decided={decided} />}
      {patterns.length > 0 && (
        <details className="sf-more">
          <summary>
            {patterns.length === 1 ? 'One mistake comes' : `${patterns.length} mistakes come`} back in case
            after case
          </summary>
          <ul className="pr-files">
            {patterns.map((p) => (
              <li key={`${p.kind}${p.field}`} className="hit">
                {patternWords(p)}
              </li>
            ))}
          </ul>
          <p>A mistake that comes back is often a form or a habit. Fix that, and the next cases are right.</p>
        </details>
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
