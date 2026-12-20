import type { TreeTotals } from '../architecture/store.ts';
import type { RepositoryItem } from '../github/repositories.ts';

export interface ReportDateRange {
  readonly from: string;
  readonly to: string;
}

export type ReportSectionId =
  | 'repository-overview'
  | 'development-activity'
  | 'contributors'
  | 'pull-requests'
  | 'issues'
  | 'repository-structure';

export type PullRequestDateEvent = 'createdAt' | 'mergedAt' | 'closedAt' | 'updatedAt';
export type IssueDateEvent = 'createdAt' | 'closedAt' | 'updatedAt';
export type ReportDateEvent = PullRequestDateEvent | IssueDateEvent;

export interface ReportSectionDefinition {
  readonly id: ReportSectionId;
  readonly label: string;
  readonly description: string;
  readonly dateFiltering: 'events' | 'weekly-overlap' | 'unsupported';
  readonly dateEvents: readonly ReportDateEvent[];
  readonly limitation: string;
}

export const REPORT_SECTIONS: readonly ReportSectionDefinition[] = [
  {
    id: 'repository-overview',
    label: 'Repository overview',
    description: 'Current repository metadata and language information.',
    dateFiltering: 'unsupported',
    dateEvents: [],
    limitation: 'Repository metadata is a current snapshot and has no historical date filtering.',
  },
  {
    id: 'development-activity',
    label: 'Development activity',
    description: 'Weekly commit activity returned by GitHub.',
    dateFiltering: 'weekly-overlap',
    dateEvents: [],
    limitation:
      'Activity is weekly, not daily. Boundary weeks are included when they overlap the selected UTC dates.',
  },
  {
    id: 'contributors',
    label: 'Contributors',
    description: 'GitHub contributor statistics, including unattributed contributions.',
    dateFiltering: 'weekly-overlap',
    dateEvents: [],
    limitation:
      'Date-filtered totals use returned weekly contribution counts; linked accounts are not verified unique people.',
  },
  {
    id: 'pull-requests',
    label: 'Pull Requests',
    description: 'Loaded pull requests and their current state.',
    dateFiltering: 'events',
    dateEvents: ['createdAt', 'mergedAt', 'closedAt', 'updatedAt'],
    limitation:
      'Filtering uses one explicitly selected timestamp. State remains current as of report generation; historical state is not reconstructed.',
  },
  {
    id: 'issues',
    label: 'Issues',
    description: 'Loaded issue records, separate from pull requests.',
    dateFiltering: 'events',
    dateEvents: ['createdAt', 'closedAt', 'updatedAt'],
    limitation:
      'Filtering uses one explicitly selected timestamp. State remains current as of report generation; historical state is not reconstructed.',
  },
  {
    id: 'repository-structure',
    label: 'Repository structure',
    description: 'Compact summary from the Architecture data already loaded.',
    dateFiltering: 'unsupported',
    dateEvents: [],
    limitation:
      'Structure is a current loaded-tree snapshot. Reporting never requests a tree or implies historical structure.',
  },
];

export interface ReportConfiguration {
  readonly title: string;
  readonly selectedSections: readonly ReportSectionId[];
  readonly dateRange: ReportDateRange | null;
  readonly pullRequestDateEvent: PullRequestDateEvent;
  readonly issueDateEvent: IssueDateEvent;
}

export const DEFAULT_REPORT_CONFIGURATION: ReportConfiguration = {
  title: 'Repository report',
  selectedSections: ['repository-overview', 'development-activity', 'contributors'],
  dateRange: null,
  pullRequestDateEvent: 'createdAt',
  issueDateEvent: 'createdAt',
};

export interface ReportGenerationMetadata {
  readonly repositoryId: number;
  readonly repositoryFullName: string;
  readonly generatedAt: string;
  readonly selectedSections: readonly ReportSectionId[];
  readonly dateRange: ReportDateRange | null;
}

export type ReportCompleteness =
  | {
      readonly kind: 'current-snapshot';
      readonly asOf: string;
    }
  | {
      readonly kind: 'weekly-statistics';
      readonly returnedWeeks: number;
      readonly expectedWeeks: number;
      readonly includedWeeks: number;
      readonly unknownWeeks: number;
      readonly partialBoundaryWeeks: number;
      readonly dateRange: ReportDateRange | null;
    }
  | {
      readonly kind: 'contributor-statistics';
      readonly returnedAccounts: number;
      readonly returnedWeeks: number;
      readonly includedWeeks: number;
      readonly unknownWeeks: number;
      readonly partialBoundaryWeeks: number;
      readonly accountsWithoutWeeklyData: number;
      readonly accountsWithoutMatchingWeeks: number;
      readonly dateRange: ReportDateRange | null;
    }
  | {
      readonly kind: 'bounded-records';
      readonly loadedRecords: number;
      readonly examinedEntries: number;
      readonly pagesLoaded: number;
      readonly pageLimit: number;
      readonly skippedRecords: number;
      readonly omittedPullRequests: number;
      readonly nextPage: 'end' | 'more' | 'capped';
      readonly unknownDateRecords: number;
      readonly outsideRangeRecords: number;
      readonly dateRange: ReportDateRange | null;
      readonly dateEvent: ReportDateEvent;
      readonly currentStateAsOf: string;
    }
  | {
      readonly kind: 'architecture-summary';
      readonly exact: TreeTotals['exact'];
      readonly bytesExact: TreeTotals['bytesExact'];
    };

