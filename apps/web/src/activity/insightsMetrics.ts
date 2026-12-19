import type { ContributorActivity, WeeklyCommitActivity } from '../github/statistics.ts';

const WEEK_SECONDS = 7 * 24 * 60 * 60;
const COMPARISON_WEEKS = 26;
const EXPECTED_WEEKS = COMPARISON_WEEKS * 2;

export interface WeeklyActivityComparison {
  readonly precedingCommits: number;
  readonly newestCommits: number;
  readonly changePercent: number;
}

export interface WeeklyActivityMetrics {
  readonly weeks: readonly WeeklyCommitActivity[];
  readonly activeWeeks: number;
  readonly returnedRangeCommitTotal: number;
  /** `null` unless 52 consecutive weeks and a nonzero preceding-period total are available. */
  readonly comparison: WeeklyActivityComparison | null;
}

export interface ContributorMetric {
  readonly accountId: number;
  readonly login: string;
  readonly commits: number;
}

export interface ContributorMetrics {
  /** Linked GitHub accounts returned by the statistics endpoint, not a count of unique people. */
  readonly linkedAccounts: readonly ContributorMetric[];
  readonly linkedAccountCount: number;
  readonly linkedCommitTotal: number;
  /** Contributions whose author was not linked to a GitHub account. */
  readonly unattributedCommitTotal: number;
  /** Sum of totals in the response; not an all-time or all-commit guarantee. */
  readonly returnedContributionTotal: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validWeeklyActivity(value: unknown): value is WeeklyCommitActivity {
  if (!isRecord(value) || !isCount(value['week']) || !isCount(value['total'])) return false;
  const days = value['days'];
  return (
    Array.isArray(days) &&
    days.length === 7 &&
    days.every(isCount) &&
    days.reduce((sum: number, count: number) => sum + count, 0) === value['total']
  );
}

function isWeeklyActivityArray(input: unknown): input is readonly WeeklyCommitActivity[] {
  return Array.isArray(input) && input.length > 0 && input.every(validWeeklyActivity);
}

/**
 * Summarizes only the weekly statistics response. Invalid or empty input produces no metrics;
 * it is never confused with the Activity view's bounded commit sample.
 */
export function summarizeWeeklyActivity(input: unknown): WeeklyActivityMetrics | null {
  if (!isWeeklyActivityArray(input)) return null;
  const weeks = input;
  for (let index = 1; index < weeks.length; index += 1) {
    const previous = weeks[index - 1];
    const current = weeks[index];
    if (
      previous === undefined ||
      current === undefined ||
      current.week - previous.week !== WEEK_SECONDS
    ) {
      return null;
    }
  }

  const activeWeeks = weeks.filter((week) => week.total > 0).length;
  const returnedRangeCommitTotal = weeks.reduce((sum, week) => sum + week.total, 0);
  let comparison: WeeklyActivityComparison | null = null;

  if (weeks.length === EXPECTED_WEEKS) {
    const precedingCommits = weeks
      .slice(0, COMPARISON_WEEKS)
      .reduce((sum, week) => sum + week.total, 0);
    const newestCommits = weeks.slice(COMPARISON_WEEKS).reduce((sum, week) => sum + week.total, 0);
    if (precedingCommits > 0) {
      comparison = {
        precedingCommits,
        newestCommits,
        changePercent: ((newestCommits - precedingCommits) / precedingCommits) * 100,
      };
    }
  }

  return { weeks, activeWeeks, returnedRangeCommitTotal, comparison };
}

function validContributor(value: unknown): value is ContributorActivity {
  if (!isRecord(value) || !isCount(value['total']) || !Array.isArray(value['weeks'])) return false;
  const author = value['author'];
  if (
    author !== null &&
    (!isRecord(author) ||
      !isPositiveSafeInteger(author['id']) ||
      typeof author['login'] !== 'string' ||
      author['login'].trim() === '')
  ) {
    return false;
  }
  return value['weeks'].every(
    (week: unknown) =>
      isRecord(week) &&
      isCount(week['week']) &&
      isCount(week['additions']) &&
      isCount(week['deletions']) &&
      isCount(week['commits']),
  );
}

function isContributorArray(input: unknown): input is readonly ContributorActivity[] {
  return Array.isArray(input) && input.length > 0 && input.every(validContributor);
}

/** Groups linked contributor rows by stable GitHub account ID and aggregates null authors. */
export function summarizeContributors(input: unknown): ContributorMetrics | null {
  if (!isContributorArray(input)) return null;

  const linked = new Map<number, ContributorMetric>();
  let unattributedCommitTotal = 0;
  let returnedContributionTotal = 0;

  for (const entry of input) {
    returnedContributionTotal += entry.total;
    if (entry.author === null) {
      unattributedCommitTotal += entry.total;
      continue;
    }
    const previous = linked.get(entry.author.id);
    linked.set(entry.author.id, {
      accountId: entry.author.id,
      login: previous?.login ?? entry.author.login,
      commits: (previous?.commits ?? 0) + entry.total,
    });
  }

  const linkedAccounts = [...linked.values()].sort(
    (a, b) => b.commits - a.commits || a.login.localeCompare(b.login) || a.accountId - b.accountId,
  );
  return {
    linkedAccounts,
    linkedAccountCount: linkedAccounts.length,
    linkedCommitTotal: linkedAccounts.reduce((sum, contributor) => sum + contributor.commits, 0),
    unattributedCommitTotal,
    returnedContributionTotal,
  };
}
