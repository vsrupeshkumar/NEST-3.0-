/**
 * Layer B — claim normalization.
 *
 * Deterministic pattern extraction that turns extracted evidence text into
 * normalized propositions. Pattern extraction is an interpretation, not
 * verified truth: every proposition keeps `inferred` and a pointer to its
 * evidence record so downstream verification can re-check provenance.
 *
 * Never invents missing numeric values or conditions: a `condition` is only
 * set when an explicit amount is written in the same sentence.
 *
 * Matching runs on a lightly normalized copy of each sentence (contractions
 * expanded, thousands separators removed); `originalText` always preserves
 * the source wording exactly.
 */
import type { EvidenceRecord, Proposition } from './types';
import { extractCondition, formatCondition, parseAmount } from './conditions';

let propositionCounter = 0;
function nextPropositionId(): string {
  propositionCounter += 1;
  return `prop_${propositionCounter.toString(36).padStart(8, '0')}`;
}

/** Reset the id sequence — used by tests to make assertions deterministic. */
export function resetPropositionIds(): void {
  propositionCounter = 0;
}

/** Every "… variant" attribute is one canonical attribute: which variant ships. */
const VARIANT_ATTR = /\bvariant$/i;

/** Subject used when a claim does not name what it is about. */
export const UNSPECIFIED_SUBJECT = 'unspecified-subject';

interface Pattern {
  /** Predicate name. `value` patterns become `value:<attr>`. */
  predicate: string;
  /** Fixed object (polarity). Omitted when the `val` named group supplies it. */
  polarity?: string;
  /**
   * Regex over the normalized sentence. Optional named groups:
   *   subj — explicit subject (otherwise taken from the text before the match)
   *   val  — object value (owner name, attribute value)
   *   attr — attribute name for `value` patterns
   */
  re: RegExp;
  /** Affirmative patterns are skipped when a negator immediately precedes them. */
  affirmative?: boolean;
}

/**
 * An owner reference: "@alice", "alice.smith", "the Core team", "Platform team",
 * or a PII pseudonym.
 * A leading article is never captured as the owner's name.
 */
// A PII pseudonym ("[email:1a2b3c]", see security/pii.ts) is an owner too:
// redaction must not hide who owns what.
const OWNER = String.raw`(?:the\s+)?(?<val>\[[a-z]+:[0-9a-f]{6}\]|@?[\w.-]+(?:\s+(?:team|squad|guild|group))?)`;

const APPROVAL_QUALIFIER = String.raw`(?:any\s+)?(?:additional\s+|further\s+|extra\s+|secondary\s+|second\s+)?`;

/**
 * Who approves, when named before the noun: "finance approval", "legal
 * sign-off". A closed list — an open "\w+" would let any adjective turn a
 * sentence into an approval rule.
 */
const APPROVER_ROLE = String.raw`(?:(?:finance|financial|controller|manager|management|managerial|legal|security|compliance|risk|cfo|ceo|cto|director|executive|board|lead|owner|customer|qa|product|budget|dual|two-person)\s+)?`;

/** The approval noun and its synonyms ("sign-off" was a documented miss). */
const APPROVAL_NOUN = String.raw`(?:approvals?|sign-?offs?|sign\s+offs?)`;

/**
 * Ordered pattern table — first match per sentence wins. Negations come
 * before affirmatives so "does not require additional approval" can never be
 * captured by "require additional approval".
 */
