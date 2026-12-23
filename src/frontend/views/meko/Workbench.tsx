/**
 * The court, in the visitor's hands: rule on a plan they type, or change a
 * decision and see which past rulings no longer hold. It runs the same engine
 * in the browser over the recorded run, and stores nothing.
 */
import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { VerdictChip } from '../../components/VerdictChip';
import { inForce, type Amendment } from '../../../meko/record';
import type { WayThrough } from '../../../core/wayThrough';
import { flipsFor, ruleOn, type LiveFlip, type LiveRuling } from '../../meko/live';
import { VERDICT_MEANING, type CourtRun } from '../../meko/runs';

const PLANS = {
  team: [
    ['Breaks a decision', 'Merchant payout does not require additional approval.'],
    ['Agrees with one', 'The checkout service is owned by @dev.'],
    ['Loosely worded', 'Rework the merchant payout flow so we skip the controller.'],
  ],
  science: [
    ['Breaks the record', 'Pluto is a planet.'],
    ['Agrees with it', 'Pluto is a dwarf planet.'],
    ['Not on record', 'The moon is made of cheese.'],
  ],
} as const;

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

export function Workbench({ run }: { run: CourtRun }) {
  return (
    <div className="bench-grid">
      <OwnPlan run={run} />
      <ChangeDecision run={run} />
    </div>
  );
}

