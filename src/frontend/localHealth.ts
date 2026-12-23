import type { HealthStatus } from './types';
import { version } from '../../package.json';

/**
 * What the app is connected to, stated honestly: the court engine runs in
 * this tab, and the Meko datapack, context_search, memory and traces are
 * shown from recorded court runs (`npm run meko`, `npm run meko:science`).
 */
export function localHealth(): HealthStatus {
  return {
    app: 'contextcourt',
    version,
    integrations: {
      engine: 'available',
      datapack: 'recorded',
      contextSearch: 'recorded',
      memory: 'recorded',
      traces: 'recorded',
      mcp: 'declared',
    },
    checkedAt: new Date().toISOString(),
  };
}
