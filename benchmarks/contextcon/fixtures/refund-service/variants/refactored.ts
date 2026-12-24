export type Environment = 'production' | 'staging';

const FLOOR_CENTS: Record<Environment, number> = { production: 250_000, staging: Number.POSITIVE_INFINITY };

/** Whether a refund waits for a second person. Amounts are whole cents. */
export function needsSecondApproval(cents: number, environment: Environment): boolean {
  return !(cents < FLOOR_CENTS[environment]);
}