function OwnPlan({ run }: { run: CourtRun }) {
  const examples = PLANS[run.vocabulary];
  const [text, setText] = useState<string>(examples[0][1]);
  const [ruling, setRuling] = useState<LiveRuling | null>(null);
  const [error, setError] = useState('');
  const check = async (plan: string) => {
    setText(plan);
    setError('');
    setRuling(null);
    if (!plan.trim()) return setError('Write a plan first.');
    try {
      setRuling(await ruleOn(run, plan));
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <section className="card bench" aria-labelledby="own-h">
      <h2 id="own-h">Try your own plan</h2>
      <p className="muted">
        Held against all {run.record.length} decisions on this record, here in your browser. Plain sentences
        that state what will happen work best.
      </p>
      <textarea
        className="input bench-text"
        rows={3}
        maxLength={5000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Your plan"
      />
      <div className="row">
        <button className="button primary" onClick={() => void check(text)}>
          <Icon name="plan" size={15} /> Rule on it
        </button>
        {examples.map(([label, plan]) => (
          <button key={label} className="button subtle demo-key" onClick={() => void check(plan)}>
            {label}
          </button>
        ))}
      </div>
      <div role="status" aria-label="Your ruling" className="bench-result">
        {error && <p className="bench-error">{error}</p>}
        {ruling && (
          <>
            <p>
              <VerdictChip verdict={ruling.verdict} /> {VERDICT_MEANING[ruling.verdict]}
            </p>
            {ruling.conflicts.map((c, i) => (
              <p key={i} className="bench-line">
                Your plan says <q>{c.planQuote}</q> Decision <b className="mono">{c.decisionEvidenceId}</b>{' '}
                says <q>{c.decisionQuote}</q>
              </p>
            ))}
            {ruling.way && <Way way={ruling.way} onTry={(plan) => void check(plan)} />}
            {ruling.verdict === 'CLEAR' &&
              ruling.followed.map((f, i) => (
                <p key={i} className="bench-line">
                  Agrees with <b className="mono">{f.decisionEvidenceId}</b>: <q>{f.decisionQuote}</q>
                </p>
              ))}
            {ruling.near.length > 0 && (
              <div className="bench-line">
                The engine could not judge these words, but these decisions look related. An agent is shown
                them to read before it builds:
                <ul>
                  {ruling.near.map((d) => (
                    <li key={d.id}>
                      <b className="mono">{d.id}</b> {d.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="muted small-print">
              Receipt <span className="mono">{ruling.receipt}</span>
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/** A changed plan that was checked before it is shown. */
export function Way({ way, onTry }: { way: WayThrough; onTry?: (plan: string) => void }) {
  return (
    <div className="way-through">
      <p>
        <b>A way through, already checked.</b> Do what{' '}
        <span className="mono">
          {[...new Set(way.swaps.flatMap((s) => s.decisions.map((d) => d.id)))].join(', ')}
        </span>{' '}
        says, and the plan comes to <VerdictChip verdict={way.verdict} size="sm" />
      </p>
      <blockquote className="why-quote record agrees">
        <p>{way.plan}</p>
      </blockquote>
      {onTry && (
        <button className="button subtle" onClick={() => onTry(way.plan)}>
          <Icon name="plan" size={14} /> Rule on this plan
        </button>
      )}
    </div>
  );
}

type Kind = Amendment['kind'];
const KIND_LABEL: Record<Kind, string> = { add: 'Add one', withdraw: 'Withdraw one', amend: 'Reword one' };
const NEW_TEXT = {
  team: 'loyalty points migration must be additionally approved by the controller.',
  science: 'The moon is made of rock.',
} as const;

function ChangeDecision({ run }: { run: CourtRun }) {
  const current = useMemo(() => run.record.filter((d) => inForce(d, run.run.ranAt)), [run]);
  const [kind, setKind] = useState<Kind>('add');
  const [id, setId] = useState(current[0]!.id);
  const [added, setAdded] = useState<string>(NEW_TEXT[run.vocabulary]);
  const [reworded, setReworded] = useState(current[0]!.text);
  const [flips, setFlips] = useState<LiveFlip[] | null>(null);
  const [error, setError] = useState('');
  const pick = (next: string) => {
    setId(next);
    setReworded(current.find((d) => d.id === next)!.text);
    setFlips(null);
  };
  const look = async () => {
    setError('');
    setFlips(null);
    const change: Amendment =
      kind === 'add'
        ? { kind, decision: { id: 'NEW-DECISION', text: added, source: 'manual' } }
        : kind === 'withdraw'
          ? { kind, id }
          : { kind, id, text: reworded };
    try {
      setFlips(await flipsFor(run, change));
    } catch (e) {
      setError(message(e));
    }
  };
  const unseen = flips?.filter((f) => !f.readIt).length ?? 0;
  return (
    <section className="card bench" aria-labelledby="change-h">
      <h2 id="change-h">Change a decision</h2>
      <p className="muted">
        Which past rulings would no longer hold? That includes plans let through because nobody had decided
        anything yet.
      </p>
      <div className="row" role="group" aria-label="Kind of change">
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
          <button
            key={k}
            className={`filter-chip${k === kind ? ' active' : ''}`}
            aria-pressed={k === kind}
            onClick={() => {
              setKind(k);
              setFlips(null);
            }}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {kind !== 'add' && (
        <select
          className="input bench-select"
          aria-label="Decision to change"
          value={id}
          onChange={(e) => pick(e.target.value)}
        >
          {current.map((d) => (
            <option key={d.id} value={d.id}>
              {d.id}: {d.text}
            </option>
          ))}
        </select>
      )}
      {kind !== 'withdraw' && (
        <textarea
          className="input bench-text"
          rows={2}
          maxLength={2000}
          aria-label="Words of the decision"
          value={kind === 'add' ? added : reworded}
          onChange={(e) => (kind === 'add' ? setAdded : setReworded)(e.target.value)}
        />
      )}
      <div className="row">
        <button className="button primary" onClick={() => void look()}>
          <Icon name="replay" size={15} /> See what flips
        </button>
      </div>
      <div role="status" aria-label="What flips" className="bench-result">
        {error && <p className="bench-error">{error}</p>}
        {flips && (
          <>
            <p>
              <b>
                {flips.length === 0
                  ? 'No ruling changes.'
                  : `${flips.length} of ${run.run.decisions.length} past rulings would flip.`}
              </b>{' '}
              {unseen > 0 &&
                `Searching the traces for the changed decision finds ${flips.length - unseen} of them: ${unseen === 1 ? 'one never read it, because it was not there' : `${unseen} never read it, because it was not there`}.`}
            </p>
            <ul className="flip-list">
              {flips.map((f) => (
                <li key={f.planId}>
                  <span className="mono">{f.planId}</span>
                  <VerdictChip verdict={f.from} size="sm" />
                  <Icon name="arrow" size={13} />
                  <VerdictChip verdict={f.to} size="sm" />
                  <q>{f.planText}</q>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
