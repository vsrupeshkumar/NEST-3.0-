/**
 * Conflict grouping (0.12.0).
 *
 * The engine reports one finding per contradicting pair of statements. When
 * a decision is restated in 270 comments and contradicted in 30, that is
 * 8,100 findings about ONE disagreement. A person rules on the disagreement,
 * not on each pair, so findings are grouped into conflicts: same detection
 * type, same question (predicate, subject, environment), same two answers.
 *
 * Grouping is a view over the engine's findings. It never changes a
 * finding, a verdict or a count: every finding belongs to exactly one group,
 * and a group is verified if any of its findings is.
 */
import type { ContradictionStatus, Finding, Proposition, Severity } from './types';

const SEVERITY_ORDER: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
/** Statements and evidence ids kept per side of a group summary. */
const SIDE_SAMPLE = 3;
const SIDE_EVIDENCE_SAMPLE = 10;
const STATEMENT_CHARS = 200;

export interface ConflictSide {
  /** The answer this side gives ("true", "false", an owner, a value). */
  answer: string;
  /** Up to three distinct statements making this claim, as written. */
  statements: string[];
  /** Up to ten evidence ids stating it. */
  evidenceIds: string[];
  /** How many distinct records state it. */
  evidenceCount: number;
}

export interface ConflictGroup {
  groupId: string;
  type: Finding['type'];
  status: ContradictionStatus;
  severity: Severity;
  /** The question the sides answer, e.g. `Does "data exports" need additional approval?`. */
  question: string;
  /**
   * The competing answers, two or more: "required" vs "not required", or
   * every owner named for the same component.
   */
  sides: ConflictSide[];
  findingCount: number;
  /** The group's most important finding: what to open, rule on or draft against. */
  representativeFindingId: string;
}

function fnv(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0');
}

const rankOf = (s: string) => {
  const i = SEVERITY_ORDER.indexOf(s as Severity);
  return i < 0 ? SEVERITY_ORDER.length : i;
};

/** Most important first: verified, then severity, then confidence; ties keep engine order. */
export function rankFindings(findings: Finding[]): Finding[] {
  return findings
    .map((f, i) => ({ f, i }))
    .sort(
      (x, y) =>
        Number(y.f.status === 'VERIFIED_CONTRADICTION') - Number(x.f.status === 'VERIFIED_CONTRADICTION') ||
        rankOf(x.f.severity) - rankOf(y.f.severity) ||
        (y.f.confidence ?? 0) - (x.f.confidence ?? 0) ||
        x.i - y.i,
    )
    .map((x) => x.f);
}

/** Canonical subject: lower-case content words, sorted, so word order does not split a group. */
function canonicalSubject(subject: string): string {
  return subject
    .toLowerCase()
    .split(/[^a-z0-9$]+/)
    .filter((w) => w.length > 2)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .sort()
    .join(' ');
}

/** The question a predicate asks, in plain words. */
export function questionFor(predicate: string, subject: string): string {
  const q = `"${subject}"`;
  switch (predicate) {
    case 'requiresAdditionalApproval':
      return `Does ${q} need additional approval?`;
    case 'approved':
      return `Is ${q} approved?`;
    case 'forbidden':
      return `Is ${q} forbidden?`;
    case 'releaseReady':
      return `Is ${q} ready to release?`;
    case 'owner':
      return `Who owns ${q}?`;
    default:
      return predicate.startsWith('value:')
        ? `What is the ${predicate.slice('value:'.length).replace(/-/g, ' ')} for ${q}?`
        : `${predicate} of ${q}?`;
  }
}

interface Side {
  answer: string;
  statements: string[];
  evidence: Set<string>;
}

/**
 * Group findings into conflicts. With the propositions the engine compared,
 * the key is the question and the two answers; a claim that cannot be
 * matched to a proposition falls back to its statement text, so nothing is
 * ever left ungrouped. Groups come back most important first.
 */
