/**
 * Hidden errors in safety cases, found before the case is finalised (NEST 3.0, problem statement 01).
 * `#/app/safety` opens the first case, `#/app/safety/dose` another. The swarm runs in this tab, on made-up cases.
 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { digestPayload } from '../../core/digest';
import { SAMPLES, sampleNamed, type Sample } from '../../safety/samples';
import {
  AGENT_NAMES,
  JUDGE,
  draftQuery,
  runSwarm,
  stops,
  withFix,
  type Ruled,
  type SwarmResult,
} from '../../safety/swarm';
import { completed, unusable } from '../../safety/e2b';
import { criterionWords } from '../../safety/agents';
import type { Criterion, SafetyCase } from '../../safety/types';
import measured from '../../../benchmarks/safety/results.json';
import { Icon } from '../components/Icon';
import { VerdictChip } from '../components/VerdictChip';
import { prefersReducedMotion } from '../live/LiveField';
import { Worklist } from './Worklist';

const n = (x: number) => x.toLocaleString('en-US');
const pct = (x: number) => `${Math.round(x * 100)}%`;
const many = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 's'}`;
const WORD = { STOP: 'Stop', REVIEW: 'Review', CLEAR: 'Clear', UNCHECKED: 'Not checked' } as const;

export function Safety({ caseId, onCase }: { caseId?: string | undefined; onCase: (id: string) => void }) {
  const s = sampleNamed(caseId);
  return (
    <div className="view pr-view">
      <header className="pr-hero">
        <h1>Every field is valid. The case is still wrong.</h1>
        <p>
          A safety case can pass every standard check while its own narrative says something else. Ten
          specialist agents compare the two, a challenger throws out what the narrative explains, and a
          trained judge rates the rest. You see both sides and decide. These cases are made up, and all of it
          runs in this tab.
        </p>
      </header>

      <div className="pr-cases" role="group" aria-label="Safety cases">
        {SAMPLES.map((x) => (
          <button key={x.id} className="pr-case" aria-pressed={x === s} onClick={() => onCase(x.id)}>
            <strong>{x.problem}</strong>
            <span>
              {x.case.id}, {x.case.drugs[0]!.name}
            </span>
          </button>
        ))}
      </div>

      <section key={s.id} className="card pr-story" aria-label={s.problem}>
        <Pathway s={s} />
      </section>
      <Table s={s} />
      <Worklist />
      <TryIt />
      <Measured />
    </div>
  );
}

/** The coded side of a case, one line to a field group. */
function fieldLines(c: SafetyCase): string[] {
  const p = c.patient;
  const why = (Object.keys(c.criteria) as Criterion[]).filter((k) => c.criteria[k]).map(criterionWords);
  return [
    [p.sex, p.age !== undefined && `${p.age} ${p.ageUnit ?? 'year'}s`, p.weightKg && `${p.weightKg} kg`]
      .filter(Boolean)
      .join(', '),
    ...c.drugs.map((d) =>
      [
        `${d.name} (${d.role})`,
        d.dose !== undefined && `${d.dose} ${d.unit ?? ''}`,
        d.frequency,
        d.start && `from ${d.start}`,
        d.action && `action: ${d.action.replace('-', ' ')}`,
      ]
        .filter(Boolean)
        .join(', '),
    ),
    ...c.reactions.map((r) =>
      [r.term, r.onset && `from ${r.onset}`, r.outcome && `outcome: ${r.outcome.replace(/-/g, ' ')}`]
        .filter(Boolean)
        .join(', '),
    ),
    ...(c.tests ?? []).map((t) => `${t.name} ${t.value} ${t.unit}`),
    c.serious ? `Serious: ${why.join(', ') || 'no reason ticked'}` : 'Not serious',
  ];
}

/** Every suggested value put in, one after the other. */
const mended = (c: SafetyCase, found: Ruled[]): SafetyCase =>
  // Fields first, then additions, so a position in a list still means what it meant.
  [...found].sort((a, b) => a.field.length * -1 + b.field.length).reduce((now, f) => withFix(now, f), c);

