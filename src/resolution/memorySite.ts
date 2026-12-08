/**
 * An in-memory Jira + Confluence site (0.10.0).
 *
 * Implements exactly the REST calls ContextCourt makes, over mutable state, so
 * the sandbox, the resolution benchmark and the tests run the REAL adapters,
 * evidence builder, execution and re-hearing code: a write changes the world,
 * and the next read sees the change. Nothing here is a shortcut around the
 * production path — it stands in for the network only.
 */
import type { ConfluenceFetcher } from '../integrations/confluence';
import type { JiraFetcher } from '../integrations/jira';
import { adfToText, textToAdfDoc } from '../integrations/adf';

export interface SiteComment {
  id: string;
  author: string;
  created: string;
  body: string;
}

export interface SiteIssue {
  key: string;
  summary: string;
  description: string | null;
  updated: string;
  comments: SiteComment[];
  /** Keys of issues linked with a plain "Relates" link. */
  links: string[];
  /** Confluence page ids linked from the issue (remote links). */
  pages: string[];
  /** The reading user cannot see this issue (403). */
  restricted?: boolean;
}

export interface SitePage {
  id: string;
  title: string;
  text: string;
  updatedAt: string;
  restricted?: boolean;
}

type Res = { ok: boolean; status: number; json: unknown };
const ok = (json: unknown, status = 200): Res => ({ ok: true, status, json });
const fail = (status: number): Res => ({ ok: false, status, json: { errorMessages: [`status ${status}`] } });

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export class MemorySite {
  readonly issues = new Map<string, SiteIssue>();
  readonly pages = new Map<string, SitePage>();
  /** Every write, in order (method + path). */
  readonly writes: Array<{ method: string; path: string }> = [];
  private seq = 1000;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  addIssue(
    issue: Omit<SiteIssue, 'comments' | 'links' | 'pages' | 'updated'> & Partial<SiteIssue>,
  ): SiteIssue {
    const full: SiteIssue = {
      comments: [],
      links: [],
      pages: [],
      updated: this.clock().toISOString(),
      ...issue,
    };
    this.issues.set(full.key, full);
    return full;
  }

  addPage(page: SitePage): SitePage {
    this.pages.set(page.id, page);
    return page;
  }

  addComment(key: string, body: string, author = 'Teammate'): SiteComment {
    const issue = this.issues.get(key);
    if (!issue) throw new Error(`no issue ${key}`);
    const comment = { id: String(++this.seq), author, created: this.clock().toISOString(), body };
    issue.comments.push(comment);
    issue.updated = comment.created;
    return comment;
  }

  private issueJson(issue: SiteIssue) {
    return {
      id: issue.key.replace(/\D/g, ''),
      key: issue.key,
      fields: {
        summary: issue.summary,
        description: issue.description ? textToAdfDoc(issue.description) : null,
        status: { name: 'In Progress' },
        updated: issue.updated,
        labels: [],
        comment: {
          comments: issue.comments.map((c) => ({
            id: c.id,
            author: { displayName: c.author },
            created: c.created,
            body: textToAdfDoc(c.body),
          })),
        },
        issuelinks: issue.links.map((key) => ({
          type: { name: 'Relates' },
          outwardIssue: { key, fields: { summary: this.issues.get(key)?.summary ?? null } },
        })),
        parent: null,
        reporter: { displayName: 'Reporter' },
      },
    };
  }

  readonly jira: JiraFetcher = async (path, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const m = /^\/rest\/api\/3\/issue\/([^/?]+)(\/comment|\/remotelink)?(?:\?.*)?$/.exec(path);
    if (method !== 'GET') this.writes.push({ method, path });
    if (!m) return fail(404);
    const issue = this.issues.get(decodeURIComponent(m[1]!));
    if (!issue) return fail(404);
    if (issue.restricted) return fail(403);
    const sub = m[2];
    if (method === 'GET' && !sub) return ok(this.issueJson(issue));
    if (method === 'GET' && sub === '/remotelink') {
      return ok(
        issue.pages.map((id) => ({
          object: {
            url: `https://example.atlassian.net/wiki/spaces/DEC/pages/${id}/Decision`,
            title: this.pages.get(id)?.title ?? 'Page',
          },
          application: { type: 'com.atlassian.confluence' },
        })),
      );
    }
    if (method === 'POST' && sub === '/comment') {
      const c = this.addComment(issue.key, adfToText(init?.body), 'ContextCourt (as approver)');
      return ok({ id: c.id }, 201);
    }
    if (method === 'PUT' && !sub) {
      const description = (init?.body as { fields?: { description?: unknown } })?.fields?.description;
      if (description === undefined) return fail(400);
      issue.description = adfToText(description) || null;
      issue.updated = this.clock().toISOString();
      return ok(null, 204);
    }
    return fail(405);
  };

  readonly confluence: ConfluenceFetcher = async (path) => {
    const m = /^\/wiki\/api\/v2\/pages\/(\d+)/.exec(path);
    const page = m ? this.pages.get(m[1]!) : undefined;
    if (!page) return fail(404);
    if (page.restricted) return fail(403);
    return ok({
      id: page.id,
      title: page.title,
      body: { storage: { value: `<p>${escapeHtml(page.text)}</p>` } },
      version: { createdAt: page.updatedAt },
      _links: { webui: `/spaces/DEC/pages/${page.id}` },
    });
  };
}
