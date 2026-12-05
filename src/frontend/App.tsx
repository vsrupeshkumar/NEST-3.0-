import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Masthead, type NavItem } from './components/Masthead';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SandboxProvider, useSandbox } from './sandbox/SandboxContext';
import { WorkflowOverlay } from './sandbox/WorkflowOverlay';
import { listSandboxProposals, SANDBOX_DEMO_KEYS } from './sandbox/sandboxEngine';
import { CommandPalette, viewCommands, type Command } from './components/CommandPalette';
import { forgeBridgeAvailable, invoke, view } from './bridge';
import { DotLoader, LiveField, LiveTicker } from './live/LiveField';
import { railStatus, railTicker } from './live/field';
import { useAutoRise, usePointerTilt } from './live/Motion';
import { version } from '../../package.json';
import type { HealthStatus } from './types';

// Views load on first use: the shell paints fast and Forge panels stay light.
const Home = lazy(() => import('./views/Home').then((m) => ({ default: m.Home })));
const Overview = lazy(() => import('./views/Overview').then((m) => ({ default: m.Overview })));
const Cases = lazy(() => import('./views/Cases').then((m) => ({ default: m.Cases })));
const CaseDetail = lazy(() => import('./views/CaseDetail').then((m) => ({ default: m.CaseDetail })));
const ReviewQueue = lazy(() => import('./views/ReviewQueue').then((m) => ({ default: m.ReviewQueue })));
const AuditLedger = lazy(() => import('./views/AuditLedger').then((m) => ({ default: m.AuditLedger })));
const Integrations = lazy(() => import('./views/Integrations').then((m) => ({ default: m.Integrations })));
const Experiments = lazy(() => import('./views/labs/Experiments').then((m) => ({ default: m.Experiments })));
const Continuity = lazy(() => import('./views/labs/Continuity').then((m) => ({ default: m.Continuity })));
const CaseRoom = lazy(() => import('./views/labs/CaseRoom').then((m) => ({ default: m.CaseRoom })));
const Operate = lazy(() => import('./views/Operate').then((m) => ({ default: m.Operate })));
const Proofs = lazy(() => import('./views/labs/Proofs').then((m) => ({ default: m.Proofs })));
const Handoff = lazy(() => import('./views/Handoff').then((m) => ({ default: m.Handoff })));
const WebView = lazy(() => import('./views/Web').then((m) => ({ default: m.WebView })));
const Film = lazy(() => import('./film/Film').then((m) => ({ default: m.Film })));

