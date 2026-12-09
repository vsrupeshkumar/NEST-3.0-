/**
 * Review queue — remediation proposals awaiting a human decision.
 *
 * Live mode: proposals come from the tenant's KVS store via the
 * `listProposals` resolver (documented utility ordering); every action goes
 * through server-side resolvers (approve/reject with rationale, cancel with
 * authority rules, execute with binding checks + independent verification).
 * Sandbox mode: the same core decision/execution modules run in-browser over
 * the sandbox stores — nothing is hardcoded.
 */
import { InlineConfirm } from '../components/InlineConfirm';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '../bridge';
import { StatusPill } from '../components/Pills';
import { Icon } from '../components/Icon';
import { useSandbox } from '../sandbox/SandboxContext';
import { VerdictPill } from './Resolve';
import {
  cancelSandboxProposal,
  decideSandboxProposal,
  executeSandboxProposal,
  listSandboxProposals,
  listSandboxCases,
  getSandboxCase,
  SANDBOX_PERSONAS,
  prepareSandboxProposal,
} from '../sandbox/sandboxEngine';

export interface ProposalView {
  id: string;
  caseId: string;
  target: string;
  operation: string;
  expectedChange: string;
  risk: 'low' | 'medium' | 'high';
  state:
    | 'DRAFT'
    | 'PENDING_APPROVAL'
    | 'APPROVED'
    | 'REJECTED'
    | 'EXECUTED'
    | 'EXECUTION_FAILED'
    | 'EXPIRED'
    | 'CANCELLED';
  actor: string;
  createdAt: string;
  supportingFindingIds: string[];
  payloadDigest: string;
  approverId: string | null;
  expiresAt: string | null;
  viewerIsActor: boolean;
  viewerIsApprover: boolean;
  priorityExplanation?: string;
  decisionRationale?: string | null;
  verification?: {
    outcome: 'VERIFIED' | 'MISMATCH' | 'UNVERIFIED';
    detail: string;
    evidenceRef: string | null;
    verifiedAt: string;
  } | null;
  /** 0.10.0: a ruling and whether the original conflict is proven resolved. */
  ruling?: {
    id: string;
    kind: 'uphold' | 'exception';
    action: 'record_ruling' | 'correct_requirement';
    ruled: string;
    overruled: string[];
    expiresAt: string | null;
    rationale: string;
  } | null;
  evidenceBound?: boolean;
  staleEvidence?: { checkedAt: string; changes: string[] } | null;
  resolution?: { verdict: string; mode: string | null; heardAt: string; digest: string } | null;
}

