export type Environment = 'production' | 'staging';

/** Whether a refund waits for a second person. Amounts are whole cents. */
export function needsSecondApproval(cents: number, environment: Environment): boolean {
  return environment === 'production' && cents >= 500_000;
}
