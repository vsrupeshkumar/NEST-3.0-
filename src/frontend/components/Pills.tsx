import type { IntegrationState } from '../types';
import { Icon, STATE_ICON } from './Icon';

const LABELS: Record<string, string> = {
  available: 'Available',
  recorded: 'Recorded run',
  degraded: 'Degraded',
  'not-wired': 'Not wired',
  unavailable: 'Unavailable',
  declared: 'Declared',
  'not-installed': 'Not on this site',
  'verified-contradiction': 'Verified contradiction',
  'potential-contradiction': 'Potential contradiction',
  consistent: 'Consistent',
  'insufficient-evidence': 'Insufficient evidence',
  'stale-evidence': 'Stale evidence',
  'access-restricted': 'Access restricted',
  'analysis-failed': 'Analysis failed',
  'verification-verified': 'Verified state',
  'verification-mismatch': 'Verification mismatch',
  'verification-unverified': 'Unverified state',
};

export function StatusPill({ state }: { state: IntegrationState | string }) {
  const icon = STATE_ICON[state];
  return (
    <span className={`pill status-${state}`}>
      {icon && <Icon name={icon} size={13} className="pill-icon" />}
      {LABELS[state] ?? state}
    </span>
  );
}

export function SeverityPill({ severity }: { severity: string }) {
  return <span className={`pill severity-${severity.toLowerCase()}`}>{severity}</span>;
}
