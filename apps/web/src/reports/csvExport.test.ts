import { describe, expect, it } from 'vitest';
import type { ActivityPage, PageCursor } from '../github/activity.ts';
import type { IssueItem } from '../github/issues.ts';
import type { PullItem } from '../github/pulls.ts';
import type { ContributorActivity, WeeklyCommitActivity } from '../github/statistics.ts';
import { createEmptySection, createUnavailableSection } from './model.ts';
import {
  transformContributors,
  transformDevelopmentActivity,
  transformIssues,
  transformPullRequests,
  transformRepositoryOverview,
  transformRepositoryStructure,
} from './transform.ts';
import { createReportCsvDatasets } from './csvExport.ts';
import { makeItem } from '../testing/fixtures.ts';

const generatedAt = '2026-03-02T12:00:00.000Z';
const repository = makeItem({
  id: 8,
  name: 'alpha',
  stars: null,
  forks: 3,
  openIssues: null,
  updatedAt: null,
});
const configuration = {
  title: 'Release report',
  selectedSections: [
    'repository-overview',
    'development-activity',
    'contributors',
    'pull-requests',
    'issues',
    'repository-structure',
  ] as const,
  dateRange: null,
  pullRequestDateEvent: 'createdAt',
  issueDateEvent: 'createdAt',
} as const;
const generation = {
  repositoryId: repository.id,
  repositoryFullName: repository.fullName,
  generatedAt,
  selectedSections: configuration.selectedSections,
  dateRange: null,
};

function page<T>(
  items: readonly T[],
  next: ActivityPage<T>['next'] = { kind: 'end' },
): ActivityPage<T> {
  return { items, skipped: 0, omitted: 0, next, rateLimit: null };
}

const pull: PullItem = {
  number: 12,
  title: 'Ready PR',
  state: 'open',
  draftUnknown: true,
  headBranch: 'feature',
  baseBranch: 'main',
  authorLogin: 'octocat',
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  closedAt: null,
  mergedAt: null,
  mergeCommitSha: null,
};

const issue: IssueItem = {
  number: 23,
  title: 'An issue',
  state: 'open',
  stateReason: null,
  labels: ['bug', 'needs review'],
  labelsNotShown: 2,
  authorLogin: null,
  comments: null,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  closedAt: null,
};

const week: WeeklyCommitActivity = {
  week: Date.parse('2026-03-01T00:00:00Z') / 1000,
  total: 3,
  days: [1, 0, 0, 0, 0, 1, 1],
};
const contributor: ContributorActivity = {
  author: { id: 5, login: 'octocat' },
  total: 2,
  weeks: [{ week: week.week, additions: 2, deletions: 1, commits: 2 }],
};
const missingAuthor: ContributorActivity = {
  author: null,
  total: 1,
  weeks: [{ week: week.week, additions: 1, deletions: 0, commits: 1 }],
};

function createAllSectionStates() {
  return {
    'repository-overview': transformRepositoryOverview(repository, generatedAt),
    'development-activity': transformDevelopmentActivity({
      kind: 'available',
      data: [week],
      rateLimit: null,
    }),
    contributors: transformContributors({
      kind: 'available',
      data: [contributor, missingAuthor],
      rateLimit: null,
    }),
    'pull-requests': transformPullRequests(
      [
        page([pull], {
          kind: 'more',
          cursor: { nextUrl: 'https://api.github.com/next', page: 2 } satisfies PageCursor,
        }),
      ],
      null,
      'createdAt',
      generatedAt,
    ),
    issues: transformIssues([page([issue])], null, 'createdAt', generatedAt),
    'repository-structure': transformRepositoryStructure({
      branch: 'main',
      commitSha: 'a'.repeat(40),
      totals: {
        files: 12,
        directories: 4,
        symlinks: 1,
        submodules: 0,
        bytes: 2048,
        filesWithoutSize: 1,
        maxDepth: 3,
        unloadedDirectories: 2,
        exact: false,
        bytesExact: false,
      },
    }),
  };
}

