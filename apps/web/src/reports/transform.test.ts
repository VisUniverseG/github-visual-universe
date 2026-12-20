import { describe, expect, it } from 'vitest';
import type { CompactArchitectureSummary } from '../architecture/summary.ts';
import type { ActivityPage } from '../github/activity.ts';
import type { IssueItem } from '../github/issues.ts';
import type { PullItem } from '../github/pulls.ts';
import type { RepositoryItem } from '../github/repositories.ts';
import type { ContributorActivity, WeeklyCommitActivity } from '../github/statistics.ts';
import {
  transformContributors,
  transformDevelopmentActivity,
  transformIssues,
  transformPullRequests,
  transformRepositoryOverview,
  transformRepositoryStructure,
} from './transform.ts';

const GENERATED_AT = '2024-01-10T12:00:00Z';

function week(date: string, commits: number): WeeklyCommitActivity {
  return {
    week: Date.parse(`${date}T00:00:00Z`) / 1000,
    total: commits,
    days: [commits, 0, 0, 0, 0, 0, 0],
  };
}

function contributor(
  author: ContributorActivity['author'],
  total: number,
  weeks: ContributorActivity['weeks'],
): ContributorActivity {
  return { author, total, weeks };
}

function repository(): RepositoryItem {
  return {
    id: 7,
    name: 'project',
    fullName: 'octo/project',
    owner: 'octo',
    isPrivate: false,
    description: null,
    url: 'https://github.com/octo/project',
    ownerType: null,
    visibility: 'public',
    language: null,
    stars: null,
    forks: null,
    openIssues: null,
    updatedAt: null,
    pushedAt: null,
    isFork: null,
    isArchived: null,
    defaultBranch: null,
    topics: [],
  };
}

function pull(values: Partial<PullItem> & Pick<PullItem, 'number' | 'state'>): PullItem {
  const { number, title, state, ...rest } = values;
  return {
    number,
    title: title ?? `PR ${String(number)}`,
    state,
    draftUnknown: false,
    headBranch: null,
    baseBranch: null,
    authorLogin: null,
    createdAt: null,
    updatedAt: null,
    closedAt: null,
    mergedAt: null,
    mergeCommitSha: null,
    ...rest,
  };
}

function issue(values: Partial<IssueItem> & Pick<IssueItem, 'number' | 'state'>): IssueItem {
  const { number, title, state, ...rest } = values;
  return {
    number,
    title: title ?? `Issue ${String(number)}`,
    state,
    stateReason: null,
    labels: null,
    labelsNotShown: 0,
    authorLogin: null,
    comments: null,
    createdAt: null,
    updatedAt: null,
    closedAt: null,
    ...rest,
  };
}

function page<T>(items: readonly T[], options: Partial<ActivityPage<T>> = {}): ActivityPage<T> {
  return {
    items,
    skipped: 0,
    omitted: 0,
    next: { kind: 'end' },
    rateLimit: null,
    ...options,
  };
}

const totals = {
  files: 10,
  directories: 2,
  symlinks: 1,
  submodules: 0,
  bytes: 2048,
  filesWithoutSize: 1,
  maxDepth: 3,
  unloadedDirectories: 0,
  exact: true,
  bytesExact: true,
} as const;

function architectureSummary(exact: boolean, bytesExact: boolean): CompactArchitectureSummary {
  return {
    branch: 'main',
    commitSha: 'a'.repeat(40),
    totals: { ...totals, exact, bytesExact },
  };
}

describe('repository overview transformation', () => {
  it('keeps metadata nulls as a current snapshot instead of inventing values', () => {
    expect(transformRepositoryOverview(null, GENERATED_AT).status).toBe('unloaded');
    const result = transformRepositoryOverview(repository(), GENERATED_AT);

    expect(result).toMatchObject({
      status: 'ready',
      data: {
        repository: {
          description: null,
          language: null,
          stars: null,
          forks: null,
          openIssues: null,
        },
        asOf: GENERATED_AT,
      },
      completeness: { kind: 'current-snapshot', asOf: GENERATED_AT },
    });
  });
});

