/**
 * End to end in the sandbox: the real engine analyzes the fictional org's
 * dated history, certifies verified findings, plans the cheapest repair and
 * measures decision survival.
 */
import { sandboxLabsCall } from '../../src/frontend/sandbox/labsSandbox';
import { verifyCertificate } from '../../src/core/certificate';

type Proofs = {
  status: string;
  repair: {
    fix: Array<{ evidenceId: string; resolves: string[]; weight: number }>;
    cost: number;
    lowerBound: number;
    optimal: boolean;
    naiveCost: number;
    edges: number;
  };
  survival: {
    overall: { n: number; events: number };
    bySubject: Array<{ subject: string; contradicted: number }>;
  };
  certificates: Array<{ findingId: string }>;
};

describe('proofs in the sandbox', () => {
  it('certifies, repairs and measures survival from real engine output', async () => {
    const p = (await sandboxLabsCall('getProofs', 'sandbox-analyst', {})) as Proofs;
    expect(p.status).toBe('OK');

    // PAY-142: one description vs three comments → correcting the description is cheapest.
    // REL-88: one comment contradicts two identical rules → correct that one comment.
    // OPS-12: one comment contradicts two ownership statements → correct that comment.
    // (The mirrored PAY-142 fixture case adds its own, separate contradiction.)
    const fixed = p.repair.fix.map((f) => f.evidenceId);
    expect(fixed).toEqual(expect.arrayContaining(['k1', 'k13', 'k15']));
    for (const k of ['k11', 'k16', 'k17', 'k4', 'k5', 'k9', 'k10']) expect(fixed).not.toContain(k);
    expect(p.repair.fix.find((f) => f.evidenceId === 'k1')!.resolves).toHaveLength(3);
    expect(p.repair.optimal).toBe(true);
    expect(p.repair.lowerBound).toBe(p.repair.cost);
    expect(p.repair.naiveCost).toBeGreaterThan(p.repair.cost);

    expect(p.certificates.length).toBeGreaterThanOrEqual(7);
    for (const c of p.certificates) {
      const r = (await sandboxLabsCall('getVerdictCertificate', 'sandbox-reviewer', {
        findingId: c.findingId,
      })) as {
        status: string;
        certificate: unknown;
        verification: { valid: boolean };
      };
      expect(r.status).toBe('OK');
      expect(r.verification.valid).toBe(true);
      // The browser-side checker agrees, independently of the stored verdict.
      expect((await verifyCertificate(JSON.parse(JSON.stringify(r.certificate)))).valid).toBe(true);
    }

    expect(p.survival.overall.events).toBeGreaterThan(0);
    expect(p.survival.overall.n).toBeGreaterThan(p.survival.overall.events);
  });

  it('refuses a certificate for an unknown finding', async () => {
    const r = (await sandboxLabsCall('getVerdictCertificate', 'sandbox-analyst', { findingId: 'nope' })) as {
      status: string;
    };
    expect(r.status).toBe('NOT_FOUND');
    expect(
      ((await sandboxLabsCall('getVerdictCertificate', 'x', { findingId: '../x' })) as { status: string })
        .status,
    ).toBe('INVALID_INPUT');
  });
});
