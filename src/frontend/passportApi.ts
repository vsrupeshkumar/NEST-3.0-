/**
 * Context Passport calls for the UI: the passport service of the local
 * engine, running in this tab. Sealing happens where the stored state lives.
 */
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

export async function draftPassportApi(issueKey: string): Promise<DraftResponse> {
  return (await sandboxPassportDraft(issueKey)) as DraftResponse;
}

export async function sealPassportApi(req: SealRequest): Promise<SealResponse> {
  return (await sandboxSealPassport({ ...req })) as SealResponse;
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

/** The public half of the key this tab's engine signs with. */
export async function signingKeyApi(): Promise<SigningKeyResponse> {
  return sandboxSigningKeyInfo();
}

/** Cases a passport can be built for (each needs a stored analysis). */
export async function handoffCandidates(): Promise<string[]> {
  return sandboxAnalyzedIssues();
}
