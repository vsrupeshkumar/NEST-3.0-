/**
 * Handoff (Context Relay): give the next person, or the next AI assistant, a
 * decision without the whole thread.
 *
 *  Hand off: pick an analyzed issue → review exactly what will be shared
 *            (exclude evidence, pick the audience, add a note) → seal →
 *            download / copy / encrypt / listen.
 *  Open:     load a passport file → decrypt if needed → check its seal →
 *            read it section by section.
 *
 * Nothing leaves the browser unless the person downloads or copies it. A
 * passport is a copy, not an access grant, and cannot be revoked once sent.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  decryptPassport,
  encryptPassport,
  MIN_PASSPHRASE_CHARS,
  narrationScript,
  nextActionFor,
  parsePassportFile,
  PassportError,
  passportToAiPrompt,
  passportToJson,
  passportToMarkdown,
  passportTokens,
  resolutionText,
  verifyPassport,
  type EncryptedPassport,
  type Passport,
  type PassportAudience,
  type PassportCheck,
  type PassportDraft,
} from '../../core/passport';
import { downloadFile } from '../download';
import { draftPassportApi, handoffCandidates, sealPassportApi, signingKeyApi } from '../passportApi';
import { formatFingerprint } from '../../core/passportSignature';
import { isPinned, pinKey } from '../pinnedKeys';
import { useSandbox } from '../sandbox/SandboxContext';
import { runSandboxAnalysis, SANDBOX_DEMO_KEYS } from '../sandbox/sandboxEngine';
import { StatusPill } from '../components/Pills';
import { Icon } from '../components/Icon';
import { ContrastLens } from '../components/ContrastLens';

const AUDIENCES: Array<{ id: PassportAudience; label: string; hint: string }> = [
  { id: 'teammate', label: 'A teammate', hint: 'Links and ids kept.' },
  { id: 'external', label: 'Someone outside the team', hint: 'No links. Names hidden.' },
  { id: 'ai', label: 'An AI assistant', hint: 'Quotes fenced as data.' },
];

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'something went wrong');

export function Handoff({ issueKey: initialKey }: { issueKey: string | null }) {
  const [mode, setMode] = useState<'send' | 'open'>('send');
  return (
    <div className="view handoff-view">
      <header className="view-header">
        <span className="view-icon">
          <Icon name="handoff" size={22} />
        </span>
        <div className="eyebrow">Handoff</div>
        <h1>
          Pass the decision, <em>not the thread.</em>
        </h1>
        <p className="muted">What, why, proof, next step. You review it, then seal it.</p>
        <div className="segmented" role="tablist" aria-label="Handoff mode">
          <button
            role="tab"
            aria-selected={mode === 'send'}
            className={`chip-button${mode === 'send' ? ' active' : ''}`}
            onClick={() => setMode('send')}
          >
            Hand off a decision
          </button>
          <button
            role="tab"
            aria-selected={mode === 'open'}
            className={`chip-button${mode === 'open' ? ' active' : ''}`}
            onClick={() => setMode('open')}
          >
            Open a passport I received
          </button>
        </div>
      </header>
      {mode === 'send' ? <Sender initialKey={initialKey} /> : <Receiver />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sender
// ---------------------------------------------------------------------------

function Sender({ initialKey }: { initialKey: string | null }) {
  const { sandbox } = useSandbox();
  const [candidates, setCandidates] = useState<string[] | null>(null);
  const [issueKey, setIssueKey] = useState(initialKey?.toUpperCase() ?? '');
  const [draft, setDraft] = useState<PassportDraft | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [audience, setAudience] = useState<PassportAudience>('teammate');
  const [note, setNote] = useState('');
  const [reviewBy, setReviewBy] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [passport, setPassport] = useState<Passport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const sealedRef = useRef<HTMLHeadingElement>(null);

  // Each step replaces the one before it: move the reader (and focus) to it,
  // or a phone is left scrolled past the end of a shorter page.
  useEffect(() => {
    if (draft && !passport) reviewRef.current?.focus();
  }, [draft]);
  useEffect(() => {
    if (passport) sealedRef.current?.focus();
  }, [passport]);

  const refreshCandidates = () =>
    handoffCandidates(sandbox, initialKey)
      .then(setCandidates)
      .catch(() => setCandidates([]));
  useEffect(() => {
    void refreshCandidates();
  }, [sandbox]);

  useEffect(() => {
    if (initialKey) void load(initialKey);
  }, [initialKey]);

  const load = async (key: string) => {
    const k = key.trim().toUpperCase();
    if (!k) return;
    setIssueKey(k);
    setBusy('draft');
    setError(null);
    setDraft(null);
    setPassport(null);
    setExcluded(new Set());
    setConfirmed(false);
    try {
      const r = await draftPassportApi(sandbox, k);
      if (r.status === 'OK' && r.draft) setDraft(r.draft);
      else setError(r.error ?? 'could not build the draft');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const analyzeDemo = async (key: string) => {
    setBusy('analyze');
    try {
      await runSandboxAnalysis(key);
      await refreshCandidates();
      await load(key);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const seal = async () => {
    setBusy('seal');
    setError(null);
    try {
      const r = await sealPassportApi(sandbox, {
        issueKey,
        audience,
        excludeEvidenceIds: [...excluded],
        note: note.trim() || null,
        reviewBy: reviewBy || null,
        confirmed,
      });
      if (r.status === 'OK' && r.passport) setPassport(r.passport);
      else setError(r.error ?? 'could not seal the passport');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const preview = useMemo(
    () =>
      draft
        ? nextActionFor(
            {
              ...draft.body,
              decision: {
                ...draft.body.decision,
                statements: draft.body.decision.statements.filter((s) => !excluded.has(s.evidenceId)),
              },
              reason: {
                ...draft.body.reason,
                statements: draft.body.reason.statements.filter((s) => !excluded.has(s.evidenceId)),
              },
            },
            audience,
          )
        : null,
    [draft, excluded, audience],
  );

  return (
    <>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      <section className="card" aria-labelledby="pick-h">
        <h2 id="pick-h">1 · Which decision?</h2>
        {candidates === null && <p className="muted">Looking…</p>}
        {candidates && candidates.length === 0 && (
          <div className="empty-state">
            <p>No issue has been analyzed here yet.</p>
            {sandbox ? (
              <div className="row">
                {SANDBOX_DEMO_KEYS.filter((d) => ['DOC-7', 'PAY-142', 'PAY-150'].includes(d.key)).map((d) => (
                  <button
                    key={d.key}
                    className="button"
                    disabled={!!busy}
                    onClick={() => void analyzeDemo(d.key)}
                  >
                    Analyze {d.key}
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted">Analyze one in the Courtroom first.</p>
            )}
          </div>
        )}
        {candidates && candidates.length > 0 && (
          <div className="row wrap">
            {candidates.map((k) => (
              <button
                key={k}
                className={`chip-button${k === issueKey ? ' active' : ''}`}
                aria-pressed={k === issueKey}
                disabled={!!busy}
                onClick={() => void load(k)}
              >
                {k}
              </button>
            ))}
          </div>
        )}
        {!sandbox && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void load(issueKey);
            }}
          >
            <input
              className="input"
              aria-label="Issue key"
              placeholder="Issue key, e.g. PAY-142"
              value={issueKey}
              onChange={(e) => setIssueKey(e.target.value)}
            />
            <button className="button" disabled={!!busy || !issueKey.trim()}>
              Build draft
            </button>
          </form>
        )}
        {busy === 'draft' && <p className="muted">Building draft…</p>}
      </section>

      {draft && !passport && (
        <>
          <section className="card" aria-labelledby="review-h">
            <h2 id="review-h" ref={reviewRef} tabIndex={-1}>
              2 · Review what will be shared
            </h2>
            <p className="muted">
              {draft.reviewable.length} to share. Untick what stays.
              {draft.body.withheld.length > 0 && ` ${draft.body.withheld.length} withheld (ids only).`}
            </p>
            <ul className="passport-review-list">
              {draft.reviewable.map((r) => (
                <li key={r.id}>
                  <label className="review-item">
                    <input
                      type="checkbox"
                      checked={!excluded.has(r.id)}
                      onChange={(e) => {
                        const next = new Set(excluded);
                        if (e.target.checked) next.delete(r.id);
                        else next.add(r.id);
                        setExcluded(next);
                      }}
                    />
                    <span>
                      <span className="mono">{r.id}</span>{' '}
                      <span className={`role-tag role-${r.role}`}>{r.role}</span>{' '}
                      <span className="muted">{r.source}</span>
                      {r.piiRedactions > 0 && (
                        <span className="pill subtle-pill"> {r.piiRedactions} redacted</span>
                      )}
                      {r.injectionFlagged && (
                        <span className="pill warn-pill"> instruction-like · data only</span>
                      )}
                      <q className="quote">{r.quote}</q>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {draft.body.withheld.length > 0 && (
              <details>
                <summary>Already withheld ({draft.body.withheld.length})</summary>
                <ul>
                  {draft.body.withheld.map((w) => (
                    <li key={w.id}>
                      <span className="mono">{w.id}</span> <span className="muted">{w.reason}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            <fieldset className="audience">
              <legend>Who is it for?</legend>
              {AUDIENCES.map((a) => (
                <label key={a.id} className="audience-option">
                  <input
                    type="radio"
                    name="audience"
                    value={a.id}
                    checked={audience === a.id}
                    onChange={() => setAudience(a.id)}
                  />
                  <span>
                    <strong>{a.label}</strong> <span className="muted">{a.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <NoteField value={note} onChange={setNote} />

            <label className="field">
              <span>Review by (optional, not enforced)</span>
              <input
                className="input"
                type="date"
                value={reviewBy}
                onChange={(e) => setReviewBy(e.target.value)}
              />
            </label>

            {preview && (
              <p className="next-preview">
                <strong>They'll see:</strong> {preview.who}: {preview.action}
              </p>
            )}

            <label className="confirm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>I read what will be shared and it may go to this audience.</span>
            </label>
            <div className="row">
              <button className="button primary" disabled={!confirmed || !!busy} onClick={() => void seal()}>
                {busy === 'seal' ? 'Sealing…' : 'Seal passport'}
              </button>
              {!confirmed && <span className="muted">Tick the box to seal.</span>}
            </div>
          </section>
          <section className="card" aria-labelledby="draft-h">
            <h2 id="draft-h">Draft</h2>
            <PassportSections p={{ ...draft.body, nextAction: preview ?? draft.body.currentState }} draft />
          </section>
        </>
      )}

      {passport && (
        <>
          <section className="card" aria-labelledby="sealed-h">
            <h2 id="sealed-h" ref={sealedRef} tabIndex={-1}>
              3 · Sealed. Send it.
            </h2>
            <SealBadge passport={passport} own />
            <SigningKeyNote />
            <ExportBar passport={passport} />
            <div className="row">
              <button className="button subtle" onClick={() => setPassport(null)}>
                ← Back to review
              </button>
            </div>
          </section>
          <section className="card">
            <PassportSections p={passport} />
          </section>
        </>
      )}
    </>
  );
}

/** Optional note. Dictation only where the browser offers speech recognition. */
function NoteField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  type Rec = {
    lang: string;
    interimResults: boolean;
    start(): void;
    stop(): void;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    onend: (() => void) | null;
  };
  const Ctor =
    typeof window !== 'undefined'
      ? ((window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec })
          .SpeechRecognition ??
        (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition)
      : undefined;
  const [listening, setListening] = useState<Rec | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const dictate = () => {
    if (!Ctor) return;
    if (listening) {
      listening.stop();
      return;
    }
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = Array.from(e.results)
        .map((r) => r[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (said) onChange(`${value ? `${value} ` : ''}${said}`.slice(0, 1000));
    };
    rec.onerror = (e) => setVoiceError(`Dictation stopped: ${e.error}`);
    rec.onend = () => setListening(null);
    setVoiceError(null);
    try {
      rec.start();
      setListening(rec);
    } catch (err) {
      setVoiceError(errorText(err));
    }
  };

  return (
    <label className="field">
      <span>Note to the recipient (optional, redacted)</span>
      <textarea
        className="input"
        rows={3}
        maxLength={1000}
        value={value}
        placeholder="Anything the evidence misses?"
        onChange={(e) => onChange(e.target.value)}
      />
      {Ctor && (
        <span className="row">
          <button type="button" className="button subtle small" onClick={dictate} aria-pressed={!!listening}>
            {listening ? '■ Stop dictation' : '🎙 Dictate'}
          </button>
          <span className="muted small-print">
            Your browser may send audio to its speech service. Editable.
          </span>
        </span>
      )}
      {voiceError && <span className="muted">{voiceError}</span>}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function ExportBar({ passport }: { passport: Passport }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [pass, setPass] = useState('');
  const [encBusy, setEncBusy] = useState(false);
  const [encError, setEncError] = useState<string | null>(null);
  const base = `passport-${passport.issueKey}-${passport.seal.digest.slice(0, 8)}`;

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      // Clipboard can be blocked inside the Jira iframe: fall back to a file.
      downloadFile(`${base}-${label.toLowerCase().replace(/\s+/g, '-')}.txt`, text, 'text/plain');
      setCopied(`${label} (downloaded: clipboard blocked)`);
    }
    setTimeout(() => setCopied(null), 2500);
  };

  const encrypt = async () => {
    setEncBusy(true);
    setEncError(null);
    try {
      const env = await encryptPassport(passport, pass);
      downloadFile(`${base}.ccpass.json`, JSON.stringify(env, null, 2), 'application/json');
      setPass('');
    } catch (e) {
      setEncError(errorText(e));
    } finally {
      setEncBusy(false);
    }
  };

  return (
    <>
      <div className="row wrap export-bar">
        <button
          className="button primary"
          onClick={() => downloadFile(`${base}.json`, passportToJson(passport), 'application/json')}
        >
          Download passport (.json)
        </button>
        <button
          className="button"
          onClick={() => downloadFile(`${base}.md`, passportToMarkdown(passport), 'text/markdown')}
        >
          Download Markdown
        </button>
        <button className="button" onClick={() => void copy('AI prompt', passportToAiPrompt(passport))}>
          Copy AI-ready prompt
        </button>
        <button className="button" onClick={() => void copy('Markdown', passportToMarkdown(passport))}>
          Copy Markdown
        </button>
        <ListenButton passport={passport} />
        {copied && (
          <span className="muted" role="status">
            Copied {copied}.
          </span>
        )}
      </div>
      <form
        className="row wrap encrypt-row"
        onSubmit={(e) => {
          e.preventDefault();
          void encrypt();
        }}
      >
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          aria-label="Passphrase"
          placeholder={`Passphrase, ${MIN_PASSPHRASE_CHARS}+ characters`}
          value={pass}
          onChange={(e) => setPass(e.target.value)}
        />
        <button className="button" disabled={encBusy || pass.length < MIN_PASSPHRASE_CHARS}>
          {encBusy ? 'Encrypting…' : 'Encrypt and download'}
        </button>
        <span className="muted small-print">
          AES-256-GCM, in browser. Send the passphrase separately. Lost = unreadable.
        </span>
        {encError && <span className="alert error">{encError}</span>}
      </form>
      <p className="muted small-print">
        ~{passportTokens(passport).toLocaleString()} tokens · nothing sent until you download or copy.
      </p>
    </>
  );
}

