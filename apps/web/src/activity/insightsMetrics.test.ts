import { describe, expect, it } from 'vitest';
import { summarizeContributors, summarizeWeeklyActivity } from './insightsMetrics.ts';

const WEEK_SECONDS = 7 * 24 * 60 * 60;

function activityWeek(week: number, total: number) {
  return {
    week,
    total,
    days: [total, 0, 0, 0, 0, 0, 0],
  };
}

function contributor(id: number | null, login: string | null, total: number, email?: string) {
  return {
    author: id === null ? null : { id, login, ...(email === undefined ? {} : { email }) },
    total,
    weeks: [{ week: 1_800_000_000, additions: 1, deletions: 0, commits: total }],
  };
}

describe('summarizeWeeklyActivity', () => {
  it('calculates 52-week totals and compares newest 26 weeks with the preceding 26', () => {
    const weeks = Array.from({ length: 52 }, (_, index) =>
      activityWeek(1_700_000_000 + index * WEEK_SECONDS, index < 26 ? 1 : 2),
    );

    expect(summarizeWeeklyActivity(weeks)).toEqual({
      weeks,
      activeWeeks: 52,
      returnedRangeCommitTotal: 78,
      comparison: {
        precedingCommits: 26,
        newestCommits: 52,
        changePercent: 100,
      },
    });
  });

  it('reports partial-range totals without inventing a comparison', () => {
    expect(
      summarizeWeeklyActivity([
        activityWeek(1_700_000_000, 0),
        activityWeek(1_700_000_000 + WEEK_SECONDS, 3),
      ]),
    ).toMatchObject({
      activeWeeks: 1,
      returnedRangeCommitTotal: 3,
      comparison: null,
    });
  });

  it('does not calculate a comparison when the preceding 26-week total is zero', () => {
    const weeks = Array.from({ length: 52 }, (_, index) =>
      activityWeek(1_700_000_000 + index * WEEK_SECONDS, index < 26 ? 0 : 1),
    );

    expect(summarizeWeeklyActivity(weeks)?.comparison).toBeNull();
  });

  it.each([
    [],
    null,
    {},
    [null],
    [{ week: -1, total: 0, days: [0, 0, 0, 0, 0, 0, 0] }],
    [{ week: 1, total: -1, days: [0, 0, 0, 0, 0, 0, 0] }],
    [
      { week: 1, total: 1, days: [1, 0, 0, 0, 0, 0, 0] },
      { week: 2, total: 1, days: [1, 0, 0, 0, 0, 0, 0] },
    ],
    [{ week: 1, total: 2, days: [1, 0, 0, 0, 0, 0, 0] }],
  ])('returns no metrics for empty, malformed, or nonconsecutive data', (input) => {
    expect(summarizeWeeklyActivity(input)).toBeNull();
  });
});

describe('summarizeContributors', () => {
  it('groups by GitHub account ID, aggregates unattributed rows, and omits emails', () => {
    const metrics = summarizeContributors([
      contributor(17, 'ada', 4, 'ada@example.com'),
      contributor(17, 'ada-renamed', 3),
      contributor(23, 'grace', 5),
      contributor(null, null, 2),
      contributor(null, null, 1),
    ]);

    expect(metrics).toEqual({
      linkedAccounts: [
        { accountId: 17, login: 'ada', commits: 7 },
        { accountId: 23, login: 'grace', commits: 5 },
      ],
      linkedAccountCount: 2,
      linkedCommitTotal: 12,
      unattributedCommitTotal: 3,
      returnedContributionTotal: 15,
    });
    expect(JSON.stringify(metrics)).not.toContain('example.com');
  });

  it.each([[], null, [{ author: null, total: -1, weeks: [] }]])(
    'returns no metrics for empty or malformed contributor data',
    (input) => {
      expect(summarizeContributors(input)).toBeNull();
    },
  );

  it('rejects a linked contributor whose weekly values are malformed', () => {
    expect(
      summarizeContributors([
        {
          author: { id: 1, login: 'ada' },
          total: 1,
          weeks: [{ week: 1, additions: -1, deletions: 0, commits: 1 }],
        },
      ]),
    ).toBeNull();
  });

  it('sorts equal commit totals by login and then account ID', () => {
    const metrics = summarizeContributors([
      contributor(3, 'ada', 5),
      contributor(2, 'grace', 5),
      contributor(1, 'ada', 5),
    ]);

    expect(metrics?.linkedAccounts).toEqual([
      { accountId: 1, login: 'ada', commits: 5 },
      { accountId: 3, login: 'ada', commits: 5 },
      { accountId: 2, login: 'grace', commits: 5 },
    ]);
  });
});
