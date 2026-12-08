/**
 * Atlassian Document Format (ADF) → plain text extraction.
 *
 * Jira REST v3 returns `description` and comment `body` as ADF documents,
 * not strings. Evidence extraction must see the real text; a silently-empty
 * description would disable contradiction detection entirely.
 *
 * ADF spec: https://developer.atlassian.com/cloud/jira/platform/documents/
 * Marks (links, bold, …) are dropped; text content of paragraph, heading,
 * list, code and similar nodes is kept. Unknown node types are traversed
 * defensively rather than throwing.
 */

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
}

/** Extract readable text from an ADF document. Returns '' for non-objects. */
export function adfToText(value: unknown): string {
  if (typeof value === 'string') return value; // tolerate plain strings defensively
  if (!isAdfNode(value)) return '';
  const lines: string[] = [];
  walk(value, lines);
  return lines
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n');
}

function isAdfNode(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Depth-first walk. Inline `text` children concatenate onto the current line;
 * a block child starts a new line. `fresh` marks whether the next inline text
 * must open a new line.
 */
function walk(node: AdfNode, lines: string[]): void {
  let fresh = true;
  if (!Array.isArray(node.content)) return;
  for (const child of node.content) {
    if (!child) continue;
    if (typeof child.text === 'string') {
      if (fresh || lines.length === 0) lines.push(child.text);
      else lines[lines.length - 1] = `${lines[lines.length - 1]}${child.text}`;
      fresh = false;
    } else {
      walk(child, lines);
      fresh = true;
    }
  }
}

/** True when a field value is an ADF document (object with a type). */
export function isAdfDocument(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).type === 'string'
  );
}

/**
 * Plain text → ADF document, for Jira REST v3 write payloads
 * (issue creation, comments). Empty input yields an empty document.
 */
export function textToAdfDoc(text: string): Record<string, unknown> {
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((p) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: p }],
    })),
  };
}

/**
 * Replace one sentence inside an ADF document (0.10.0, `correct_requirement`).
 * Safe by refusal: the sentence must occur exactly once in the whole document
 * and lie entirely inside one text node, so marks, links and structure around
 * it are untouched. Anything else is refused, never approximated.
 */
export function replaceTextInAdf(
  doc: unknown,
  find: string,
  replace: string,
): { ok: true; doc: Record<string, unknown> } | { ok: false; reason: string } {
  if (!isAdfDocument(doc)) return { ok: false, reason: 'the description is not an ADF document' };
  if (!find) return { ok: false, reason: 'nothing to replace' };
  const copy = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  const hits: Array<{ text: string; node: { text: string } }> = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: unknown; text?: unknown; content?: unknown };
    if (n.type === 'text' && typeof n.text === 'string' && n.text.includes(find)) {
      hits.push({ text: n.text, node: n as { text: string } });
    }
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(copy);
  const occurrences = hits.reduce((sum, h) => sum + (h.text.split(find).length - 1), 0);
  if (occurrences === 0) {
    const whole = adfToText(doc);
    return {
      ok: false,
      reason: whole.includes(find)
        ? 'the sentence spans formatting; correct it by hand'
        : 'the sentence is no longer in the description',
    };
  }
  if (occurrences > 1) return { ok: false, reason: 'the sentence occurs more than once; correct it by hand' };
  hits[0]!.node.text = hits[0]!.text.replace(find, replace);
  return { ok: true, doc: copy };
}