describe('development activity transformation', () => {
  it('preserves unloaded, pending, empty and weekly-resolution semantics', () => {
    expect(transformDevelopmentActivity(null).status).toBe('unloaded');
    expect(transformDevelopmentActivity({ kind: 'pending', rateLimit: null }).status).toBe(
      'pending',
    );
    expect(transformDevelopmentActivity({ kind: 'empty', rateLimit: null })).toMatchObject({
      status: 'empty',
      data: null,
      completeness: { returnedWeeks: 0 },
    });
    expect(
      transformDevelopmentActivity({ kind: 'available', data: [], rateLimit: null }).status,
    ).toBe('empty');

    const result = transformDevelopmentActivity(
      { kind: 'available', data: [week('2024-01-07', 3)], rateLimit: null },
      { from: '2024-01-07', to: '2024-01-13' },
    );
    expect(result).toMatchObject({
      status: 'partial',
      data: {
        resolution: 'weekly',
        newestWeekMayBeIncomplete: true,
        metrics: { returnedRangeCommitTotal: 3 },
      },
      completeness: {
        returnedWeeks: 1,
        expectedWeeks: 52,
        includedWeeks: 1,
        partialBoundaryWeeks: 0,
      },
    });
  });

  it('does not present an empty filtered period as an activity metric', () => {
    const result = transformDevelopmentActivity(
      { kind: 'available', data: [week('2024-01-07', 3)], rateLimit: null },
      { from: '2024-02-01', to: '2024-02-02' },
    );
    expect(result).toMatchObject({ status: 'empty', data: null });
  });

  it('reports discontinuous weekly data as failed rather than inventing a summary', () => {
    const result = transformDevelopmentActivity({
      kind: 'available',
      data: [week('2024-01-07', 3), { ...week('2024-01-14', 2), week: 1_704_700_000 }],
      rateLimit: null,
    });
    expect(result).toMatchObject({ status: 'failed', data: null });
  });

  it('marks a complete 52-week response ready', () => {
    const firstSunday = Date.parse('2023-01-01T00:00:00Z');
    const weeks = Array.from({ length: 52 }, (_, index) =>
      week(new Date(firstSunday + index * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), 1),
    );
    expect(
      transformDevelopmentActivity({ kind: 'available', data: weeks, rateLimit: null }).status,
    ).toBe('ready');
  });
});

