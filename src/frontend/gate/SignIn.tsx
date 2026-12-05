/**
 * Sign-in for the standalone sandbox: take a seat. Each seat card reads what
 * is waiting for that seat from the live sandbox stores. A seat is a sandbox
 * identity, not an account: no password, nothing leaves the browser, and the
 * engine (not this page) decides what each seat may do.
 */
import { useEffect, useRef, useState } from 'react';
import { BrandMark } from '../components/Masthead';
import { Icon, type IconName } from '../components/Icon';
import { CountUp } from '../live/Motion';
import { LiveField } from '../live/LiveField';
import { ADMIN_PERSONA, LABS_PERSONAS, personaOf, type PersonaId } from '../sandbox/personas';
import { listSandboxProposals, sandboxStoreCounts } from '../sandbox/sandboxEngine';
import { entryView } from './route';
import { seatStore, useSeat } from './seat';

interface Docket {
  cases: number;
  pending: number;
  audit: number;
}

function readDocket(): Docket {
  const c = sandboxStoreCounts();
  return {
    cases: c.cases,
    pending: listSandboxProposals().filter((p) => p.state === 'PENDING_APPROVAL').length,
    audit: c.auditEvents,
  };
}

const SEAT_ICON: Record<PersonaId, IconName> = {
  'sandbox-analyst': 'propose',
  'sandbox-reviewer': 'approve',
  'sandbox-lead': 'gate',
};

/** The duties in the persona's own label: "Analyst (designs, sponsors)" → "designs, sponsors". */
const duties = (label: string) => label.match(/\(([^)]*)\)/)?.[1] ?? '';

function waiting(id: PersonaId, d: Docket): { n: number; what: string } {
  if (id === 'sandbox-reviewer') return { n: d.pending, what: 'to review' };
  if (id === 'sandbox-lead') return { n: d.audit, what: d.audit === 1 ? 'audit entry' : 'audit entries' };
  return { n: d.cases, what: d.cases === 1 ? 'case open' : 'cases open' };
}

export function SignIn(props: { next: string | null; onEnter: (view: string) => void; onBack: () => void }) {
  const seat = useSeat();
  const [docket, setDocket] = useState<Docket>(readDocket);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
    setDocket(readDocket());
  }, []);

  const take = (id: PersonaId) => {
    seatStore.set(id);
    props.onEnter(entryView(id, props.next, docket));
  };

  return (
    <div className="gate">
      <LiveField className="gate-field" seed={41} cell={10} params={{ level: 0.42 }} />
      <div className="gate-card">
        <div className="gate-intro">
          <button className="gate-back link-button" onClick={props.onBack}>
            <Icon name="home" size={15} /> Home
          </button>
          <BrandMark className="gate-mark" />
          <h1 ref={headingRef} tabIndex={-1}>
            Take a <em>seat.</em>
          </h1>
          <p className="gate-lede">Pick who you are. The engine holds you to it.</p>
          {props.next && (
            <p className="gate-next">
              <Icon name="lock" size={14} /> Sign in to open <b>{props.next}</b>
            </p>
          )}
          <ul className="gate-facts" aria-label="About sandbox seats">
            <li>
              <Icon name="lock" size={14} /> No password
            </li>
            <li>
              <Icon name="executed" size={14} /> Stays in this tab
            </li>
            <li>
              <Icon name="integrations" size={14} /> In Jira, Atlassian signs you in
            </li>
          </ul>
        </div>

        <div className="seat-list" role="list" aria-label="Seats">
          {LABS_PERSONAS.map((p, i) => {
            const w = waiting(p.id, docket);
            const current = seat === p.id;
            return (
              <div role="listitem" key={p.id}>
                <button
                  className={`seat-card${current ? ' current' : ''}`}
                  style={{ animationDelay: `${i * 90}ms` }}
                  onClick={() => take(p.id)}
                  aria-label={`Sit as ${p.short}${current ? ' (current seat)' : ''}`}
                >
                  <span className={`seat-icon tone-${i}`} aria-hidden="true">
                    <Icon name={SEAT_ICON[p.id]} size={22} />
                  </span>
                  <span className="seat-body">
                    <span className="seat-name">
                      {p.short}
                      {p.id === ADMIN_PERSONA && <span className="seat-badge">admin</span>}
                      {current && <span className="seat-badge here">you</span>}
                    </span>
                    <span className="seat-duties">{duties(p.label)}</span>
                  </span>
                  <span className="seat-docket">
                    <b>
                      <CountUp value={w.n} />
                    </b>
                    <span>{w.what}</span>
                  </span>
                  <Icon name="arrow" size={16} className="seat-go" />
                </button>
              </div>
            );
          })}
          <p className="seat-rule">
            <Icon name="proofs" size={14} /> No seat approves its own work. The engine refuses.
          </p>
          {seat && (
            <p className="seat-rule muted">Signed in as {personaOf(seat).short}. Pick a seat to switch.</p>
          )}
        </div>
      </div>
    </div>
  );
}
