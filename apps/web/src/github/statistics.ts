import { githubGetStatistics, type GitHubStatisticsResponse } from './client.ts';
import { assertSafeRepository, type RepositoryRef } from './tree.ts';

const WEEK_SECONDS = 7 * 24 * 60 * 60;

export interface WeeklyCommitActivity {
  /** Start of the week, as Unix seconds. */
  readonly week: number;
  readonly total: number;
  /** Sunday through Saturday, as returned by GitHub. */
  readonly days: readonly number[];
}

export interface ContributorWeek {
  /** Start of the week, as Unix seconds. */
  readonly week: number;
  readonly additions: number;
  readonly deletions: number;
  readonly commits: number;
}

export interface ContributorActivity {
  /** Stable GitHub account ID and display login, or `null` when GitHub did not link an account. */
  readonly author: { readonly id: number; readonly login: string } | null;
  readonly total: number;
  readonly weeks: readonly ContributorWeek[];
}

export type StatisticsResponse<T> = GitHubStatisticsResponse<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isWeek(value: unknown): value is number {
  return isCount(value) && value <= Number.MAX_SAFE_INTEGER - WEEK_SECONDS;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseWeeklyCommitActivity(json: unknown): readonly WeeklyCommitActivity[] {
  if (!Array.isArray(json)) throw new Error('Invalid weekly commit activity');

  let previousWeek: number | null = null;
  return json.map((entry: unknown) => {
    if (!isRecord(entry) || !isWeek(entry['week']) || !isCount(entry['total'])) {
      throw new Error('Invalid weekly commit activity');
    }
    const rawDays = entry['days'];
    if (
      !Array.isArray(rawDays) ||
      rawDays.length !== 7 ||
      !rawDays.every(isCount) ||
      rawDays.reduce((sum: number, count: number) => sum + count, 0) !== entry['total']
    ) {
      throw new Error('Invalid weekly commit activity');
    }
    if (previousWeek !== null && entry['week'] - previousWeek !== WEEK_SECONDS) {
      throw new Error('Invalid weekly commit activity');
    }
    previousWeek = entry['week'];
    return { week: entry['week'], total: entry['total'], days: rawDays };
  });
}

function parseContributorWeek(value: unknown): ContributorWeek {
  if (
    !isRecord(value) ||
    !isWeek(value['w']) ||
    !isCount(value['a']) ||
    !isCount(value['d']) ||
    !isCount(value['c'])
  ) {
    throw new Error('Invalid contributor activity');
  }
  return {
    week: value['w'],
    additions: value['a'],
    deletions: value['d'],
    commits: value['c'],
  };
}

export function parseContributorActivity(json: unknown): readonly ContributorActivity[] {
  if (!Array.isArray(json)) throw new Error('Invalid contributor activity');

  return json.map((entry: unknown) => {
    if (!isRecord(entry) || !isCount(entry['total']) || !Array.isArray(entry['weeks'])) {
      throw new Error('Invalid contributor activity');
    }

    const rawAuthor = entry['author'];
    let author: ContributorActivity['author'];
    if (rawAuthor === null) {
      author = null;
    } else if (
      isRecord(rawAuthor) &&
      isPositiveSafeInteger(rawAuthor['id']) &&
      typeof rawAuthor['login'] === 'string' &&
      rawAuthor['login'].trim() !== ''
    ) {
      author = { id: rawAuthor['id'], login: rawAuthor['login'] };
    } else {
      throw new Error('Invalid contributor activity');
    }

    let previousWeek: number | null = null;
    const weeks = entry['weeks'].map((rawWeek: unknown) => {
      const week = parseContributorWeek(rawWeek);
      if (previousWeek !== null && week.week - previousWeek !== WEEK_SECONDS) {
        throw new Error('Invalid contributor activity');
      }
      previousWeek = week.week;
      return week;
    });

    return { author, total: entry['total'], weeks };
  });
}

/** Loads GitHub's weekly repository activity; it is separate from the bounded commit list. */
export function loadWeeklyCommitActivity(
  token: string,
  repository: RepositoryRef,
  signal?: AbortSignal,
): Promise<StatisticsResponse<readonly WeeklyCommitActivity[]>> {
  return githubGetStatistics(
    `${assertSafeRepository(repository)}/stats/commit_activity`,
    token,
    parseWeeklyCommitActivity,
    signal,
  );
}

/** Loads GitHub's contributor statistics without retaining email addresses or other user fields. */
export function loadContributorStatistics(
  token: string,
  repository: RepositoryRef,
  signal?: AbortSignal,
): Promise<StatisticsResponse<readonly ContributorActivity[]>> {
  return githubGetStatistics(
    `${assertSafeRepository(repository)}/stats/contributors`,
    token,
    parseContributorActivity,
    signal,
  );
}
