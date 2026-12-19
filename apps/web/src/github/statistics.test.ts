import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_TOKEN, createFakeFetch } from '../testing/fakeFetch.ts';
import { GitHubApiError } from './client.ts';
import {
  loadContributorStatistics,
  loadWeeklyCommitActivity,
  parseContributorActivity,
  parseWeeklyCommitActivity,
} from './statistics.ts';

const GH = 'https://api.github.com';
const REPOSITORY = { owner: 'octo', name: 'alpha' };

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubNetwork(path: string, respond: () => Response) {
  const net = createFakeFetch({ [`GET ${GH}${path}`]: respond });
  vi.stubGlobal('fetch', net.fetch);
  return net;
}

describe('parseWeeklyCommitActivity', () => {
  it('validates weekly buckets and retains only documented fields', () => {
    expect(
      parseWeeklyCommitActivity([
        {
          week: 1_800_000_000,
          total: 3,
          days: [0, 1, 0, 1, 0, 1, 0],
          unexpected: 'discarded',
        },
      ]),
    ).toEqual([
      {
        week: 1_800_000_000,
        total: 3,
        days: [0, 1, 0, 1, 0, 1, 0],
      },
    ]);
    expect(parseWeeklyCommitActivity([])).toEqual([]);
  });

  it.each([
    null,
    {},
    [{ week: -1, total: 0, days: [0, 0, 0, 0, 0, 0, 0] }],
    [{ week: 1, total: 2, days: [1, 0, 0, 0, 0, 0, 0] }],
    [{ week: 1, total: 0, days: [0, 0, 0, 0, 0, 0] }],
    [
      { week: 1, total: 0, days: [0, 0, 0, 0, 0, 0, 0] },
      { week: 2, total: 0, days: [0, 0, 0, 0, 0, 0, 0] },
    ],
  ])('rejects malformed or discontinuous activity data', (value) => {
    expect(() => parseWeeklyCommitActivity(value)).toThrow();
  });
});

describe('parseContributorActivity', () => {
  it('keeps stable account IDs and login, but excludes email and other fields', () => {
    const result = parseContributorActivity([
      {
        total: 2,
        author: {
          id: 17,
          login: 'ada',
          email: 'private@example.com',
          html_url: 'https://example.test',
        },
        weeks: [{ w: 1_800_000_000, a: 2, d: 1, c: 2 }],
      },
      { total: 1, author: null, weeks: [] },
    ]);

    expect(result).toEqual([
      {
        total: 2,
        author: { id: 17, login: 'ada' },
        weeks: [{ week: 1_800_000_000, additions: 2, deletions: 1, commits: 2 }],
      },
      { total: 1, author: null, weeks: [] },
    ]);
    expect(JSON.stringify(result)).not.toContain('private@example.com');
    expect(JSON.stringify(result)).not.toContain('example.test');
  });

  it.each([
    null,
    {},
    [{ total: -1, author: null, weeks: [] }],
    [{ total: 1, author: { id: 0, login: 'ada' }, weeks: [] }],
    [{ total: 1, author: { id: 17, login: ' ' }, weeks: [] }],
    [{ total: 1, author: null, weeks: [{ w: 1, a: 0, d: 0, c: -1 }] }],
    [
      {
        total: 1,
        author: null,
        weeks: [
          { w: 1, a: 0, d: 0, c: 0 },
          { w: 2, a: 0, d: 0, c: 0 },
        ],
      },
    ],
  ])('rejects malformed contributor data', (value) => {
    expect(() => parseContributorActivity(value)).toThrow();
  });
});

describe('statistics loaders', () => {
  it('loads weekly commit activity from the statistics endpoint', async () => {
    const path = '/repos/octo/alpha/stats/commit_activity';
    const net = stubNetwork(path, () =>
      Response.json([{ week: 1_800_000_000, total: 1, days: [1, 0, 0, 0, 0, 0, 0] }]),
    );

    await expect(loadWeeklyCommitActivity(TEST_TOKEN, REPOSITORY)).resolves.toMatchObject({
      kind: 'available',
      data: [{ week: 1_800_000_000, total: 1 }],
    });
    expect(net.requests).toHaveLength(1);
    expect(net.requests[0]?.url.pathname).toBe(path);
  });

  it('loads contributor statistics independently and preserves pending state', async () => {
    const path = '/repos/octo/alpha/stats/contributors';
    const net = stubNetwork(path, () => new Response('', { status: 202 }));

    await expect(loadContributorStatistics(TEST_TOKEN, REPOSITORY)).resolves.toMatchObject({
      kind: 'pending',
    });
    expect(net.requests).toHaveLength(1);
    expect(net.requests[0]?.url.pathname).toBe(path);
  });

  it('rejects an unsafe repository without sending a request', () => {
    const net = stubNetwork('/repos/octo/alpha/stats/commit_activity', () => Response.json([]));

    expect(() =>
      loadWeeklyCommitActivity(TEST_TOKEN, { owner: 'octo/other', name: 'alpha' }),
    ).toThrow(GitHubApiError);
    expect(net.requests).toHaveLength(0);
  });
});
