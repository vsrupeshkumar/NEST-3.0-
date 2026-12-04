/**
 * Home — the landing page of the standalone preview.
 *
 * Told like a product film: big light type on a teal-to-sky field, one 3D
 * object per scene. Nothing on this page is a screenshot: the framed "stage" is the live
 * sandbox. Its counters read the in-memory stores, the quick-run box and
 * every detector card call the real engine, and the metrics are the measured
 * numbers from benchmarks/RESULTS.md.
 */
import { useEffect, useRef, useState } from 'react';
import { runLiveBenchmark, type LiveBenchmark } from '../sandbox/liveBenchmark';
import type { AnalysisView } from '../types';
import { AnalysisResult } from './Overview';
import { Art } from '../art';
import { FieldAnnotations, LiveField, LiveTicker } from '../live/LiveField';
import { heroAnnotations, heroTicker, type LiveStats } from '../live/field';
import {
  listSandboxProposals,
  runSandboxAnalysis,
  sandboxStoreCounts,
  SANDBOX_DEMO_KEYS,
} from '../sandbox/sandboxEngine';

const REPO_URL = 'https://github.com/victrvondoom/ContextCourt--Atlassian-teams';

const DETECTORS: Array<{ key: string; title: string; type: string; quote: string; body: string }> = [
  {
    key: 'PAY-142',
    title: 'The policy says one thing, the ticket another',
    type: 'direct contradiction',
    quote: '“…does not require additional approval.”',
    body: 'A Jira comment contradicts the approval rule in the description. Both sides are cited.',
  },
  {
    key: 'REL-88',
    title: 'Release-ready, while something blocks it',
    type: 'release readiness',
    quote: '“An open critical defect blocks the release.”',
    body: 'The issue is declared ready for release while a blocker is on record.',
  },
  {
    key: 'OPS-12',
    title: 'Two owners for one service',
    type: 'ownership',
    quote: '“…owner of the payments service is @bob.”',
    body: 'Ownership stated as @alice in one place and @bob in another.',
  },
  {
    key: 'FIN-300',
    title: 'One threshold, two numbers',
    type: 'incompatible requirements',
    quote: '“…approval threshold … is $25k.”',
    body: '$10,000 and $25k for the same rule. $10k and $10,000 would be correctly treated as equal.',
  },
  {
    key: 'POL-24',
    title: 'Work follows a superseded policy',
    type: 'decision supersession',
    quote: '“Refunds follow the 2024 refund policy…”',
    body: 'The current policy supersedes 2024; the work still relies on it.',
  },
  {
    key: 'DOC-7',
    title: 'Decided in Confluence, undone in Jira',
    type: 'cross-source',
    quote: '“…refunds over $500 do not require finance approval.”',
    body: 'The decision page linked to the issue says finance approves. A comment says otherwise. One side is cited from Confluence and one from Jira.',
  },
  {
    key: 'EPIC-3',
    title: 'The epic decided; the child drifted',
    type: 'cross-issue',
    quote: '“This high-value transfer does not require approval.”',
    body: 'The parent epic requires controller approval. The child issue’s comment contradicts it.',
  },
  {
    key: 'PAY-150',
    title: 'And when to stay quiet',
    type: 'no conflict',
    quote: '“> $10,000 needs approval · < $1,000 does not”',
    body: 'Disjoint amount ranges are not a contradiction. No false alarm is raised.',
  },
];

/** Quick-run chips: the headline cross-source case first. */
const QUICK_KEYS = ['DOC-7', 'PAY-142', 'REL-88', 'FIN-300']
  .map((k) => SANDBOX_DEMO_KEYS.find((d) => d.key === k))
  .filter((d): d is (typeof SANDBOX_DEMO_KEYS)[number] => Boolean(d));

interface Counts {
  cases: number;
  pending: number;
  executed: number;
  verified: number;
}

function readCounts(): Counts {
  const proposals = listSandboxProposals();
  return {
    cases: sandboxStoreCounts().cases,
    pending: proposals.filter((p) => p.state === 'PENDING_APPROVAL').length,
    executed: proposals.filter((p) => p.state === 'EXECUTED').length,
    verified: proposals.filter((p) => p.verification?.outcome === 'VERIFIED').length,
  };
}