const PATTERNS: Pattern[] = [
  // --- Single-valued attributes ("the approval threshold for X is $10,000") ---
  {
    predicate: 'value',
    re: /\b(?<attr>approval\s+threshold|approval\s+limit|spending\s+limit|threshold|limit|retention\s+period|deadline|due\s+date|target\s+date|release\s+date|sla|(?:winning|rollout|default|shipped|chosen|selected)\s+variant)\s+(?:for|of)\s+(?<subj>[^;:]+?)\s+(?:is|will\s+be|=)\s+(?<val>[^;]+?)\s*$/i,
  },
  // Experiment decisions in action form: "we are shipping variant A of the
  // checkout button". Same canonical attribute as "the winning variant for X
  // is B" (see VARIANT_ATTR), so shipping the loser is a value conflict.
  {
    predicate: 'value:variant',
    re: /\b(?:ship(?:s|ping)?|roll(?:s|ing)?\s+out|launch(?:es|ing)?|go(?:es|ing)?\s+with|keep(?:s|ing)?)\s+variant\s+(?<val>[a-z0-9_-]{1,24})\s+(?:of|for)\s+(?<subj>[^;:]+?)\s*$/i,
    affirmative: true,
  },

  // --- Ownership ---
  { predicate: 'owner', re: new RegExp(String.raw`\bowner\s+of\s+(?<subj>[^;:]+?)\s+is\s+${OWNER}`, 'i') },
  { predicate: 'owner', re: new RegExp(String.raw`\b(?:is|are)\s+owned\s+by\s+${OWNER}`, 'i') },
  { predicate: 'owner', re: new RegExp(String.raw`\b(?:owner|responsible)\s*(?::|\bis\b)\s*${OWNER}`, 'i') },

  // --- Negated approval requirement ---
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'false',
    re: new RegExp(
      String.raw`\b(?:does|do|did|will|should|would)\s+not\s+(?:require|need)\s+(?:an?\s+)?${APPROVAL_QUALIFIER}${APPROVER_ROLE}${APPROVAL_NOUN}\b`,
      'i',
    ),
  },
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'false',
    re: new RegExp(
      String.raw`\b(?:never|no\s+longer)\s+(?:requires?|needs?)\s+(?:an?\s+)?${APPROVAL_QUALIFIER}${APPROVER_ROLE}${APPROVAL_NOUN}\b`,
      'i',
    ),
  },
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'false',
    re: /\bno\s+(?:additional\s+|further\s+|extra\s+)?approvals?\s+(?:is\s+|are\s+)?(?:required|needed|necessary)\b/i,
  },
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'false',
    re: /\b(?:is|are)\s+(?:exempt\s+from|not\s+subject\s+to)\s+(?:additional\s+)?approvals?\b/i,
  },

  // --- Negated approval state ---
  {
    predicate: 'approved',
    polarity: 'false',
    re: /\b(?:was|were|is|are|has|have)\s+(?:not|never)\s+(?:yet\s+)?(?:been\s+)?approved\b/i,
  },
  { predicate: 'approved', polarity: 'false', re: /\bnot\s+yet\s+approved\b/i },

  // --- Prohibition ---
  { predicate: 'forbidden', polarity: 'true', re: /\b(?:must\s+not|must\s+never|shall\s+not)\b/i },
  {
    predicate: 'forbidden',
    polarity: 'true',
    re: /\b(?:is|are)\s+(?:prohibited|forbidden|banned|not\s+(?:allowed|permitted)|never\s+(?:allowed|permitted))\b/i,
  },

  // --- Release blocked / not ready ---
  {
    predicate: 'releaseReady',
    polarity: 'false',
    re: /\bblocks?\s+(?:the\s+)?release\s+of\s+(?:the\s+)?(?<subj>[^;,]+)/i,
  },
  {
    predicate: 'releaseReady',
    polarity: 'false',
    re: /\brelease\s+of\s+(?:the\s+)?(?<subj>[^;,]+?)\s+(?:is|are)\s+(?:blocked|on\s+hold)\b/i,
  },
  // "X is not ready for release" is tried before "release is blocked" so the
  // word "release" inside a subject ("the production release ...") is never
  // mistaken for the operator.
  { predicate: 'releaseReady', polarity: 'false', re: /\bnot\s+ready\s+for\s+release\b/i },
  {
    predicate: 'releaseReady',
    polarity: 'false',
    re: /\brelease\s+(?:is\s+)?(?:blocked|not\s+approved|on\s+hold)\b/i,
  },

  // --- Affirmative approval requirement ---
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'true',
    re: /\bmust\s+(?:be\s+)?(?:additionally\s+|further\s+)?approv(?:e|ed)\b/i,
    affirmative: true,
  },
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'true',
    re: /\b(?:requires?|needs?)\s+(?:an?\s+)?(?:additional|secondary|second|further)\s+approvals?\b/i,
    affirmative: true,
  },
  {
    predicate: 'requiresAdditionalApproval',
    polarity: 'true',
    re: /\b(?:requires?|needs?)\s+approvals?\s+from\b/i,
    affirmative: true,
  },
  {
    // "require finance approval", "requires approval.", "need legal sign-off"
    predicate: 'requiresAdditionalApproval',
    polarity: 'true',
    re: new RegExp(String.raw`\b(?:requires?|needs?)\s+(?:an?\s+)?${APPROVER_ROLE}${APPROVAL_NOUN}\b`, 'i'),
    affirmative: true,
  },

  // --- Affirmative approval state / permission ---
  {
    predicate: 'approved',
    polarity: 'true',
    re: /\b(?:was|were|has\s+been|have\s+been|is|are)\s+approved\b/i,
    affirmative: true,
  },
  {
    predicate: 'forbidden',
    polarity: 'false',
    re: /\b(?:is|are)\s+(?:permitted|allowed)\b/i,
    affirmative: true,
  },

  // --- Supersession (direction matters: see contradiction.ts) ---
  {
    predicate: 'supersededBy',
    polarity: 'true',
    re: /\b(?:is|was|were|has\s+been|have\s+been)\s+superseded\b/i,
  },
  { predicate: 'supersedes', polarity: 'true', re: /\bsupersedes\b/i },

  // --- Release ready ---
  {
    predicate: 'releaseReady',
    polarity: 'true',
    re: /\b(?:is\s+|are\s+)?ready\s+for\s+release\b/i,
    affirmative: true,
  },
  {
    predicate: 'releaseReady',
    polarity: 'true',
    re: /\brelease\s+(?:is\s+)?(?:approved|ready)\b/i,
    affirmative: true,
  },
  { predicate: 'blocksRelease', polarity: 'true', re: /\bblocks?\s+(?:the\s+)?release\b/i },
  { predicate: 'blockedBy', polarity: 'true', re: /\bblocked\s+by\b/i },
];

