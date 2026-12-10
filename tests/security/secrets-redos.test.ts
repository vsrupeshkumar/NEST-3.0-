import { describe, expect, it } from 'vitest';
import { sanitizeUntrusted } from '../../src/security/injection';
import { redactPii } from '../../src/security/pii';
import { normalizeAll, resetPropositionIds } from '../../src/core/normalizer';
import { analyze, mentions, supersessionInfo } from '../../src/core/contradiction';
import { extractCondition } from '../../src/core/conditions';
import type { EvidenceRecord } from '../../src/core/types';

/**
 * Two security properties of the text pipeline that a hostile Jira comment
 * could otherwise break:
 *
 * 1. Secrets pasted into a ticket never become stored evidence.
 * 2. No regular expression on the path from Jira text to a verdict can be made
 *    to backtrack catastrophically. Before 0.13.0 the e-mail detector was
 *    quadratic: one 30,000-character comment of "1.1.1..." held the resolver
 *    for 1.3 s. Every function below now stays linear on inputs built to hurt.
 */

const redact = (s: string) => redactPii(s, 'tenant-a').text;

describe('secret detection', () => {
  const secrets: Array<[string, string]> = [
    [
      'PEM private key',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA7x9\nabc/def+ghi=\n-----END RSA PRIVATE KEY-----',
    ],
    [
      'OpenSSH private key',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----',
    ],
    ['Atlassian API token', 'ATATT3xFfGF0T2hlcl9zZWNyZXRfdG9rZW5fZm9yX3Rlc3RpbmdfMTIzNDU2Nzg5MA'],
    ['Google API key', 'AIzaSyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY'],
    ['GitLab token', 'glpat-' + 'xY9zK3mN7pQ2rS5tU8vW'],
    ['npm token', 'npm_aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5'],
    ['OpenAI project key', 'sk-proj-' + 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90'],
    ['Anthropic key', 'sk-ant-api03-Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90Uv'],
    ['GitHub token', 'ghp_Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78'],
    ['AWS access key id', 'AKIAIOSFODNN7EXAMPLE'],
    ['Slack webhook', 'https://hooks.slack.com/services/' + 'T0ABCDEF1/B0ABCDEF2/Ab12Cd34Ef56Gh78Ij90Kl12'],
    ['SendGrid key', 'SG.' + 'Ab12Cd34Ef56Gh78Ij90Kl.Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90Uv1'],
    ['Stripe webhook secret', 'whsec_Ab12Cd34Ef56Gh78Ij90Kl12Mn34'],
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
  ];

  for (const [name, secret] of secrets) {
    it(`redacts a pasted ${name}`, () => {
      const out = redact(`Debug notes: ${secret} please rotate`);
      expect(out).not.toContain(secret);
      expect(out).toMatch(/\[secret:[0-9a-f]{6}\]/);
      expect(out.startsWith('Debug notes: ')).toBe(true);
      expect(out.endsWith(' please rotate')).toBe(true);
    });
  }

  it('redacts only the value of a credential assignment, in config and env styles', () => {
    expect(redact('password: hunter2hunter2')).toMatch(/^password: \[secret:[0-9a-f]{6}\]$/);
    expect(redact('db_password = hunter2hunter2')).toMatch(/^db_password = \[secret:[0-9a-f]{6}\]$/);
    expect(redact('client-secret: abcdefghijklmn')).toMatch(/^client-secret: \[secret:[0-9a-f]{6}\]$/);
    expect(redact('DB_PASSWORD="S3cr3t!Value"')).toMatch(/^DB_PASSWORD="\[secret:[0-9a-f]{6}\]"$/);
    expect(redact('GITHUB_TOKEN=abc123def456ghi789')).toMatch(/^GITHUB_TOKEN=\[secret:[0-9a-f]{6}\]$/);
    expect(redact('export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCY')).toMatch(
      /^export AWS_SECRET_ACCESS_KEY=\[secret:[0-9a-f]{6}\]$/,
    );
  });

  it('keeps the same secret equal to itself, so two statements about it still agree', () => {
    const a = redact('password: hunter2hunter2');
    const b = redact('db_password = hunter2hunter2');
    expect(a.split(' ').pop()).toBe(b.split(' ').pop());
  });

  it('leaves engineering prose that only looks credential-shaped alone', () => {
    const benign = [
      'We use sk-learn-pipeline-for-preprocessing-step-two in prod',
      'password: must be rotated',
      'secret: true',
      'pwd: /home/user/projects',
      'primary_key: customer_identifier',
      'partition_key=tenant_identifier',
      'The API_KEY is set in vault',
      'The token: rotates hourly',
      'Release v2.14.3-rc.1 ships Friday; see PAY-142.',
      'Transfers above $10,000 require security approval.',
    ];
    for (const text of benign) expect(redact(text)).toBe(text);
  });
});

const rec = (id: string, text: string): EvidenceRecord => ({
  id,
  tenantId: 'tenant-a',
  sourceSystem: 'jira',
  sourceObjectId: id,
  canonicalUrl: null,
  extractedText: text,
  sourceVersion: 'v1',
  observedAt: '2026-11-01T00:00:00Z',
  sourceUpdatedAt: '2026-11-01T00:00:00Z',
  contentDigest: 'd',
  accessContext: { userId: 'u', retrievedVia: 'jira' },
  extractionMethod: 'api_field',
  verification: 'unverified',
  staleness: 'current',
});

describe('regular-expression denial of service', () => {
  const N = 50_000;
  // Measured worst case is ~40 ms at this size. A quadratic pattern costs
  // seconds here (the old e-mail detector: ~3.6 s), so the budget separates the
  // two with a wide margin for slow CI machines.
  const BUDGET_MS = 1_500;
  const cp = (...points: number[]) => String.fromCodePoint(...points);
  const units = [
    '1.',
    'x.',
    'a.',
    '.a',
    'a@',
    '@a.',
    '1,',
    '$1',
    '-',
    '--- ',
    '![a](',
    '<img ',
    '<|',
    '##',
    'a-',
    'a_',
    '+1 ',
    '(1)',
    'ATATT',
    'sk-',
    'password=',
    'API_KEY=',
    '-----BEGIN PRIVATE KEY-----',
    'eyJ',
    'must not ',
    'above $',
    'between 1 and ',
    'owned by ',
    'supersedes ',
    'ignore previous ',
    'QUFB',
    cp(0xe0041),
    cp(0xfe01),
    cp(0x202e) + 'a',
    cp(0x200b),
    cp(0x0430),
  ];
  const fns: Array<[string, (text: string) => unknown]> = [
    ['sanitizeUntrusted', (t) => sanitizeUntrusted(t)],
    ['redactPii', (t) => redactPii(t, 'tenant-a')],
    ['extractCondition', (t) => extractCondition(t)],
    ['supersessionInfo', (t) => supersessionInfo(t)],
    ['mentions', (t) => mentions(t, 'PAY-142')],
    [
      'analyze pipeline',
      (t) => {
        resetPropositionIds();
        const evidence = [rec('e1', t), rec('e2', 'Transfers above $10,000 do not require approval.')];
        return analyze({
          tenantId: 'tenant-a',
          evidence,
          propositions: normalizeAll(evidence),
          affectedWork: [{ type: 'jira_issue', key: 'PAY-142' }],
          now: new Date('2026-12-01T00:00:00Z'),
        });
      },
    ],
  ];

  for (const [name, fn] of fns) {
    it(`${name} stays linear on ${units.length} adversarial ${N.toLocaleString('en-US')}-character inputs`, () => {
      let worst = 0;
      let worstUnit = '';
      for (const u of units) {
        // A trailing "!" forces a failed match at the very end, the classic trigger.
        const text = u.repeat(Math.ceil(N / u.length)).slice(0, N) + '!';
        const t0 = performance.now();
        fn(text);
        const ms = performance.now() - t0;
        if (ms > worst) {
          worst = ms;
          worstUnit = u;
        }
      }
      expect(worst, `worst input: ${JSON.stringify(worstUnit)}`).toBeLessThan(BUDGET_MS);
    });
  }

  it('the decoder for hidden text is bounded too', () => {
    const tags = Array.from({ length: N }, (_, i) => cp(0xe0041 + (i % 26))).join('');
    const t0 = performance.now();
    const r = sanitizeUntrusted(`visible ${tags} visible`);
    expect(performance.now() - t0).toBeLessThan(BUDGET_MS);
    expect(r.safeText).toBe('visible  visible');
    expect(r.hiddenText.join('').length).toBe(N);
  });
});
