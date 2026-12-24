import { floorFor } from './policy-floors';

export type Environment = 'production' | 'staging';

export function needsSecondApproval(cents: number, environment: Environment): boolean {
  return cents >= floorFor(environment);
}
