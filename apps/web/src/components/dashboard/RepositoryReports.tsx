import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { describeIssueFailure, describePullFailure } from '../../activity/messages.ts';
import { useRepositoryStatisticsScope } from '../../activity/RepositoryStatisticsProvider.tsx';
import type {
  RepositoryCollaboration,
  SharedPageCollection,
} from '../../activity/collaboration.ts';
import { formatBytes, formatCount, formatDate } from '../../dashboard/format.ts';
import { GitHubApiError } from '../../github/client.ts';
import type { PullItem } from '../../github/pulls.ts';
import type { RepositoryItem } from '../../github/repositories.ts';
import type { CompactArchitectureSummary } from '../../architecture/summary.ts';
import {
  createReportGenerationMetadata,
  createUnavailableSection,
  DEFAULT_REPORT_CONFIGURATION,
  isIssueDateEvent,
  isPullRequestDateEvent,
  isReportDateRange,
  REPORT_SECTIONS,
  toggleReportSection,
  type ReportCompleteness,
  type ReportConfiguration,
  type ReportSectionId,
  type ReportSectionState,
} from '../../reports/model.ts';
import {
  transformContributors,
  transformDevelopmentActivity,
  transformIssues,
  transformPullRequests,
  transformRepositoryOverview,
  transformRepositoryStructure,
  type ContributorReportData,
  type DevelopmentActivityData,
  type IssueReportData,
  type PullRequestReportData,
  type RepositoryOverviewData,
  type RepositoryStructureData,
} from '../../reports/transform.ts';
import { createReportCsvDatasets, type ReportCsvSectionStates } from '../../reports/csvExport.ts';
import { downloadCsvFile } from '../../reports/csvDownload.ts';
import { downloadBlobFile } from '../../reports/fileDownload.ts';
import {
  chartExportFilename,
  serializeStandaloneSvg,
  svgToPngBlob,
} from '../../reports/chartExport.ts';
import { WeeklyActivityChart } from './RepositoryInsights.tsx';

interface Props {
  readonly repo: RepositoryItem;
  readonly collaboration: RepositoryCollaboration;
  readonly architectureSummary: CompactArchitectureSummary | null;
  readonly onBack: () => void;
  readonly active: boolean;
}

type RequestState = 'idle' | 'loading' | 'failed';

function repositoryConfiguration(repo: RepositoryItem): ReportConfiguration {
  return {
    ...DEFAULT_REPORT_CONFIGURATION,
    title: `${repo.fullName} report`,
    selectedSections: [...DEFAULT_REPORT_CONFIGURATION.selectedSections],
  };
}

function useCollectionPages<T>(collection: SharedPageCollection<T>) {
  return useSyncExternalStore(collection.subscribe, collection.getSnapshot, collection.getSnapshot);
}

function sectionStatusLabel(status: ReportSectionState<unknown>['status']): string {
  switch (status) {
    case 'unloaded':
      return 'Not loaded';
    case 'loading':
      return 'Loading';
    case 'pending':
      return 'Pending';
    case 'empty':
      return 'Empty';
    case 'partial':
      return 'Partial';
    case 'failed':
      return 'Failed';
    case 'ready':
      return 'Ready';
  }
}

function emptySectionHasData<T extends object>(
  state: ReportSectionState<T>,
): state is Extract<ReportSectionState<T>, { readonly status: 'empty' }> & { readonly data: T } {
  return state.status === 'empty' && state.data !== null;
}

function SectionPanel<T extends object>({
  title,
  state,
  children,
}: {
  readonly title: string;
  readonly state: ReportSectionState<T>;
  readonly children: (data: T, completeness: ReportCompleteness) => ReactNode;
}) {
  const statusClass =
    state.status === 'ready'
      ? 'chip-ok'
      : state.status === 'partial' || state.status === 'failed'
        ? 'chip-warn'
        : 'chip';
  let content: ReactNode;

  switch (state.status) {
    case 'unloaded':
    case 'loading':
    case 'pending':
    case 'failed':
      content = (
        <p
          className={state.status === 'failed' ? 'notice notice-error' : 'note'}
          role={
            state.status === 'failed'
              ? 'alert'
              : state.status === 'loading' || state.status === 'pending'
                ? 'status'
                : undefined
          }
        >
          {state.detail ?? 'This section is not available.'}
        </p>
      );
      break;
    case 'empty':
      content = (
        <>
          <p className="note empty">{state.detail}</p>
          {emptySectionHasData(state) ? children(state.data, state.completeness) : null}
        </>
      );
      break;
    case 'ready':
    case 'partial':
      content = (
        <>
          {state.detail !== null && <p className="note">{state.detail}</p>}
          {children(state.data, state.completeness)}
        </>
      );
      break;
  }

  return (
    <section className="report-section panel" aria-label={title}>
      <div className="panel-head report-section-head">
        <h3>{title}</h3>
        <span className={`chip ${statusClass}`}>{sectionStatusLabel(state.status)}</span>
      </div>
      {content}
    </section>
  );
}

