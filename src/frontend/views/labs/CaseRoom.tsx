import { useCallback, useEffect, useState } from 'react';
import { AGENT_ROLES, type Room } from '../../../core/room';
import { ErrorNote, PersonaPicker, errorOf, useLabs } from './useLabs';

const KIND_CLASS: Record<string, string> = {
  say: '',
  finding: 'status-consistent',
  gap: 'status-insufficient-evidence',
  motion: 'status-potential-contradiction',
  ruling: 'status-declared',
};

export function CaseRoom() {
  const { sandbox, persona, setPersona, call } = useLabs();
  const [topic, setTopic] = useState(sandbox ? 'case-pay-142' : '');
  const [topicInput, setTopicInput] = useState(sandbox ? 'case-pay-142' : '');
  const [room, setRoom] = useState<Room | null>(null);
  const [integrity, setIntegrity] = useState<{ valid: boolean; brokenAt: number | null } | null>(null);
  const [text, setText] = useState('@investigator @analyst @steward what is the state of this case?');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(
    async (t: string) => {
      if (!t) return;
      const res = await call<{ room: Room; integrity: { valid: boolean; brokenAt: number | null } }>(
        'getRoom',
        { topic: t },
      );
      if (res.status === 'OK' && res.room) {
        setRoom(res.room);
        setIntegrity(res.integrity ?? null);
        setError(null);
      } else setError(errorOf(res));
    },
    [call],
  );

  useEffect(() => {
    void load(topic);
  }, [topic, load]);

  const run = async (name: string, payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const res = await call<{ room: Room }>(name, payload);
    setBusy(false);
    if (res.status !== 'OK') return setError(errorOf(res));
    await load(topic);
  };

  return (
    <div className="view">
      <header className="view-header">
        <div className="row labs-head">
          <div>
            <h1>Case Room</h1>
            <p className="muted">
              People and three read-only agents work a case together. Every agent claim must cite something
              the room can read, or it is posted as a gap. Agents may file motions; only a person who did not
              sponsor a motion can grant it. The log is digest-chained.
            </p>
          </div>
          <PersonaPicker sandbox={sandbox} persona={persona} onChange={setPersona} />
        </div>
      </header>
      <ErrorNote error={error} />

      <section className="card">
        <div className="row">
          <input
            className="input"
            placeholder="Topic: case-pay-142, PAY-142 or an experiment id"
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            aria-label="Room topic"
          />
          <button className="button" onClick={() => setTopic(topicInput.trim())}>
            Open room
          </button>
          {integrity && (
            <span
              className={`pill ${integrity.valid ? 'status-consistent' : 'status-verified-contradiction'}`}
            >
              log {integrity.valid ? 'verified' : `broken at #${integrity.brokenAt}`}
            </span>
          )}
        </div>
        <p className="muted">
          Agents:{' '}
          {Object.entries(AGENT_ROLES)
            .map(([k, v]) => `@${k} (${v.does})`)
            .join(' · ')}
        </p>
      </section>

      {room && (
        <>
          <section className="card" aria-label="Room log">
            <h2>{room.topic}</h2>
            {room.messages.length === 0 && <p className="muted">No messages yet. Ask the agents below.</p>}
            <ol className="labs-log">
              {room.messages.map((m) => (
                <li key={m.id} className={`labs-msg ${m.author.kind}`}>
                  <div className="row">
                    <strong>
                      {m.author.kind === 'agent' ? AGENT_ROLES[m.author.role!].name : m.author.id}
                    </strong>
                    <span className={`pill ${KIND_CLASS[m.kind] ?? ''}`}>{m.kind}</span>
                    <span className="muted mono">#{m.seq}</span>
                  </div>
                  <p>{m.text}</p>
                  {m.citations.length > 0 && (
                    <div className="row">
                      {m.citations.map((c) => (
                        <span key={c} className="source-chip mono">
                          {c}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.injectionFlags.length > 0 && (
                    <p className="muted">⚠ flagged as possible prompt injection — not routed to any agent.</p>
                  )}
                </li>
              ))}
            </ol>
            <div className="labs-compose">
              <textarea
                className="input labs-textarea"
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label="Message"
                rows={2}
              />
              <button
                className="button primary"
                disabled={busy || !text.trim()}
                onClick={() => run('postRoomMessage', { topic, text })}
              >
                Post
              </button>
            </div>
          </section>

          <section className="card" aria-label="Motions">
            <h2>Motions</h2>
            {room.motions.length === 0 ? (
              <p className="muted">No motions. Agents file them when the evidence supports an action.</p>
            ) : (
              <ul className="finding-list">
                {room.motions.map((mo) => (
                  <li key={mo.id} className="labs-handover">
                    <div className="row">
                      <strong>{mo.kind.replace(/_/g, ' ')}</strong>
                      <span className="pill">{mo.state.toLowerCase()}</span>
                      <span className="muted">
                        sponsor {mo.sponsor}
                        {mo.decidedBy ? ` · ruled by ${mo.decidedBy}` : ''}
                      </span>
                    </div>
                    <p>{mo.summary}</p>
                    <div className="row">
                      {mo.citations.map((c) => (
                        <span key={c} className="source-chip mono">
                          {c}
                        </span>
                      ))}
                    </div>
                    {mo.state === 'OPEN' && (
                      <div className="row labs-actions">
                        <input
                          className="input"
                          placeholder="Reason (optional)"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          aria-label="Ruling reason"
                        />
                        <button
                          className="button primary"
                          disabled={busy}
                          onClick={() =>
                            run('ruleRoomMotion', {
                              topic,
                              motionId: mo.id,
                              grant: true,
                              reason: reason || undefined,
                            })
                          }
                        >
                          Grant
                        </button>
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            run('ruleRoomMotion', {
                              topic,
                              motionId: mo.id,
                              grant: false,
                              reason: reason || undefined,
                            })
                          }
                        >
                          Deny
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">
              Granting a motion records the ruling. The action itself still runs through its own gate
              (remediation Review, experiment decision), never from the room.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
