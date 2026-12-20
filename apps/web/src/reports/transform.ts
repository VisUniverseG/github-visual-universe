import type { CompactArchitectureSummary } from '../architecture/summary.ts';
import type { ActivityPage, PageNext } from '../github/activity.ts';
import { MAX_ISSUE_PAGES, type IssueItem } from '../github/issues.ts';
import { MAX_PULL_PAGES, type PullItem } from '../github/pulls.ts';
import type { RepositoryItem } from '../github/repositories.ts';
import type {
  ContributorActivity,
  StatisticsResponse,
  WeeklyCommitActivity,
} from '../github/statistics.ts';
import {
  summarizeContributors,
  summarizeWeeklyActivity,
  type ContributorMetrics,
  type WeeklyActivityMetrics,
} from '../activity/insightsMetrics.ts';
import {
  filterRecordsByDateRange,
  filterWeeklyRecordsByDateRange,
  type DateRangeFilterResult,
} from './dateFilters.ts';
import {
  createEmptySection,
  createPartialSection,
  createReadySection,
  createUnavailableSection,
  type IssueDateEvent,
  type PullRequestDateEvent,
  type ReportCompleteness,
  type ReportDateRange,
  type ReportSectionState,
} from './model.ts';

const EXPECTED_ACTIVITY_WEEKS = 52;

export interface RepositoryOverviewData {
  readonly repository: RepositoryItem;
  readonly asOf: string;
}

export interface DevelopmentActivityData {
  readonly metrics: WeeklyActivityMetrics;
  readonly resolution: 'weekly';
  readonly newestWeekMayBeIncomplete: true;
}

export interface ContributorReportData {
  readonly metrics: ContributorMetrics | null;
  readonly resolution: 'weekly' | 'response-total';
  readonly unattributedContributionsIncluded: true;
  readonly linkedAccountsAreNotVerifiedPeople: true;
}

export interface PullRequestReportData {
  readonly records: readonly PullItem[];
  readonly loadedRecordCount: number;
  readonly examinedEntryCount: number;
  readonly stateCounts: Readonly<Record<PullItem['state'], number>>;
  readonly dateEvent: PullRequestDateEvent;
  readonly dateAccounting: DateRangeFilterResult<PullItem>;
}

export interface IssueReportData {
  readonly records: readonly IssueItem[];
  readonly loadedRecordCount: number;
  readonly examinedEntryCount: number;
  readonly stateCounts: Readonly<Record<IssueItem['state'], number>>;
  readonly dateEvent: IssueDateEvent;
  readonly dateAccounting: DateRangeFilterResult<IssueItem>;
}

export interface RepositoryStructureData {
  readonly summary: CompactArchitectureSummary;
  readonly totals: CompactArchitectureSummary['totals'];
}

function activityCompleteness(
  returnedWeeks: number,
  includedWeeks: number,
  unknownWeeks: number,
  partialBoundaryWeeks: number,
  dateRange: ReportDateRange | null,
): Extract<ReportCompleteness, { readonly kind: 'weekly-statistics' }> {
  return {
    kind: 'weekly-statistics',
    returnedWeeks,
    expectedWeeks: EXPECTED_ACTIVITY_WEEKS,
    includedWeeks,
    unknownWeeks,
    partialBoundaryWeeks,
    dateRange,
  };
}

export function transformRepositoryOverview(
  repository: RepositoryItem | null,
  asOf: string,
): ReportSectionState<RepositoryOverviewData> {
  if (repository === null) return createUnavailableSection('unloaded');
  const data = {
    repository: { ...repository, topics: [...repository.topics] },
    asOf,
  };
  return createReadySection(data, { kind: 'current-snapshot', asOf });
}

export function transformDevelopmentActivity(
  response: StatisticsResponse<readonly WeeklyCommitActivity[]> | null,
  dateRange: ReportDateRange | null = null,
): ReportSectionState<DevelopmentActivityData> {
  if (response === null) return createUnavailableSection('unloaded');
  if (response.kind === 'pending') {
    return createUnavailableSection('pending', 'GitHub is still calculating weekly activity.');
  }
  if (response.kind === 'empty') {
    return createEmptySection(
      activityCompleteness(0, 0, 0, 0, dateRange),
      'GitHub has no weekly activity data available for this repository.',
    );
  }
  if (response.data.length === 0) {
    return createEmptySection(
      activityCompleteness(0, 0, 0, 0, dateRange),
      'The weekly activity response contained no weeks.',
    );
  }

  const filtered = filterWeeklyRecordsByDateRange(response.data, dateRange);
  const completeness = activityCompleteness(
    response.data.length,
    filtered.matching.length,
    filtered.unknown.length,
    filtered.partialBoundaryWeeks,
    dateRange,
  );
  if (filtered.matching.length === 0) {
    return createEmptySection(
      completeness,
      'No returned weekly activity buckets overlap the selected UTC date range.',
    );
  }

  const metrics = summarizeWeeklyActivity(filtered.matching);
  if (metrics === null) {
    return createUnavailableSection(
      'failed',
      'The weekly activity data was invalid or discontinuous and could not be summarized.',
    );
  }
  const data: DevelopmentActivityData = {
    metrics,
    resolution: 'weekly',
    newestWeekMayBeIncomplete: true,
  };
  const incomplete =
    response.data.length < EXPECTED_ACTIVITY_WEEKS ||
    filtered.unknown.length > 0 ||
    filtered.partialBoundaryWeeks > 0;
  if (incomplete) {
    return createPartialSection(
      data,
      completeness,
      'Weekly results may cover only part of the available period or include full boundary weeks.',
    );
  }
  return createReadySection(data, completeness);
}