function ListenButton({ passport }: { passport: Passport }) {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => synth?.cancel(), [synth]);
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return null;
  return (
    <button
      className="button"
      aria-pressed={speaking}
      onClick={() => {
        if (speaking) {
          synth.cancel();
          setSpeaking(false);
          return;
        }
        const u = new SpeechSynthesisUtterance(narrationScript(passport));
        u.onend = () => setSpeaking(false);
        u.onerror = () => setSpeaking(false);
        synth.cancel();
        synth.speak(u);
        setSpeaking(true);
      }}
    >
      {speaking ? '■ Stop' : '▶ Listen (≈1 min)'}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Receiver
// ---------------------------------------------------------------------------

function Receiver() {
  const [text, setText] = useState('');
  const [envelope, setEnvelope] = useState<EncryptedPassport | null>(null);
  const [pass, setPass] = useState('');
  const [passport, setPassport] = useState<Passport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = (raw: string) => {
    setError(null);
    setPassport(null);
    setEnvelope(null);
    try {
      const parsed = parsePassportFile(raw);
      if (parsed.kind === 'encrypted') setEnvelope(parsed.envelope);
      else setPassport(parsed.passport);
    } catch (e) {
      setError(e instanceof PassportError ? e.message : 'could not read that file');
    }
  };

  const decrypt = async () => {
    if (!envelope) return;
    setBusy(true);
    setError(null);
    try {
      setPassport(await decryptPassport(envelope, pass));
      setEnvelope(null);
      setPass('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="card" aria-labelledby="open-h">
        <h2 id="open-h">Open a passport</h2>
        <p className="muted">Read in your browser. No Jira access needed.</p>
        <label className="field">
          <span>Choose a passport file (.json or .ccpass.json)</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 2 * 1024 * 1024) {
                setError('file too large for a passport');
                return;
              }
              open(await f.text());
            }}
          />
        </label>
        <label className="field">
          <span>…or paste it</span>
          <textarea
            className="input mono"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='{"kind": "contextcourt.context-passport", …}'
          />
        </label>
        <div className="row">
          <button className="button" disabled={!text.trim()} onClick={() => open(text)}>
            Open pasted passport
          </button>
        </div>
        {envelope && (
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              void decrypt();
            }}
          >
            <input
              className="input"
              type="password"
              aria-label="Passphrase"
              placeholder="This passport is encrypted: passphrase"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
            />
            <button className="button primary" disabled={busy || !pass}>
              {busy ? 'Decrypting…' : 'Decrypt'}
            </button>
          </form>
        )}
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
      </section>
      {passport && (
        <section className="card">
          <SealBadge passport={passport} />
          <div className="row wrap export-bar">
            <ListenButton passport={passport} />
            <button
              className="button"
              onClick={() =>
                void navigator.clipboard?.writeText(passportToAiPrompt(passport)).catch(() => {})
              }
            >
              Copy AI-ready prompt
            </button>
          </div>
          <PassportSections p={passport} />
        </section>
      )}
    </>
  );
}

