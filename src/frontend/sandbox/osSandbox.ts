/**
 * Operating-loop sandbox: the production loop (engine, policy, graph,
 * skills, evaluation) running in the browser over the fictional corpus.
 * Every analysis is the real pipeline on that corpus text; only the transport
 * is in memory. The Lead persona stands in for a Jira administrator.
 */
import { osService } from '../../os/service';
import { memoryDeps } from '../../os/memoryDeps';
import { fictionalCorpus } from '../../os/corpus';
import { InMemoryOsKvs } from '../../os/memoryKvs';
import { KvsAuditRepository } from '../../storage/auditStore';
import { LABS_TENANT } from './labsSandbox';
import { ADMIN_PERSONA } from './personas';

export const OS_ADMIN_PERSONA = ADMIN_PERSONA;

const store = new InMemoryOsKvs();
const audit = new KvsAuditRepository(store as never);

const service = osService({
  kvs: store,
  audit,
  deps: memoryDeps({ kvs: store, audit, corpus: fictionalCorpus() }),
  isAdmin: async (_t, u) => u === OS_ADMIN_PERSONA,
  evalStore: () => {
    const m = new InMemoryOsKvs();
    return { kvs: m, audit: new KvsAuditRepository(m as never) };
  },
});

type Handler = (user: string, payload: unknown) => Promise<unknown>;
const T = LABS_TENANT;

const HANDLERS: Record<string, Handler> = {
  osParseIntent: (u, p) => service.parse(T, u, p),
  osStart: (u, p) => service.start(T, u, p),
  osAdvance: (u, p) => service.advance(T, u, p),
  osApprove: (u, p) => service.approve(T, u, p),
  osCancel: (u, p) => service.cancel(T, u, p),
  osComment: (u, p) => service.comment(T, u, p),
  osAssign: (u, p) => service.assign(T, u, p),
  osGetRun: (u, p) => service.get(T, u, p),
  osEvents: (u, p) => service.events(T, u, p),
  osStorage: (u) => service.storage(T, u),
  osPurge: (u, p) => service.purge(T, u, p),
  osListRuns: () => service.list(T),
  osMetrics: () => service.metrics(T),
  osExportTrace: (u, p) => service.trace(T, u, p),
  osGraph: (u, p) => service.graph(T, u, p),
  osCorrectFact: (u, p) => service.correctFact(T, u, p),
  osForgetSource: (u, p) => service.forget(T, u, p),
  osGovernance: (u) => service.governance(T, u),
  osKillSwitch: (u, p) => service.setKillSwitch(T, u, p),
  osPutCapability: (u, p) => service.putCapability(T, u, p),
  osEvaluateCapability: (u, p) => service.evaluateCapability(T, u, p),
};

export function isOsCall(name: string): boolean {
  return name in HANDLERS;
}

export async function sandboxOsCall(name: string, user: string, payload: unknown): Promise<unknown> {
  const h = HANDLERS[name];
  if (!h) return { status: 'INVALID_INPUT', error: `unknown call ${name}` };
  return h(user, payload);
}

export function snapshotOs(): Array<[string, string]> {
  return store.dump();
}

export function restoreOs(entries: Array<[string, string]> | undefined): void {
  if (Array.isArray(entries)) store.load(entries);
}
