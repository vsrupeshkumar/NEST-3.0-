import { useCallback, useEffect, useState } from 'react';
import { Masthead, type NavItem } from './components/Masthead';
import { Home } from './views/Home';
import { Overview } from './views/Overview';
import { Cases } from './views/Cases';
import { CaseDetail } from './views/CaseDetail';
import { ReviewQueue } from './views/ReviewQueue';
import { AuditLedger } from './views/AuditLedger';
import { Integrations } from './views/Integrations';
import { Memory } from './views/Memory';
import { Film } from './film/Film';
import { SandboxProvider, useSandbox } from './sandbox/SandboxContext';
import { WorkflowOverlay } from './sandbox/WorkflowOverlay';
import { listSandboxProposals } from './sandbox/sandboxEngine';
import { forgeBridgeAvailable, invoke, view } from './bridge';
import { version } from '../../package.json';
import type { HealthStatus } from './types';

const APP_NAV: NavItem[] = [
  { id: 'overview', label: 'Courtroom' },
  { id: 'cases', label: 'Cases' },
  { id: 'review', label: 'Review' },
  { id: 'memory', label: 'Memory' },
  { id: 'audit', label: 'Audit' },
  { id: 'integrations', label: 'Integrations' },
];
const HOME: NavItem = { id: 'home', label: 'Home' };

/**
 * Standalone detection: outside the Forge panel (e.g. `npm run preview` in a
 * plain browser) there is no panel context and no Forge backend — the app
 * then starts in sandbox mode, which runs the REAL engine in-browser over
 * deterministic fixtures and never calls live Jira, and opens on the Home
 * landing page. Inside Jira it opens straight on the courtroom.
 */
export function App() {
  const standalone = !forgeBridgeAvailable();
  return (
    <SandboxProvider initialSandbox={standalone}>
      <Shell standaloneAtBoot={standalone} />
    </SandboxProvider>
  );
}

function Shell({ standaloneAtBoot }: { standaloneAtBoot: boolean }) {
  const [active, setActive] = useState(standaloneAtBoot ? 'home' : 'overview');
  const [standalone, setStandalone] = useState(standaloneAtBoot);
  const [issueKey, setIssueKey] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [selectedCase, setSelectedCase] = useState<string | null>(null);
  const [pendingProposals, setPendingProposals] = useState(0);
  const [filmOpen, setFilmOpen] = useState(false);
  const [gadget, setGadget] = useState(false);
  const { sandbox, setSandbox, setOverlayStep } = useSandbox();

  useEffect(() => {
    // No Forge panel context → standalone browser preview: enable the
    // in-browser engine (sandbox) so every control is live and clickable.
    const goStandalone = () => {
      setIssueKey(null);
      setStandalone(true);
      setSandbox(true);
    };
    if (standaloneAtBoot) return;
    view
      .getContext()
      .then((ctx) => {
        const ext = (ctx as { extension?: { type?: string; issue?: { key?: string } } })?.extension;
        setIssueKey(ext?.issue?.key ?? null);
        // On a Jira dashboard the same bundle renders the compact team-memory gadget.
        if (ext?.type === 'jira:dashboardGadget') setGadget(true);
      })
      .catch(goStandalone);
  }, []);

  // The review badge shows real pending proposals, refreshed when views change.
  useEffect(() => {
    const count = (list: { state: string }[]) => list.filter((p) => p.state === 'PENDING_APPROVAL').length;
    if (sandbox) {
      setPendingProposals(count(listSandboxProposals()));
      return;
    }
    invoke('listProposals')
      .then((res) => setPendingProposals(count((res as { proposals: { state: string }[] }).proposals)))
      .catch(() => setPendingProposals(0));
  }, [sandbox, active]);

  const onHealth = useCallback((h: HealthStatus) => setHealth(h), []);

  const openCase = useCallback((caseId: string) => {
    setSelectedCase(caseId);
    setActive('case-detail');
  }, []);

  const navigate = useCallback((id: string) => {
    setActive(id);
    window.scrollTo({ top: 0 });
  }, []);

  if (gadget) {
    return (
      <div className="app-shell gadget-shell">
        <main className="app-main" role="main" data-view="memory">
          <Memory compact />
        </main>
      </div>
    );
  }

  const nav = standalone ? [HOME, ...APP_NAV] : APP_NAV;
  const mode: 'live' | 'sandbox' | 'offline' = sandbox
    ? 'sandbox'
    : health && health.integrations.jira !== 'available'
      ? 'offline'
      : 'live';
  const tabActive = active === 'case-detail' ? 'cases' : active;

  return (
    <div className={`app-shell${sandbox ? ' sandbox-active' : ''}`}>
      {sandbox && (
        <div className="top-banner" role="status">
          ContextCourt · sandbox · the real engine running in your browser, nothing calls live Jira · v
          {version}
        </div>
      )}
      <Masthead
        items={nav}
        active={tabActive}
        onSelect={navigate}
        badge={{ id: 'review', count: Math.min(pendingProposals, 99) }}
        mode={mode}
        version={`v${version}`}
        sandbox={sandbox}
        onToggleSandbox={standalone ? undefined : () => setSandbox(!sandbox)}
      />
      <main className="app-main" role="main" data-view={active}>
        {active === 'home' && (
          <Home
            onOpenApp={() => navigate('overview')}
            onOpenReview={() => navigate('review')}
            onWatchFilm={() => setFilmOpen(true)}
          />
        )}
        {active === 'overview' && <Overview issueKey={issueKey} onHealth={onHealth} />}
        {active === 'cases' && <Cases onOpen={openCase} />}
        {active === 'review' && <ReviewQueue onPendingCount={setPendingProposals} />}
        {active === 'memory' && <Memory />}
        {active === 'audit' && <AuditLedger />}
        {active === 'integrations' && <Integrations health={health} />}
        {active === 'case-detail' && <CaseDetail caseId={selectedCase} onBack={() => navigate('cases')} />}
      </main>
      {sandbox && (
        <button className="help-fab" onClick={() => setOverlayStep(0)} aria-label="Open the guided workflow">
          ?
        </button>
      )}
      <WorkflowOverlay onGoto={navigate} />
      {filmOpen && (
        <Film
          onClose={() => setFilmOpen(false)}
          onOpenApp={() => {
            setFilmOpen(false);
            navigate('overview');
          }}
        />
      )}
    </div>
  );
}