describe('contributor transformation', () => {
  const contributors = [
    contributor({ id: 1, login: 'ada' }, 99, [
      { week: week('2024-01-07', 2).week, additions: 2, deletions: 0, commits: 2 },
      { week: week('2024-01-14', 3).week, additions: 3, deletions: 0, commits: 3 },
    ]),
    contributor(null, 10, [
      { week: week('2024-01-07', 1).week, additions: 1, deletions: 0, commits: 1 },
    ]),
    contributor({ id: 2, login: 'grace' }, 50, []),
  ];

  it('uses returned totals without a date filter and preserves unattributed contributions', () => {
    const result = transformContributors(
      { kind: 'available', data: contributors, rateLimit: null },
      null,
    );

    expect(result).toMatchObject({
      status: 'partial',
      data: {
        resolution: 'response-total',
        metrics: {
          linkedCommitTotal: 149,
          unattributedCommitTotal: 10,
          returnedContributionTotal: 159,
        },
        unattributedContributionsIncluded: true,
        linkedAccountsAreNotVerifiedPeople: true,
      },
      completeness: {
        returnedAccounts: 3,
        returnedWeeks: 3,
        accountsWithoutWeeklyData: 1,
      },
    });
  });

  it('filters contributors by weekly commits while retaining unattributed totals and missing breakdowns', () => {
    const result = transformContributors(
      { kind: 'available', data: contributors, rateLimit: null },
      { from: '2024-01-07', to: '2024-01-13' },
    );

    expect(result).toMatchObject({
      status: 'partial',
      data: {
        resolution: 'weekly',
        metrics: {
          linkedCommitTotal: 2,
          unattributedCommitTotal: 1,
          returnedContributionTotal: 3,
        },
      },
      completeness: {
        returnedAccounts: 3,
        returnedWeeks: 3,
        includedWeeks: 2,
        accountsWithoutWeeklyData: 1,
        accountsWithoutMatchingWeeks: 1,
      },
    });
  });

  it('preserves pending and no-statistics responses without treating them as zero contributions', () => {
    expect(transformContributors(null).status).toBe('unloaded');
    expect(transformContributors({ kind: 'pending', rateLimit: null }).status).toBe('pending');
    expect(transformContributors({ kind: 'empty', rateLimit: null })).toMatchObject({
      status: 'empty',
      data: null,
    });
    expect(transformContributors({ kind: 'available', data: [], rateLimit: null })).toMatchObject({
      status: 'empty',
      data: null,
    });
  });

  it('marks complete weekly contributor data ready and malformed metrics failed', () => {
    const complete = contributor({ id: 3, login: 'linus' }, 2, [
      { week: week('2024-01-07', 2).week, additions: 2, deletions: 0, commits: 2 },
    ]);
    expect(
      transformContributors({ kind: 'available', data: [complete], rateLimit: null }).status,
    ).toBe('ready');
    expect(
      transformContributors(
        {
          kind: 'available',
          data: [contributor({ id: 0, login: 'invalid' }, 1, [])],
          rateLimit: null,
        },
        null,
      ),
    ).toMatchObject({ status: 'failed', data: null });
  });

  it('accounts for unknown contributor weeks even when date filtering is disabled', () => {
    const result = transformContributors(
      {
        kind: 'available',
        data: [
          contributor({ id: 1, login: 'ada' }, 2, [
            { week: Number.MAX_SAFE_INTEGER, additions: 2, deletions: 0, commits: 2 },
          ]),
        ],
        rateLimit: null,
      },
      null,
    );
    expect(result).toMatchObject({
      status: 'partial',
      completeness: { unknownWeeks: 1 },
    });
  });

  it('reports an empty filtered period without claiming unmatched contributors have zero commits', () => {
    const result = transformContributors(
      {
        kind: 'available',
        data: [
          contributor({ id: 1, login: 'ada' }, 3, [
            { week: week('2024-01-07', 3).week, additions: 3, deletions: 0, commits: 3 },
          ]),
        ],
        rateLimit: null,
      },
      { from: '2024-02-01', to: '2024-02-02' },
    );
    expect(result).toMatchObject({ status: 'empty', data: null });
  });

  it('distinguishes fully covered weeks from a partial boundary week', () => {
    const complete = contributor({ id: 1, login: 'ada' }, 3, [
      { week: week('2024-01-07', 3).week, additions: 3, deletions: 0, commits: 3 },
    ]);
    expect(
      transformContributors(
        { kind: 'available', data: [complete], rateLimit: null },
        { from: '2024-01-07', to: '2024-01-13' },
      ),
    ).toMatchObject({ status: 'ready' });
    expect(
      transformContributors(
        { kind: 'available', data: [complete], rateLimit: null },
        { from: '2024-01-08', to: '2024-01-08' },
      ),
    ).toMatchObject({
      status: 'partial',
      completeness: { partialBoundaryWeeks: 1 },
    });
  });

  it('accounts for unknown weekly dates instead of discarding them from a date-filtered result', () => {
    const result = transformContributors(
      {
        kind: 'available',
        data: [
          contributor({ id: 1, login: 'ada' }, 3, [
            { week: Number.NaN, additions: 3, deletions: 0, commits: 3 },
          ]),
        ],
        rateLimit: null,
      },
      { from: '2024-01-07', to: '2024-01-13' },
    );
    expect(result).toMatchObject({
      status: 'partial',
      data: { metrics: null },
      completeness: { unknownWeeks: 1 },
    });
  });
});