interface ContributorWeekRecord {
  readonly accountIndex: number;
  readonly week: ContributorActivity['weeks'][number];
}

function contributorCompleteness(
  contributors: readonly ContributorActivity[],
  returnedWeeks: number,
  includedWeeks: number,
  unknownWeeks: number,
  partialBoundaryWeeks: number,
  accountsWithoutMatchingWeeks: number,
  dateRange: ReportDateRange | null,
): Extract<ReportCompleteness, { readonly kind: 'contributor-statistics' }> {
  return {
    kind: 'contributor-statistics',
    returnedAccounts: contributors.length,
    returnedWeeks,
    includedWeeks,
    unknownWeeks,
    partialBoundaryWeeks,
    accountsWithoutWeeklyData: contributors.filter((entry) => entry.weeks.length === 0).length,
    accountsWithoutMatchingWeeks,
    dateRange,
  };
}

export function transformContributors(
  response: StatisticsResponse<readonly ContributorActivity[]> | null,
  dateRange: ReportDateRange | null = null,
): ReportSectionState<ContributorReportData> {
  if (response === null) return createUnavailableSection('unloaded');
  if (response.kind === 'pending') {
    return createUnavailableSection(
      'pending',
      'GitHub is still calculating contributor statistics.',
    );
  }
  if (response.kind === 'empty') {
    const emptyContributors: readonly ContributorActivity[] = [];
    return createEmptySection(
      contributorCompleteness(emptyContributors, 0, 0, 0, 0, 0, dateRange),
      'GitHub has no contributor statistics available for this repository.',
    );
  }

  const contributors = response.data;
  if (contributors.length === 0) {
    return createEmptySection(
      contributorCompleteness(contributors, 0, 0, 0, 0, 0, dateRange),
      'The contributor statistics response contained no contributors.',
    );
  }
  const returnedWeeks = contributors.reduce(
    (sum, contributor) => sum + contributor.weeks.length,
    0,
  );
  if (dateRange === null) {
    const weeklyDates = filterWeeklyRecordsByDateRange(
      contributors.flatMap((contributor) => contributor.weeks),
      null,
    );
    const metrics = summarizeContributors(contributors);
    if (metrics === null) {
      return createUnavailableSection(
        'failed',
        'The contributor statistics response could not be summarized.',
      );
    }
    const completeness = contributorCompleteness(
      contributors,
      returnedWeeks,
      returnedWeeks,
      weeklyDates.unknown.length,
      0,
      0,
      null,
    );
    const data: ContributorReportData = {
      metrics,
      resolution: 'response-total',
      unattributedContributionsIncluded: true,
      linkedAccountsAreNotVerifiedPeople: true,
    };
    if (completeness.accountsWithoutWeeklyData > 0 || completeness.unknownWeeks > 0) {
      return createPartialSection(
        data,
        completeness,
        'Some returned contributor rows have no weekly breakdown or a week with an unknown date.',
      );
    }
    return createReadySection(data, completeness);
  }

  const weeks: ContributorWeekRecord[] = contributors.flatMap((contributor, accountIndex) =>
    contributor.weeks.map((week) => ({ accountIndex, week })),
  );
  const filtered = filterWeeklyRecordsByDateRange(
    weeks.map(({ week }) => week),
    dateRange,
  );
  const matchingWeeksSet = new Set(filtered.matching);
  const matchingByAccount = new Map<number, ContributorWeekRecord['week'][]>();
  for (const { accountIndex, week } of weeks) {
    if (matchingWeeksSet.has(week)) {
      const current = matchingByAccount.get(accountIndex) ?? [];
      current.push(week);
      matchingByAccount.set(accountIndex, current);
    }
  }
  const accountsWithoutMatchingWeeks = contributors.filter(
    (_entry, index) => !matchingByAccount.has(index),
  ).length;
  const filteredContributors = contributors
    .map((contributor, index) => {
      const matchingWeeks = matchingByAccount.get(index);
      return matchingWeeks === undefined
        ? null
        : {
            author: contributor.author,
            total: matchingWeeks.reduce((sum, week) => sum + week.commits, 0),
            weeks: matchingWeeks,
          };
    })
    .filter((contributor) => contributor !== null);
  const unknownWeeks = filtered.unknown.length;
  const completeness = contributorCompleteness(
    contributors,
    returnedWeeks,
    filtered.matching.length,
    unknownWeeks,
    filtered.partialBoundaryWeeks,
    accountsWithoutMatchingWeeks,
    dateRange,
  );
  if (filtered.matching.length === 0) {
    const detail =
      unknownWeeks > 0
        ? 'No weekly contributor buckets matched; some bucket dates are unknown.'
        : 'No returned weekly contributor buckets overlap the selected UTC date range.';
    if (unknownWeeks > 0 || contributors.some((entry) => entry.weeks.length === 0)) {
      return createPartialSection(
        {
          metrics: null,
          resolution: 'weekly',
          unattributedContributionsIncluded: true,
          linkedAccountsAreNotVerifiedPeople: true,
        },
        completeness,
        detail,
      );
    }
    return createEmptySection(completeness, detail);
  }

  const metrics = summarizeContributors(filteredContributors);
  if (metrics === null) {
    return createUnavailableSection(
      'failed',
      'The date-filtered contributor statistics could not be summarized.',
    );
  }
  const data: ContributorReportData = {
    metrics,
    resolution: 'weekly',
    unattributedContributionsIncluded: true,
    linkedAccountsAreNotVerifiedPeople: true,
  };
  if (
    unknownWeeks > 0 ||
    accountsWithoutMatchingWeeks > 0 ||
    (completeness.kind === 'contributor-statistics' &&
      completeness.accountsWithoutWeeklyData > 0) ||
    filtered.partialBoundaryWeeks > 0
  ) {
    return createPartialSection(
      data,
      completeness,
      'Contributor results are based on returned weekly buckets; some accounts or boundary weeks may be incomplete.',
    );
  }
  return createReadySection(data, completeness);
}

