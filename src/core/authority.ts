/**
 * Which decision is current? (0.10.0)
 *
 * For the two sides of a finding, recommend the one that should stand and say
 * why. Advisory only — a person rules. The reasons, in order:
 *
 *   1. explicit supersession: a side that says it supersedes the other, or a
 *      side that says it is itself superseded, decides;
 *   2. a firm claim over a hedged one ("I think…", "probably…");
 *   3. source authority: a decision record (Confluence decision page, recorded
 *      experiment decision) over a requirement or linked issue over a comment;
 *   4. recency, only between two sources of the same kind.
 *
 * Anything else gets no recommendation: the decision owner must rule.
 */
import { mentions, supersessionInfo } from './contradiction';

export type SourceKind = 'decision_record' | 'requirement' | 'linked_issue' | 'comment' | 'other';

/** Classify where a claim lives, relative to the issue the case is about. */
export function sourceKindOf(sourceSystem: string, sourceObjectId: string, issueKey: string): SourceKind {
  if (sourceSystem === 'confluence') return 'decision_record';
  if (sourceSystem === 'manual' && sourceObjectId.startsWith('experiment:')) return 'decision_record';
  if (sourceSystem !== 'jira') return 'other';
  if (/:comment:/.test(sourceObjectId)) return 'comment';
  return sourceObjectId === issueKey ? 'requirement' : 'linked_issue';
}

/**
 * Living sources state the current position and must be corrected when they
 * are overruled; comments are history and can be superseded by a ruling.
 */
export function isLivingSource(kind: SourceKind): boolean {
  return kind !== 'comment';
}

export const SOURCE_KIND_LABEL: Record<SourceKind, string> = {
  decision_record: 'decision record',
  requirement: 'requirement',
  linked_issue: 'linked issue',
  comment: 'comment',
  other: 'source',
};

const RANK: Record<SourceKind, number> = {
  decision_record: 3,
  requirement: 2,
  linked_issue: 2,
  comment: 1,
  other: 0,
};

export interface AuthoritySide {
  /** Full text of the source the claim was read from. */
  text: string;
  kind: SourceKind;
  /** When the source was last updated (comments: when posted). */
  updatedAt: string | null;
  hedged: boolean;
  /** Short human label, e.g. "decision record (Confluence page 9001)". */
  label: string;
}

export type AuthorityBasis =
  'explicit_supersession' | 'firm_over_hedged' | 'source_authority' | 'recency' | 'none';

export interface AuthorityAssessment {
  /** Index of the side that should stand, or null when a person must decide unaided. */
  recommended: 0 | 1 | null;
  basis: AuthorityBasis;
  reasons: string[];
}

export function assessAuthority(sides: readonly [AuthoritySide, AuthoritySide]): AuthorityAssessment {
  const [a, b] = sides;
  const pick = (i: 0 | 1, basis: AuthorityBasis, reason: string): AuthorityAssessment => ({
    recommended: i,
    basis,
    reasons: [reason],
  });

  // 1. Explicit supersession is decisive.
  const sa = supersessionInfo(a.text);
  const sb = supersessionInfo(b.text);
  if (sa.selfSuperseded !== sb.selfSuperseded) {
    const loser = sa.selfSuperseded ? a : b;
    return pick(sa.selfSuperseded ? 1 : 0, 'explicit_supersession', `${loser.label} says it is superseded`);
  }
  const aSupersedesB = sa.supersedes.find((ref) => mentions(b.text, ref));
  const bSupersedesA = sb.supersedes.find((ref) => mentions(a.text, ref));
  if (!!aSupersedesB !== !!bSupersedesA) {
    const [i, winner, ref] = aSupersedesB
      ? ([0, a, aSupersedesB] as const)
      : ([1, b, bSupersedesA!] as const);
    return pick(i, 'explicit_supersession', `${winner.label} explicitly supersedes "${ref}"`);
  }

  // 2. A firm claim outranks a hedged one.
  if (a.hedged !== b.hedged) {
    const hedged = a.hedged ? a : b;
    return pick(a.hedged ? 1 : 0, 'firm_over_hedged', `${hedged.label} is hedged, not a firm statement`);
  }

  // 3. Source authority.
  if (RANK[a.kind] !== RANK[b.kind]) {
    const i: 0 | 1 = RANK[a.kind] > RANK[b.kind] ? 0 : 1;
    const [winner, loser] = i === 0 ? [a, b] : [b, a];
    return pick(
      i,
      'source_authority',
      `a ${SOURCE_KIND_LABEL[winner.kind]} outranks a ${SOURCE_KIND_LABEL[loser.kind]} (${winner.label} over ${loser.label})`,
    );
  }

  // 4. Recency, only between sources of the same kind.
  if (a.kind === b.kind && a.updatedAt && b.updatedAt && a.updatedAt !== b.updatedAt) {
    const i: 0 | 1 = a.updatedAt > b.updatedAt ? 0 : 1;
    const newer = i === 0 ? a : b;
    return pick(
      i,
      'recency',
      `both are ${SOURCE_KIND_LABEL[a.kind]}s; ${newer.label} is newer (${newer.updatedAt!.slice(0, 10)})`,
    );
  }

  return {
    recommended: null,
    basis: 'none',
    reasons: ['both sides carry the same authority; the decision owner must rule'],
  };
}
