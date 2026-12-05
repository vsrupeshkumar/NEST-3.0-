/**
 * ⌘K / Ctrl+K: jump to any view or run a common action by typing. Every
 * command only navigates or starts the same action a button would; nothing
 * here can approve, execute or bypass a gate.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, VIEW_ICON, type IconName } from './Icon';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
}

/** Ranks commands for a query: prefix match first, then word starts, then anywhere. */
export function rankCommands(commands: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const score = (c: Command) => {
    const l = `${c.label} ${c.hint ?? ''}`.toLowerCase();
    if (l.startsWith(q)) return 0;
    if (l.split(/[\s·-]+/).some((w) => w.startsWith(q))) return 1;
    if (l.includes(q)) return 2;
    // Letters in order ("anp" → "Analyze PAY-142").
    let i = 0;
    for (const ch of l) if (ch === q[i]) i++;
    return i === q.length ? 3 : 9;
  };
  return commands
    .map((c, k) => ({ c, s: score(c), k }))
    .filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s || a.k - b.k)
    .map((x) => x.c);
}

export function CommandPalette({ commands }: { commands: Command[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const backTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === 'Escape') {
        // Anywhere, not only in the input: focus moves there a tick after opening.
        setOpen(false);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('cc:command-palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('cc:command-palette', onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      backTo.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else backTo.current?.focus?.();
  }, [open]);

  const list = useMemo(() => rankCommands(commands, query), [commands, query]);
  if (!open) return null;

  const choose = (c: Command | undefined) => {
    if (!c) return;
    setOpen(false);
    c.run();
  };

  return (
    <div className="palette-scrim" onMouseDown={() => setOpen(false)}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Icon name="evidence" size={18} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Go to, analyze, map…"
            aria-label="Command"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={list[index] ? `cmd-${list[index]!.id}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => Math.min(list.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(list[index]);
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <ul id="palette-list" className="palette-list" role="listbox" aria-label="Commands">
          {list.length === 0 && <li className="muted palette-empty">No match.</li>}
          {list.map((c, i) => (
            <li
              key={c.id}
              id={`cmd-${c.id}`}
              role="option"
              aria-selected={i === index}
              className={`palette-item${i === index ? ' active' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => choose(c)}
            >
              <Icon name={c.icon} size={17} />
              <span>{c.label}</span>
              {c.hint && <span className="muted palette-hint">{c.hint}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Navigation commands for a list of views. */
export function viewCommands(items: { id: string; label: string }[], go: (id: string) => void): Command[] {
  return items.map((v) => ({
    id: `go-${v.id}`,
    label: v.label,
    hint: 'go to',
    icon: VIEW_ICON[v.id] ?? 'arrow',
    run: () => go(v.id),
  }));
}