export function Home(props: { onOpenApp: () => void; onWatchFilm: () => void; onOpenReview: () => void }) {
  const [counts, setCounts] = useState<Counts>(readCounts);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AnalysisView | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => setCounts(readCounts()), []);
  const [bench, setBench] = useState<LiveBenchmark | null>(null);
  const [benchError, setBenchError] = useState<string | null>(null);
  const loadBench = () => {
    setBenchError(null);
    runLiveBenchmark()
      .then(setBench)
      .catch((e: unknown) => setBenchError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(loadBench, []);
  const f3 = (x: number | undefined) => (x === undefined ? '…' : x.toFixed(3));

  const run = async (k: string, scroll = false) => {
    const issueKey = k.trim().toUpperCase();
    if (!issueKey) return;
    setKey(issueKey);
    setBusy(true);
    try {
      setResult((await runSandboxAnalysis(issueKey)) as AnalysisView);
    } catch (err) {
      setResult({ status: 'ANALYSIS_FAILED', error: String(err) });
    } finally {
      setBusy(false);
      setCounts(readCounts());
      if (scroll) stageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const rootRef = useReveal();
  // Only measured values feed the live layer; anything not measured yet shows "…".
  const live: LiveStats = {
    fpr: bench?.overall.fpr,
    f1: bench?.overall.f1,
    probeF1: bench?.probe.f1,
    scenarios: bench?.overall.n,
    ...counts,
  };

  return (
    <div className="home" ref={rootRef}>
      <section className="hero">
        <LiveField className="hero-field" seed={7} cell={9} params={{ scale: 0.05 }} interactive />
        <div>
          <span className="hero-chip reveal">
            <i aria-hidden="true" />
            Evidence court for Jira and Confluence
          </span>
          <h1 className="reveal d1">
            Your team <em>decided.</em>
            <br />
            We notice
            <br />
            when it drifts.
          </h1>
          <p className="hero-lede reveal d2">
            ContextCourt weighs what your team decided against what the work now says. It cites both sides,
            proposes one safe fix, acts only after a person approves, then proves the fix landed.
          </p>
          <div className="hero-actions reveal d3">
            <button className="button primary cta" onClick={props.onOpenApp}>
              Open the courtroom
            </button>
            <button className="button ghost" onClick={props.onWatchFilm}>
              <span aria-hidden="true">▶</span> Watch the film
            </button>
            <a className="text-link" href={REPO_URL} target="_blank" rel="noreferrer">
              Code on GitHub
            </a>
          </div>
          <div className="hero-note reveal d3">
            No Atlassian account needed. The real engine runs in this tab.
          </div>
        </div>
        <div className="hero-art reveal d2" aria-hidden="true">
          <Art name="coin" />
          <Art name="scale" />
          <div className="glass-tag dark tag-verdict">
            <div className="tag-head">
              <span>Verdict</span>
              <b>Verified</b>
            </div>
            <div className="tag-value">Contradiction</div>
            <div className="tag-bar">
              <i />
            </div>
            <div className="tag-foot">2 sources cited · high severity</div>
          </div>
          <FieldAnnotations items={heroAnnotations(live)} />
          <div className="glass-tag tag-sources">
            <div className="tag-head">
              <span>Weighed</span>
              <b>2 systems</b>
            </div>
            <div className="tag-foot" style={{ opacity: 1, fontSize: 13 }}>
              Confluence decision page
              <br />
              Jira comment
            </div>
          </div>
        </div>
      </section>

      <LiveTicker className="hero-ticker reveal d3" label="Measured in this tab" items={heroTicker(live)} />

      <section className="scene-band">
        <div>
          <h2 className="reveal">
            Decided in <em>Confluence.</em>
            <br />
            Undone in a <em>comment.</em>
          </h2>
          <p className="reveal d1">
            The refund policy says finance approves anything over $500. Three weeks later a Jira comment says
            it doesn’t. Nobody lied. The context just drifted. ContextCourt reads the issue, its parent epic,
            its linked issues and the Confluence pages they point to, as you, with your permissions.
          </p>
        </div>
        <div className="scene-visual reveal d1">
          <Art name="cards" />
          <div className="glass-tag">
            <div className="tag-head">
              <span>Evidence</span>
              <b>Live</b>
            </div>
            <div className="tag-value">2</div>
            <div className="tag-foot" style={{ opacity: 1 }}>
              sources · page 98765 + comment
            </div>
          </div>
        </div>
      </section>

      <div className="stage reveal" ref={stageRef}>
        <div className="stage-frame">
          <div className="stage-bar">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>contextcourt · sandbox session · in memory, nothing calls live Jira</span>
          </div>
          <div className="stage-body">
            <div className="stat-strip" aria-label="Sandbox session counters">
              <Stat value={counts.cases} label="open cases" />
              <Stat value={counts.pending} label="awaiting review" />
              <Stat value={counts.executed} label="executed" />
              <Stat value={counts.verified} label="verified by read-back" />
              <Stat value={f3(bench?.overall.precision)} label="bench precision (live)" />
            </div>

            <form
              className="quick-run"
              onSubmit={(e) => {
                e.preventDefault();
                void run(key);
              }}
            >
              <input
                className="input"
                placeholder="issue key, e.g. DOC-7"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                aria-label="Jira issue key"
              />
              <button className="button primary grip" type="submit" disabled={busy}>
                {busy ? 'Weighing…' : 'Weigh evidence'}
              </button>
              <span className="muted">or try:</span>
              {QUICK_KEYS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  className="button subtle demo-key mono"
                  onClick={() => void run(d.key)}
                  disabled={busy}
                  title={d.label}
                >
                  {d.key}
                </button>
              ))}
            </form>

            {result && <AnalysisResult result={result} />}

            {counts.cases > 0 && (
              <p className="muted" style={{ marginTop: 12 }}>
                A case was opened.{' '}
                <button className="link-button" style={{ margin: 0 }} onClick={props.onOpenApp}>
                  Draft a fix in the courtroom →
                </button>
                {counts.pending > 0 && (
                  <>
                    {' · '}
                    <button className="link-button" style={{ margin: 0 }} onClick={props.onOpenReview}>
                      {counts.pending} proposal(s) awaiting review →
                    </button>
                  </>
                )}
              </p>
            )}

            <div className="judge-box">
              <span className="eyebrow">How to judge this in 90 seconds</span>
              <ol>
                <li>
                  <b>Weigh DOC-7.</b> A decision in Confluence against a comment in Jira, a verified
                  contradiction with each side cited from its own system.
                </li>
                <li>
                  <b>Weigh PAY-150.</b> Two rules on different amount ranges, so it correctly finds no
                  conflict.
                </li>
                <li>
                  <b>Open the courtroom.</b> Draft a fix on the case, approve it in the Review queue, then
                  watch the read-back verify it and the audit ledger chain it.
                </li>
              </ol>
            </div>
          </div>
        </div>
      </div>

      <section className="scene-band flip">
        <div>
          <h2 className="reveal">
            It weighs.
            <br />
            <em>Both sides.</em>
          </h2>
          <p className="reveal d1">
            A verdict needs evidence on each side and conditions that actually overlap. “Over $10,000” and
            “under $1,000” are not a conflict, so ContextCourt stays quiet. No evidence, no verdict.
          </p>
        </div>
        <div className="scene-visual reveal d1">
          <Art name="balanced" />
        </div>
      </section>

      <section className="section" aria-labelledby="detectors-h">
        <div className="section-head">
          <h2 id="detectors-h" className="reveal">
            Seven kinds of drift. <em>And when to stay quiet.</em>
          </h2>
          <span className="eyebrow">click any card to run it</span>
        </div>
        <div className="detector-grid">
          {DETECTORS.map((det, i) => (
            <button
              key={det.key}
              className={`detector reveal d${(i % 3) + 1}${/^cross/.test(det.type) ? ' cross' : ''}`}
              onClick={() => void run(det.key, true)}
              disabled={busy}
            >
              <span className="detector-head">
                <span className="detector-key">{det.key}</span>
                <span className="eyebrow">{det.type}</span>
              </span>
              <h3>{det.title}</h3>
              <span className="quote">{det.quote}</span>
              <p>{det.body}</p>
              <span className="detector-run">Run it on the real engine →</span>
            </button>
          ))}
        </div>
      </section>

      <section className="scene-band">
        <div>
          <h2 className="reveal">
            Agents draft.
            <br />
            <em>People decide.</em>
          </h2>
          <p className="reveal d1">
            The fix is one target, one operation, bound by digest to exactly what was shown. A second person
            approves it. The person who drafted it never can. Then it executes once, is read back to prove it
            landed, and every step is chained in a tamper-evident ledger.
          </p>
        </div>
        <div className="scene-visual reveal d1">
          <Art name="lock" />
        </div>
      </section>

      <section className="section" aria-labelledby="loop-h">
        <div className="section-head">
          <h2 id="loop-h" className="reveal">
            One loop. <em>One human decision in it.</em>
          </h2>
          <span className="eyebrow">evidence to proof</span>
        </div>
        <ol className="loop reveal">
          <li>
            <b>Evidence</b>
            <span>Jira and Confluence, sanitized, permission-scoped</span>
          </li>
          <li>
            <b>Detect</b>
            <span>pairs of claims that cannot both hold</span>
          </li>
          <li>
            <b>Verify</b>
            <span>steps can only downgrade a verdict</span>
          </li>
          <li>
            <b>Propose</b>
            <span>one target, one operation, digest-bound</span>
          </li>
          <li className="human">
            <b>Approve</b>
            <span>a person, never an agent</span>
          </li>
          <li>
            <b>Execute</b>
            <span>exactly what was approved, once</span>
          </li>
          <li>
            <b>Prove</b>
            <span>read-back check, digest-chained ledger</span>
          </li>
        </ol>
      </section>

      <section className="section" aria-labelledby="metrics-h">
        <div className="section-head">
          <h2 id="metrics-h" className="reveal">
            Measured, <em>not claimed.</em>
          </h2>
          <span className="eyebrow">reproduce with npm run bench</span>
        </div>
        {benchError && (
          <div className="alert error" role="alert">
            Benchmark failed to run in this browser: {benchError}{' '}
            <button className="link-button" onClick={loadBench}>
              Retry
            </button>
          </div>
        )}
        <div className="metric-grid" aria-busy={!bench}>
          <Metric
            live
            value={f3(bench?.overall.fpr)}
            label="false-alarm rate"
            text={
              bench
                ? `${bench.overall.fp} false verified contradiction(s) across ${bench.overall.n} labeled scenarios.`
                : 'Running the benchmark in your browser…'
            }
          />
          <Metric
            value={f3(bench?.overall.f1)}
            label="F1 · benchmark"
            text={
              bench
                ? `Recall ${f3(bench.overall.recall)}. The misses are stale or restricted evidence, refused by design.`
                : 'Running…'
            }
          />
          <Metric
            value={f3(bench?.probe.f1)}
            label="F1 · unseen probe"
            text={
              bench
                ? `${bench.probe.n} realistic pairs labeled before the first run. Precision ${f3(bench.probe.precision)}, ${bench.probe.fp} false alarm(s).`
                : 'Running…'
            }
          />
          <Metric
            value="CI"
            label="regression gate"
            text={`Any false verified contradiction fails the build.${bench ? ` Computed here in ${bench.ms} ms by the same engine.` : ''}`}
          />
        </div>
      </section>

      <section className="closing">
        <Art name="seal" className="reveal" />
        <h2 className="reveal d1">
          The decision was made once.
          <br />
          <em>Keep it true.</em>
        </h2>
        <div className="hero-actions reveal d2">
          <button className="button primary cta" onClick={props.onOpenApp}>
            Open the courtroom
          </button>
          <button className="button ghost" onClick={props.onWatchFilm}>
            <span aria-hidden="true">▶</span> Watch the film
          </button>
        </div>
      </section>

      <footer className="site-footer">
        <span>ContextCourt · evidence-driven decision intelligence for Jira</span>
        <span>MIT · built for Codegeist 2026</span>
      </footer>
    </div>
  );
}

/** Adds `in` to every `.reveal` element as it scrolls into view. */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('.reveal'));
    if (typeof IntersectionObserver === 'undefined') {
      items.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return ref;
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function Metric({
  value,
  label,
  text,
  live,
}: {
  value: string;
  label: string;
  text: string;
  live?: boolean;
}) {
  return (
    <div className={`metric${live ? ' has-field' : ''}`}>
      {live && (
        <LiveField
          variant="dark"
          className="metric-field"
          seed={3}
          cell={8}
          params={{ level: 0.44, scale: 0.13 }}
        />
      )}
      <div className="metric-value">{value}</div>
      <div className="metric-label">{label}</div>
      <p>{text}</p>
    </div>
  );
}