const APP_NAV: NavItem[] = [
  { id: 'overview', label: 'Courtroom' },
  { id: 'web', label: 'Web' },
  { id: 'handoff', label: 'Handoff' },
  { id: 'operate', label: 'Operate' },
  { id: 'cases', label: 'Cases' },
  { id: 'review', label: 'Review' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'continuity', label: 'Continuity' },
  { id: 'room', label: 'Room' },
  { id: 'proofs', label: 'Proofs' },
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
  const [handoffKey, setHandoffKey] = useState<string | null>(null);
  const [autoRun, setAutoRun] = useState<{ key: string; n: number } | null>(null);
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
        const key = (ctx as { extension?: { issue?: { key?: string } } })?.extension?.issue?.key ?? null;
        setIssueKey(key);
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

  const openHandoff = useCallback((key: string) => {
    setHandoffKey(key);
    setActive('handoff');
    window.scrollTo({ top: 0 });
  }, []);

  const nav = useMemo(() => (standalone ? [HOME, ...APP_NAV] : APP_NAV), [standalone]);

  // ⌘K: every view, plus the actions people reach for most.
  const commands = useMemo<Command[]>(
    () => [
      ...viewCommands(nav, navigate),
      ...(sandbox
        ? SANDBOX_DEMO_KEYS.map((d) => ({
            id: `analyze-${d.key}`,
            label: `Analyze ${d.key}`,
            hint: d.label.replace(/\s*\(.*\)$/, ''),
            icon: 'evidence' as const,
            run: () => {
              setAutoRun((r) => ({ key: d.key, n: (r?.n ?? 0) + 1 }));
              navigate('overview');
            },
          }))
        : []),
      {
        id: 'map-web',
        label: 'Map the people web',
        hint: 'who said what',
        icon: 'web',
        run: () => navigate('web'),
      },
      ...(standalone
        ? [
            {
              id: 'film',
              label: 'Watch the film',
              hint: '90 s',
              icon: 'play' as const,
              run: () => setFilmOpen(true),
            },
          ]
        : []),
    ],
    [nav, navigate, sandbox, standalone],
  );
  const mode: 'live' | 'sandbox' | 'offline' = sandbox
    ? 'sandbox'
    : health && health.integrations.jira !== 'available'
      ? 'offline'
      : 'live';
  const tabActive = active === 'case-detail' ? 'cases' : active;
  const viewLabel =
    active === 'case-detail' ? 'Case' : ([HOME, ...APP_NAV].find((n) => n.id === active)?.label ?? active);
  const status = railStatus(mode);
  const mainRef = useRef<HTMLElement>(null);
  useAutoRise(mainRef, active);
  usePointerTilt();

  return (
    <div className={`app-shell${sandbox ? ' sandbox-active' : ''}`}>
      {sandbox && (
        <div className="top-banner" role="status">
          Sandbox · real engine, in your browser · no live Jira · v{version}
          {standalone && (
            <>
              {' · '}saved locally{' · '}
              <button
                className="link-button banner-reset"
                onClick={() => {
                  if (
                    window.confirm('Reset the sandbox? Cases, proposals, experiments and labels are cleared.')
                  )
                    void import('./sandbox/persist').then((m) => m.resetSandbox());
                }}
              >
                Reset sandbox
              </button>
            </>
          )}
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
      <main className="app-main" role="main" data-view={active} ref={mainRef}>
        {active !== 'home' && (
          // A field behind each view header; each view gets its own landscape.
          <LiveField
            key={active}
            className="view-field"
            seed={seedFor(active)}
            cell={10}
            params={{ level: 0.46 }}
          />
        )}
        <ErrorBoundary label="This view" resetKey={`${active}:${sandbox}`}>
          <Suspense fallback={<DotLoader />}>
            {active === 'home' && (
              <Home
                onOpenApp={() => navigate('overview')}
                onOpenReview={() => navigate('review')}
                onWatchFilm={() => setFilmOpen(true)}
              />
            )}
            {active === 'overview' && (
              <Overview issueKey={issueKey} onHealth={onHealth} onHandoff={openHandoff} autoRun={autoRun} />
            )}
            {active === 'web' && <WebView onOpenOperate={() => navigate('operate')} />}
            {active === 'handoff' && <Handoff issueKey={handoffKey ?? issueKey} />}
            {active === 'cases' && <Cases onOpen={openCase} />}
            {active === 'review' && <ReviewQueue onPendingCount={setPendingProposals} />}
            {active === 'experiments' && <Experiments />}
            {active === 'continuity' && <Continuity />}
            {active === 'room' && <CaseRoom />}
            {active === 'operate' && <Operate />}
            {active === 'proofs' && <Proofs />}
            {active === 'audit' && <AuditLedger />}
            {active === 'integrations' && <Integrations health={health} />}
            {active === 'case-detail' && (
              <CaseDetail caseId={selectedCase} onBack={() => navigate('cases')} onHandoff={openHandoff} />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>
      <footer className="status-rail">
        <div className="status-rail-inner">
          <span className={`rail-status${status.ok ? '' : ' off'}`} role="status">
            <span>{status.text}</span>
          </span>
          <LiveTicker
            tone="glass"
            label="Status ticker"
            items={railTicker({ mode, pending: pendingProposals, view: viewLabel, version: `v${version}` })}
          />
        </div>
      </footer>
      {sandbox && (
        <button className="help-fab" onClick={() => setOverlayStep(0)} aria-label="Open the guided workflow">
          ?
        </button>
      )}
      <WorkflowOverlay onGoto={navigate} />
      <CommandPalette commands={commands} />
      {filmOpen && (
        <Suspense fallback={null}>
          <Film
            onClose={() => setFilmOpen(false)}
            onOpenApp={() => {
              setFilmOpen(false);
              navigate('overview');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/** A stable small seed per view id, so each view has its own field. */
function seedFor(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return Math.abs(h % 997) + 1;
}
