/**
 * Inline confirmation, replacing window.confirm / window.prompt, which are
 * blocked inside the Forge Custom UI iframe (no allow-modals). The trigger
 * opens a labeled form in place; focus moves into it and returns to the
 * trigger on cancel; Escape cancels. The server still decides: this only
 * collects the person's explicit confirmation and an optional note.
 */
import { useEffect, useId, useRef, useState } from 'react';

export function InlineConfirm(props: {
  label: string;
  /** Question or warning shown when open. */
  prompt: string;
  confirmLabel?: string;
  /** Ask for a note: 'required' (≥3 chars), 'optional', or none. */
  note?: 'required' | 'optional';
  disabled?: boolean;
  title?: string;
  primary?: boolean;
  onConfirm: (note: string) => Promise<unknown> | unknown;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement & HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    setNote('');
    requestAnimationFrame(() => trigger.current?.focus());
  };
  if (!open)
    return (
      <button
        ref={trigger}
        className={`button${props.primary ? ' primary' : ''}`}
        disabled={props.disabled}
        title={props.title}
        onClick={() => setOpen(true)}
      >
        {props.label}
      </button>
    );
  const short = props.note === 'required' && note.trim().length < 3;
  return (
    <form
      className="inline-confirm"
      role="group"
      aria-labelledby={`${id}-q`}
      onKeyDown={(e) => e.key === 'Escape' && close()}
      onSubmit={async (e) => {
        e.preventDefault();
        if (short) return;
        await props.onConfirm(note.trim());
        close();
      }}
    >
      <p id={`${id}-q`}>{props.prompt}</p>
      <div className="row">
        {props.note && (
          <input
            ref={first}
            className="input"
            aria-label={props.note === 'required' ? 'Reason (required)' : 'Note (optional)'}
            placeholder={props.note === 'required' ? 'Reason (required)' : 'Note (optional)'}
            value={note}
            required={props.note === 'required'}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
        <button
          ref={props.note ? undefined : first}
          type="submit"
          className="button primary"
          disabled={props.disabled || short}
        >
          {props.confirmLabel ?? 'Confirm'}
        </button>
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}
