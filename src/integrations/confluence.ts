/**
 * Confluence integration adapter (decision pages as evidence).
 *
 * Teams record decisions in Confluence and do the work in Jira. ContextCourt
 * reads the Confluence pages an issue links to — Jira remote links and
 * Confluence page URLs in the issue text — and treats them as evidence with
 * Confluence provenance.
 *
 * Production transport: api.asUser().requestConfluence, so a user only ever
 * sees pages they can already read (scope `read:page:confluence`). A page the
 * user cannot read is skipped and counted, never guessed. The transport is
 * injected so the adapter is testable without network access.
 */
import type { JiraFetcher } from './jira';

/** Same minimal transport shape as Jira (path relative to the site). */
export type ConfluenceFetcher = JiraFetcher;

export interface ConfluencePage {
  id: string;
  title: string;
  /** Plain text extracted from the storage-format body. */
  text: string;
  /** Last version timestamp (ISO) — used as the evidence's source time. */
  updatedAt: string;
  /** Web path for citation, e.g. /spaces/CC/pages/123/Refund+policy. */
  webPath: string | null;
}

export class ConfluenceApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ConfluenceApiError';
  }
}

const PAGE_ID_RE = /^\d{1,19}$/;

/**
 * Confluence page ids referenced by URLs. Recognizes
 *   …/wiki/spaces/KEY/pages/123456/Title
 *   …/wiki/pages/viewpage.action?pageId=123456
 *   …/wiki/spaces/KEY/pages/edit-v2/123456
 * Order-preserving and de-duplicated.
 */
export function extractConfluencePageIds(urls: string[]): string[] {
  const out: string[] = [];
  const patterns = [
    /\/wiki\/spaces\/[^/\s]+\/pages\/(?:edit-v2\/)?(\d{1,19})/g,
    /\/wiki\/pages\/viewpage\.action\?pageId=(\d{1,19})/g,
  ];
  for (const url of urls) {
    for (const re of patterns) {
      for (const m of url.matchAll(re)) {
        const id = m[1]!;
        if (!out.includes(id)) out.push(id);
      }
    }
  }
  return out;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
  '&rsquo;': '’',
  '&lsquo;': '‘',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&ndash;': '–',
  '&mdash;': '—',
};

/**
 * Confluence storage format (XHTML + ac: macros) → plain text with sentence
 * boundaries preserved at block elements, so the normalizer sees one claim
 * per sentence. Macro parameters are dropped; macro bodies keep their text.
 */
export function storageToText(storage: string): string {
  return storage
    .replace(/<ac:parameter[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ')
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/tr|\/div|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((line) => (/[.!?:]$/.test(line) ? line : `${line}.`))
    .join('\n');
}

export class ConfluenceAdapter {
  constructor(private readonly fetcher: ConfluenceFetcher) {}

  /** GET one page (v2 API) with its storage body. */
  async getPage(id: string): Promise<ConfluencePage> {
    if (!PAGE_ID_RE.test(id)) throw new ConfluenceApiError(400, `invalid page id: ${JSON.stringify(id)}`);
    const res = await this.fetcher(`/wiki/api/v2/pages/${id}?body-format=storage`);
    if (!res.ok) throw new ConfluenceApiError(res.status, `Confluence API error ${res.status} on page ${id}`);
    const d = (res.json ?? {}) as {
      id?: unknown;
      title?: unknown;
      body?: { storage?: { value?: unknown } };
      version?: { createdAt?: unknown };
      _links?: { webui?: unknown };
    };
    return {
      id: String(d.id ?? id),
      title: String(d.title ?? ''),
      text: storageToText(typeof d.body?.storage?.value === 'string' ? d.body.storage.value : ''),
      updatedAt: typeof d.version?.createdAt === 'string' ? d.version.createdAt : '',
      webPath: typeof d._links?.webui === 'string' ? d._links.webui : null,
    };
  }
}