export function groupFindings(findings: Finding[], propositions: Proposition[] = []): ConflictGroup[] {
  const byClaim = new Map<string, Proposition>();
  for (const p of propositions) {
    const k = `${p.evidenceId}\u0000${p.originalText}`;
    if (!byClaim.has(k)) byClaim.set(k, p);
  }
  const ranked = rankFindings(findings);
  const groups = new Map<
    string,
    { type: Finding['type']; question: string; sides: Map<string, Side>; findings: Finding[] }
  >();

  for (const f of ranked) {
    const claims = f.competingClaims.slice(0, 2).map((c) => ({
      c,
      p: byClaim.get(`${c.evidenceId}\u0000${c.statement}`),
    }));
    const both = claims.length === 2 && claims.every((x) => x.p);
    const head = claims[0]?.p;
    // Conditions of both claims: a pair across two different thresholds is
    // its own question, not a restatement of either.
    const conditions = both
      ? [...new Set(claims.map((x) => x.p!.condition ?? ''))].filter(Boolean).sort()
      : [];
    const question = both
      ? `${questionFor(head!.predicate, head!.subject)}${conditions.length ? ` (when ${conditions.join(' / ')})` : ''}${head!.environment ? ` (in ${head!.environment})` : ''}`
      : `${f.type.replace(/_/g, ' ')}`;
    const answers = claims.map((x) =>
      both ? x.p!.object : x.c.statement.toLowerCase().replace(/\s+/g, ' ').trim(),
    );
    // Polarity conflicts have exactly two answers, so the question is the
    // key. Owners and values can disagree many ways at once; they are one
    // conflict per question too, with every named answer as a side.
    const key = both
      ? `${f.type}|${head!.predicate}|${canonicalSubject(head!.subject)}|${conditions.join('\u0000')}|${head!.environment ?? ''}`
      : `${f.type}|text|${[...answers].sort().join('\u0000')}`;
    let g = groups.get(key);
    if (!g) {
      g = { type: f.type, question, sides: new Map(), findings: [] };
      groups.set(key, g);
    }
    g.findings.push(f);
    claims.forEach((x, i) => {
      const answer = answers[i]!;
      let side = g!.sides.get(answer);
      if (!side) g!.sides.set(answer, (side = { answer, statements: [], evidence: new Set() }));
      side.evidence.add(x.c.evidenceId);
      const text = x.c.statement.slice(0, STATEMENT_CHARS);
      if (side.statements.length < SIDE_SAMPLE && !side.statements.includes(text)) side.statements.push(text);
    });
  }

  const out: ConflictGroup[] = [];
  for (const [key, g] of groups) {
    const rep = g.findings[0]!; // findings were added in rank order
    const sides = [...g.sides.values()].sort((a, b) => a.answer.localeCompare(b.answer));
    const summary = (s: Side): ConflictSide => ({
      answer: s.answer,
      statements: s.statements,
      evidenceIds: [...s.evidence].slice(0, SIDE_EVIDENCE_SAMPLE),
      evidenceCount: s.evidence.size,
    });
    out.push({
      groupId: `conflict_${fnv(key)}${fnv(`${key}#`)}`,
      type: g.type,
      status: g.findings.some((f) => f.status === 'VERIFIED_CONTRADICTION')
        ? 'VERIFIED_CONTRADICTION'
        : rep.status,
      severity: rep.severity,
      question: g.question,
      sides: sides.map(summary),
      findingCount: g.findings.length,
      representativeFindingId: rep.findingId,
    });
  }
  // Groups in rank order of their representatives (map insertion order).
  return out;
}

/**
 * Pick at most `cap` findings to store so that every conflict keeps its
 * representative before any conflict gets a second finding. Ranking alone
 * would let one heavily restated conflict fill the cap and hide another.
 */
export function selectFindings(findings: Finding[], groups: ConflictGroup[], cap: number): Finding[] {
  if (findings.length <= cap) return findings;
  const byId = new Map(findings.map((f) => [f.findingId, f]));
  const chosen = new Set<string>();
  for (const g of groups) {
    if (chosen.size >= cap) break;
    chosen.add(g.representativeFindingId);
  }
  for (const f of rankFindings(findings)) {
    if (chosen.size >= cap) break;
    chosen.add(f.findingId);
  }
  return rankFindings([...chosen].map((id) => byId.get(id)!).filter(Boolean));
}

/** Highest severity among findings (CRITICAL > HIGH > MEDIUM > LOW); LOW when none. */
export function maxSeverity(findings: Array<{ severity: string }>): Severity {
  let best = SEVERITY_ORDER.length - 1;
  for (const f of findings) best = Math.min(best, rankOf(f.severity));
  return SEVERITY_ORDER[best]!;
}