export type ReportSectionUnavailableStatus = 'unloaded' | 'loading' | 'pending' | 'failed';

export type ReportSectionState<T> =
  | {
      readonly status: ReportSectionUnavailableStatus;
      readonly data: null;
      readonly completeness: null;
      readonly detail: string | null;
    }
  | {
      readonly status: 'empty';
      readonly data: T | null;
      readonly completeness: ReportCompleteness;
      readonly detail: string;
    }
  | {
      readonly status: 'ready' | 'partial';
      readonly data: T;
      readonly completeness: ReportCompleteness;
      readonly detail: string | null;
    };

export function createUnavailableSection<T>(
  status: ReportSectionUnavailableStatus,
  detail: string | null = null,
): ReportSectionState<T> {
  return { status, data: null, completeness: null, detail };
}

export function createEmptySection<T>(
  completeness: ReportCompleteness,
  detail: string,
  data: T | null = null,
): ReportSectionState<T> {
  return { status: 'empty', data, completeness, detail };
}

export function createReadySection<T>(
  data: T,
  completeness: ReportCompleteness,
  detail: string | null = null,
): ReportSectionState<T> {
  return { status: 'ready', data, completeness, detail };
}

export function createPartialSection<T>(
  data: T,
  completeness: ReportCompleteness,
  detail: string,
): ReportSectionState<T> {
  return { status: 'partial', data, completeness, detail };
}

export type ReportConfigurationResult =
  | { readonly valid: true; readonly configuration: ReportConfiguration }
  | { readonly valid: false; readonly reason: string };

const SECTION_IDS = new Set<string>(REPORT_SECTIONS.map((section) => section.id));
const PULL_REQUEST_EVENTS = new Set<string>(['createdAt', 'mergedAt', 'closedAt', 'updatedAt']);
const ISSUE_EVENTS = new Set<string>(['createdAt', 'closedAt', 'updatedAt']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isReportSectionId(value: unknown): value is ReportSectionId {
  return typeof value === 'string' && SECTION_IDS.has(value);
}

export function isPullRequestDateEvent(value: unknown): value is PullRequestDateEvent {
  return typeof value === 'string' && PULL_REQUEST_EVENTS.has(value);
}

export function isIssueDateEvent(value: unknown): value is IssueDateEvent {
  return typeof value === 'string' && ISSUE_EVENTS.has(value);
}

function validDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function isReportDateRange(value: unknown): value is ReportDateRange {
  if (!isRecord(value) || typeof value['from'] !== 'string' || typeof value['to'] !== 'string') {
    return false;
  }
  return validDateOnly(value['from']) && validDateOnly(value['to']) && value['from'] <= value['to'];
}

export function parseReportConfiguration(value: unknown): ReportConfigurationResult {
  if (!isRecord(value)) return { valid: false, reason: 'Configuration must be an object.' };
  const title = value['title'];
  const selectedSections = value['selectedSections'];
  const dateRange = value['dateRange'];
  if (typeof title !== 'string' || title.trim() === '') {
    return { valid: false, reason: 'Report title must not be empty.' };
  }
  if (
    !Array.isArray(selectedSections) ||
    !selectedSections.every(isReportSectionId) ||
    new Set(selectedSections).size !== selectedSections.length
  ) {
    return { valid: false, reason: 'Selected report sections are invalid.' };
  }
  if (dateRange !== null && !isReportDateRange(dateRange)) {
    return { valid: false, reason: 'Report date range is invalid.' };
  }
  if (!isPullRequestDateEvent(value['pullRequestDateEvent'])) {
    return { valid: false, reason: 'Pull Request date event is invalid.' };
  }
  if (!isIssueDateEvent(value['issueDateEvent'])) {
    return { valid: false, reason: 'Issue date event is invalid.' };
  }
  const selectedSet = new Set(selectedSections);
  return {
    valid: true,
    configuration: {
      title: title.trim(),
      selectedSections: REPORT_SECTIONS.filter((section) => selectedSet.has(section.id)).map(
        (section) => section.id,
      ),
      dateRange: dateRange === null ? null : { from: dateRange.from, to: dateRange.to },
      pullRequestDateEvent: value['pullRequestDateEvent'],
      issueDateEvent: value['issueDateEvent'],
    },
  };
}

export function toggleReportSection(
  configuration: ReportConfiguration,
  section: ReportSectionId,
): ReportConfiguration {
  const selected = new Set(configuration.selectedSections);
  if (selected.has(section)) selected.delete(section);
  else selected.add(section);
  return {
    ...configuration,
    selectedSections: REPORT_SECTIONS.filter((item) => selected.has(item.id)).map(
      (item) => item.id,
    ),
  };
}

export function resetReportConfiguration(): ReportConfiguration {
  return {
    ...DEFAULT_REPORT_CONFIGURATION,
    selectedSections: [...DEFAULT_REPORT_CONFIGURATION.selectedSections],
  };
}

export function createReportGenerationMetadata(
  repository: Pick<RepositoryItem, 'id' | 'fullName'>,
  configuration: ReportConfiguration,
  generatedAt: string,
): ReportGenerationMetadata {
  return {
    repositoryId: repository.id,
    repositoryFullName: repository.fullName,
    generatedAt,
    selectedSections: [...configuration.selectedSections],
    dateRange: configuration.dateRange === null ? null : { ...configuration.dateRange },
  };
}
