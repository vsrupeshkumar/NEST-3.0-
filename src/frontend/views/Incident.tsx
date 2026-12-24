/**
 * The refund incident: one plan, one policy change, and what it did to
 * everything already ruled on. Read from a recorded run; the page says which
 * server answered it. `#/app/incident` opens the story and `#/app/incident/05`
 * one of its cases.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Icon } from '../components/Icon';
import { VerdictChip } from '../components/VerdictChip';
import {
  CASES,
  caseOf,
  exportCase,
  INCIDENT,
  MODE,
  onFile,
  patchOf,
  verdictNow,
  type IncidentCase,
  type Patch,
} from '../meko/incident';
import { longDate, VERDICT_WORD, type Verdict } from '../meko/runs';

const plan = caseOf('01')!;
const stale = caseOf('02')!;
const control = caseOf('04')!;
const reworded = caseOf('05')!;
const oldCode = patchOf('unchanged');
const newCode = patchOf('compliant');
const conflict = stale.ruling.conflicts[0]!;
const day = (iso: string) => longDate(iso.slice(0, 10));
const usd = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;

const PANELS = [
  ['evidence', 'Show the evidence'],
  ['then', 'Yesterday / Today'],
  ['test', 'View recorded test'],
  ['others', 'Why didn’t the other plan change?'],
] as const;
type Panel = (typeof PANELS)[number][0];

export function Incident({ caseId, onCase }: { caseId?: string | undefined; onCase: (id: string) => void }) {
  const [panel, setPanel] = useState<Panel>('evidence');
  return (
    <div className="view inc-view">
      <header className="inc-hero">
        <p className="inc-mode">
          {MODE}, {day(INCIDENT.ranAt)}. A fictional refund service; no money moved.
        </p>
        <h1>A $3,000 refund would have skipped approval.</h1>
        <p className="inc-lede">
          The plan still uses $5,000. The current rule requires approval from $2,500. The plan conflicts with
          the current rule.
        </p>
        <Gap />
        <dl className="inc-answers">
          <Answer q="What was proposed">“{plan.plan}”</Answer>
          <Answer q="What the court decided">
            <VerdictChip verdict={stale.ruling.verdict} /> Do not build this plan as written.
          </Answer>
          <Answer q="What made the difference">
            {conflict.decisionEvidenceId}, in force since {day(INCIDENT.after)}. It replaced R17.
          </Answer>
          <Answer q="Under yesterday’s rule">
            <VerdictChip verdict={plan.ruling.verdict} /> The same plan passed on {day(INCIDENT.before)}.
          </Answer>
          <Answer q="Did the code pass its test">
            The old code failed {failed(oldCode)} of {oldCode.evidence.rows.length} amounts. The corrected
            code passed all {newCode.evidence.rows.length}.
          </Answer>
        </dl>
      </header>

      <div className="inc-tabs" role="tablist" aria-label="Look closer">
        {PANELS.map(([id, label], i) => (
          <button
            key={id}
            id={`inc-tab-${id}`}
            role="tab"
            aria-selected={panel === id}
            aria-controls="inc-panel"
            tabIndex={panel === id ? 0 : -1}
            className={`button ${panel === id ? 'primary' : 'subtle'}`}
            onClick={() => setPanel(id)}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = PANELS[(i + step + PANELS.length) % PANELS.length]![0];
              setPanel(next);
              document.getElementById(`inc-tab-${next}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <section
        className="card inc-panel"
        id="inc-panel"
        role="tabpanel"
        aria-labelledby={`inc-tab-${panel}`}
        tabIndex={0}
      >
        {panel === 'evidence' && <Evidence onCase={onCase} />}
        {panel === 'then' && <ThenAndNow />}
        {panel === 'test' && <CodeTest />}
        {panel === 'others' && <Others onCase={onCase} />}
      </section>

      <Timeline />
      <Docket caseId={caseId} onCase={onCase} />
    </div>
  );
}

const failed = (p: Patch) => p.evidence.rows.filter((r) => !r.pass).length;

function Answer({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div>
      <dt>{q}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The amounts the change moved, drawn to scale: between the two limits, the plan and the rule disagree. */
