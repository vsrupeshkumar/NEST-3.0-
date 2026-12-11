/**
 * Context Passport calls for the UI: the Forge resolvers when live, the
 * in-browser service when in sandbox. Same shapes either way. Sealing always
 * happens where the stored state lives (the server when live).
 */
import { invoke } from './bridge';
import {
  sandboxAnalyzedIssues,
  sandboxPassportDraft,
  sandboxSealPassport,
  sandboxSigningKeyInfo,
} from './sandbox/sandboxEngine';
import type { Passport, PassportAudience, PassportDraft } from '../core/passport';

export interface DraftResponse {
  status: string;
  draft?: PassportDraft;
  error?: string;
}
export interface SealResponse {
  status: string;
  passport?: Passport;
  error?: string;
}

export interface SealRequest {
  issueKey: string;
  audience: PassportAudience;
  excludeEvidenceIds: string[];
  note: string | null;
  reviewBy: string | null;
  confirmed: boolean;
}

export async function draftPassportApi(sandbox: boolean, issueKey: string): Promise<DraftResponse> {
  if (sandbox) {
    return (await sandboxPassportDraft(issueKey)) as DraftResponse;
  }
  return invoke<DraftResponse>('draftPassport', { issueKey });
}

export async function sealPassportApi(sandbox: boolean, req: SealRequest): Promise<SealResponse> {
  if (sandbox) {
    return (await sandboxSealPassport({ ...req })) as SealResponse;
  }
  return invoke<SealResponse>('sealPassport', { ...req });
}

export interface SigningKeyResponse {
  status: string;
  label?: string;
  publicKey?: string;
  fingerprint?: string;
  /** First 128 bits of the fingerprint, grouped for reading aloud. */
  display?: string;
  error?: string;
}

/** The public half of the key this installation (or this sandbox tab) signs with. */
export async function signingKeyApi(sandbox: boolean): Promise<SigningKeyResponse> {
  if (sandbox) return sandboxSigningKeyInfo();
  return invoke<SigningKeyResponse>('passportSigningKey');
}

/** Issues a passport can be built for (each needs a stored analysis). */
export async function handoffCandidates(sandbox: boolean, panelIssue: string | null): Promise<string[]> {
  if (sandbox) {
    return sandboxAnalyzedIssues();
  }
  const keys = new Set<string>();
  if (panelIssue) keys.add(panelIssue.toUpperCase());
  try {
    const r = await invoke<{ cases: Array<{ caseId: string }> }>('listCases');
    for (const c of r.cases ?? []) keys.add(c.caseId.replace(/^case-/, '').toUpperCase());
  } catch {
    // The case list is a convenience; a key can still be typed.
  }
  return [...keys].sort();
}
