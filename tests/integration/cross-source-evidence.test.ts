/**
 * Cross-source evidence: the decision lives in Confluence or in the parent
 * issue; the drift happens in a Jira comment. ContextCourt must read the
 * issue's context (as the user), cite both sides with their real source
 * system, skip what the user cannot read, and still stay quiet when the
 * sources do not actually conflict.
 */
import { describe, expect, it } from 'vitest';
import { investigateIssueCore } from '../../src/service/cases';
import { extractConfluencePageIds, storageToText } from '../../src/integrations/confluence';
import { FakeJiraFetcher, FakeKvs } from '../helpers/fakeKvs';

const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

function issue(
  key: string,
  description: string,
  comments: string[] = [],
  extra: Record<string, unknown> = {},
) {
  return {
    id: key,
    key,
    fields: {
      summary: `Summary of ${key}`,
      description: adf(description),
      status: { name: 'In Progress' },
      updated: '2026-12-01T00:00:00.000Z',
      labels: [],
      comment: {
        comments: comments.map((body, i) => ({
          author: { displayName: `Author ${i}` },
          created: `2026-12-0${i + 2}T00:00:00.000Z`,
          body: adf(body),
        })),
      },
      issuelinks: [],
      ...extra,
    },
  };
}

const ok = (json: unknown) => () => ({ ok: true, status: 200, json });

function confluencePage(id: string, title: string, storage: string) {
  return {
    id,
    title,
    body: { storage: { value: storage, representation: 'storage' } },
    version: { createdAt: '2026-11-15T00:00:00.000Z' },
    _links: { webui: `/spaces/CC/pages/${id}/${title.replace(/ /g, '+')}` },
  };
}

async function run(
  key: string,
  jira: FakeJiraFetcher,
  confluence: FakeJiraFetcher | null,
): Promise<Record<string, any>> {
  const kvs = new FakeKvs();
  return (await investigateIssueCore('cloud-1', 'user-1', key, {
    jiraFetcher: jira.fetch.bind(jira),
    kvs: kvs as never,
    confluenceFetcher: confluence ? confluence.fetch.bind(confluence) : null,
  })) as Record<string, any>;
}

describe('confluence adapter helpers', () => {
  it('extracts page ids from common Confluence URL shapes, de-duplicated', () => {
    expect(
      extractConfluencePageIds([
        'https://acme.atlassian.net/wiki/spaces/CC/pages/98765/Refund+policy',
        'see https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=12345 too',
        'https://acme.atlassian.net/wiki/spaces/CC/pages/98765/Refund+policy?focus=1',
        'https://acme.atlassian.net/browse/PAY-1',
      ]),
    ).toEqual(['98765', '12345']);
  });

  it('turns storage format into one sentence per block and drops macro parameters', () => {
    const text = storageToText(
      '<h1>Decision</h1><p>Refunds over $500 require finance approval.</p>' +
        '<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter></ac:structured-macro>' +
        '<ul><li>Owner: finance &amp; risk</li></ul>',
    );
    expect(text).toBe('Decision.\nRefunds over $500 require finance approval.\nOwner: finance & risk.');
  });
});

