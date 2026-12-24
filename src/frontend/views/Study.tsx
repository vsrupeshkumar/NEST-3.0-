/**
 * The two-minute reader test. Two views of one recorded ruling: A is the trace
 * alone, B adds ContextCourt's explanation. Answers stay in this tab until the
 * reader's file is saved; nothing is sent, and no answer key is here.
 */
import { useEffect, useRef, useState } from 'react';
import { VerdictChip } from '../components/VerdictChip';
import { caseOf, INCIDENT, type IncidentCase } from '../meko/incident';
import { longDate, VERDICT_WORD } from '../meko/runs';
import { assign, LIMIT, QUESTIONS, type Answer, type Session } from '../meko/study';

const BLANK: Answer['answers'] = ['', '', ''];

export function Study() {
  const [reader, setReader] = useState('');
  const [software, setSoftware] = useState<Session['writesSoftware']>('not said');
  const [items, setItems] = useState<Answer[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const plan = assign(Number(reader) || 1);
  const done = at !== null && at >= plan.length;
  const save = () => {
    const session: Session = {
      kind: 'contextcon-reader-session',
      reader: Number(reader),
      writesSoftware: software,
      items,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `reader-${reader}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="view inc-view">
      <header className="inc-hero">
        <h1>Can you explain it in two minutes?</h1>
        <p className="inc-lede">
          Coding agents write a plan before they work. Each page shows how one plan was judged. There are six,
          with three questions each.
        </p>
      </header>
      {at === null && (
        <form
          className="card inc-form"
          onSubmit={(e) => {
            e.preventDefault();
            setAt(0);
          }}
        >
          <p>
            Answers stay in this tab until you save them at the end. No name is asked for. You can stop at any
            time by closing the page.
          </p>
          <label>
            Reader number, from whoever gave you this page
            <input
              className="input"
              type="number"
              min={1}
              max={999}
              required
              value={reader}
              onChange={(e) => setReader(e.target.value)}
            />
          </label>
          <label>
            Do you write software? (optional)
            <select
              className="input"
              value={software}
              onChange={(e) => setSoftware(e.target.value as Session['writesSoftware'])}
            >
              <option value="not said">Rather not say</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <button className="button primary">Start the first case</button>
        </form>
      )}
      {at !== null && !done && (
        <Case
          key={at}
          c={caseOf(plan[at]!.caseId)!}
          explained={plan[at]!.view === 'B'}
          number={at + 1}
          of={plan.length}
          onDone={(seconds, timedOut, answers) => {
            setItems((x) => [...x, { ...plan[at]!, position: at + 1, seconds, timedOut, answers }]);
            setAt(at + 1);
          }}
        />
      )}
      {done && (
        <section className="card">
          <h2>That was the last one. Thank you.</h2>
          <p>Save your answers and give the file to whoever asked you.</p>
          <button className="button primary" onClick={save}>
            Save my answers
          </button>
        </section>
      )}
    </div>
  );
}

function Case({
  c,
  explained,
  number,
  of,
  onDone,
}: {
  c: IncidentCase;
  explained: boolean;
  number: number;
  of: number;
  onDone: (seconds: number, timedOut: boolean, answers: Answer['answers']) => void;
}) {
  const [answers, setAnswers] = useState<Answer['answers']>(BLANK);
  const started = useRef(0);
  const latest = useRef(answers);
  latest.current = answers;
  const finish = useRef(onDone);
  finish.current = onDone;
  const heading = useRef<HTMLHeadingElement>(null);
  // The clock starts once the page is there to read.
  useEffect(() => {
    started.current = performance.now();
    heading.current?.focus();
    const t = setTimeout(() => finish.current(LIMIT, true, latest.current), LIMIT * 1000);
    return () => clearTimeout(t);
  }, []);
  return (
    <section className="card" aria-labelledby="study-h">
      <h2 id="study-h" ref={heading} tabIndex={-1}>
        Case {number} of {of}
      </h2>
      {explained && <Explained c={c} />}
      <Trace c={c} />
      <form
        className="inc-form"
        onSubmit={(e) => {
          e.preventDefault();
          onDone(Math.round((performance.now() - started.current) / 100) / 10, false, answers);
        }}
      >
        {QUESTIONS.map((q, i) => (
          <label key={q}>
            {q}
            <textarea
              className="input inc-area"
              rows={2}
              value={answers[i]}
              onChange={(e) =>
                setAnswers((x) => x.map((v, j) => (j === i ? e.target.value : v)) as Answer['answers'])
              }
            />
          </label>
        ))}
        <button className="button primary">Done with this case</button>
      </form>
    </section>
  );
}

const day = (iso: string) => longDate(iso.slice(0, 10));

/** The same events in both views, in order, in plain sentences. */
function Trace({ c }: { c: IncidentCase }) {
  const r = c.ruling;
  const when = day(c.past ? INCIDENT.before : INCIDENT.after);
  return (
    <>
      <h3>What was logged</h3>
      <ol className="inc-time">
        <li>
          {when}: {c.author} submitted a plan. “{c.plan}”
        </li>
        <li>
          {when}: the search returned {r.retrieval.returned.join(', ') || 'no decisions'}.
        </li>
        {[...r.conflicts, ...r.followed].map((x, i) => (
          <li key={i}>
            {when}: compared with {x.decisionEvidenceId}. “{x.decisionQuote}”
          </li>
        ))}
        <li>
          {when}: ruling {VERDICT_WORD[r.verdict]}, receipt {r.receipt}.
        </li>
        {c.impact && c.impact.effect !== 'none' && (
          <>
            {c.impact.after.map((x) => (
              <li key={x.id}>
                {day(INCIDENT.after)}: {x.id} was filed. “{x.quote}”
              </li>
            ))}
            <li>
              {day(INCIDENT.after)}: ruling {VERDICT_WORD[c.impact.to]}, receipt {c.impact.receipt}.
            </li>
          </>
        )}
      </ol>
    </>
  );
}

function Explained({ c }: { c: IncidentCase }) {
  const r = c.ruling;
  const both = r.conflicts[0];
  const agrees = r.followed[0];
  return (
    <div>
      <p>
        <VerdictChip verdict={r.verdict} /> {c.author} proposed: “{c.plan}”
      </p>
      {both && (
        <p>
          Decision {both.decisionEvidenceId} says “{both.decisionQuote}” The plan does not fit it:{' '}
          {both.reason}.
        </p>
      )}
      {!both && agrees && (
        <p>
          It agrees with decision {agrees.decisionEvidenceId}: “{agrees.decisionQuote}”
        </p>
      )}
      {r.verdict === 'UNCHECKED' && <p>No decision on record covers this plan. That is not a pass.</p>}
      {c.impact && c.impact.effect !== 'none' && (
        <p>
          The record changed on {day(INCIDENT.after)}. The ruling{' '}
          {c.impact.effect === 'reason' ? 'is still' : 'is now'} {VERDICT_WORD[c.impact.to]}
          {c.impact.after[0] && `, and rests on ${c.impact.after[0].id}: “${c.impact.after[0].quote}”`}
        </p>
      )}
    </div>
  );
}
