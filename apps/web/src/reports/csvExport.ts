import type { IssueItem } from '../github/issues.ts';
import type { PullItem } from '../github/pulls.ts';
import type {
  ReportSectionState,
  ReportSectionId,
  ReportConfiguration,
  ReportGenerationMetadata,
  ReportCompleteness,
} from './model.ts';
import { serializeCsv, type CsvValue } from './csv.ts';
import type {
  ContributorReportData,
  DevelopmentActivityData,
  IssueReportData,
  PullRequestReportData,
  RepositoryOverviewData,
  RepositoryStructureData,
} from './transform.ts';

export interface ReportCsvSectionStates {
  readonly 'repository-overview': ReportSectionState<RepositoryOverviewData>;
  readonly 'development-activity': ReportSectionState<DevelopmentActivityData>;
  readonly contributors: ReportSectionState<ContributorReportData>;
  readonly 'pull-requests': ReportSectionState<PullRequestReportData>;
  readonly issues: ReportSectionState<IssueReportData>;
  readonly 'repository-structure': ReportSectionState<RepositoryStructureData>;
}

export interface ReportCsvInput {
  readonly configuration: ReportConfiguration;
  readonly generation: ReportGenerationMetadata;
  readonly sections: ReportCsvSectionStates;
}

export interface ReportCsvDataset {
  readonly id: ReportSectionId | 'metadata';
  readonly label: string;
  readonly filename: string;
  readonly content: string;
  readonly recordCount: number;
}

interface CsvTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly CsvValue[])[];
}

interface SectionExportInfo {
  readonly id: ReportSectionId;
  readonly state: ReportCsvSectionStates[ReportSectionId];
  readonly recordCount: number | null;
  readonly included: boolean;
}

const SECTION_LABELS: Readonly<Record<ReportSectionId, string>> = {
  'repository-overview': 'Repository overview',
  'development-activity': 'Development activity',
  contributors: 'Contributors',
  'pull-requests': 'Pull requests',
  issues: 'Issues',
  'repository-structure': 'Repository structure',
};

function safeFilenamePart(value: string): string {
  const cleaned = value
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .split('')
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 ? '-' : character;
    })
    .join('');
  return cleaned.slice(0, 80);
}

export function safeCsvFilename(
  repositoryFullName: string,
  reportTitle: string,
  dataset: ReportSectionId | 'metadata',
): string {
  const repository = safeFilenamePart(repositoryFullName) || 'repository';
  const title = safeFilenamePart(reportTitle) || 'report';
  const suffix = `-${dataset}.csv`;
  const prefixLimit = 120 - suffix.length;
  const prefix = `${repository}-${title}`.slice(0, prefixLimit).replace(/[.-]+$/g, '') || 'report';
  return `${prefix}${suffix}`;
}

function sectionData<T extends object>(state: ReportSectionState<T>): T | null {
  switch (state.status) {
    case 'empty':
      return state.data;
    case 'ready':
    case 'partial':
      return state.data;
    case 'unloaded':
    case 'loading':
    case 'pending':
    case 'failed':
      return null;
  }
}

