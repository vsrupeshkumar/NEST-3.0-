/**
 * Who is sitting at this tab: one sandbox seat, kept for the browser session
 * (sessionStorage) so a reload stays signed in and closing the tab signs out.
 * The seat is not an authorization token: the engine checks every action
 * against the seat's id and refuses what that seat may not do.
 */
import { useSyncExternalStore } from 'react';
import { isPersonaId, type PersonaId } from '../sandbox/personas';

const KEY = 'contextcourt.seat.v1';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function read(): PersonaId | null {
  try {
    const v = storage()?.getItem(KEY);
    return isPersonaId(v) ? v : null;
  } catch {
    return null;
  }
}

let current: PersonaId | null = read();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const seatStore = {
  get: (): PersonaId | null => current,
  set(id: PersonaId) {
    if (!isPersonaId(id)) throw new Error(`unknown seat: ${String(id)}`);
    current = id;
    try {
      storage()?.setItem(KEY, id);
    } catch {
      // Storage refused (privacy mode): the seat lasts until reload.
    }
    emit();
  },
  clear() {
    current = null;
    try {
      storage()?.removeItem(KEY);
    } catch {
      // Nothing stored to remove.
    }
    emit();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useSeat(): PersonaId | null {
  return useSyncExternalStore(seatStore.subscribe, seatStore.get, seatStore.get);
}