describe('cross-source contradiction detection', () => {
  it('Confluence decision page vs Jira comment → verified contradiction citing both systems', async () => {
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-200\/remotelink$/,
        respond: ok([
          {
            object: {
              url: 'https://acme.atlassian.net/wiki/spaces/CC/pages/98765/Refund+policy',
              title: 'Refund policy',
            },
            application: { type: 'com.atlassian.confluence' },
          },
        ]),
      },
      {
        match: /\/issue\/PAY-200\?/,
        respond: ok(
          issue('PAY-200', 'Implement the vendor refund flow.', [
            'Clarification from the team: refunds over $500 do not require finance approval.',
          ]),
        ),
      },
    ]);
    const confluence = new FakeJiraFetcher([
      {
        match: /\/wiki\/api\/v2\/pages\/98765\?body-format=storage$/,
        respond: ok(
          confluencePage(
            '98765',
            'Refund policy 2026',
            '<h2>Decision</h2><p>Refunds over $500 require finance approval.</p>',
          ),
        ),
      },
    ]);

    const res = await run('PAY-200', jira, confluence);
    expect(res.status).toBe('VERIFIED_CONTRADICTION');
    expect(res.sources.confluencePages).toEqual([
      { id: '98765', title: 'Refund policy 2026', webPath: '/spaces/CC/pages/98765/Refund+policy+2026' },
    ]);
    const systems = new Set(res.findings[0].provenance.map((p: { sourceSystem: string }) => p.sourceSystem));
    expect(systems).toEqual(new Set(['jira', 'confluence']));
    // Confluence was read through the injected (user-scoped) transport only.
    expect(confluence.calls.map((c) => c.path)).toEqual(['/wiki/api/v2/pages/98765?body-format=storage']);
  });

  it('decision in the parent issue vs comment on the child → contradiction', async () => {
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-10\?/,
        respond: ok(issue('PAY-10', 'High-value transfers require approval from the controller.')),
      },
      {
        match: /\/issue\/PAY-11\?/,
        respond: ok(
          issue(
            'PAY-11',
            'Ship the transfer screen.',
            ['This high-value transfer does not require approval.'],
            {
              parent: { key: 'PAY-10' },
            },
          ),
        ),
      },
    ]);
    const res = await run('PAY-11', jira, null);
    expect(['VERIFIED_CONTRADICTION', 'POTENTIAL_CONTRADICTION']).toContain(res.status);
    expect(res.sources.linkedIssues).toEqual([
      { key: 'PAY-10', summary: 'Summary of PAY-10', relation: 'parent of PAY-11' },
    ]);
    const objects = res.findings[0].provenance.map((p: { sourceObjectId: string }) => p.sourceObjectId);
    expect(objects.some((o: string) => o.startsWith('PAY-10'))).toBe(true);
  });

  it('a page the user cannot read is skipped and reported — never guessed', async () => {
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-300\?/,
        respond: ok(
          issue(
            'PAY-300',
            'Decision recorded at https://acme.atlassian.net/wiki/spaces/SEC/pages/555/Secret',
            ['Refunds over $500 do not require finance approval.'],
          ),
        ),
      },
    ]);
    const confluence = new FakeJiraFetcher([
      { match: /pages\/555/, respond: () => ({ ok: false, status: 403, json: { message: 'forbidden' } }) },
    ]);
    const res = await run('PAY-300', jira, confluence);
    expect(res.sources.confluencePages).toEqual([]);
    expect(res.sources.skipped).toContainEqual({
      source: 'confluence',
      id: '555',
      reason: 'access restricted',
    });
    expect(res.status).not.toBe('VERIFIED_CONTRADICTION');
  });

  it('stays quiet when the sources talk about disjoint amounts', async () => {
    const jira = new FakeJiraFetcher([
      {
        match: /\/issue\/PAY-400\?/,
        respond: ok(
          issue('PAY-400', 'See https://acme.atlassian.net/wiki/spaces/CC/pages/777/Thresholds', [
            'Transfers under $1,000 do not require approval.',
          ]),
        ),
      },
    ]);
    const confluence = new FakeJiraFetcher([
      {
        match: /pages\/777/,
        respond: ok(confluencePage('777', 'Thresholds', '<p>Transfers over $10,000 require approval.</p>')),
      },
    ]);
    const res = await run('PAY-400', jira, confluence);
    expect(res.sources.confluencePages).toHaveLength(1);
    expect(res.status).not.toBe('VERIFIED_CONTRADICTION');
    expect(res.status).not.toBe('POTENTIAL_CONTRADICTION');
  });

  it('a site without Confluence (fetcher disabled) still analyzes the issue itself', async () => {
    const jira = new FakeJiraFetcher([
      { match: /\/issue\/PAY-142\?/, respond: ok(FakeJiraFetcher.issueResponse('PAY-142')) },
    ]);
    const res = await run('PAY-142', jira, null);
    expect(res.status).toBe('VERIFIED_CONTRADICTION');
    expect(res.sources.confluencePages).toEqual([]);
  });
});

describe('health probes Confluence as the user', () => {
  it('reports Confluence as available, not installed, or restricted — never assumed', async () => {
    const { healthCore } = await import('../../src/service/cases');
    const jiraOk = new FakeJiraFetcher([{ match: /myself/, respond: ok({ accountId: 'u' }) }]);
    const cases: Array<[number, string]> = [
      [200, 'available'],
      [404, 'not-installed'],
      [403, 'unavailable'],
      [503, 'degraded'],
    ];
    for (const [status, expected] of cases) {
      const conf = new FakeJiraFetcher([
        {
          match: /\/wiki\/api\/v2\/spaces/,
          respond: () => ({ ok: status === 200, status, json: { results: [] } }),
        },
      ]);
      const h = await healthCore(jiraOk.fetch.bind(jiraOk), conf.fetch.bind(conf));
      expect(h.integrations.confluence).toBe(expected);
      expect(h.integrations.jira).toBe('available');
      // No host-product agent is wired into the standalone app, and none is claimed.
      expect(h.integrations.rovoAgent).toBe('not-wired');
      expect(h.integrations.mcp).toBe('not-wired');
    }
  });
});