function isoFromUnixSeconds(seconds: number): string | null {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function overviewTable(data: RepositoryOverviewData): CsvTable {
  const repository = data.repository;
  return {
    headers: [
      'repository_id',
      'repository_full_name',
      'description',
      'primary_language',
      'stars',
      'forks',
      'open_issues_and_pull_requests',
      'last_updated_at_utc',
      'last_pushed_at_utc',
      'snapshot_as_of_utc',
    ],
    rows: [
      [
        repository.id,
        repository.fullName,
        repository.description,
        repository.language,
        repository.stars,
        repository.forks,
        repository.openIssues,
        repository.updatedAt,
        repository.pushedAt,
        data.asOf,
      ],
    ],
  };
}

function activityTable(data: DevelopmentActivityData): CsvTable {
  return {
    headers: [
      'week_start_utc',
      'week_start_unix_seconds',
      'commits',
      'sunday_commits',
      'monday_commits',
      'tuesday_commits',
      'wednesday_commits',
      'thursday_commits',
      'friday_commits',
      'saturday_commits',
    ],
    rows: data.metrics.weeks.map((week) => [
      isoFromUnixSeconds(week.week),
      week.week,
      week.total,
      ...week.days,
    ]),
  };
}

function contributorTable(data: ContributorReportData): CsvTable | null {
  if (data.metrics === null) return null;
  const rows: CsvValue[][] = data.metrics.linkedAccounts.map((account) => [
    'linked_github_account',
    account.accountId,
    account.login,
    account.commits,
  ]);
  if (data.metrics.unattributedCommitTotal > 0) {
    rows.push(['unattributed', null, null, data.metrics.unattributedCommitTotal]);
  }
  return {
    headers: ['contribution_type', 'github_account_id', 'github_login', 'commits'],
    rows,
  };
}

function pullRequestTable(data: PullRequestReportData, currentStateAsOf: string | null): CsvTable {
  return {
    headers: [
      'pull_request_number',
      'title',
      'current_state',
      'author_login',
      'head_branch',
      'base_branch',
      'created_at_utc',
      'updated_at_utc',
      'closed_at_utc',
      'merged_at_utc',
      'selected_date_event',
      'selected_event_timestamp_utc',
      'current_state_as_of_utc',
      'draft_status_unknown',
      'merge_commit_sha',
    ],
    rows: data.records.map((pull: PullItem) => [
      pull.number,
      pull.title,
      pull.state,
      pull.authorLogin,
      pull.headBranch,
      pull.baseBranch,
      pull.createdAt,
      pull.updatedAt,
      pull.closedAt,
      pull.mergedAt,
      data.dateEvent,
      pull[data.dateEvent],
      currentStateAsOf,
      pull.draftUnknown,
      pull.mergeCommitSha,
    ]),
  };
}

function issueTable(data: IssueReportData): CsvTable {
  return {
    headers: [
      'issue_number',
      'title',
      'current_state',
      'state_reason',
      'author_login',
      'labels_returned',
      'labels_not_shown',
      'comments',
      'created_at_utc',
      'updated_at_utc',
      'closed_at_utc',
      'selected_date_event',
      'selected_event_timestamp_utc',
    ],
    rows: data.records.map((issue: IssueItem) => [
      issue.number,
      issue.title,
      issue.state,
      issue.stateReason,
      issue.authorLogin,
      issue.labels === null ? null : JSON.stringify(issue.labels),
      issue.labelsNotShown,
      issue.comments,
      issue.createdAt,
      issue.updatedAt,
      issue.closedAt,
      data.dateEvent,
      issue[data.dateEvent],
    ]),
  };
}

function structureTable(data: RepositoryStructureData): CsvTable {
  const { totals } = data;
  return {
    headers: [
      'branch',
      'commit_sha',
      'files_lower_bound_or_exact',
      'directories_lower_bound_or_exact',
      'symlinks_lower_bound_or_exact',
      'submodules_lower_bound_or_exact',
      'bytes_lower_bound_or_exact',
      'files_without_size',
      'max_depth',
      'unloaded_directories_lower_bound_or_exact',
      'counts_exact',
      'bytes_exact',
    ],
    rows: [
      [
        data.summary.branch,
        data.summary.commitSha,
        totals.files,
        totals.directories,
        totals.symlinks,
        totals.submodules,
        totals.bytes,
        totals.filesWithoutSize,
        totals.maxDepth,
        totals.unloadedDirectories,
        totals.exact,
        totals.bytesExact,
      ],
    ],
  };
}

function currentStateAsOf<T extends PullRequestReportData | IssueReportData>(
  state: ReportSectionState<T>,
): string | null {
  return state.completeness?.kind === 'bounded-records'
    ? state.completeness.currentStateAsOf
    : null;
}

function sectionTable(id: ReportSectionId, states: ReportCsvSectionStates): CsvTable | null {
  switch (id) {
    case 'repository-overview': {
      const data = sectionData(states['repository-overview']);
      return data === null ? null : overviewTable(data);
    }
    case 'development-activity': {
      const data = sectionData(states['development-activity']);
      return data === null ? null : activityTable(data);
    }
    case 'contributors': {
      const data = sectionData(states.contributors);
      return data === null ? null : contributorTable(data);
    }
    case 'pull-requests': {
      const state = states['pull-requests'];
      const data = sectionData(state);
      return data === null ? null : pullRequestTable(data, currentStateAsOf(state));
    }
    case 'issues': {
      const state = states.issues;
      const data = sectionData(state);
      return data === null ? null : issueTable(data);
    }
    case 'repository-structure': {
      const data = sectionData(states['repository-structure']);
      return data === null ? null : structureTable(data);
    }
  }
}

function completenessFields(
  completeness: ReportCompleteness,
): readonly (readonly [string, CsvValue])[] {
  switch (completeness.kind) {
    case 'current-snapshot':
      return [['snapshot_as_of_utc', completeness.asOf]];
    case 'weekly-statistics':
      return [
        ['returned_weeks', completeness.returnedWeeks],
        ['expected_weeks', completeness.expectedWeeks],
        ['included_weeks', completeness.includedWeeks],
        ['unknown_weeks', completeness.unknownWeeks],
        ['partial_boundary_weeks', completeness.partialBoundaryWeeks],
      ];
    case 'contributor-statistics':
      return [
        ['returned_accounts', completeness.returnedAccounts],
        ['returned_weeks', completeness.returnedWeeks],
        ['included_weeks', completeness.includedWeeks],
        ['unknown_weeks', completeness.unknownWeeks],
        ['partial_boundary_weeks', completeness.partialBoundaryWeeks],
        ['accounts_without_weekly_data', completeness.accountsWithoutWeeklyData],
        ['accounts_without_matching_weeks', completeness.accountsWithoutMatchingWeeks],
      ];
    case 'bounded-records':
      return [
        ['loaded_records', completeness.loadedRecords],
        ['examined_entries', completeness.examinedEntries],
        ['pages_loaded', completeness.pagesLoaded],
        ['page_limit', completeness.pageLimit],
        ['skipped_records', completeness.skippedRecords],
        ['omitted_pull_requests', completeness.omittedPullRequests],
        ['next_page', completeness.nextPage],
        ['unknown_date_records', completeness.unknownDateRecords],
        ['outside_range_records', completeness.outsideRangeRecords],
        ['selected_date_event', completeness.dateEvent],
        ['current_state_as_of_utc', completeness.currentStateAsOf],
      ];
    case 'architecture-summary':
      return [
        ['counts_exact', completeness.exact],
        ['bytes_exact', completeness.bytesExact],
      ];
  }
}

function metadataTable(
  input: ReportCsvInput,
  sectionExports: readonly SectionExportInfo[],
): CsvTable {
  const rows: CsvValue[][] = [
    ['report', '', 'title', input.configuration.title],
    ['report', '', 'repository_id', input.generation.repositoryId],
    ['report', '', 'repository_full_name', input.generation.repositoryFullName],
    ['report', '', 'generated_at_utc', input.generation.generatedAt],
    ['report', '', 'date_range_start_utc', input.generation.dateRange?.from],
    ['report', '', 'date_range_end_utc', input.generation.dateRange?.to],
    ['report', '', 'pull_request_date_event', input.configuration.pullRequestDateEvent],
    ['report', '', 'issue_date_event', input.configuration.issueDateEvent],
    ['report', '', 'historical_pull_request_or_issue_states', 'not available; current state only'],
  ];
  if (
    input.generation.selectedSections.includes('repository-overview') ||
    input.generation.selectedSections.includes('repository-structure')
  ) {
    rows.push([
      'report',
      '',
      'snapshot_semantics',
      'Repository metadata and structure are current snapshots, not historical date-filtered values.',
    ]);
  }
  if (input.generation.selectedSections.includes('development-activity')) {
    rows.push([
      'report',
      'development-activity',
      'activity_disclosure',
      'Weekly totals are bucketed by full weeks; the newest returned week may be incomplete.',
    ]);
  }
  if (input.generation.selectedSections.includes('contributors')) {
    rows.push([
      'report',
      'contributors',
      'contribution_resolution',
      input.generation.dateRange === null ? 'response totals' : 'returned weekly buckets',
    ]);
    rows.push([
      'report',
      'contributors',
      'attribution_disclosure',
      'Linked GitHub accounts are not verified unique people; unattributed contributions are kept separate; emails are not included.',
    ]);
  }
  if (
    input.generation.selectedSections.includes('pull-requests') ||
    input.generation.selectedSections.includes('issues')
  ) {
    rows.push([
      'report',
      '',
      'bounded_records_disclosure',
      'Pull Request and issue datasets contain only loaded records; section completeness rows report pagination limits and skipped or unknown records.',
    ]);
  }

  for (const section of sectionExports) {
    rows.push(
      ['section', section.id, 'label', SECTION_LABELS[section.id]],
      ['section', section.id, 'status', section.state.status],
      ['section', section.id, 'detail', section.state.detail],
      ['section', section.id, 'dataset_included', section.included],
      ['section', section.id, 'record_count', section.recordCount],
    );
    if (section.state.completeness !== null) {
      for (const [field, value] of completenessFields(section.state.completeness)) {
        rows.push(['completeness', section.id, field, value]);
      }
    }
  }

  return {
    headers: ['record_type', 'section_id', 'field', 'value'],
    rows,
  };
}

export function createReportCsvDatasets(input: ReportCsvInput): readonly ReportCsvDataset[] {
  if (input.generation.selectedSections.length === 0) return [];

  const datasets: ReportCsvDataset[] = [];
  const sectionExports: SectionExportInfo[] = [];

  for (const id of input.generation.selectedSections) {
    const state = input.sections[id];
    const table = sectionTable(id, input.sections);
    const recordCount = table?.rows.length ?? (state.status === 'empty' ? 0 : null);
    const included = table !== null && table.rows.length > 0;
    sectionExports.push({ id, state, recordCount, included });
    if (!included || table === null) continue;

    datasets.push({
      id,
      label: SECTION_LABELS[id],
      filename: safeCsvFilename(input.generation.repositoryFullName, input.configuration.title, id),
      content: serializeCsv(table.headers, table.rows),
      recordCount: table.rows.length,
    });
  }

  const metadata = metadataTable(input, sectionExports);
  datasets.push({
    id: 'metadata',
    label: 'Report metadata and completeness',
    filename: safeCsvFilename(
      input.generation.repositoryFullName,
      input.configuration.title,
      'metadata',
    ),
    content: serializeCsv(metadata.headers, metadata.rows),
    recordCount: metadata.rows.length,
  });
  return datasets;
}