describe('pull request transformation', () => {
  const records = [
    pull({
      number: 1,
      state: 'merged',
      createdAt: '2024-01-01T12:00:00Z',
      mergedAt: '2024-01-02T12:00:00Z',
      closedAt: '2024-01-02T12:00:00Z',
      updatedAt: '2024-01-03T12:00:00Z',
    }),
    pull({
      number: 2,
      state: 'open',
      createdAt: '2024-01-02T12:00:00Z',
      updatedAt: '2024-01-02T12:00:00Z',
    }),
  ];
  const endPage = page(records);

  it('filters by the chosen event timestamp and retains current-state/sample semantics', () => {
    const range = { from: '2024-01-02', to: '2024-01-02' };
    const merged = transformPullRequests([endPage], range, 'mergedAt', GENERATED_AT);
    const created = transformPullRequests([endPage], range, 'createdAt', GENERATED_AT);

    expect(merged).toMatchObject({
      status: 'partial',
      data: {
        records: [{ number: 1 }],
        loadedRecordCount: 2,
        stateCounts: { merged: 1 },
        dateEvent: 'mergedAt',
      },
      completeness: {
        loadedRecords: 2,
        unknownDateRecords: 1,
        dateEvent: 'mergedAt',
        currentStateAsOf: GENERATED_AT,
      },
    });

    expect(created).toMatchObject({
      status: 'ready',
      data: { records: [{ number: 2 }], dateEvent: 'createdAt' },
    });
    expect(transformPullRequests([endPage], range, 'closedAt', GENERATED_AT).data?.records).toEqual(
      [records[0]],
    );
    expect(
      transformPullRequests(
        [endPage],
        { from: '2024-01-03', to: '2024-01-03' },
        'updatedAt',
        GENERATED_AT,
      ).data?.records,
    ).toEqual([records[0]]);
  });

  it('keeps pages that have not been loaded in the unloaded state', () => {
    expect(transformPullRequests(null, null, 'createdAt', GENERATED_AT).status).toBe('unloaded');
    expect(transformPullRequests([], null, 'createdAt', GENERATED_AT).status).toBe('unloaded');
  });

  it('reports bounded pages, skipped records and unknown event dates', () => {
    const result = transformPullRequests(
      [page(records, { skipped: 2, next: { kind: 'more', cursor: { page: 2, nextUrl: 'next' } } })],
      { from: '2024-01-02', to: '2024-01-02' },
      'mergedAt',
      GENERATED_AT,
    );
    expect(result).toMatchObject({
      status: 'partial',
      completeness: {
        skippedRecords: 2,
        nextPage: 'more',
        loadedRecords: 2,
      },
    });
  });

  it('does not call an empty bounded page an empty repository result', () => {
    const result = transformPullRequests(
      [
        page([], {
          next: { kind: 'more', cursor: { page: 2, nextUrl: 'next' } },
        }),
      ],
      { from: '2024-01-02', to: '2024-01-02' },
      'createdAt',
      GENERATED_AT,
    );
    expect(result.status).toBe('partial');
    expect(result.data?.loadedRecordCount).toBe(0);
    expect(result.detail).toContain('bounded sample');
  });

  it('counts current states distinctly and represents a complete empty result as empty', () => {
    const states = [
      pull({ number: 1, state: 'open', createdAt: '2024-01-01T00:00:00Z' }),
      pull({ number: 2, state: 'draft', createdAt: '2024-01-01T00:00:00Z' }),
      pull({ number: 3, state: 'merged', createdAt: '2024-01-01T00:00:00Z' }),
      pull({ number: 4, state: 'closed', createdAt: '2024-01-01T00:00:00Z' }),
    ];
    expect(transformPullRequests([page(states)], null, 'createdAt', GENERATED_AT)).toMatchObject({
      status: 'ready',
      data: { stateCounts: { open: 1, draft: 1, merged: 1, closed: 1 } },
    });
    expect(
      transformPullRequests(
        [page([])],
        { from: '2024-01-01', to: '2024-01-01' },
        'createdAt',
        GENERATED_AT,
      ).status,
    ).toBe('empty');
  });
});

