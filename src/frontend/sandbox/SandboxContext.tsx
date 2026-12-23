import { createContext, useContext, useState, type ReactNode } from 'react';

/**
 * App-wide UI state of the local engine. The engine itself always runs in
 * this tab; this only tracks the guided-workflow overlay.
 */
interface SandboxState {
  overlayStep: number | null;
  setOverlayStep: (step: number | null) => void;
}

const SandboxContext = createContext<SandboxState | null>(null);

export function SandboxProvider({ children }: { children: ReactNode }) {
  // The guided workflow opens on demand (the ? button), never over the landing page.
  const [overlayStep, setOverlayStep] = useState<number | null>(null);
  return (
    <SandboxContext.Provider value={{ overlayStep, setOverlayStep }}>{children}</SandboxContext.Provider>
  );
}

export function useSandbox(): SandboxState {
  const ctx = useContext(SandboxContext);
  if (!ctx) throw new Error('useSandbox must be used inside SandboxProvider');
  return ctx;
}