describe('createReportCsvDatasets', () => {
  it('creates separate selected datasets and retains row-level facts and completeness metadata', () => {
    const datasets = createReportCsvDatasets({
      configuration,
      generation,
      sections: createAllSectionStates(),
    });

    expect(datasets.map((dataset) => dataset.id)).toEqual([
      ...configuration.selectedSections,
      'metadata',
    ]);
    expect(datasets.find((dataset) => dataset.id === 'repository-overview')?.content).toContain(
      'octo/alpha',
    );
    expect(datasets.find((dataset) => dataset.id === 'repository-overview')?.content).toContain(
      ',,3,',
    );
    expect(datasets.find((dataset) => dataset.id === 'development-activity')?.content).toContain(
      '2026-03-01T00:00:00.000Z',
    );
    expect(datasets.find((dataset) => dataset.id === 'contributors')?.content).toContain(
      'unattributed,,,1',
    );
    expect(datasets.find((dataset) => dataset.id === 'contributors')?.content).not.toContain('@');

    const pullCsv = datasets.find((dataset) => dataset.id === 'pull-requests')?.content ?? '';
    expect(pullCsv).toContain('current_state_as_of_utc');
    expect(pullCsv).toContain('draft_status_unknown');
    expect(pullCsv).toContain('2026-03-02T12:00:00.000Z');

    const issueCsv = datasets.find((dataset) => dataset.id === 'issues')?.content ?? '';
    expect(issueCsv).toContain('labels_not_shown');
    expect(issueCsv).toContain('"[""bug"",""needs review""]"');
    expect(issueCsv).toContain(',,2026-03-01T09:00:00Z');

    const structureCsv =
      datasets.find((dataset) => dataset.id === 'repository-structure')?.content ?? '';
    expect(structureCsv).toContain('files_lower_bound_or_exact');
    expect(structureCsv).toContain('12,4,1,0,2048');
    expect(structureCsv).toContain(',false,false');

    const metadata = datasets.find((dataset) => dataset.id === 'metadata')?.content ?? '';
    expect(metadata).toContain('current_state_as_of_utc');
    expect(metadata).toContain('page_limit');
    expect(metadata).toContain('dataset_included');
    expect(metadata).toContain('not available; current state only');
  });

  it('omits empty and unavailable section files but lists their states in the metadata file', () => {
    const sections = createAllSectionStates();
    const datasets = createReportCsvDatasets({
      configuration: {
        ...configuration,
        selectedSections: ['issues', 'repository-structure'],
      },
      generation: {
        ...generation,
        selectedSections: ['issues', 'repository-structure'],
      },
      sections: {
        ...sections,
        issues: createEmptySection(
          {
            kind: 'bounded-records',
            loadedRecords: 0,
            examinedEntries: 0,
            pagesLoaded: 1,
            pageLimit: 5,
            skippedRecords: 0,
            omittedPullRequests: 0,
            nextPage: 'end',
            unknownDateRecords: 0,
            outsideRangeRecords: 0,
            dateRange: null,
            dateEvent: 'createdAt',
            currentStateAsOf: generatedAt,
          },
          'No matching issues.',
          {
            records: [],
            loadedRecordCount: 0,
            examinedEntryCount: 0,
            stateCounts: { open: 0, closed: 0 },
            dateEvent: 'createdAt',
            dateAccounting: { matching: [], unknown: [], outsideRange: [] },
          },
        ),
        'repository-structure': createUnavailableSection('unloaded', 'Not loaded.'),
      },
    });

    expect(datasets.map((dataset) => dataset.id)).toEqual(['metadata']);
    expect(datasets[0]?.content).toContain('No matching issues.');
    expect(datasets[0]?.content).toContain('dataset_included,false');
  });

  it('returns no files when the generated preview selected no sections', () => {
    expect(
      createReportCsvDatasets({
        configuration: { ...configuration, selectedSections: [] },
        generation: { ...generation, selectedSections: [] },
        sections: createAllSectionStates(),
      }),
    ).toEqual([]);
  });
});