// ---------------------------------------------------------------------------
// Sentence pre-normalization (matching copy only)
// ---------------------------------------------------------------------------

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bcan['’]t\b/gi, 'cannot'],
  [/\bwon['’]t\b/gi, 'will not'],
  [/\bshan['’]t\b/gi, 'shall not'],
  [/\b(\w+)n['’]t\b/gi, '$1 not'],
];

function normalizeForMatching(sentence: string): string {
  let s = sentence;
  for (const [re, rep] of CONTRACTIONS) s = s.replace(re, rep);
  s = s.replace(/(\d),(?=\d{3}\b)/g, '$1'); // 10,000 → 10000
  s = s.replace(/[.!]+\s*$/, ''); // sentence-final punctuation
  return s.trim();
}

/**
 * Sentence-level negation ("it is not true that X is approved") flips a claim
 * in ways a pattern table cannot represent safely — such sentences are skipped
 * rather than risk reading them with the wrong polarity.
 */
const SENTENCE_NEGATION =
  /\b(?:it\s+is\s+(?:not|false|untrue)\s+(?:true\s+|the\s+case\s+)?that|it\s+is\s+not\s+the\s+case\s+that|contrary\s+to\s+(?:the\s+)?claim)\b/i;

/** Negators that turn an affirmative pattern into its opposite. */
const NEGATOR_BEFORE = /\b(?:not|never|no\s+longer|nor)\s+(?:\w+\s+)?$/i;

// ---------------------------------------------------------------------------
// Subject extraction
// ---------------------------------------------------------------------------

const DETERMINER = /^(?:the|a|an|this|that|these|those|all|any|every|each|our|its|their|some)\s+/i;
const TRAILING_FUNCTION =
  /\s+(?:is|are|was|were|be|been|has|have|had|must|should|shall|will|would|can|may|might|does|do|did|it|they|never|not|no|longer|also|still|now|currently|always|only|then|of|for|with|at|in|on|to|by|from)$/i;
const CLAUSE_BOUNDARY =
  /[,;:—–]|\b(?:and|but|or|so|because|while|which|whereas|although|though|however|since|if|when)\b/gi;
const VERBISH = new Set([
  'is',
  'are',
  'was',
  'were',
  'be',
  'must',
  'should',
  'shall',
  'will',
  'would',
  'can',
  'may',
  'might',
  'does',
  'do',
  'did',
  'has',
  'have',
  'had',
  'requires',
  'require',
  'needs',
  'need',
  'follows',
  'follow',
  'uses',
  'use',
  'gets',
  'got',
  'goes',
  'went',
  'remains',
  'stays',
  'becomes',
  'became',
  'relies',
  'rely',
  'skips',
  'skip',
  'bypasses',
  'bypass',
  'ignores',
  'ignore',
]);

function cleanSubject(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s
      .replace(DETERMINER, '')
      .replace(TRAILING_FUNCTION, '')
      .replace(/[\s"'`()[\]]+$/, '')
      .trim();
  }
  const words = s.split(' ').filter(Boolean);
  return words.slice(-6).join(' ').toLowerCase();
}

/** Leading noun phrase of a sentence: words up to the first verb-like token. */
function leadingNounPhrase(sentence: string): string {
  const words = sentence.replace(DETERMINER, '').split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    if (VERBISH.has(w.toLowerCase())) break;
    out.push(w);
    if (out.length >= 6) break;
  }
  return cleanSubject(out.join(' '));
}

/**
 * Subject phrase for a match: the noun phrase immediately before the operator
 * within its clause. When the operator opens a coordinated verb phrase
 * ("X follows the old policy and does not require approval"), fall back to
 * the sentence's leading noun phrase. A claim with nothing before it
 * ("No additional approval required.") gets the explicit unspecified subject.
 */
function extractSubject(sentence: string, matchIndex: number, conditionPhrase: string | null): string {
  let before = sentence.slice(0, matchIndex);
  if (conditionPhrase) before = before.replace(conditionPhrase, ' ');
  if (!before.trim()) return UNSPECIFIED_SUBJECT;

  let lastBoundaryEnd = -1;
  for (const m of before.matchAll(CLAUSE_BOUNDARY)) lastBoundaryEnd = (m.index ?? 0) + m[0].length;
  const segment = cleanSubject(lastBoundaryEnd >= 0 ? before.slice(lastBoundaryEnd) : before);
  if (segment) return segment;
  if (lastBoundaryEnd >= 0) {
    const lead = leadingNounPhrase(conditionPhrase ? sentence.replace(conditionPhrase, ' ') : sentence);
    if (lead) return lead;
  }
  return UNSPECIFIED_SUBJECT;
}

// ---------------------------------------------------------------------------
// Value normalization
// ---------------------------------------------------------------------------

const DURATION = /^(\d+(?:\.\d+)?)\s*(hours?|hrs?|days?|weeks?|wks?)$/i;

/** Canonical form of an attribute value so "$10k" and "$10,000" compare equal. */
export function normalizeValue(raw: string): string {
  const v = raw
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase();
  const dur = v.match(DURATION);
  if (dur) {
    const n = Number(dur[1]);
    const unit = dur[2]!;
    const days = unit.startsWith('h') ? n / 24 : unit.startsWith('w') ? n * 7 : n;
    return `${days} days`;
  }
  if (
    /^(?:[$€£]\s?)?\d[\d,]*(?:\.\d+)?\s*(?:k|m|thousand|million)?(?:\s*(?:usd|eur|gbp|dollars|euros|pounds))?$/i.test(
      v,
    )
  ) {
    const n = parseAmount(v);
    if (n !== null) return String(n);
  }
  return v.replace(/^@/, '').replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Normalize a single evidence record's extracted text into propositions. */
export function normalizeEvidence(evidence: EvidenceRecord): Proposition[] {
  const propositions: Proposition[] = [];
  for (const original of splitSentences(evidence.extractedText)) {
    // A question is not a claim: "Does this transfer require approval?"
    if (original.endsWith('?')) continue;
    const sentence = normalizeForMatching(original);
    if (SENTENCE_NEGATION.test(sentence)) continue;

    for (const p of PATTERNS) {
      const m = sentence.match(p.re);
      if (!m) continue;
      const index = m.index ?? 0;
      if (p.affirmative && NEGATOR_BEFORE.test(sentence.slice(Math.max(0, index - 30), index))) continue;

      const groups = m.groups ?? {};
      const cond = extractCondition(sentence);
      const subject = groups.subj
        ? cleanSubject(cond ? groups.subj.replace(cond.phrase, ' ') : groups.subj) || UNSPECIFIED_SUBJECT
        : extractSubject(sentence, index, cond?.phrase ?? null);

      const predicate =
        p.predicate === 'value' && groups.attr
          ? VARIANT_ATTR.test(groups.attr)
            ? 'value:variant'
            : `value:${groups.attr.toLowerCase().replace(/\s+/g, '-')}`
          : p.predicate;
      const object = groups.val !== undefined ? normalizeValue(groups.val) : (p.polarity ?? 'true');

      propositions.push({
        id: nextPropositionId(),
        subject,
        predicate,
        object,
        originalText: original,
        // Attribute values carry their number in `object`; a condition there
        // would double-count it.
        condition: cond && !predicate.startsWith('value:') ? formatCondition(cond.condition) : null,
        evidenceId: evidence.id,
        sourceSystem: evidence.sourceSystem,
        sourceObjectId: evidence.sourceObjectId,
        inferred: false,
      });
      break; // one predicate per sentence — keep normalization conservative
    }
  }
  return propositions;
}

/** Normalize multiple records; preserves input order for stable ids. */
export function normalizeAll(evidence: EvidenceRecord[]): Proposition[] {
  return evidence.flatMap(normalizeEvidence);
}
