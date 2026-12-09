/**
 * Case detail: stored case record + its persisted findings with evidence ids.
 * Live mode reads via the `getCase` resolver; sandbox mode reads the
 * in-browser engine's in-memory store. Findings that justify remediation can
 * prepare a proposal directly (agent-independent path into the Review queue).
 */
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '../bridge';
import { StatusPill, SeverityPill } from '../components/Pills';
import { useSandbox } from '../sandbox/SandboxContext';
import { getSandboxCase, getSandboxCaseTimeline, prepareSandboxProposal } from '../sandbox/sandboxEngine';
import { FindingLabeler } from './labs/Labels';

interface CaseRecordView {
  caseId: string;
  tenantId?: string;
  title: string;
  status: string;
  severity: string;
  findingIds: string[];
  findingCount?: number;
  omittedFindings?: number;
  conflicts?: ConflictView[];
  conflictCount?: number;
  createdAt: string;
  updatedAt: string;
  owner: string | null;
}

interface ConflictView {
  groupId: string;
  type: string;
  status: string;
  severity: string;
  question: string;
  sides: Array<{ answer: string; statements: string[]; evidenceCount: number }>;
  findingCount: number;
  representativeFindingId: string;
}

/** Above this many stored findings, the raw list is folded behind the conflicts. */
const FOLD_FINDINGS_ABOVE = 10;

function answerLabel(answer: string): string {
  if (answer === 'true') return 'Yes';
  if (answer === 'false') return 'No';
  return answer;
}

interface TimelineEvent {
  actor: string;
  action: string;
  target: string;
  timestamp: string;
  result: string;
}

interface TimelineProposal {
  id: string;
  state: string;
  operation: string;
}

interface FindingView {
  findingId: string;
  type: string;
  status: string;
  explanation: string;
  supportingEvidenceIds: string[];
  severity: string;
  detectedAt: string;
  affectedWork: Array<{ type: string; key: string }>;
}