function SealBadge({ passport, own = false }: { passport: Passport; own?: boolean }) {
  const [check, setCheck] = useState<PassportCheck | null>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    void verifyPassport(passport).then((c) => {
      setCheck(c);
      setPinned(c.signature.state === 'valid' && isPinned(c.signature.fingerprint));
    });
  }, [passport]);
  if (!check) return <p className="muted">Checking the seal…</p>;
  if (!check.intact)
    return (
      <div className="alert error seal-badge" role="alert">
        <Icon name="alarm" size={16} /> Seal broken: changed after sealing
        {check.quotesIntact ? '' : ' (a quote was edited)'}. Don't rely on it. Ask for a fresh copy.
      </div>
    );
  const sig = check.signature;
  const sealLine = (
    <>
      Seal intact: unchanged since {passport.provenance.reviewedBy} reviewed it on{' '}
      {passport.provenance.reviewedAt.slice(0, 10)}.{' '}
      <span className="mono">SHA-256 {passport.seal.digest.slice(0, 16)}…</span>
    </>
  );
  if (sig.state === 'invalid')
    return (
      <div className="alert error seal-badge" role="alert">
        <Icon name="alarm" size={16} /> The body is unchanged, but the signature does not match ({sig.reason}
        ). Someone re-signed or altered it. Don't rely on who it claims to be from.
      </div>
    );
  if (sig.state === 'absent')
    return (
      <div className="alert ok seal-badge" role="status">
        <Icon name="verified" size={16} /> {sealLine} Unsigned (made before signing existed, or signing was
        unavailable): confirm with the sender separately.
      </div>
    );
  const key = formatFingerprint(sig.fingerprint);
  if (own || pinned)
    return (
      <div className="alert ok seal-badge" role="status" data-signature="trusted">
        <Icon name="verified" size={16} /> {sealLine} Signed by {sig.signer}{' '}
        <span className="mono">key {key}</span>
        {own ? ': your signing key.' : ', a key you confirmed earlier.'}
      </div>
    );
  return (
    <div className="alert warn seal-badge" role="status" data-signature="unconfirmed">
      <Icon name="verified" size={16} /> {sealLine} Signed by {sig.signer}, with a key you have not confirmed
      yet: <span className="mono">{key}</span>. Ask the sender to read you the fingerprint their Handoff page
      shows. If it matches,{' '}
      <button
        className="button subtle"
        onClick={() => {
          pinKey(sig.fingerprint, sig.signer);
          setPinned(true);
        }}
      >
        trust this key
      </button>{' '}
      and later passports from them are checked automatically.
    </div>
  );
}