function RepositoryOverview({ data }: { readonly data: RepositoryOverviewData }) {
  const { repository } = data;
  const rows: readonly (readonly [string, string])[] = [
    ['Description', repository.description ?? 'Not provided'],
    ['Primary language', repository.language ?? 'Not provided'],
    ['Stars', repository.stars === null ? 'Not provided' : formatCount(repository.stars)],
    ['Forks', repository.forks === null ? 'Not provided' : formatCount(repository.forks)],
    [
      'Open issues and PRs',
      repository.openIssues === null ? 'Not provided' : formatCount(repository.openIssues),
    ],
    ['Last updated (UTC)', formatDate(repository.updatedAt, { timeZone: 'UTC' }) ?? 'Not provided'],
    ['Last pushed (UTC)', formatDate(repository.pushedAt, { timeZone: 'UTC' }) ?? 'Not provided'],
  ];

  return (
    <>
      <p className="note">
        Current repository metadata snapshot for {repository.fullName}, generated at {data.asOf}.
        Metadata is not date-filtered and does not represent historical values.
      </p>
      <dl className="report-stats">
        {rows.map(([label, value]) => (
          <div className="report-stat" key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {repository.openIssues !== null && (
        <p className="note">GitHub&apos;s open count includes pull requests as well as issues.</p>
      )}
    </>
  );
}

function DevelopmentActivity({ data }: { readonly data: DevelopmentActivityData }) {
  const metrics = data.metrics;
  return (
    <>
      <p className="note">
        GitHub-reported weekly activity, not daily counts. The newest week may still be incomplete.
      </p>
      <dl className="report-stats">
        <div className="report-stat">
          <dt>Returned-range commits</dt>
          <dd>{formatCount(metrics.returnedRangeCommitTotal)}</dd>
        </div>
        <div className="report-stat">
          <dt>Active weeks</dt>
          <dd>{formatCount(metrics.activeWeeks)}</dd>
        </div>
        {metrics.comparison !== null && (
          <div className="report-stat">
            <dt>Recent 26 weeks vs previous 26</dt>
            <dd>
              {formatCount(metrics.comparison.newestCommits)} vs{' '}
              {formatCount(metrics.comparison.precedingCommits)}
            </dd>
          </div>
        )}
      </dl>
      <p className="note">
        Showing {formatCount(metrics.weeks.length)} returned weeks. Each bucket covers a full week;
        date filters include overlapping boundary weeks.
      </p>
      {metrics.weeks.length > 0 && <WeeklyActivityChart weeks={metrics.weeks} />}
      {metrics.weeks.length > 0 && (
        <div
          className="report-table-scroll"
          role="region"
          aria-label="Scrollable weekly commit activity table"
          tabIndex={0}
        >
          <table className="report-table">
            <caption>Weekly commit activity</caption>
            <thead>
              <tr>
                <th scope="col">Week starting (UTC)</th>
                <th scope="col">Commits</th>
              </tr>
            </thead>
            <tbody>
              {metrics.weeks.map((week) => (
                <tr key={week.week}>
                  <td>{formatWeekDate(week.week)}</td>
                  <td>{formatCount(week.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function formatWeekDate(week: number): string {
  const date = new Date(week * 1000);
  return Number.isNaN(date.getTime())
    ? `Unknown week date (${formatCount(week)})`
    : date.toISOString().slice(0, 10);
}

function Contributors({ data }: { readonly data: ContributorReportData }) {
  const metrics = data.metrics;
  if (metrics === null) {
    return (
      <p className="note empty">
        No date-matched weekly contributor metrics could be calculated. Unknown dates and accounts
        without matching weekly records remain noted in the completeness details.
      </p>
    );
  }
  return (
    <>
      <p className="note">
        Contributor rows are GitHub-linked accounts, not verified unique people. Email addresses are
        not included. Unattributed contributions remain separate.
      </p>
      <dl className="report-stats">
        <div className="report-stat">
          <dt>Linked accounts returned</dt>
          <dd>{formatCount(metrics.linkedAccountCount)}</dd>
        </div>
        <div className="report-stat">
          <dt>Linked-account commits</dt>
          <dd>{formatCount(metrics.linkedCommitTotal)}</dd>
        </div>
        <div className="report-stat">
          <dt>Unattributed contributions</dt>
          <dd>{formatCount(metrics.unattributedCommitTotal)}</dd>
        </div>
        <div className="report-stat">
          <dt>Returned contribution total</dt>
          <dd>{formatCount(metrics.returnedContributionTotal)}</dd>
        </div>
      </dl>
      {metrics.linkedAccounts.length > 0 && (
        <ul className="report-record-list" aria-label="Linked contributor accounts">
          {metrics.linkedAccounts.map((account) => (
            <li key={account.accountId}>
              <span>{account.login}</span>
              <strong>{formatCount(account.commits)} commits</strong>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CompletenessNote({ completeness }: { readonly completeness: ReportCompleteness }) {
  if (completeness.kind === 'bounded-records') {
    return (
      <p className="note">
        {formatCount(completeness.loadedRecords)} loaded records from{' '}
        {formatCount(completeness.examinedEntries)} examined entries across{' '}
        {formatCount(completeness.pagesLoaded)} of {formatCount(completeness.pageLimit)} allowed
        pages. Next page: {completeness.nextPage}.
        {completeness.skippedRecords > 0 &&
          ` ${formatCount(completeness.skippedRecords)} records could not be read.`}
        {completeness.omittedPullRequests > 0 &&
          ` ${formatCount(completeness.omittedPullRequests)} Pull Requests were omitted from the issue endpoint and are not issues.`}
        {completeness.unknownDateRecords > 0 &&
          ` ${formatCount(completeness.unknownDateRecords)} event dates are unknown.`}
        {completeness.outsideRangeRecords > 0 &&
          ` ${formatCount(completeness.outsideRangeRecords)} loaded records fell outside the selected event date range.`}
      </p>
    );
  }
  if (completeness.kind === 'weekly-statistics') {
    return (
      <p className="note">
        {formatCount(completeness.includedWeeks)} weekly buckets included from{' '}
        {formatCount(completeness.returnedWeeks)} returned; GitHub commonly returns up to{' '}
        {formatCount(completeness.expectedWeeks)}. Unknown weeks:{' '}
        {formatCount(completeness.unknownWeeks)}. Partial boundary weeks:{' '}
        {formatCount(completeness.partialBoundaryWeeks)}.
      </p>
    );
  }
  if (completeness.kind === 'contributor-statistics') {
    return (
      <p className="note">
        {formatCount(completeness.returnedAccounts)} account rows and{' '}
        {formatCount(completeness.includedWeeks)} of {formatCount(completeness.returnedWeeks)}{' '}
        weekly buckets returned. Unknown weeks: {formatCount(completeness.unknownWeeks)}. Accounts
        without weekly data: {formatCount(completeness.accountsWithoutWeeklyData)}; without matching
        weeks: {formatCount(completeness.accountsWithoutMatchingWeeks)}. Partial boundary weeks:{' '}
        {formatCount(completeness.partialBoundaryWeeks)}.
      </p>
    );
  }
  if (completeness.kind === 'current-snapshot') {
    return <p className="note">Current snapshot as of {completeness.asOf}.</p>;
  }
  return (
    <p className="note">
      Structure totals are {completeness.exact ? 'exact' : 'lower-bound estimates'}; byte totals are{' '}
      {completeness.bytesExact ? 'exact' : 'lower-bound estimates'}.
    </p>
  );
}

function PullRequests({ data }: { readonly data: PullRequestReportData }) {
  const states: readonly (readonly [PullItem['state'], number])[] = [
    ['open', data.stateCounts.open],
    ['draft', data.stateCounts.draft],
    ['merged', data.stateCounts.merged],
    ['closed', data.stateCounts.closed],
  ];
  return (
    <>
      <p className="note">
        Current Pull Request states as of report generation. Date filtering uses the selected{' '}
        {data.dateEvent} timestamp; it does not reconstruct historical state.
      </p>
      <dl className="report-stats">
        {states.map(([state, count]) => (
          <div className="report-stat" key={state}>
            <dt>{state === 'closed' ? 'Closed, unmerged' : state}</dt>
            <dd>{formatCount(count)}</dd>
          </div>
        ))}
      </dl>
      {data.records.length > 0 && (
        <div
          className="report-table-scroll"
          role="region"
          aria-label="Scrollable Pull Requests table"
          tabIndex={0}
        >
          <table className="report-table">
            <caption>Loaded Pull Requests matching the selected event date</caption>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Title</th>
                <th scope="col">Current state</th>
                <th scope="col">{data.dateEvent}</th>
              </tr>
            </thead>
            <tbody>
              {data.records.map((pull) => (
                <tr key={pull.number}>
                  <td>#{formatCount(pull.number)}</td>
                  <td>{pull.title || 'Untitled Pull Request'}</td>
                  <td>{pull.state}</td>
                  <td>
                    {formatDate(pull[data.dateEvent], { timeZone: 'UTC' }) ?? 'Date unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Issues({ data }: { readonly data: IssueReportData }) {
  const states = (['open', 'closed'] as const).map(
    (state) => [state, data.stateCounts[state]] as const,
  );
  return (
    <>
      <p className="note">
        Issues are kept separate from Pull Requests. Date filtering uses the selected{' '}
        {data.dateEvent} timestamp; state is current as of report generation.
      </p>
      <dl className="report-stats">
        {states.map(([state, count]) => (
          <div className="report-stat" key={state}>
            <dt>{state}</dt>
            <dd>{formatCount(count)}</dd>
          </div>
        ))}
      </dl>
      {data.records.length > 0 && (
        <div
          className="report-table-scroll"
          role="region"
          aria-label="Scrollable issues table"
          tabIndex={0}
        >
          <table className="report-table">
            <caption>Loaded issues matching the selected event date</caption>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Title</th>
                <th scope="col">Current state</th>
                <th scope="col">{data.dateEvent}</th>
              </tr>
            </thead>
            <tbody>
              {data.records.map((issue) => (
                <tr key={issue.number}>
                  <td>#{formatCount(issue.number)}</td>
                  <td>{issue.title || 'Untitled issue'}</td>
                  <td>{issue.state}</td>
                  <td>
                    {formatDate(issue[data.dateEvent], { timeZone: 'UTC' }) ?? 'Date unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function RepositoryStructure({ data }: { readonly data: RepositoryStructureData }) {
  const totals = data.totals;
  const count = (value: number, exact: boolean) =>
    exact ? formatCount(value) : `At least ${formatCount(value)}`;
  const bytes = totals.bytesExact
    ? formatBytes(totals.bytes)
    : `At least ${formatBytes(totals.bytes)}`;
  return (
    <>
      <p className="note">
        Current Architecture snapshot: {data.summary.branch} at commit{' '}
        <code>{data.summary.commitSha.slice(0, 7)}</code>. This report reuses loaded Architecture
        data and never requests a repository tree.
      </p>
      <dl className="report-stats">
        <div className="report-stat">
          <dt>Files and symlinks</dt>
          <dd>{count(totals.files, totals.exact)}</dd>
        </div>
        <div className="report-stat">
          <dt>Directories</dt>
          <dd>{count(totals.directories, totals.exact)}</dd>
        </div>
        <div className="report-stat">
          <dt>Total size</dt>
          <dd>{bytes}</dd>
        </div>
        <div className="report-stat">
          <dt>Maximum depth</dt>
          <dd>{count(totals.maxDepth, totals.exact)}</dd>
        </div>
      </dl>
      <CompletenessNote
        completeness={{
          kind: 'architecture-summary',
          exact: totals.exact,
          bytesExact: totals.bytesExact,
        }}
      />
    </>
  );
}

function developmentState(
  status: ReturnType<typeof useRepositoryStatisticsScope>['statistics']['activity']['state'],
  dateRange: ReportConfiguration['dateRange'],
): ReportSectionState<DevelopmentActivityData> {
  if (status.status === 'ready') {
    return status.data === null
      ? createUnavailableSection('failed', 'Weekly activity data was not available.')
      : transformDevelopmentActivity(
          { kind: 'available', data: status.data, rateLimit: status.rateLimit },
          dateRange,
        );
  }
  if (status.status === 'pending') {
    return transformDevelopmentActivity(
      { kind: 'pending', rateLimit: status.rateLimit },
      dateRange,
    );
  }
  if (status.status === 'empty') {
    return transformDevelopmentActivity({ kind: 'empty', rateLimit: status.rateLimit }, dateRange);
  }
  return createUnavailableSection(
    status.status === 'failed' ? 'failed' : status.status === 'loading' ? 'loading' : 'unloaded',
    status.status === 'failed'
      ? (status.error?.text ?? 'Weekly activity statistics failed to load.')
      : status.status === 'loading'
        ? 'Loading weekly activity statistics.'
        : 'Weekly activity statistics have not loaded yet.',
  );
}

function contributorState(
  status: ReturnType<typeof useRepositoryStatisticsScope>['statistics']['contributors']['state'],
  dateRange: ReportConfiguration['dateRange'],
): ReportSectionState<ContributorReportData> {
  if (status.status === 'ready') {
    return status.data === null
      ? createUnavailableSection('failed', 'Contributor statistics were not available.')
      : transformContributors(
          { kind: 'available', data: status.data, rateLimit: status.rateLimit },
          dateRange,
        );
  }
  if (status.status === 'pending') {
    return transformContributors({ kind: 'pending', rateLimit: status.rateLimit }, dateRange);
  }
  if (status.status === 'empty') {
    return transformContributors({ kind: 'empty', rateLimit: status.rateLimit }, dateRange);
  }
  return createUnavailableSection(
    status.status === 'failed' ? 'failed' : status.status === 'loading' ? 'loading' : 'unloaded',
    status.status === 'failed'
      ? (status.error?.text ?? 'Contributor statistics failed to load.')
      : status.status === 'loading'
        ? 'Loading contributor statistics.'
        : 'Contributor statistics have not loaded yet.',
  );
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof GitHubApiError && error.kind === 'unauthorized';
}

export function RepositoryReports({
  repo,
  collaboration,
  architectureSummary,
  onBack,
  active,
}: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reportPreviewRef = useRef<HTMLElement | null>(null);
  const requestController = useRef<AbortController | null>(null);
  const { statistics, endSession, enableStatistics } = useRepositoryStatisticsScope();
  const [configuration, setConfiguration] = useState(() => repositoryConfiguration(repo));
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [generatedConfiguration, setGeneratedConfiguration] = useState<ReportConfiguration | null>(
    null,
  );
  const [generating, setGenerating] = useState(false);
  const [csvDownloadError, setCsvDownloadError] = useState<string | null>(null);
  const [csvDownloadMessage, setCsvDownloadMessage] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [chartExportError, setChartExportError] = useState<string | null>(null);
  const [chartExportMessage, setChartExportMessage] = useState<string | null>(null);
  const [pullRequestRequest, setPullRequestRequest] = useState<RequestState>('idle');
  const [issueRequest, setIssueRequest] = useState<RequestState>('idle');
  const [pullRequestError, setPullRequestError] = useState<string | null>(null);
  const [issueError, setIssueError] = useState<string | null>(null);
  const pullPages = useCollectionPages(collaboration.pullRequests);
  const issuePages = useCollectionPages(collaboration.issues);

  useEffect(() => {
    if (active) headingRef.current?.focus();
  }, [active]);

  useEffect(
    () => () => {
      requestController.current?.abort();
      requestController.current = null;
    },
    [],
  );

  const invalidatePreview = useCallback(() => {
    setGeneratedAt(null);
    setGeneratedConfiguration(null);
    setCsvDownloadError(null);
    setCsvDownloadMessage(null);
    setPrintError(null);
    setChartExportError(null);
    setChartExportMessage(null);
  }, []);

  const updateDateRange = (from: string, to: string) => {
    setFromDate(from);
    setToDate(to);
    invalidatePreview();
    if (from === '' && to === '') {
      setDateError(null);
      setConfiguration((current) => ({ ...current, dateRange: null }));
      return;
    }
    if (from === '' || to === '') {
      setDateError('Choose both dates, or clear the date filter.');
      setConfiguration((current) => ({ ...current, dateRange: null }));
      return;
    }
    if (!isReportDateRange({ from, to })) {
      setDateError(
        from > to
          ? 'The start date must be on or before the end date.'
          : 'Enter a valid calendar date range.',
      );
      setConfiguration((current) => ({ ...current, dateRange: null }));
      return;
    }
    setDateError(null);
    setConfiguration((current) => ({ ...current, dateRange: { from, to } }));
  };

  const updateConfiguration = (next: (current: ReportConfiguration) => ReportConfiguration) => {
    setConfiguration(next);
    invalidatePreview();
  };

  const selectedSections = useMemo(
    () => new Set(configuration.selectedSections),
    [configuration.selectedSections],
  );

  const loadFirstPage = async <T,>(
    collection: SharedPageCollection<T>,
    kind: 'pullRequests' | 'issues',
    controller: AbortController,
  ) => {
    if (collection.getSnapshot().length > 0) return;
    if (kind === 'pullRequests') {
      setPullRequestRequest('loading');
      setPullRequestError(null);
    } else {
      setIssueRequest('loading');
      setIssueError(null);
    }
    try {
      await collection.loadPage(null, controller.signal);
      if (controller.signal.aborted) return;
      if (kind === 'pullRequests') setPullRequestRequest('idle');
      else setIssueRequest('idle');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isUnauthorized(error)) endSession();
      if (kind === 'pullRequests') {
        setPullRequestRequest('failed');
        setPullRequestError(describePullFailure(error, Date.now()).text);
      } else {
        setIssueRequest('failed');
        setIssueError(describeIssueFailure(error, Date.now()).text);
      }
    }
  };

  const generatePreview = async () => {
    if (generating || dateError !== null || configuration.title.trim() === '') return;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const generationTime = new Date().toISOString();
    setGeneratedAt(generationTime);
    setGeneratedConfiguration(configuration);
    setCsvDownloadError(null);
    setCsvDownloadMessage(null);
    setPrintError(null);
    setChartExportError(null);
    setChartExportMessage(null);
    setGenerating(true);

    const activitySelected = selectedSections.has('development-activity');
    const contributorsSelected = selectedSections.has('contributors');
    if (activitySelected || contributorsSelected) {
      enableStatistics({
        activity: activitySelected,
        contributors: contributorsSelected,
      });
    }

    const tasks: Promise<void>[] = [];
    if (selectedSections.has('pull-requests')) {
      setPullRequestError(null);
      tasks.push(loadFirstPage(collaboration.pullRequests, 'pullRequests', controller));
    }
    if (selectedSections.has('issues')) {
      setIssueError(null);
      tasks.push(loadFirstPage(collaboration.issues, 'issues', controller));
    }
    await Promise.all(tasks);
    if (!controller.signal.aborted) setGenerating(false);
  };

  const generated = generatedAt !== null && generatedConfiguration !== null;
  const previewConfiguration = generatedConfiguration ?? configuration;
  const generationMetadata =
    !generated || generatedAt === null
      ? null
      : createReportGenerationMetadata(repo, previewConfiguration, generatedAt);
  const reportPeriod =
    previewConfiguration.dateRange === null
      ? 'All available returned data; this is not a guarantee of complete repository history.'
      : `${previewConfiguration.dateRange.from} through ${previewConfiguration.dateRange.to} (inclusive, UTC)`;

  const pullRequestState = (): ReportSectionState<PullRequestReportData> => {
    if (pullRequestError !== null) return createUnavailableSection('failed', pullRequestError);
    if (pullPages.length === 0 && pullRequestRequest === 'loading') {
      return createUnavailableSection('loading', 'Loading the first bounded Pull Request page.');
    }
    return transformPullRequests(
      pullPages,
      previewConfiguration.dateRange,
      previewConfiguration.pullRequestDateEvent,
      generatedAt ?? '',
    );
  };
  const issuesState = (): ReportSectionState<IssueReportData> => {
    if (issueError !== null) return createUnavailableSection('failed', issueError);
    if (issuePages.length === 0 && issueRequest === 'loading') {
      return createUnavailableSection('loading', 'Loading the first bounded issue page.');
    }
    return transformIssues(
      issuePages,
      previewConfiguration.dateRange,
      previewConfiguration.issueDateEvent,
      generatedAt ?? '',
    );
  };

  const sectionStates: ReportCsvSectionStates = {
    'repository-overview': transformRepositoryOverview(repo, generatedAt ?? ''),
    'development-activity': developmentState(
      statistics.activity.state,
      previewConfiguration.dateRange,
    ),
    contributors: contributorState(statistics.contributors.state, previewConfiguration.dateRange),
    'pull-requests': pullRequestState(),
    issues: issuesState(),
    'repository-structure': transformRepositoryStructure(architectureSummary),
  };
  let csvDatasets: ReturnType<typeof createReportCsvDatasets> = [];
  let csvPreparationError: string | null = null;
  if (generationMetadata !== null) {
    try {
      csvDatasets = createReportCsvDatasets({
        configuration: previewConfiguration,
        generation: generationMetadata,
        sections: sectionStates,
      });
    } catch (error) {
      csvPreparationError =
        error instanceof Error ? error.message : 'CSV export could not be prepared.';
    }
  }

  const downloadCsv = (dataset: (typeof csvDatasets)[number]) => {
    setCsvDownloadError(null);
    setCsvDownloadMessage(null);
    try {
      downloadCsvFile(dataset);
      setCsvDownloadMessage(`${dataset.label} download initiated.`);
    } catch (error) {
      setCsvDownloadError(
        error instanceof Error ? error.message : 'CSV download could not be started.',
      );
    }
  };
  const selectedSectionLoading =
    generated &&
    previewConfiguration.selectedSections.some((section) => {
      if (sectionStates[section].status === 'loading') return true;
      if (section === 'development-activity') return statistics.activity.state.status === 'idle';
      if (section === 'contributors') return statistics.contributors.state.status === 'idle';
      return false;
    });
  const printDisabled =
    generationMetadata === null ||
    previewConfiguration.selectedSections.length === 0 ||
    generating ||
    selectedSectionLoading;
  const printReport = () => {
    setPrintError(null);
    if (printDisabled) return;
    if (typeof window.print !== 'function') {
      setPrintError('Printing is not available in this browser.');
      return;
    }
    try {
      window.print();
    } catch (error) {
      setPrintError(
        error instanceof Error ? error.message : 'The browser could not open the print dialog.',
      );
    }
  };
  const weeklyActivityState = sectionStates['development-activity'];
  const weeklyActivityChartAvailable =
    generated &&
    previewConfiguration.selectedSections.includes('development-activity') &&
    (weeklyActivityState.status === 'ready' || weeklyActivityState.status === 'partial') &&
    weeklyActivityState.data.metrics.weeks.length > 0;
  const exportWeeklyActivityChart = async (format: 'png' | 'svg') => {
    if (!weeklyActivityChartAvailable) return;
    setChartExportError(null);
    setChartExportMessage(null);
    try {
      const svg = reportPreviewRef.current?.querySelector<SVGSVGElement>(
        'svg[data-report-chart-id="weekly-commit-activity"]',
      );
      if (svg === undefined || svg === null) {
        throw new Error('The generated report does not contain its weekly activity chart.');
      }

      const content =
        format === 'svg'
          ? new Blob([serializeStandaloneSvg(svg)], { type: 'image/svg+xml;charset=utf-8' })
          : await svgToPngBlob(svg);
      downloadBlobFile(
        chartExportFilename(repo.fullName, previewConfiguration.title, format),
        content,
      );
      setChartExportMessage(`Weekly commit activity ${format.toUpperCase()} download initiated.`);
    } catch (error) {
      setChartExportError(
        error instanceof Error ? error.message : 'Chart export could not be prepared.',
      );
    }
  };
  const sectionsWithoutDataset =
    generationMetadata === null
      ? []
      : previewConfiguration.selectedSections.filter(
          (section) => !csvDatasets.some((dataset) => dataset.id === section),
        );

  const renderSection = (section: ReportSectionId) => {
    switch (section) {
      case 'repository-overview':
        return (
          <SectionPanel
            key={section}
            title="Repository Overview"
            state={sectionStates['repository-overview']}
          >
            {(data, completeness) => (
              <>
                <RepositoryOverview data={data} />
                <CompletenessNote completeness={completeness} />
              </>
            )}
          </SectionPanel>
        );
      case 'development-activity':
        return (
          <SectionPanel
            key={section}
            title="Development Activity"
            state={sectionStates['development-activity']}
          >
            {(data, completeness) => (
              <>
                <DevelopmentActivity data={data} />
                <CompletenessNote completeness={completeness} />
              </>
            )}
          </SectionPanel>
        );
      case 'contributors':
        return (
          <SectionPanel key={section} title="Contributors" state={sectionStates.contributors}>
            {(data, completeness) => (
              <>
                <Contributors data={data} />
                <CompletenessNote completeness={completeness} />
              </>
            )}
          </SectionPanel>
        );
      case 'pull-requests':
        return (
          <SectionPanel key={section} title="Pull Requests" state={sectionStates['pull-requests']}>
            {(data, completeness) => (
              <>
                <PullRequests data={data} />
                <CompletenessNote completeness={completeness} />
              </>
            )}
          </SectionPanel>
        );
      case 'issues':
        return (
          <SectionPanel key={section} title="Issues" state={sectionStates.issues}>
            {(data, completeness) => (
              <>
                <Issues data={data} />
                <CompletenessNote completeness={completeness} />
              </>
            )}
          </SectionPanel>
        );
      case 'repository-structure':
        return (
          <SectionPanel
            key={section}
            title="Repository Structure"
            state={sectionStates['repository-structure']}
          >
            {(data) => <RepositoryStructure data={data} />}
          </SectionPanel>
        );
    }
  };

  return (
    <section aria-labelledby="reports-heading" className="repository-reports">
      <div className="reports-head">
        <button type="button" onClick={onBack}>
          ← Back to repository overview
        </button>
        <h2 id="reports-heading" ref={headingRef} tabIndex={-1}>
          {repo.fullName} · Reports
        </h2>
      </div>
      <p className="note">
        Configure a report for this repository. Previewing reuses loaded repository data and bounded
        collaboration pages; it does not request repository structure.
      </p>

      <section aria-labelledby="report-builder-heading" className="panel report-builder">
        <div className="panel-head">
          <h3 id="report-builder-heading">Report Builder</h3>
          <button
            type="button"
            onClick={() => {
              const defaults = repositoryConfiguration(repo);
              setConfiguration(defaults);
              setFromDate('');
              setToDate('');
              setDateError(null);
              invalidatePreview();
            }}
          >
            Restore defaults
          </button>
        </div>

        <div className="report-fields">
          <div className="field">
            <label htmlFor="report-title">Report title</label>
            <input
              id="report-title"
              type="text"
              value={configuration.title}
              aria-invalid={configuration.title.trim() === ''}
              aria-describedby="report-title-hint"
              onChange={(event) => {
                const title = event.currentTarget.value;
                updateConfiguration((current) => ({ ...current, title }));
              }}
            />
            <span className="note" id="report-title-hint">
              The preview is scoped to {repo.fullName}.
            </span>
          </div>

          <fieldset className="report-fieldset">
            <legend>Report sections</legend>
            <div className="report-section-options">
              {REPORT_SECTIONS.map((section) => (
                <label className="report-section-option" key={section.id}>
                  <input
                    type="checkbox"
                    checked={selectedSections.has(section.id)}
                    onChange={() =>
                      updateConfiguration((current) => toggleReportSection(current, section.id))
                    }
                  />
                  <span>
                    <strong>{section.label}</strong>
                    <span className="note">{section.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="report-fieldset">
            <legend>Date range</legend>
            <div className="report-date-fields">
              <div className="field">
                <label htmlFor="report-date-from">Start date (UTC)</label>
                <input
                  id="report-date-from"
                  type="date"
                  value={fromDate}
                  aria-invalid={dateError !== null}
                  aria-describedby={dateError === null ? 'report-date-hint' : 'report-date-error'}
                  onChange={(event) => updateDateRange(event.currentTarget.value, toDate)}
                />
              </div>
              <div className="field">
                <label htmlFor="report-date-to">End date (UTC)</label>
                <input
                  id="report-date-to"
                  type="date"
                  value={toDate}
                  aria-invalid={dateError !== null}
                  aria-describedby={dateError === null ? 'report-date-hint' : 'report-date-error'}
                  onChange={(event) => updateDateRange(fromDate, event.currentTarget.value)}
                />
              </div>
              <button
                type="button"
                className="report-clear-date"
                disabled={fromDate === '' && toDate === ''}
                onClick={() => updateDateRange('', '')}
              >
                Clear date filter
              </button>
            </div>
            {dateError === null ? (
              <p className="note" id="report-date-hint">
                Dates are inclusive and interpreted in UTC. Weekly statistics include overlapping
                whole-week buckets. Repository metadata and structure remain current snapshots.
              </p>
            ) : (
              <p className="notice notice-error" id="report-date-error" role="alert">
                {dateError}
              </p>
            )}
            {selectedSections.has('pull-requests') && (
              <div className="field">
                <label htmlFor="report-pull-event">Pull Request date field</label>
                <select
                  id="report-pull-event"
                  value={configuration.pullRequestDateEvent}
                  onChange={(event) => {
                    const dateEvent = event.currentTarget.value;
                    if (!isPullRequestDateEvent(dateEvent)) return;
                    updateConfiguration((current) => ({
                      ...current,
                      pullRequestDateEvent: dateEvent,
                    }));
                  }}
                >
                  <option value="createdAt">Created</option>
                  <option value="mergedAt">Merged</option>
                  <option value="closedAt">Closed</option>
                  <option value="updatedAt">Updated</option>
                </select>
                <p className="note">
                  The selected event date filters records; their displayed state is current.
                </p>
              </div>
            )}
            {selectedSections.has('issues') && (
              <div className="field">
                <label htmlFor="report-issue-event">Issue date field</label>
                <select
                  id="report-issue-event"
                  value={configuration.issueDateEvent}
                  onChange={(event) => {
                    const dateEvent = event.currentTarget.value;
                    if (!isIssueDateEvent(dateEvent)) return;
                    updateConfiguration((current) => ({ ...current, issueDateEvent: dateEvent }));
                  }}
                >
                  <option value="createdAt">Created</option>
                  <option value="closedAt">Closed</option>
                  <option value="updatedAt">Updated</option>
                </select>
                <p className="note">Issues are filtered separately from Pull Requests.</p>
              </div>
            )}
          </fieldset>
        </div>

        {configuration.title.trim() === '' && (
          <p className="notice notice-error" role="alert">
            Enter a report title before generating a preview.
          </p>
        )}
        <div className="report-generate-row">
          <button
            type="button"
            className="primary"
            disabled={generating || dateError !== null || configuration.title.trim() === ''}
            onClick={() => void generatePreview()}
          >
            {generating ? 'Generating preview…' : 'Generate Preview'}
          </button>
          <span className="note">
            Pull Request and issue pages load only when selected and when you generate a preview.
          </span>
        </div>
      </section>

      <section className="panel report-exports" aria-labelledby="report-exports-heading">
        <div className="panel-head">
          <h3 id="report-exports-heading">Export</h3>
        </div>
        <div className="report-export-buttons" aria-describedby="report-export-note">
          <button type="button" disabled={printDisabled} onClick={printReport}>
            Print / Save as PDF
          </button>
        </div>
        <p className="note" id="report-export-note">
          CSV datasets download individually from the generated preview. A metadata file records
          selected-section status and completeness. Choose Save as PDF in the browser print dialog.
          Chart-level SVG and PNG exports are currently available only for Weekly Commit Activity.
        </p>
        {printError !== null && (
          <p className="notice notice-error" role="alert">
            {printError}
          </p>
        )}
        {generationMetadata === null ? (
          <p className="note">
            Generate a report preview before downloading CSV datasets or charts.
          </p>
        ) : (
          <>
            {csvPreparationError !== null && (
              <p className="notice notice-error" role="alert">
                CSV export could not be prepared: {csvPreparationError}
              </p>
            )}
            {csvDatasets.length > 0 && (
              <ul className="report-export-datasets" aria-label="Available CSV datasets">
                {csvDatasets.map((dataset) => (
                  <li key={dataset.id}>
                    <span>
                      {dataset.label} ({dataset.recordCount}{' '}
                      {dataset.recordCount === 1 ? 'row' : 'rows'})
                    </span>
                    <button
                      type="button"
                      aria-label={`Download ${dataset.label} CSV`}
                      onClick={() => downloadCsv(dataset)}
                    >
                      Download CSV
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {sectionsWithoutDataset.length > 0 && (
              <p className="note">
                Selected sections without exportable records are listed with their status and reason
                in the metadata CSV.
              </p>
            )}
            {weeklyActivityChartAvailable ? (
              <div className="report-chart-exports" aria-label="Available chart exports">
                <h4>Weekly commit activity</h4>
                <button
                  type="button"
                  aria-label="Download Weekly commit activity as SVG"
                  onClick={() => void exportWeeklyActivityChart('svg')}
                >
                  Download SVG
                </button>
                <button
                  type="button"
                  aria-label="Download Weekly commit activity as PNG"
                  onClick={() => void exportWeeklyActivityChart('png')}
                >
                  Download PNG
                </button>
              </div>
            ) : (
              <p className="note">
                Weekly Commit Activity chart exports are available when Development Activity is
                selected and contains weekly data.
              </p>
            )}
            {chartExportError !== null && (
              <p className="notice notice-error" role="alert">
                {chartExportError}
              </p>
            )}
            {chartExportMessage !== null && <p role="status">{chartExportMessage}</p>}
            {csvDownloadError !== null && (
              <p className="notice notice-error" role="alert">
                {csvDownloadError}
              </p>
            )}
            {csvDownloadMessage !== null && <p role="status">{csvDownloadMessage}</p>}
          </>
        )}
      </section>

      {generated && generationMetadata !== null && (
        <section
          id="report-print-content"
          className="report-preview"
          aria-label="Report preview"
          aria-busy={generating}
          ref={reportPreviewRef}
        >
          <header className="report-preview-head panel">
            <p className="eyebrow">Preview</p>
            <h2>{previewConfiguration.title}</h2>
            <p className="report-repository-name">{generationMetadata.repositoryFullName}</p>
            <p>
              <strong>Reporting period:</strong> {reportPeriod}
            </p>
            <p className="note">
              The selected period filters supported activity and record events. Repository metadata
              and structure remain current snapshots; Pull Request and issue states are current.
            </p>
            <p className="note">
              Generated at{' '}
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
                timeZone: 'UTC',
              }).format(new Date(generationMetadata.generatedAt))}{' '}
              UTC.
            </p>
            {generating && <p role="status">Loading selected report data…</p>}
          </header>
          {previewConfiguration.selectedSections.length === 0 ? (
            <p className="panel empty">Choose at least one section to build a report preview.</p>
          ) : (
            <div className="report-preview-sections">
              {previewConfiguration.selectedSections.map(renderSection)}
            </div>
          )}
        </section>
      )}
    </section>
  );
}
