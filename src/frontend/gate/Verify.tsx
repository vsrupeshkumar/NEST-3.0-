/**
 * "Don't trust us. Check." Every claim, run by the real engine in this tab,
 * with the reader as the human who approves. Public: no seat needed, nothing
 * to install, nothing outside this tab touched.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from '../components/Masthead';
import { Icon, type IconName } from '../components/Icon';
import { LiveField } from '../live/LiveField';
import { downloadJson } from '../download';
import {
  SelfCheck,
  STEPS,
  selfCheckReport,
  tally,
  type SelfCheckSnapshot,
  type StepState,
} from '../sandbox/selfCheck';

const STATE_ICON: Partial<Record<StepState, IconName>> = {
  pass: 'executed',
  fail: 'alarm',
  waiting: 'approve',
  skipped: 'pause',
};

const STATE_WORD: Record<StepState, string> = {
  idle: 'not run',
  running: 'running',
  pass: 'passed',
  fail: 'failed',
  waiting: 'needs you',
  skipped: 'skipped',
};

export function Verify(props: {
  version: string;
  onHome: () => void;
  onSignIn: () => void;
  onOpenTrail: () => void;
}) {
  const [snap, setSnap] = useState<SelfCheckSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  const runner = useRef<SelfCheck | null>(null);
  const approveRef = useRef<HTMLButtonElement>(null);

  const start = async () => {
    setBusy(true);
    const sc = new SelfCheck((s) => {
      setSnap(s);
      const last = STEPS.map((d, i) => ({ d, i, r: s.results[d.id]! })).filter(
        (x) => x.r.state !== 'idle' && x.r.state !== 'running',
      );
      const l = last[last.length - 1];
      if (l) setAnnounce(`Step ${l.i + 1}, ${l.d.title}: ${STATE_WORD[l.r.state]}`);
    });
    runner.current = sc;
    setSnap(sc.snapshot());
    await sc.runToDecision();
    setBusy(false);
  };

  const decide = async (d: 'approve' | 'reject') => {
    setBusy(true);
    await runner.current?.decide(d);
    setBusy(false);
  };

  const waiting = snap?.results.you?.state === 'waiting';
  // Hand focus to the decision once it can take it (the button is disabled while busy).
  useEffect(() => {
    if (waiting && !busy) approveRef.current?.focus();
  }, [waiting, busy]);

  const t = useMemo(() => (snap ? tally(snap) : null), [snap]);
  const done = snap?.done ?? false;
  const ratio = t ? t.pass / t.total : 0;
  const R = 54;
  const C = 2 * Math.PI * R;

  return (
    <div className="verify">
      <LiveField className="gate-field" seed={73} cell={10} params={{ level: 0.38 }} />
      <header className="landing-bar">
        <a className="brand" href="#/" aria-label="ContextCourt home">
          <BrandMark />
          <span className="brand-name">ContextCourt</span>
        </a>
        <nav aria-label="Self-check" className="landing-jumps">
          <button className="link-button" onClick={props.onHome}>
            <Icon name="home" size={13} /> Home
          </button>
        </nav>
        <button className="button primary landing-enter" onClick={props.onSignIn}>
          <Icon name="signin" size={15} /> Sign in
        </button>
      </header>

      <main className="verify-main" role="main">
        <section className="verify-hero">
          <span className="eyebrow">Self-check · runs in this tab · no install</span>
          <h1>
            Don’t trust us. <em>Check.</em>
          </h1>
          <p className="verify-lede">
            {STEPS.length} claims. The real engine. <b>You</b> approve.
          </p>
        </section>

        <div className="verify-grid">
          <aside className="verify-score card" aria-label="Score">
            <svg viewBox="0 0 132 132" className="score-ring" aria-hidden="true">
              <circle cx="66" cy="66" r={R} className="ring-track" />
              <circle
                cx="66"
                cy="66"
                r={R}
                className={`ring-fill${t && t.fail > 0 ? ' bad' : ''}`}
                strokeDasharray={C}
                strokeDashoffset={C * (1 - ratio)}
              />
            </svg>
            <div className="score-text">
              <b>{t ? t.pass : 0}</b>
              <span>/ {STEPS.length}</span>
            </div>
            <p className="score-caption">
              {!snap
                ? 'Not run yet'
                : done
                  ? t!.fail === 0
                    ? `All held · ${t!.ms} ms of engine time`
                    : `${t!.fail} failed`
                  : waiting
                    ? 'Your turn'
                    : 'Running…'}
            </p>
            {!snap || done ? (
              <button className="button primary cta verify-run" onClick={() => void start()} disabled={busy}>
                <Icon name="play" size={15} /> {snap ? 'Run again' : 'Run the check'}
              </button>
            ) : null}
            {done && snap && (
              <div className="verify-after">
                <button
                  className="button"
                  onClick={() =>
                    downloadJson('contextcourt-self-check.json', selfCheckReport(snap, props.version))
                  }
                >
                  <Icon name="audit" size={14} /> Download report
                </button>
                <button className="link-button" onClick={props.onOpenTrail}>
                  See the trail in the ledger →
                </button>
              </div>
            )}
            <p className="verify-note muted">
              Local engine: real engine, fictional cases. Nothing is sent anywhere.
            </p>
          </aside>

          <ol className="verify-steps" aria-label="Claims">
            {STEPS.map((d, i) => {
              const r = snap?.results[d.id] ?? { state: 'idle' as StepState, detail: '', ms: 0 };
              return (
                <li key={d.id} className={`vstep ${r.state}${d.human ? ' human' : ''}`}>
                  <span className="vstep-mark" aria-hidden="true">
                    {r.state === 'running' ? (
                      <span className="vspin" />
                    ) : STATE_ICON[r.state] ? (
                      <Icon name={STATE_ICON[r.state]!} size={16} />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <div className="vstep-body">
                    <div className="vstep-head">
                      <b>{d.title}</b>
                      <span className={`vstep-state ${r.state}`}>{STATE_WORD[r.state]}</span>
                      {r.ms > 0 && <span className="vstep-ms mono">{r.ms} ms</span>}
                    </div>
                    <p className="vstep-claim">{d.claim}</p>
                    {r.detail && r.state !== 'waiting' && <p className="vstep-detail mono">{r.detail}</p>}
                    {d.human && waiting && snap?.pending && (
                      <div className="decision-card" role="group" aria-label="Your decision">
                        <p>
                          An agent drafted a fix for <b>{snap.pending.target}</b>:{' '}
                          <code>{snap.pending.operation}</code>
                        </p>
                        <p className="muted">{snap.pending.expectedChange}</p>
                        <p className="mono decision-digest">
                          digest {snap.pending.payloadDigest.slice(0, 16)}…
                        </p>
                        <div className="row">
                          <button
                            ref={approveRef}
                            className="button primary"
                            onClick={() => void decide('approve')}
                            disabled={busy}
                          >
                            <Icon name="approve" size={15} /> Approve
                          </button>
                          <button className="button" onClick={() => void decide('reject')} disabled={busy}>
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      </main>
    </div>
  );
}