function Found({ f }: { f: Ruled }) {
  return (
    <li className="hit">
      {f.claim}
      {f.quote && <code>“{f.quote}”</code>}
    </li>
  );
}

const STEP_MS = 1500;

/** One case's way through the swarm, played or stepped by hand. */
function Pathway({ s }: { s: Sample }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fixed, setFixed] = useState(false);
  const [receipt, setReceipt] = useState('');
  const c = s.case;
  const before = runSwarm(c, s.onFile);
  const fixable = before.findings.filter((f) => f.fix);
  const now = fixed ? runSwarm(mended(c, fixable), s.onFile) : before;
  const filed = before.filed.reduce((sum, a) => sum + a.count, 0);
  const asks = before.findings.length > 0;

  useEffect(() => {
    let live = true;
    void digestPayload({
      case: c,
      findings: before.findings.map((f) => [f.agent, f.field, f.claim]),
      verdict: before.verdict,
      judge: JUDGE,
    }).then((d) => live && setReceipt(d));
    return () => {
      live = false;
    };
  }, [c]);

  const steps: Array<{ name: string; short: string; body: ReactNode }> = [
    {
      name: 'The case',
      short: c.id,
      body: (
        <>
          <blockquote>{c.narrative}</blockquote>
          <ul className="pr-files">
            {fieldLines(c).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      ),
    },
    {
      name: 'Standard checks',
      short: before.standard.length ? many(before.standard.length, 'error') : 'All pass',
      body: (
        <>
          <p>
            Required fields, allowed values, dates in order, a reason for every serious case. These are the
            checks a safety database already runs, and they read one field at a time.
          </p>
          <ul className="pr-files">
            {before.standard.length ? (
              before.standard.map((e) => (
                <li key={e.field + e.message} className="hit">
                  {e.message}
                </li>
              ))
            ) : (
              <li className="fine">Nothing to correct. The case could be finalised like this.</li>
            )}
          </ul>
        </>
      ),
    },
    {
      name: 'The swarm',
      short: `${filed} filed`,
      body: (
        <>
          <p>
            {many(before.filed.length, 'agent')} read the case, each with one question. They filed {filed},
            and {before.dismissed.length} {before.dismissed.length === 1 ? 'was' : 'were'} thrown out.
          </p>
          <ul className="pr-files">
            {before.findings.map((f) => (
              <Found key={f.agent + f.claim} f={f} />
            ))}
            {before.dismissed.map((f) => (
              <li key={f.agent + f.claim + (f.quote ?? '')} className="fine">
                {f.claim} <em>Thrown out: {f.why}</em>
                {f.quote && <code>“{f.quote}”</code>}
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      name: 'The ruling',
      short: WORD[now.verdict],
      body: (
        <>
          <p className="pr-ruling" role="status">
            <VerdictChip verdict={now.verdict} size="lg" /> {why(now)}
          </p>
          {!fixed && asks && (
            <ul className="pr-files">
              {before.findings.map((f) => (
                <li key={f.agent + f.claim} className="hit">
                  {f.claim} {pct(f.chance)} sure.
                </li>
              ))}
            </ul>
          )}
          {fixable.length > 0 && (
            <button className="button subtle" onClick={() => setFixed((x) => !x)}>
              {fixed ? 'Put the case back' : 'Apply the corrections and check again'}
            </button>
          )}
          <p className="pr-source">
            Receipt {receipt.slice(0, 16)}: the same case always gets the same ruling.
          </p>
        </>
      ),
    },
    {
      name: 'What a person does',
      short: asks ? 'Correct or ask' : 'Finalise',
      body: asks ? (
        <>
          <p>
            Nothing is changed without you. Correct the field if the narrative settles it. If it does not, ask
            the reporter. This draft quotes the report and does not suggest an answer:
          </p>
          <pre className="pr-try-run sf-query">
            <code>{draftQuery(c, before.findings)}</code>
          </pre>
        </>
      ) : (
        <p>The fields and the narrative agree. A person finalises the case, as before.</p>
      ),
    },
  ];
  const last = steps.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (step >= last) return setPlaying(false);
    const t = setTimeout(() => setStep((x) => x + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [playing, step, last]);

  const play = () => {
    setFixed(false);
    if (prefersReducedMotion()) return setStep((x) => (x >= last ? 0 : x + 1));
    if (step >= last) setStep(0);
    setPlaying((p) => !p);
  };
  const to = (x: number) => {
    setPlaying(false);
    setStep(x);
  };
  return (
    <div className="pr-path">
      <div className="pr-path-head">
        <h2>
          {c.id}: {c.drugs[0]!.name}, {c.reactions.map((r) => r.term).join(', ')}
        </h2>
        <button className="button primary" onClick={play}>
          <Icon name={playing ? 'timeline' : 'replay'} size={18} />
          {playing ? 'Pause' : step >= last ? 'Play again' : 'Play the check'}
        </button>
      </div>
      <div className={`pr-rail now-${now.verdict.toLowerCase()}`} style={{ ['--at' as string]: step }}>
        <span className="pr-dot" aria-hidden="true" />
        <ol className="pr-steps">
          {steps.map((x, i) => (
            <li key={x.name} className={i < step ? 'done' : i === step ? 'on' : ''}>
              <button aria-current={i === step ? 'step' : undefined} onClick={() => to(i)}>
                <span>{x.name}</span>
                <small>{i <= step ? x.short : ' '}</small>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="pr-step" aria-live="polite">
        {steps[step]!.body}
      </div>
      <div className="pr-nav">
        <button className="button subtle" disabled={step === 0} onClick={() => to(step - 1)}>
          Back
        </button>
        <button className="button subtle" disabled={step === last} onClick={() => to(step + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}

function why(r: SwarmResult): string {
  if (r.verdict === 'CLEAR') return 'Nothing in the narrative goes against the fields.';
  if (r.verdict === 'UNCHECKED') return 'There is too little narrative to check the fields against.';
  const count = many(r.findings.length, 'point');
  return r.verdict === 'STOP'
    ? `${count} to settle before this case is finalised.`
    : `${count} for a person to look at.`;
}

/** Who sits at the table, and what each one made of this case. */
function Table({ s }: { s: Sample }) {
  const r = runSwarm(s.case, s.onFile);
  return (
    <section className="card pr-measured">
      <h2>Who looked at it</h2>
      <table className="study-table">
        <tbody>
          {r.filed.map((a) => (
            <tr key={a.agent}>
              <th scope="row">
                {a.name}: {a.asks}
              </th>
              <td>
                {a.count === 0
                  ? 'Nothing'
                  : `${a.count} filed, ${r.findings.filter((f) => f.agent === a.agent).length} kept`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const START = SAMPLES[0]!.case;
const split = (c: SafetyCase): [string, string] => {
  const { narrative, ...fields } = c;
  return [narrative, JSON.stringify(fields, null, 2)];
};
/** The fields as typed, or what is wrong with them. */
function readCase(narrative: string, fields: string): SafetyCase | string {
  let c: Partial<SafetyCase>;
  try {
    c = JSON.parse(fields) as Partial<SafetyCase>;
  } catch {
    return 'The fields are not valid JSON yet. Check for a missing comma or quote.';
  }
  if (!c || typeof c !== 'object') return 'The fields should be one case, in curly brackets.';
  return unusable(c) ?? completed({ ...c, narrative }, 'Your case', new Date().toISOString().slice(0, 10));
}

function TryIt() {
  const [narrative, setNarrative] = useState(() => split(START)[0]);
  const [fields, setFields] = useState(() => split(START)[1]);
  const id = useId();
  const c = readCase(narrative, fields);
  let r: SwarmResult | string;
  try {
    r = typeof c === 'string' ? c : runSwarm(c);
  } catch {
    r = 'A field holds something it cannot read. Dates are written 2026-05-04, and doses are numbers.';
  }
  return (
    <section className="card pr-try" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>Try your own</h2>
      <p>Change the narrative or a field, and it is checked again as you type. Nothing leaves this tab.</p>
      <div className="pr-try-in">
        <label>
          The narrative
          <textarea rows={12} value={narrative} onChange={(e) => setNarrative(e.target.value)} />
        </label>
        <label>
          The fields
          <textarea rows={12} spellCheck={false} value={fields} onChange={(e) => setFields(e.target.value)} />
        </label>
      </div>
      <div className="pr-try-out" role="status">
        {typeof r === 'string' ? (
          r
        ) : (
          <ul>
            <li>
              <VerdictChip verdict={r.verdict} /> <span>{why(r)}</span>
              {r.standard.length > 0 && <small>{r.standard.map((e) => e.message).join(' ')}</small>}
            </li>
            {r.findings.map((f) => (
              <li key={f.agent + f.claim}>
                <VerdictChip verdict={stops(f) ? 'STOP' : 'REVIEW'} /> <span>{f.claim}</span>
                <small>
                  {AGENT_NAMES[f.agent]}, {pct(f.chance)} sure.{f.quote && ` “${f.quote}”`}
                </small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Measured() {
  const { real } = measured;
  const blind = measured.blind.allPublished;
  const fresh = measured.blind.newPublished.withLargeReader;
  const written = measured.blind.allWritten.withLargeReader;
  const full = blind.withLargeReader;
  const right = full.cases - full.wrong;
  return (
    <section className="card pr-measured">
      <h2>How often it is right</h2>
      <p>
        AI coders that never saw this detector turned {full.cases} published case reports into safety cases,
        and hid an error in {full.wrong}. The cases were locked before it was run on them. All of them pass
        the standard checks.
      </p>
      <table className="study-table">
        <thead>
          <tr>
            <th scope="col">Checked by</th>
            <th scope="col">Hidden errors found</th>
            <th scope="col">Correct cases raised by mistake</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['The standard checks', blind.standardChecks],
              ['The swarm without a language reader', blind.fullSwarm],
              ['With the small reader, in the browser', blind.withReader],
              ['With the large reader, on your own computer', full],
              ['With the large reader, only what it says to stop for', blind.withLargeReaderStops],
            ] as const
          ).map(([name, x]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>
                {x.caught} of {full.wrong}
              </td>
              <td>
                {x.falseAlarms} of {right}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {full.cases} cases are few: the true share found by the last but one could be anywhere from{' '}
        {full.caughtBetween[0]}% to {full.caughtBetween[1]}%. On {written.cases} made-up cases in other styles
        it found {written.caught} of {written.wrong} and raised {written.falseAlarms} of{' '}
        {written.cases - written.wrong} correct ones. That is why every finding goes to a person.
      </p>
      <p>
        Earlier versions had been run on {full.cases - fresh.cases} of these reports, and only the totals were
        seen. On the {fresh.cases} that nothing had been run on, the large reader’s swarm found {fresh.caught}{' '}
        of {fresh.wrong} and raised {fresh.falseAlarms}. The six examples above are checked without a reader.
      </p>
      <p>
        On real FDA reports with the dose made a thousand times larger, it caught{' '}
        {n(real.dose.timesThousand.caught)} of {n(real.dose.timesThousand.planted)}.
      </p>
      <p className="pr-source">
        Peers learned from {n(real.learnedFrom)} reports in the FDA’s public FAERS files (2025 Q4) and were
        tested on {n(real.tested)} later ones (2026 Q2). The FDA does not endorse this. FAERS holds no
        narratives.
      </p>
    </section>
  );
}
