/**
 * One call surface for the Decision Labs views. Live mode invokes the Forge
 * resolvers (identity comes from the platform); sandbox mode runs the same
 * validated core in the browser as one of three sandbox personas.
 */
import { useCallback } from 'react';
import { invoke } from '../../bridge';
import { useSandbox } from '../../sandbox/SandboxContext';
import { sandboxLabsCall } from '../../sandbox/labsSandbox';
import { isPersonaId, LABS_PERSONAS } from '../../sandbox/personas';
import { seatStore, useSeat } from '../../gate/seat';

export type LabsResult<T = Record<string, unknown>> = { status: string; error?: string } & Partial<T>;

export function useLabs() {
  const { sandbox } = useSandbox();
  // The signed-in seat is who acts; switching here switches the seat everywhere.
  const persona: string = useSeat() ?? LABS_PERSONAS[0].id;
  const setPersona = useCallback((p: string) => {
    if (isPersonaId(p)) seatStore.set(p);
  }, []);
  const call = useCallback(
    async <T = Record<string, unknown>,>(
      name: string,
      payload?: Record<string, unknown>,
    ): Promise<LabsResult<T>> => {
      try {
        const res = sandbox
          ? name.startsWith('os')
            ? // Sandbox-only engine, loaded on demand so production never downloads it.
              await (await import('../../sandbox/osSandbox')).sandboxOsCall(name, persona, payload ?? {})
            : await sandboxLabsCall(name, persona, payload ?? {})
          : await invoke(name, payload ?? {});
        return (res ?? { status: 'FAILED', error: 'empty response' }) as LabsResult<T>;
      } catch (e) {
        return { status: 'FAILED', error: e instanceof Error ? e.message : String(e) } as LabsResult<T>;
      }
    },
    [sandbox, persona],
  );
  return { sandbox, persona, setPersona, call };
}

/** Sandbox-only "acting as" switch: separation of duties is enforced by the engine, not the UI. */
export function PersonaPicker(props: { sandbox: boolean; persona: string; onChange: (p: string) => void }) {
  if (!props.sandbox) return null;
  return (
    <label className="labs-persona">
      <span className="muted">Acting as</span>
      <select
        className="input labs-select"
        value={props.persona}
        onChange={(e) => props.onChange(e.target.value)}
        aria-label="Sandbox persona"
      >
        {LABS_PERSONAS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="alert error" role="alert">
      {error}
    </div>
  );
}

/** Human-readable result error, with the status code the engine returned. */
export function errorOf(res: { status: string; error?: string }): string | null {
  return res.status === 'OK' ? null : `${res.status}: ${res.error ?? 'request refused'}`;
}
