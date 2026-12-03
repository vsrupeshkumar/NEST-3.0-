/**
 * Context gaps: what the engine needed but could not see.
 *
 * A missing source is reported, never guessed around. The engine already
 * refuses to verify without evidence; gap detection explains *what* is
 * missing and how to close it (link the page, re-read the stale decision,
 * ask for access), so the next analysis has the context.
 */
import type { EvidenceRecord, Finding } from './types';

export type GapKind =
  'missing_reference' | 'unreadable_source' | 'stale_evidence' | 'single_sided' | 'source_unavailable';

export interface ContextGap {
  kind: GapKind;
  detail: string;
  suggestion: string;
  evidenceId?: string;
}

export interface DetectGapsInput {
  evidence: EvidenceRecord[];
  findings: Finding[];
  /** Titles of the linked sources that were read (Confluence pages, linked issues). */
  sourceTitles?: string[];
  /** Sources that could not be read, as reported by context gathering. */
  skipped?: Array<{ source: string; id: string; reason: string }>;
  /** Confluence availability from the health probe, when known. */
  confluence?: 'available' | 'not-installed' | 'unavailable' | 'not-wired' | 'degraded';
}

/** "see the linked Confluence page", "per the 2024 refund policy", "as decided in the ADR". */
const REFERENCE = new RegExp(
  String.raw`\b(?:see|per|according to|as (?:decided|agreed|documented|described) in|follows?|following|under)\s+` +
    String.raw`(?:the\s+)?((?:linked\s+)?(?:confluence\s+)?(?:page|doc(?:ument)?|decision record|runbook|adr|spec(?:ification)?|rfc)` +
    String.raw`|[a-z0-9][\w\s-]{0,40}?\b(?:policy|decision|runbook|adr|spec|standard|agreement|contract))\b`,
  'gi',
);

const GENERIC_DOC =
  /^(?:linked\s+)?(?:confluence\s+)?(?:page|doc(?:ument)?|decision record|runbook|adr|spec(?:ification)?|rfc)$/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function detectGaps(input: DetectGapsInput): ContextGap[] {
  const gaps: ContextGap[] = [];
  const titles = (input.sourceTitles ?? []).map(norm);
  const hasPage = input.evidence.some((e) => e.sourceSystem === 'confluence');

  for (const e of input.evidence) {
    for (const m of e.extractedText.matchAll(REFERENCE)) {
      const ref = norm(m[1] ?? '');
      if (!ref) continue;
      if (GENERIC_DOC.test(ref)) {
        if (hasPage) continue;
        gaps.push({
          kind: 'missing_reference',
          detail: `${e.sourceObjectId} points to "${ref}", but no linked page was found or readable.`,
          suggestion: 'Link the decision page to the issue (Jira → Link → Web link / Confluence page).',
          evidenceId: e.id,
        });
        continue;
      }
      // A named decision is covered when another source states it or a linked title names it.
      const elsewhere =
        input.evidence.some((o) => o.id !== e.id && norm(o.extractedText).includes(ref)) ||
        titles.some((t) => t.includes(ref) || ref.includes(t));
      if (!elsewhere) {
        gaps.push({
          kind: 'missing_reference',
          detail: `${e.sourceObjectId} relies on "${ref}", which no readable source states.`,
          suggestion: `Link the source that records "${ref}" so the engine can weigh it.`,
          evidenceId: e.id,
        });
      }
    }
    if (e.staleness === 'stale') {
      gaps.push({
        kind: 'stale_evidence',
        detail: `${e.sourceObjectId} has not been updated recently enough to be trusted as current.`,
        suggestion: 'Confirm the decision is still current, then re-run the analysis.',
        evidenceId: e.id,
      });
    }
    if (e.verification === 'access-restricted') {
      gaps.push({
        kind: 'unreadable_source',
        detail: `${e.sourceObjectId} is restricted for the current user.`,
        suggestion: 'Ask someone with access to run the analysis, or request access.',
        evidenceId: e.id,
      });
    }
  }

  for (const s of input.skipped ?? []) {
    gaps.push({
      kind: 'unreadable_source',
      detail: `Linked ${s.source} ${s.id} could not be read (${s.reason}).`,
      suggestion: 'Check that the page or issue exists and that you can open it.',
    });
  }

  for (const f of input.findings) {
    if (f.status === 'POTENTIAL_CONTRADICTION' && /single-sided/.test(f.explanation)) {
      gaps.push({
        kind: 'single_sided',
        detail: `Both claims come from one record (${f.supportingEvidenceIds[0]}): nothing independent to weigh it against.`,
        suggestion: 'Link the decision this claim contradicts.',
        evidenceId: f.supportingEvidenceIds[0],
      });
    }
  }

  if (input.confluence === 'not-installed') {
    gaps.push({
      kind: 'source_unavailable',
      detail: 'Confluence is not on this site, so decision pages cannot be weighed.',
      suggestion: 'Add Confluence to the site to include decision records.',
    });
  }

  // One gap per (kind, detail).
  const seen = new Set<string>();
  return gaps.filter((g) => {
    const k = `${g.kind}|${g.detail}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