/** The sender's own key, to read out to a recipient once. */
function SigningKeyNote() {
  const { sandbox } = useSandbox();
  const [info, setInfo] = useState<{ label: string; display: string } | null>(null);
  useEffect(() => {
    void signingKeyApi(sandbox)
      .then((r) =>
        r.status === 'OK' && r.display && r.label ? setInfo({ label: r.label, display: r.display }) : null,
      )
      .catch(() => undefined);
  }, [sandbox]);
  if (!info) return null;
  return (
    <p className="muted signing-key-note">
      Signed with {info.label}. Key fingerprint: <span className="mono">{info.display}</span>. Read it to the
      recipient once (call, chat, in person); their browser remembers it after that.
    </p>
  );
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type Readable = Omit<
  Passport,
  'seal' | 'nextAction' | 'audience' | 'senderNote' | 'reviewBy' | 'provenance'
> & {
  nextAction: { who: string; action: string; why: string } | unknown;
  senderNote?: string | null;
  reviewBy?: string | null;
};

function PassportSections({ p, draft = false }: { p: Readable; draft?: boolean }) {
  const next = p.nextAction as { who?: string; action?: string; why?: string };
  return (
    <div className="passport">
      {p.senderNote && (
        <blockquote className="sender-note">
          <strong>From the sender:</strong> {p.senderNote}
        </blockquote>
      )}
      <ol className="passport-steps">
        <li>
          <h3>Decision</h3>
          {p.decision.statements.length ? (
            p.decision.statements.map((d) => (
              <p key={d.evidenceId}>
                {d.statement} <Cite id={d.evidenceId} />
              </p>
            ))
          ) : (
            <p className="gap">{p.decision.gap}</p>
          )}
        </li>
        <li>
          <h3>Reason</h3>
          {p.reason.statements.length ? (
            p.reason.statements.map((d, i) => (
              <p key={`${d.evidenceId}-${i}`}>
                {d.statement} <Cite id={d.evidenceId} />
              </p>
            ))
          ) : (
            <p className="gap">{p.reason.gap} Ask the decision owner; the passport will not guess.</p>
          )}
        </li>
        <li>
          <h3>Evidence</h3>
          <ul className="evidence-list">
            {p.evidence.map((e) => (
              <li key={e.id}>
                <span className="mono">{e.id}</span>{' '}
                <span className={`role-tag role-${e.role}`}>{e.role}</span>{' '}
                <span className="muted">
                  {e.sourceSystem} {e.source} · {e.statedAt.slice(0, 10)}
                </span>
                {e.injectionFlagged && (
                  <span className="pill warn-pill">instruction-like text, data only</span>
                )}
                <q className="quote">{e.quote}</q>
              </li>
            ))}
          </ul>
          {p.withheld.length > 0 && (
            <p className="muted">Withheld: {p.withheld.map((w) => `${w.id} (${w.reason})`).join(' · ')}</p>
          )}
        </li>
        <li>
          <h3>Timeline</h3>
          <ol className="timeline">
            {p.timeline.map((t, i) => (
              <li key={`${t.at}-${i}`} className={`timeline-item tl-${t.kind}`}>
                <span className="mono">{t.at.slice(0, 10)}</span> <strong>{t.kind}</strong>{' '}
                <span className="muted">{t.summary}</span>
              </li>
            ))}
          </ol>
        </li>
        <li>
          <h3>Current state</h3>
          <div className="row wrap">
            <StatusPill state={p.currentState.verdict.toLowerCase().replace(/_/g, '-')} />
            <span className="pill">{resolutionText(p.currentState.resolution)}</span>
          </div>
          <p>{p.currentState.plain}</p>
          {p.currentState.contextChangedAfterAnalysis && (
            <p className="alert error">
              Changed since analysis ({p.currentState.contextChangedAfterAnalysis.event},{' '}
              {p.currentState.contextChangedAfterAnalysis.at.slice(0, 10)}). The verdict may be out of date.
            </p>
          )}
          {p.currentState.findings.map((f) =>
            f.decision && f.drift ? (
              <ContrastLens
                key={f.findingId}
                left={{ text: f.decision.statement, who: 'decision', source: f.decision.evidenceId }}
                right={{ text: f.drift.statement, who: 'later', source: f.drift.evidenceId }}
                verdict={`${f.type.replace(/_/g, ' ')} · ${f.severity}`}
              />
            ) : (
              <p key={f.findingId} className="muted">
                {f.type.replace(/_/g, ' ')} · {f.severity}: “{f.decision?.statement ?? '—'}” vs later “
                {f.drift?.statement ?? '—'}”
              </p>
            ),
          )}
        </li>
        <li>
          <h3>Next action{draft ? ' (preview)' : ''}</h3>
          {next.action ? (
            <p>
              <strong>{next.who}:</strong> {next.action} <span className="muted">{next.why}</span>
            </p>
          ) : (
            <p className="muted">Pick an audience.</p>
          )}
        </li>
      </ol>
      {p.openQuestions.length > 0 && (
        <div className="open-questions">
          <h3>Open questions</h3>
          <ul>
            {p.openQuestions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted small-print">{p.notice}</p>
    </div>
  );
}

function Cite({ id }: { id: string }) {
  return <span className="cite mono">[{id}]</span>;
}