function flattenPages<T>(pages: readonly ActivityPage<T>[]): {
  readonly records: readonly T[];
  readonly skipped: number;
  readonly omitted: number;
  readonly nextPage: PageNext['kind'];
  readonly examinedEntries: number;
} {
  const records = pages.flatMap((page) => page.items);
  const skipped = pages.reduce((sum, page) => sum + page.skipped, 0);
  const omitted = pages.reduce((sum, page) => sum + page.omitted, 0);
  const nextPage = pages[pages.length - 1]?.next.kind ?? 'end';
  return {
    records,
    skipped,
    omitted,
    nextPage,
    examinedEntries: records.length + skipped + omitted,
  };
}

function pullTimestamp(record: PullItem, event: PullRequestDateEvent): string | null {
  switch (event) {
    case 'createdAt':
      return record.createdAt;
    case 'mergedAt':
      return record.mergedAt;
    case 'closedAt':
      return record.closedAt;
    case 'updatedAt':
      return record.updatedAt;
  }
}

function issueTimestamp(record: IssueItem, event: IssueDateEvent): string | null {
  switch (event) {
    case 'createdAt':
      return record.createdAt;
    case 'closedAt':
      return record.closedAt;
    case 'updatedAt':
      return record.updatedAt;
  }
}

function pullStateCounts(records: readonly PullItem[]): PullRequestReportData['stateCounts'] {
  const counts: Record<PullItem['state'], number> = {
    open: 0,
    draft: 0,
    merged: 0,
    closed: 0,
  };
  for (const record of records) counts[record.state] += 1;
  return counts;
}

function issueStateCounts(records: readonly IssueItem[]): IssueReportData['stateCounts'] {
  const counts: Record<IssueItem['state'], number> = { open: 0, closed: 0 };
  for (const record of records) counts[record.state] += 1;
  return counts;
}

function recordCompleteness(
  loadedRecords: number,
  examinedEntries: number,
  pagesLoaded: number,
  pageLimit: number,
  skippedRecords: number,
  omittedPullRequests: number,
  nextPage: PageNext['kind'],
  unknownDateRecords: number,
  outsideRangeRecords: number,
  dateRange: ReportDateRange | null,
  dateEvent: PullRequestDateEvent | IssueDateEvent,
  currentStateAsOf: string,
): Extract<ReportCompleteness, { readonly kind: 'bounded-records' }> {
  return {
    kind: 'bounded-records',
    loadedRecords,
    examinedEntries,
    pagesLoaded,
    pageLimit,
    skippedRecords,
    omittedPullRequests,
    nextPage,
    unknownDateRecords,
    outsideRangeRecords,
    dateRange,
    dateEvent,
    currentStateAsOf,
  };
}

