/**
 * Collective-memory panels shown under an analysis: what the team already
 * learned (recall), what context was sent and why (context pack), what is
 * missing (gaps), and the full decision trace with replay.
 */
import { useState } from 'react';
import { useSandbox } from '../sandbox/SandboxContext';
import { decisionTrace, replayTrace, simulateComment, type ReplayView } from '../memoryApi';
import type { AnalysisMemoryView, RecallView, TraceView } from '../types';

const OUTCOME: Record<RecallView['outcome'], string> = {
  fixed_verified: 'fixed and verified',
  fixed_unverified: 'fixed, not yet verified',
  rejected_by_reviewer: 'rejected by a reviewer',
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function MemoryPanels({ memory, issueKey }: { memory: AnalysisMemoryView; issueKey?: string }) {
  if (!memory.available) {
    return <p className="muted sources-note">Memory unavailable for this run: {memory.error}</p>;
  }
  return (
    <div className="memory-panels">
      {memory.recalls.length > 0 && <Recalls recalls={memory.recalls} />}
      <ContextPackPanel context={memory.context} />
      {memory.gaps.length > 0 && (
        <section className="mem-card" aria-label="Context gaps">
          <div className="mem-head">
            <span className="eyebrow">gaps</span>
            <span className="muted">what the engine needed but could not see</span>
          </div>
          <ul className="gap-list">
            {memory.gaps.map((g, i) => (
              <li key={i}>
                <span className="source-chip gap">{g.kind.replace(/_/g, ' ')}</span>
                <span>{g.detail}</span>
                <span className="muted">→ {g.suggestion}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {issueKey && <TracePanel key={memory.traceId} issueKey={issueKey} why={memory.why} />}
    </div>
  );
}

function Recalls({ recalls }: { recalls: RecallView[] }) {
  return (
    <section className="mem-card recall" aria-label="Recalled from memory">
      <div className="mem-head">
        <span className="eyebrow">seen before</span>
        <span className="muted">the team already resolved this drift</span>
      </div>
      <ul className="recall-list">
        {recalls.map((r) => (
          <li key={`${r.findingId}-${r.precedentId}`}>
            <span className="recall-score">{pct(r.similarity)}</span>
            <span>
              <b className="mono">{r.issueKey}</b> · {OUTCOME[r.outcome]} · decided by <b>{r.decidedBy}</b> ·{' '}
              {new Date(r.learnedAt).toLocaleDateString()}
              {r.remedy && (
                <>
                  <br />
                  <span className="muted">Fix that worked: </span>
                  {r.remedy.operation.replace(/_/g, ' ')}
                </>
              )}
              {r.rationale && (
                <>
                  <br />
                  <span className="muted">Reviewer said: </span>“{r.rationale}”
                </>
              )}
            </span>
            <span className={`scope-chip ${r.scope}`}>{r.scope}</span>
          </li>
        ))}
      </ul>
      <p className="muted mem-foot">Memory annotates. The verdict above was reached on the evidence alone.</p>
    </section>
  );
}

function ContextPackPanel({
  context,
}: {
  context: Extract<AnalysisMemoryView, { available: true }>['context'];
}) {
  const [open, setOpen] = useState(false);
  const share = context.tokensInScope ? context.tokensSent / context.tokensInScope : 1;
  return (
    <section className="mem-card" aria-label="Context sent">
      <div className="mem-head">
        <span className="eyebrow">context sent</span>
        <span className="muted">
          {context.tokensSent.toLocaleString()} of {context.tokensInScope.toLocaleString()} tokens ·{' '}
          <b>{pct(context.reduction)} fewer</b> · used {context.sentCount}, rejected {context.rejectedCount}
        </span>
        <span className={`scope-chip ${context.verdictPreserved ? 'shared' : 'warn'}`}>
          {context.verdictPreserved ? 'same verdict' : 'verdict differs'}
        </span>
      </div>
      <div className="token-bar" role="img" aria-label={`${pct(share)} of the context sent`}>
        <i style={{ width: `${Math.max(2, share * 100)}%` }} />
      </div>
      <button className="link-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide' : 'Show'} what was sent and rejected
      </button>
      {open && (
        <ul className="pack-list">
          {context.items.map((it) => (
            <li key={it.evidenceId} className={it.decision}>
              <span className={`source-chip ${it.decision === 'sent' ? 'confluence' : 'skipped'}`}>
                {it.decision}
              </span>
              <span className="mono">{it.sourceObjectId}</span>
              <span className="rel" title={`relevance ${it.relevance}`}>
                <i style={{ width: `${it.relevance * 100}%` }} />
              </span>
              <span className="muted">
                {it.tokens} tok · {it.reason}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const ACTOR_LABEL: Record<string, string> = {
  engine: 'engine',
  agent: 'agent',
  human: 'person',
  system: 'system',
};

export function TracePanel({ issueKey, why }: { issueKey: string; why?: string }) {
  const { sandbox } = useSandbox();
  const [trace, setTrace] = useState<TraceView | null>(null);
  const [replay, setReplay] = useState<ReplayView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      setTrace(await decisionTrace(sandbox, issueKey));
    } finally {
      setBusy(false);
    }
  };
  const doReplay = async () => {
    setBusy(true);
    try {
      setReplay(await replayTrace(sandbox, issueKey));
      setTrace(await decisionTrace(sandbox, issueKey));
    } finally {
      setBusy(false);
    }
  };
  const doComment = async () => {
    await simulateComment(issueKey);
    setTrace(await decisionTrace(sandbox, issueKey));
  };

  return (
    <section className="mem-card trace" aria-label="Decision trace">
      <div className="mem-head">
        <span className="eyebrow">why</span>
        <span>{trace?.why ?? why}</span>
      </div>
      <div className="row trace-actions">
        <button className="button subtle small" onClick={load} disabled={busy}>
          {trace ? 'Refresh trace' : 'Open decision trace'}
        </button>
        {trace && (
          <button className="button subtle small" onClick={doReplay} disabled={busy}>
            Replay on the stored snapshot
          </button>
        )}
        {trace && sandbox && (
          <button className="button subtle small" onClick={doComment} disabled={busy}>
            Simulate a new Jira comment
          </button>
        )}
      </div>
      {replay && (
        <p className={`replay-note ${replay.reproduced ? 'ok' : 'bad'}`} role="status">
          {replay.reproduced
            ? `Replayed: same verdict (${replay.replayStatus}), snapshot intact.`
            : `Replay did not reproduce: snapshot ${replay.snapshotIntact ? 'intact' : 'modified'}.`}
        </p>
      )}
      {trace?.drift && (
        <p className="replay-note warn" role="status">
          Context changed ({trace.drift.event}) at {new Date(trace.drift.changedAt).toLocaleTimeString()}.
          Re-run the analysis to weigh it.
        </p>
      )}
      {trace && (
        <ol className="trace-steps">
          {trace.trace.steps.map((s) => (
            <li key={s.seq} className={`k-${s.kind}${s.passed === false ? ' failed' : ''}`}>
              <span className={`actor-chip ${s.actorKind}`}>{ACTOR_LABEL[s.actorKind]}</span>
              <span className="trace-kind mono">{s.kind}</span>
              <span>{s.summary}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