function Gap() {
  const at = (dollars: number) => `${(dollars / 6000) * 100}%`;
  return (
    <figure className="inc-gap">
      <div className="inc-line" aria-hidden="true">
        <span className="inc-band" style={{ left: at(2500), width: at(2500) }}>
          <span>No approval, though the rule asks for it</span>
        </span>
        <span className="inc-mark" style={{ left: at(2500) }}>
          $2,500 <small>rule</small>
        </span>
        <span className="inc-mark inc-refund" style={{ left: at(3000) }}>
          $3,000 <small>refund</small>
        </span>
        <span className="inc-mark" style={{ left: at(5000) }}>
          $5,000 <small>plan</small>
        </span>
      </div>
      <figcaption className="sr-only">
        From $2,500 up to $5,000 the rule asks for a second approval and the plan does not. A $3,000 refund
        falls in that gap.
      </figcaption>
    </figure>
  );
}

function Quote({ who, children, note }: { who: string; children: ReactNode; note?: ReactNode }) {
  return (
    <figure className="inc-quote">
      <figcaption>{who}</figcaption>
      <blockquote>{children}</blockquote>
      {note && <p className="muted">{note}</p>}
    </figure>
  );
}

function Evidence({ onCase }: { onCase: (id: string) => void }) {
  const file = onFile(stale.ruling.receipt);
  return (
    <>
      <h2>Both sides, word for word</h2>
      <div className="inc-two">
        <Quote who={`The plan, from ${stale.author}`}>{conflict.planQuote}</Quote>
        <Quote
          who={`Decision ${conflict.decisionEvidenceId}`}
          note={`Record version ${INCIDENT.reviewer.record.number}, ${INCIDENT.reviewer.record.hash.slice(0, 12)}`}
        >
          {conflict.decisionQuote}
        </Quote>
      </div>
      <p>
        They part at $2,500: from there the decision asks for a second approval and the plan does not.{' '}
        {file?.support?.needed.length === 1 && file.support.enough.length === 1 && (
          <>Take {file.support.needed[0]} away and the ruling changes. Leave only it, and the ruling stays.</>
        )}
      </p>
      <button className="button subtle" onClick={() => onCase(stale.id)}>
        Open the full case
      </button>
    </>
  );
}

function ThenAndNow() {
  const then = onFile(plan.ruling.receipt);
  const now = plan.impact!;
  return (
    <>
      <h2>The same plan, asked twice</h2>
      <div className="inc-two">
        <div>
          <h3>Was this correct then?</h3>
          <p>
            <VerdictChip verdict={plan.ruling.verdict} />{' '}
            {then?.reproduced
              ? 'Yes. A process that had seen nothing read the old case file and came to the same ruling.'
              : 'The old ruling could not be reproduced.'}
          </p>
          <Quote who={`${now.before[0]!.id}, ${day(INCIDENT.before)}`}>{now.before[0]!.quote}</Quote>
          <p className="mono">{now.oldReceipt}</p>
        </div>
        <div>
          <h3>Would it pass now?</h3>
          <p>
            <VerdictChip verdict={now.to} /> No. The old ruling stays on file, and other agents are told what
            it is now.
          </p>
          <Quote who={`${now.after[0]!.id}, ${day(INCIDENT.after)}`}>{now.after[0]!.quote}</Quote>
          <p className="mono">{now.receipt}</p>
        </div>
      </div>
    </>
  );
}

const TESTED: Array<[string, string]> = [
  ['unchanged', 'Old code'],
  ['equality-missed', 'Misses the exact amount'],
  ['compliant', 'Corrected code'],
];