export function transformPullRequests(
  pages: readonly ActivityPage<PullItem>[] | null,
  dateRange: ReportDateRange | null,
  dateEvent: PullRequestDateEvent,
  generatedAt: string,
): ReportSectionState<PullRequestReportData> {
  if (pages === null || pages.length === 0) return createUnavailableSection('unloaded');
  const flattened = flattenPages(pages);
  const dateAccounting = filterRecordsByDateRange(flattened.records, dateRange, (record) =>
    pullTimestamp(record, dateEvent),
  );
  const data: PullRequestReportData = {
    records: dateAccounting.matching,
    loadedRecordCount: flattened.records.length,
    examinedEntryCount: flattened.examinedEntries,
    stateCounts: pullStateCounts(dateAccounting.matching),
    dateEvent,
    dateAccounting,
  };
  const completeness = recordCompleteness(
    flattened.records.length,
    flattened.examinedEntries,
    pages.length,
    MAX_PULL_PAGES,
    flattened.skipped,
    flattened.omitted,
    flattened.nextPage,
    dateAccounting.unknown.length,
    dateAccounting.outsideRange.length,
    dateRange,
    dateEvent,
    generatedAt,
  );
  const incompleteSample =
    flattened.nextPage !== 'end' ||
    flattened.skipped > 0 ||
    (dateRange !== null && dateAccounting.unknown.length > 0);
  if (dateAccounting.matching.length === 0) {
    if (incompleteSample) {
      return createPartialSection(
        data,
        completeness,
        'No loaded Pull Requests match the selected event date; the bounded sample may omit matches.',
      );
    }
    return createEmptySection(
      completeness,
      'No loaded pull requests match the selected date range.',
      data,
    );
  }
  if (incompleteSample) {
    return createPartialSection(
      data,
      completeness,
      'Pull Requests show the loaded sample and current state only; some records or event dates may be missing.',
    );
  }
  return createReadySection(data, completeness);
}

export function transformIssues(
  pages: readonly ActivityPage<IssueItem>[] | null,
  dateRange: ReportDateRange | null,
  dateEvent: IssueDateEvent,
  generatedAt: string,
): ReportSectionState<IssueReportData> {
  if (pages === null || pages.length === 0) return createUnavailableSection('unloaded');
  const flattened = flattenPages(pages);
  const dateAccounting = filterRecordsByDateRange(flattened.records, dateRange, (record) =>
    issueTimestamp(record, dateEvent),
  );
  const data: IssueReportData = {
    records: dateAccounting.matching,
    loadedRecordCount: flattened.records.length,
    examinedEntryCount: flattened.examinedEntries,
    stateCounts: issueStateCounts(dateAccounting.matching),
    dateEvent,
    dateAccounting,
  };
  const completeness = recordCompleteness(
    flattened.records.length,
    flattened.examinedEntries,
    pages.length,
    MAX_ISSUE_PAGES,
    flattened.skipped,
    flattened.omitted,
    flattened.nextPage,
    dateAccounting.unknown.length,
    dateAccounting.outsideRange.length,
    dateRange,
    dateEvent,
    generatedAt,
  );
  const incompleteSample =
    flattened.nextPage !== 'end' ||
    flattened.skipped > 0 ||
    (dateRange !== null && dateAccounting.unknown.length > 0);
  if (dateAccounting.matching.length === 0) {
    if (incompleteSample) {
      return createPartialSection(
        data,
        completeness,
        'No loaded issues match the selected event date; the bounded sample may omit matches.',
      );
    }
    return createEmptySection(
      completeness,
      'No loaded issues match the selected date range.',
      data,
    );
  }
  if (incompleteSample) {
    return createPartialSection(
      data,
      completeness,
      'Issues show a bounded sample and current state only; skipped records and omitted Pull Requests are reported separately.',
    );
  }
  return createReadySection(data, completeness);
}

export function transformRepositoryStructure(
  summary: CompactArchitectureSummary | null,
): ReportSectionState<RepositoryStructureData> {
  if (summary === null) {
    return createUnavailableSection(
      'unloaded',
      'Architecture data has not been loaded; report generation will not request a repository tree.',
    );
  }
  const data: RepositoryStructureData = { summary, totals: summary.totals };
  const completeness: ReportCompleteness = {
    kind: 'architecture-summary',
    exact: summary.totals.exact,
    bytesExact: summary.totals.bytesExact,
  };
  if (!summary.totals.exact || !summary.totals.bytesExact) {
    return createPartialSection(
      data,
      completeness,
      'Some structure totals are lower bounds; exactness and byte exactness are reported independently.',
    );
  }
  return createReadySection(data, completeness);
}