describe('issue transformation', () => {
  const firstIssue = issue({
    number: 1,
    state: 'closed',
    createdAt: '2024-01-01T12:00:00Z',
    closedAt: '2024-01-03T12:00:00Z',
    updatedAt: '2024-01-04T12:00:00Z',
  });
  const records = [
    firstIssue,
    issue({
      number: 2,
      state: 'open',
      createdAt: '2024-01-03T12:00:00Z',
      updatedAt: '2024-01-03T12:00:00Z',
    }),
  ];

  it('uses issue timestamps separately from pull requests and preserves omitted PR counts', () => {
    const pages = [
      page(records, {
        skipped: 1,
        omitted: 3,
        next: { kind: 'capped' },
      }),
    ];
    const closed = transformIssues(
      pages,
      { from: '2024-01-03', to: '2024-01-03' },
      'closedAt',
      GENERATED_AT,
    );
    const created = transformIssues(
      pages,
      { from: '2024-01-03', to: '2024-01-03' },
      'createdAt',
      GENERATED_AT,
    );

    expect(closed).toMatchObject({
      status: 'partial',
      data: { records: [{ number: 1 }], dateEvent: 'closedAt' },
      completeness: {
        skippedRecords: 1,
        omittedPullRequests: 3,
        nextPage: 'capped',
        dateEvent: 'closedAt',
      },
    });

    expect(created).toMatchObject({
      status: 'partial',
      data: { records: [{ number: 2 }], dateEvent: 'createdAt' },
    });
    expect(
      transformIssues(pages, { from: '2024-01-04', to: '2024-01-04' }, 'updatedAt', GENERATED_AT)
        .data?.records,
    ).toEqual([records[0]]);
  });

  it('distinguishes an unloaded issue list from a ready or completely empty list', () => {
    expect(transformIssues(null, null, 'createdAt', GENERATED_AT).status).toBe('unloaded');
    expect(transformIssues([page([firstIssue])], null, 'createdAt', GENERATED_AT).status).toBe(
      'ready',
    );
    expect(transformIssues([page([])], null, 'createdAt', GENERATED_AT).status).toBe('empty');
  });

  it('keeps an empty but incomplete issue sample partial', () => {
    const result = transformIssues(
      [
        page([], {
          next: { kind: 'capped' },
          omitted: 2,
        }),
      ],
      { from: '2024-01-03', to: '2024-01-03' },
      'createdAt',
      GENERATED_AT,
    );
    expect(result).toMatchObject({
      status: 'partial',
      completeness: { loadedRecords: 0, omittedPullRequests: 2 },
    });
  });
});

describe('repository structure transformation', () => {
  it('does not request Architecture data and preserves independent exactness flags', () => {
    const unloaded = transformRepositoryStructure(null);
    expect(unloaded.status).toBe('unloaded');
    expect(unloaded.detail).toContain('will not request');
    expect(transformRepositoryStructure(architectureSummary(true, true))).toMatchObject({
      status: 'ready',
      completeness: { kind: 'architecture-summary', exact: true, bytesExact: true },
    });
    expect(transformRepositoryStructure(architectureSummary(true, false))).toMatchObject({
      status: 'partial',
      completeness: { exact: true, bytesExact: false },
      data: { totals: { exact: true, bytesExact: false } },
    });
    expect(transformRepositoryStructure(architectureSummary(false, false))).toMatchObject({
      status: 'partial',
      completeness: { exact: false, bytesExact: false },
    });
  });
});
