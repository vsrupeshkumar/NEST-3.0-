import { VERDICT_WORD, type Verdict } from '../meko/runs';

/** A court verdict: colour and word together (STOP red, REVIEW amber, CLEAR green, UNCHECKED neutral). */
export function VerdictChip({ verdict, size = 'md' }: { verdict: Verdict; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`verdict-chip v-${verdict.toLowerCase()} size-${size}`}>
      <i aria-hidden="true" />
      {VERDICT_WORD[verdict]}
    </span>
  );
}