export function CaseDetail(props: {
  caseId: string | null;
  onBack: () => void;
  onHandoff?: (issueKey: string) => void;
}) {
  const { sandbox } = useSandbox();
  const [data, setData] = useState<{ case: CaseRecordView; findings: FindingView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyFinding, setBusyFinding] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [timeline, setTimeline] = useState<{
    events: TimelineEvent[];
    proposals: TimelineProposal[];
  } | null>(null);

  const loadTimeline = useCallback(async () => {
    if (!props.caseId) return;
    if (sandbox) {
      const t = getSandboxCaseTimeline(props.caseId);
      setTimeline({ events: t.events, proposals: t.proposals });
      return;
    }
    try {
      const res = (await invoke('getCaseTimeline', { caseId: props.caseId })) as {
        status: string;
        events: TimelineEvent[];
        proposals: TimelineProposal[];
      };
      setTimeline(res.status === 'OK' ? { events: res.events, proposals: res.proposals } : null);
    } catch {
      setTimeline(null);
    }
  }, [props.caseId, sandbox]);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline]);

  const load = useCallback(async () => {
    if (!props.caseId) return;
    if (sandbox) {
      const stored = getSandboxCase(props.caseId);
      if (!stored) {
        setData(null);
        setError('No sandbox case with this id — run an analysis from Overview first.');
        return;
      }
      setError(null);
      setData(stored);
      return;
    }
    try {
      const res = (await invoke('getCase', { caseId: props.caseId })) as {
        status: string;
        case: CaseRecordView | null;
        findings: FindingView[];
      };
      if (res.status !== 'OK' || !res.case) {
        setData(null);
        setError('Case not found (it may belong to another site or was not stored).');
        return;
      }
      setError(null);
      setData({ case: res.case, findings: res.findings ?? [] });
    } catch (e) {
      setError(String(e));
    }
  }, [props.caseId, sandbox]);

  useEffect(() => {
    load();
  }, [load]);

  const copyCitation = async (f: FindingView) => {
    const citation = `ContextCourt finding ${f.findingId} (${f.type}, ${f.status}, severity ${f.severity}) — ${f.explanation} Evidence: ${f.supportingEvidenceIds.join(', ')}. Detected ${f.detectedAt}.`;
    try {
      await navigator.clipboard.writeText(citation);
      setFeedback({ text: 'Citation copied to clipboard.', ok: true });
    } catch {
      setFeedback({ text: 'Could not copy — clipboard unavailable in this context.', ok: false });
    }
  };

  const prepareRemediation = async (finding: FindingView) => {
    if (!data) return;
    setBusyFinding(finding.findingId);
    setFeedback(null);
    try {
      if (sandbox) {
        const res = await prepareSandboxProposal(data.case.caseId, finding.findingId);
        setFeedback(
          res.status === 'OK'
            ? { text: 'Fix drafted. See Review.', ok: true }
            : {
                text: `Could not draft a fix (${res.status}). It may be below the severity gate.`,
                ok: false,
              },
        );
        return;
      }
      const res = (await invoke('prepareProposal', {
        caseId: data.case.caseId,
        findingId: finding.findingId,
        operation: 'add_decision_reference',
      })) as { status: string; proposalId?: string; error?: string };
      if (res.status === 'OK') {
        setFeedback({
          text: `Proposal ${res.proposalId} prepared — it now waits in the Review queue.`,
          ok: true,
        });
      } else {
        setFeedback({ text: `Could not prepare a proposal: ${res.error ?? res.status}`, ok: false });
      }
    } catch (e) {
      setFeedback({ text: `Could not prepare a proposal: ${String(e)}`, ok: false });
    } finally {
      setBusyFinding(null);
    }
  };

  if (!props.caseId) {
    return (
      <div className="view">
        <header className="view-header">
          <h1>Case detail</h1>
        </header>
        <section className="card">
          <p className="muted">Pick a case from Cases.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="view">
      <header className="view-header">
        <button className="button" onClick={props.onBack}>
          ← All cases
        </button>
        <h1>{data ? `${data.case.caseId} — ${data.case.title}` : 'Case detail'}</h1>
        {data && (
          <div className="row">
            <StatusPill state={data.case.status.toLowerCase().replace(/_/g, '-')} />
            <SeverityPill severity={data.case.severity} />
            <span className="muted">Owner: {data.case.owner ?? 'unassigned'}</span>
            {props.onHandoff && (
              <button
                className="button subtle"
                onClick={() => props.onHandoff!(data.case.caseId.replace(/^case-/, '').toUpperCase())}
              >
                Hand off this decision →
              </button>
            )}
          </div>
        )}
      </header>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {feedback && (
        <div className={feedback.ok ? 'alert ok' : 'alert error'} role="status">
          {feedback.text}
        </div>
      )}
      {!data && !error && <p className="muted">Loading case…</p>}
      {data && (data.case.omittedFindings ?? 0) > 0 && (
        <div className="alert" role="note">
          Showing the {data.case.findingIds.length} most important of {data.case.findingCount} findings
          (verified first, then most severe). The other {data.case.omittedFindings} were found but not stored.
        </div>
      )}
      {data && (data.case.conflicts?.length ?? 0) > 0 && (
        <section className="card conflicts" aria-labelledby="conflicts-h">
          <h2 id="conflicts-h">Conflicts</h2>
          <p className="muted">
            {data.case.findingCount ?? data.case.findingIds.length} finding(s) grouped into{' '}
            {data.case.conflictCount ?? data.case.conflicts!.length} conflict(s). Rule on the conflict:
            restating a claim adds findings, not new disagreements.
          </p>
          <ol className="conflict-list">
            {data.case.conflicts!.map((g) => {
              const rep = data.findings.find((f) => f.findingId === g.representativeFindingId);
              return (
                <li key={g.groupId} className="conflict-item">
                  <div className="row">
                    <StatusPill state={g.status.toLowerCase().replace(/_/g, '-')} />
                    <SeverityPill severity={g.severity} />
                    <strong className="conflict-question">{g.question}</strong>
                    <span className="muted">
                      {g.findingCount} finding{g.findingCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="conflict-sides">
                    {g.sides.map((side) => (
                      <div className="conflict-side" key={side.answer}>
                        <span className="conflict-answer">{answerLabel(side.answer)}</span>
                        <q>{side.statements[0] ?? ''}</q>
                        <span className="muted">
                          {' '}
                          stated in {side.evidenceCount} record{side.evidenceCount === 1 ? '' : 's'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {rep && (
                    <div className="row">
                      <button
                        className="button subtle"
                        onClick={() => {
                          setShowAllFindings(true);
                          requestAnimationFrame(() =>
                            document
                              .getElementById(`finding-${rep.findingId}`)
                              ?.scrollIntoView({ block: 'start' }),
                          );
                        }}
                      >
                        Open finding
                      </button>
                      {(rep.status === 'VERIFIED_CONTRADICTION' ||
                        rep.status === 'POTENTIAL_CONTRADICTION') && (
                        <button
                          className="button"
                          disabled={busyFinding === rep.findingId}
                          onClick={() => prepareRemediation(rep)}
                        >
                          {busyFinding === rep.findingId ? 'Drafting…' : 'Draft fix'}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {data &&
        (data.findings.length === 0 ? (
          <section className="card">
            <p className="muted">No findings. Re-run the analysis.</p>
          </section>
        ) : data.findings.length > FOLD_FINDINGS_ABOVE && !showAllFindings ? (
          <section className="card">
            <button className="button subtle" onClick={() => setShowAllFindings(true)}>
              Show all {data.findings.length} stored findings
            </button>
          </section>
        ) : (
          data.findings.map((f) => (
            <section className="card" key={f.findingId} id={`finding-${f.findingId}`}>
              <h2>{f.findingId}</h2>
              <div className="row">
                <StatusPill state={f.status.toLowerCase().replace(/_/g, '-')} />
                <SeverityPill severity={f.severity} />
                <span className="mono muted">{f.type}</span>
              </div>
              <p>{f.explanation}</p>
              <p className="muted">
                Evidence: {f.supportingEvidenceIds.join(', ') || 'none cited'}
                {f.affectedWork.length > 0
                  ? ` · Affected: ${f.affectedWork.map((w) => w.key).join(', ')}`
                  : ''}
              </p>
              <div className="row">
                <button className="button subtle" onClick={() => copyCitation(f)}>
                  Copy citation
                </button>
              </div>
              <FindingLabeler findingId={f.findingId} />
              {(f.status === 'VERIFIED_CONTRADICTION' || f.status === 'POTENTIAL_CONTRADICTION') && (
                <button
                  className="button"
                  disabled={busyFinding === f.findingId}
                  onClick={() => prepareRemediation(f)}
                >
                  {busyFinding === f.findingId ? 'Drafting…' : 'Draft fix'}
                </button>
              )}
            </section>
          ))
        ))}
      <section className="card" aria-labelledby="timeline-h">
        <h2 id="timeline-h">Case lifecycle</h2>
        {!timeline && <p className="muted">Loading timeline…</p>}
        {timeline && timeline.events.length === 0 && <p className="muted">No events yet.</p>}
        {timeline && timeline.events.length > 0 && (
          <ol className="timeline">
            {timeline.events.map((e, i) => (
              <li key={`${e.timestamp}-${i}`} className="timeline-item">
                <span className="mono">{e.action}</span>
                <span className="muted">
                  {' '}
                  by {e.actor} · {new Date(e.timestamp).toLocaleString()} · {e.result}
                </span>
              </li>
            ))}
          </ol>
        )}
        {timeline && timeline.proposals.length > 0 && (
          <p className="muted">
            Proposals for this case: {timeline.proposals.map((pr) => `${pr.id} (${pr.state})`).join(' · ')}
          </p>
        )}
      </section>
    </div>
  );
}