function remainingLabel(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'expired';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m left`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
}

export function ReviewQueue(props: { onPendingCount?: (n: number) => void }) {
  const { sandbox } = useSandbox();
  const [proposals, setProposals] = useState<ProposalView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const [filter, setFilter] = useState('');
  const [stateFilter, setStateFilter] = useState<'ALL' | ProposalView['state']>('ALL');

  const filtered = useMemo(() => {
    if (!proposals) return null;
    const q = filter.trim().toLowerCase();
    return proposals.filter((p) => {
      if (stateFilter !== 'ALL' && p.state !== stateFilter) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.caseId.toLowerCase().includes(q) ||
        p.target.toLowerCase().includes(q) ||
        p.operation.toLowerCase().includes(q) ||
        p.expectedChange.toLowerCase().includes(q)
      );
    });
  }, [proposals, filter, stateFilter]);

  // Live countdown refresh for approved proposals.
  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  /** Cases with a verified finding that no live proposal covers yet. */
  const [drafts, setDrafts] = useState<Array<{ caseId: string; title: string; findingId: string }>>([]);

  const loadDrafts = useCallback(
    async (existing: ProposalView[]) => {
      const covered = new Set(
        existing.filter((p) => !['REJECTED', 'CANCELLED'].includes(p.state)).map((p) => p.caseId),
      );
      const out: Array<{ caseId: string; title: string; findingId: string }> = [];
      try {
        const cases = sandbox
          ? listSandboxCases()
          : (((await invoke('listCases')) as { cases?: Array<{ caseId: string; title: string }> }).cases ??
            []);
        for (const c of cases.filter((x) => !covered.has(x.caseId)).slice(0, 10)) {
          const detail = sandbox
            ? getSandboxCase(c.caseId)
            : ((await invoke('getCase', { caseId: c.caseId })) as {
                findings?: Array<{ findingId: string; status: string }>;
              });
          const f = detail?.findings?.find((x) => x.status === 'VERIFIED_CONTRADICTION');
          if (f) out.push({ caseId: c.caseId, title: c.title, findingId: f.findingId });
        }
        setDrafts(out);
      } catch (e) {
        setError(`Could not load cases awaiting a proposal: ${String(e)}`);
      }
    },
    [sandbox],
  );

  const refresh = useCallback(async () => {
    try {
      if (sandbox) {
        const list = listSandboxProposals();
        void loadDrafts(list);
        setProposals(list);
        props.onPendingCount?.(list.filter((p) => p.state === 'PENDING_APPROVAL').length);
        return;
      }
      const res = (await invoke('listProposals')) as { proposals: ProposalView[] };
      setProposals(res.proposals);
      void loadDrafts(res.proposals);
      props.onPendingCount?.(res.proposals.filter((p) => p.state === 'PENDING_APPROVAL').length);
    } catch (e) {
      setError(String(e));
    }
  }, [sandbox, loadDrafts]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const act = async (
    proposalId: string,
    action: 'approve' | 'reject' | 'execute' | 'cancel' | 'prepare',
    opts: { caseId?: string; findingId?: string; rationale?: string | null } = {},
  ) => {
    setBusyId(proposalId || `${opts.caseId}:${opts.findingId}`);
    setFeedback(null);
    try {
      let res: {
        status?: string;
        error?: string;
        outcome?: { state: string; detail: string };
      };
      if (sandbox) {
        if (action === 'prepare') {
          res = await prepareSandboxProposal(opts.caseId!, opts.findingId!);
        } else if (action === 'execute') {
          res = await executeSandboxProposal(proposalId);
        } else if (action === 'cancel') {
          res = await cancelSandboxProposal(proposalId, opts.rationale);
        } else {
          res = await decideSandboxProposal(proposalId, action, opts.rationale);
        }
      } else if (action === 'prepare') {
        res = (await invoke('prepareProposal', { caseId: opts.caseId, findingId: opts.findingId })) as never;
      } else if (action === 'execute') {
        res = (await invoke('executeProposal', { proposalId })) as never;
      } else if (action === 'cancel') {
        res = (await invoke('cancelProposal', { proposalId, rationale: opts.rationale })) as never;
      } else if (action === 'reject') {
        res = (await invoke('decideProposal', {
          proposalId,
          decision: 'reject',
          rationale: opts.rationale ?? '',
        })) as never;
      } else {
        res = (await invoke('decideProposal', { proposalId, decision: 'approve' })) as never;
      }
      if (res.status === 'OK') {
        setFeedback(
          action === 'execute'
            ? `Executed: ${res.outcome?.detail ?? 'done'}`
            : action === 'cancel'
              ? 'Proposal cancelled.'
              : action === 'prepare'
                ? 'Proposal drafted — a second person must approve it.'
                : `Proposal ${action === 'approve' ? 'approved' : 'rejected'}.`,
        );
      } else if (res.status === 'DECISION_REJECTED' || res.status === 'DECISION_FAILED') {
        setFeedback(`Decision rejected: ${res.error ?? 'not permitted'}`);
      } else {
        setFeedback(`Action failed: ${res.status}${res.error ? ` — ${res.error}` : ''}`);
      }
      await refresh();
    } catch (e) {
      setFeedback(`Action failed: ${String(e)}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="review" size={22} />
        </span>
        <h1>
          Review <em>queue.</em>
        </h1>
        <p className="muted">Fixes wait here for a person. Authors can't approve their own.</p>
      </header>

      {sandbox && (
        <p className="persona-note" role="note">
          <span className="eyebrow">sandbox</span> Drafted by <code>{SANDBOX_PERSONAS.drafter}</code> · you
          review as <code>{SANDBOX_PERSONAS.viewer}</code>
        </p>
      )}

      {feedback && (
        <div
          className={
            feedback.startsWith('Executed') ||
            feedback.includes('approved') ||
            feedback.includes('cancelled') ||
            feedback.startsWith('Proposal drafted')
              ? 'alert ok'
              : 'alert error'
          }
          role="status"
        >
          {feedback}
        </div>
      )}
      {error && (
        <div className="alert error" role="alert">
          Could not load proposals: {error}
        </div>
      )}
      {!proposals && !error && <p className="muted">Loading…</p>}
      {proposals && proposals.length > 0 && (
        <div className="row">
          <input
            className="input"
            placeholder="Filter…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter proposals"
          />
          <select
            className="input"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as 'ALL' | ProposalView['state'])}
            aria-label="Filter by state"
          >
            {[
              'ALL',
              'PENDING_APPROVAL',
              'APPROVED',
              'EXECUTED',
              'REJECTED',
              'CANCELLED',
              'EXECUTION_FAILED',
            ].map((s) => (
              <option key={s} value={s}>
                {s === 'ALL' ? 'All states' : s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <span className="muted">
            {(filtered ?? []).length} / {proposals.length}
          </span>
        </div>
      )}
      {drafts.length > 0 && (
        <section className="card" aria-label="Cases awaiting a proposal">
          <h2>Needs a fix</h2>
          <ul className="finding-list">
            {drafts.map((d) => (
              <li key={d.caseId} className="row">
                <span className="mono">{d.caseId}</span>
                <span>{d.title}</span>
                <button
                  className="button primary"
                  disabled={busyId === `${d.caseId}:${d.findingId}`}
                  onClick={() => act('', 'prepare', { caseId: d.caseId, findingId: d.findingId })}
                >
                  <Icon name="propose" size={16} /> Draft fix
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {proposals && proposals.length === 0 && (
        <section className="card">
          <p className="muted">No fixes drafted yet.</p>
        </section>
      )}
      {proposals &&
        proposals.map((p) => <ProposalCard key={p.id} proposal={p} busy={busyId === p.id} onAct={act} />)}
    </div>
  );
}

function ProposalCard(props: {
  proposal: ProposalView;
  busy: boolean;
  onAct: (
    proposalId: string,
    action: 'approve' | 'reject' | 'execute' | 'cancel' | 'prepare',
    opts?: { caseId?: string; findingId?: string; rationale?: string | null },
  ) => void;
}) {
  const { proposal: p } = props;
  const pending = p.state === 'PENDING_APPROVAL';
  const approved = p.state === 'APPROVED';
  const expired = approved && p.expiresAt !== null && new Date(p.expiresAt) <= new Date();
  return (
    <section className="card" aria-labelledby={`prop-${p.id}`}>
      <div className="row">
        <h2 id={`prop-${p.id}`} className="mono">
          {p.id}
        </h2>
        <StatusPill state={p.state.toLowerCase().replace(/_/g, '-')} />
        <span
          className={`pill severity-${p.risk === 'high' ? 'high' : p.risk === 'medium' ? 'medium' : 'low'}`}
        >
          risk: {p.risk}
        </span>
      </div>
      <p>{p.expectedChange}</p>
      <p className="muted">
        Case <span className="mono">{p.caseId}</span> · target <span className="mono">{p.target}</span> ·
        operation <span className="mono">{p.operation}</span> · findings{' '}
        <span className="mono">{p.supportingFindingIds.join(', ') || 'none'}</span>
      </p>
      <p className="muted">
        Prepared by <span className="mono">{p.actor}</span> at {new Date(p.createdAt).toLocaleString()}
        {p.approverId ? ` · approved by ${p.approverId}` : ''}
        {p.expiresAt && approved ? ` · ${remainingLabel(p.expiresAt)}` : ''}
      </p>
      {p.priorityExplanation && pending && (
        <p className="muted">
          Priority: <span className="mono">{p.priorityExplanation}</span>
        </p>
      )}
      {p.decisionRationale && <p className="muted">Rationale: “{p.decisionRationale}”</p>}
      {p.ruling && (
        <p>
          Ruling: {p.ruling.kind === 'exception' ? 'exception to' : 'uphold'} “{p.ruling.ruled}”
          {p.ruling.expiresAt ? ` until ${p.ruling.expiresAt}` : ''}
          {p.ruling.overruled.length > 0 && (
            <> over {p.ruling.overruled.map((o) => `“${o}”`).join(', ')}</>
          )}.{' '}
          <span className="muted">
            {p.ruling.action === 'correct_requirement'
              ? 'Corrects the issue description, then posts the ruling.'
              : 'Posts the ruling on the issue.'}
            {p.evidenceBound && ' Approval is bound to the evidence as it reads now.'}
          </span>
        </p>
      )}
      {p.staleEvidence && (
        <p className="alert" role="note">
          Refused: the evidence changed after approval ({p.staleEvidence.changes.join('; ')}). Nothing was
          written.
        </p>
      )}
      {p.resolution && (
        <div className="row">
          <VerdictPill verdict={p.resolution.verdict} />
          <span className="muted">
            Re-heard {p.resolution.heardAt.slice(0, 16).replace('T', ' ')} · the original conflict, not just
            the write. See Resolve for the certificate.
          </span>
        </div>
      )}
      {p.verification && (
        <div className="row">
          <StatusPill state={`verification-${p.verification.outcome.toLowerCase()}`} />
          <span className="muted">
            {p.verification.detail}
            {p.verification.evidenceRef ? ` · evidence: ${p.verification.evidenceRef}` : ''}
          </span>
        </div>
      )}
      {(pending || approved) && (
        <div className="row">
          {pending && (
            <>
              <button
                className="button primary"
                disabled={props.busy || p.viewerIsActor}
                onClick={() => props.onAct(p.id, 'approve')}
                title={
                  p.viewerIsActor ? 'You prepared this proposal — a second human must approve it' : undefined
                }
              >
                Approve
              </button>
              <InlineConfirm
                label="Reject"
                prompt="Why are you rejecting it? Stored with the decision and visible to the team."
                confirmLabel="Reject"
                note="required"
                disabled={props.busy}
                onConfirm={(rationale) => props.onAct(p.id, 'reject', { rationale })}
              />
              {p.viewerIsActor && (
                <InlineConfirm
                  label="Withdraw"
                  prompt="Withdraw this proposal?"
                  confirmLabel="Withdraw"
                  note="optional"
                  disabled={props.busy}
                  onConfirm={(rationale) => props.onAct(p.id, 'cancel', { rationale: rationale || null })}
                />
              )}
            </>
          )}
          {approved && (
            <>
              <InlineConfirm
                label="Execute"
                primary
                prompt="Apply this approved change in Jira? The result is then checked independently."
                confirmLabel="Execute"
                disabled={props.busy || expired || !p.viewerIsApprover}
                title={
                  expired
                    ? 'The approval has expired'
                    : !p.viewerIsApprover
                      ? 'Only the approver can execute'
                      : undefined
                }
                onConfirm={() => props.onAct(p.id, 'execute')}
              />
              {p.viewerIsApprover && (
                <InlineConfirm
                  label="Revoke approval"
                  prompt="Why are you revoking it? Stored with the cancellation."
                  confirmLabel="Revoke"
                  note="required"
                  disabled={props.busy}
                  onConfirm={(rationale) => props.onAct(p.id, 'cancel', { rationale })}
                />
              )}
            </>
          )}
        </div>
      )}
      {pending && p.viewerIsActor && <p className="muted">You drafted this. A second person must approve.</p>}
    </section>
  );
}