function CodeTest() {
  const line = (p: Patch) =>
    p.source
      .split('\n')
      .find((l) => l.includes('return'))!
      .trim();
  const patches = TESTED.map(([name, label]) => ({ label, p: patchOf(name) }));
  return (
    <>
      <h2>The plan agrees. Does the code?</h2>
      <p>
        A separate process called each version with amounts written down from the policy. A result counts only
        for the exact file it ran on.
      </p>
      <div className="inc-diff" role="group" aria-label="The correction">
        <code className="inc-del">
          <span className="sr-only">Removed: </span>
          {line(oldCode)}
        </code>
        <code className="inc-add">
          <span className="sr-only">Added: </span>
          {line(newCode)}
        </code>
      </div>
      <div className="meko-table-scroll">
        <table className="inc-table">
          <caption className="sr-only">Boundary test results</caption>
          <thead>
            <tr>
              <th scope="col">Refund</th>
              <th scope="col">Rule asks for approval</th>
              {patches.map(({ label }) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {newCode.evidence.rows.map((r, i) => (
              <tr key={i}>
                <th scope="row">
                  {usd(r.cents)}
                  {r.environment !== 'production' && ` in ${r.environment}`}
                </th>
                <td>{r.expect ? 'Yes' : 'No'}</td>
                {patches.map(({ label, p }) => {
                  const ok = p.evidence.rows[i]!.pass;
                  return (
                    <td key={label} className={ok ? 'inc-pass' : 'inc-fail'}>
                      {ok ? 'Pass' : 'Fail'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="inc-plain">
        {INCIDENT.patches.map((p) => (
          <li key={p.name}>
            <span className="mono">{p.name}</span> {p.view.words}
          </li>
        ))}
      </ul>
      <p>No person has approved any of these. A passing test is not an approval.</p>
    </>
  );
}

function Others({ onCase }: { onCase: (id: string) => void }) {
  const r = reworded.impact!;
  return (
    <>
      <h2>One change, three different outcomes</h2>
      <ul className="inc-outcomes">
        <li>
          <h3>Its ruling changed</h3>
          <p>“{plan.plan}”</p>
          <Move from={plan.impact!.from} to={plan.impact!.to} />
        </li>
        <li>
          <h3>Nothing changed</h3>
          <p>“{control.plan}”</p>
          <Move from={control.ruling.verdict} to={control.ruling.verdict} />
          <p>
            It rests on {control.ruling.followed[0]!.decisionEvidenceId}, which nobody touched. It was tried
            again all the same.
          </p>
          <button className="button subtle" onClick={() => onCase(control.id)}>
            Open this case
          </button>
        </li>
        <li>
          <h3>Same ruling, new reason</h3>
          <p>“{reworded.plan}”</p>
          <Move from={r.from} to={r.to} />
          <p>
            It rested on {r.before[0]!.id}, “{r.before[0]!.quote}” It now rests on {r.after[0]!.id}, “
            {r.after[0]!.quote}”
          </p>
        </li>
      </ul>
    </>
  );
}

function Move({ from, to }: { from: Verdict; to: Verdict }) {
  return (
    <p className="inc-move">
      <VerdictChip verdict={from} size="sm" />
      <Icon name="arrow" size={14} title="then" />
      <VerdictChip verdict={to} size="sm" />
    </p>
  );
}

function Timeline() {
  const { changes, reviewer, recovery, missing } = INCIDENT;
  return (
    <section className="card" aria-labelledby="inc-time-h">
      <h2 id="inc-time-h">How it went</h2>
      <ol className="inc-time">
        <li>
          <b>{plan.author} proposed the plan.</b> The search returned{' '}
          {plan.ruling.retrieval.returned.join(', ')}. The court ruled {VERDICT_WORD[plan.ruling.verdict]}.
        </li>
        <li>
          <b>The limit was lowered.</b> A preview named every affected ruling before anything was written, and{' '}
          {changes[0]!.tried} earlier rulings were tried again.
        </li>
        <li>
          <b>{stale.author} proposed the same plan.</b> Its process had no copy of the record. The search
          returned {stale.ruling.retrieval.returned.join(', ')}, and the court ruled{' '}
          {VERDICT_WORD[stale.ruling.verdict]}.{' '}
          {stale.ruling.retrieval.needed
            ? `The whole-record check added ${stale.ruling.retrieval.rescued.join(', ')}.`
            : 'The check against the whole record agreed, so nothing had to be added.'}
        </li>
        <li>
          <b>A reviewer started from nothing.</b> It read all {reviewer.cases.length} rulings back and
          reproduced {reviewer.cases.filter((c) => c.reproduced).length}.
          {missing.outcome[0]!.outcome === 'cannot-check' &&
            ' With one case file taken away, it reported that ruling as one it could not check.'}
        </li>
        <li>
          <b>A check was killed after each of its {recovery.kills.length} calls in turn.</b> Every one ended
          in the same ruling, filed once. Two processes asking at the same moment also agreed, but left{' '}
          {recovery.race.left.rulings} copies in memory.
        </li>
      </ol>
    </section>
  );
}

const VERDICTS: Verdict[] = ['STOP', 'REVIEW', 'CLEAR', 'UNCHECKED'];

function Docket({ caseId, onCase }: { caseId?: string | undefined; onCase: (id: string) => void }) {
  const [filter, setFilter] = useState<Verdict | 'ALL'>('ALL');
  const open = caseOf(caseId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  const rows = CASES.filter((c) => filter === 'ALL' || verdictNow(c) === filter);
  return (
    <section className="card" aria-labelledby="inc-docket-h">
      <h2 id="inc-docket-h">Every decision in the run</h2>
      <div className="verdict-filter" role="group" aria-label="Filter by ruling today">
        {(['ALL', ...VERDICTS] as const).map((v) => (
          <button
            key={v}
            className={`filter-chip${filter === v ? ' active' : ''}`}
            aria-pressed={filter === v}
            onClick={() => setFilter(v)}
          >
            {v === 'ALL' ? 'All' : VERDICT_WORD[v]}{' '}
            <b>{CASES.filter((c) => v === 'ALL' || verdictNow(c) === v).length}</b>
          </button>
        ))}
      </div>
      <ul className="inc-cases">
        {rows.map((c) => (
          <li key={c.id}>
            <a
              href={`#/app/incident/${c.id}`}
              aria-current={open?.id === c.id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault();
                onCase(c.id);
              }}
            >
              <span>{c.title}</span>
              {c.impact?.effect === 'verdict' ? (
                <Move from={c.impact.from} to={c.impact.to} />
              ) : (
                <VerdictChip verdict={verdictNow(c)} size="sm" />
              )}
            </a>
          </li>
        ))}
      </ul>
      {open && <CaseDetail c={open} heading={heading} />}
    </section>
  );
}

const ABSTAINED = 'No decision on record settles this plan. The court says so instead of guessing.';

function CaseDetail({ c, heading }: { c: IncidentCase; heading: RefObject<HTMLHeadingElement> }) {
  const { ruling: r, impact } = c;
  const file = onFile(r.receipt);
  const save = () => {
    const url = URL.createObjectURL(new Blob([exportCase(c)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `contextcourt-case-${c.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <article className="inc-case" aria-labelledby="inc-case-h">
      <h3 id="inc-case-h" ref={heading} tabIndex={-1}>
        {c.title}
      </h3>
      <Quote who={`${c.author} proposed`}>{c.plan}</Quote>
      <p>
        <VerdictChip verdict={r.verdict} />{' '}
        {c.past
          ? `Ruled on before the change, ${day(INCIDENT.before)}.`
          : `Ruled on after the change, ${day(INCIDENT.after)}.`}
      </p>
      {r.conflicts.map((x, i) => (
        <div key={i}>
          <Quote who={`Decision ${x.decisionEvidenceId}`} note={`Why it matters: ${x.reason}.`}>
            {x.decisionQuote}
          </Quote>
        </div>
      ))}
      {r.followed.map((x, i) => (
        <Quote key={i} who={`Agrees with ${x.decisionEvidenceId}`}>
          {x.decisionQuote}
        </Quote>
      ))}
      {r.verdict === 'UNCHECKED' && <p>{ABSTAINED}</p>}
      {r.verdict === 'REVIEW' && <p>A person has to settle this one.</p>}
      {file?.way?.plan && file.way.verdict === 'CLEAR' && (
        <Quote who="A change that was checked and passes">{file.way.plan}</Quote>
      )}
      {impact && impact.effect !== 'none' && (
        <>
          <h4>After the change</h4>
          <Move from={impact.from} to={impact.to} />
          <p>
            {impact.effect === 'reason'
              ? 'The ruling is the same. The decision it rests on is not.'
              : 'The ruling changed.'}
          </p>
          {impact.after.map((x) => (
            <Quote key={x.id} who={`Decision ${x.id}`}>
              {x.quote}
            </Quote>
          ))}
        </>
      )}
      {c.past && (!impact || impact.effect === 'none') && <p>The policy change did not affect this plan.</p>}
      <details>
        <summary>Receipts and sources</summary>
        <dl className="inc-ids">
          <dt>Receipt</dt>
          <dd className="mono">{r.receipt}</dd>
          <dt>Search returned</dt>
          <dd>{r.retrieval.returned.join(', ') || 'Nothing'}</dd>
          <dt>Added by the whole-record check</dt>
          <dd>{r.retrieval.rescued.join(', ') || 'Nothing had to be'}</dd>
          <dt>Reproduced by a clean process</dt>
          <dd>{file?.reproduced ? 'Yes' : 'No'}</dd>
        </dl>
      </details>
      <button className="button subtle" onClick={save}>
        Save this case as JSON
      </button>
    </article>
  );
}
