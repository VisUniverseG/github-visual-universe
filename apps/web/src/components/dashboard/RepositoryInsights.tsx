import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  type ActivityFailure,
  describeBlockedUntil,
  describeIssueFailure,
  describePullFailure,
  omittedPullRequestsMessage,
  partialListMessage,
} from '../../activity/messages.ts';
import { statusOf, usePagedList, type PagedListState } from '../../activity/usePagedList.ts';
import {
  useRepositoryStatisticsScope,
  type RepositoryStatistics,
} from '../../activity/RepositoryStatisticsProvider.tsx';
import type {
  RepositoryCollaboration,
  SharedPageCollection,
} from '../../activity/collaboration.ts';
import { summarizeContributors, summarizeWeeklyActivity } from '../../activity/insightsMetrics.ts';
import {
  boundedFigure,
  formatBytes,
  formatCount,
  formatDate,
  formatPercent,
} from '../../dashboard/format.ts';
import type { PageCursor } from '../../github/activity.ts';
import type { RepositoryItem } from '../../github/repositories.ts';
import type { WeeklyCommitActivity } from '../../github/statistics.ts';
import type { CompactArchitectureSummary } from '../../architecture/summary.ts';
import { FirstPageFailure, MoreControls } from '../activity/ListParts.tsx';

interface Props {
  readonly repo: RepositoryItem;
  readonly collaboration: RepositoryCollaboration;
  readonly architectureSummary: CompactArchitectureSummary | null;
  readonly onBack: () => void;
  readonly active?: boolean;
  readonly onOpenActivity: (trigger: HTMLElement) => void;
  readonly onOpenArchitecture: (trigger: HTMLElement) => void;
}

function relativeAge(iso: string): string | null {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return null;
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 0) return 'in the future';
  if (seconds < 60) return 'less than a minute ago';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${String(days)} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${String(months)} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(months / 12);
  return `${String(years)} ${years === 1 ? 'year' : 'years'} ago`;
}

function formatCommitCount(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'commit' : 'commits'}`;
}

function AtAGlance({ repo }: { readonly repo: RepositoryItem }) {
  const rows: { readonly label: string; readonly value: string }[] = [];
  const pushedDate = formatDate(repo.pushedAt);
  if (pushedDate !== null && repo.pushedAt !== null) {
    const age = relativeAge(repo.pushedAt);
    rows.push({
      label: 'Last pushed',
      value: age === null ? pushedDate : `${pushedDate} · ${age}`,
    });
  }
  if (repo.language !== null) rows.push({ label: 'Primary language', value: repo.language });
  if (repo.stars !== null) rows.push({ label: 'Stars', value: formatCount(repo.stars) });
  if (repo.forks !== null) rows.push({ label: 'Forks', value: formatCount(repo.forks) });
  if (repo.isArchived !== null)
    rows.push({ label: 'Archived', value: repo.isArchived ? 'Yes' : 'No' });
  if (repo.isFork !== null) rows.push({ label: 'Fork', value: repo.isFork ? 'Yes' : 'No' });
  if (repo.defaultBranch !== null) {
    rows.push({ label: 'Default branch', value: repo.defaultBranch });
  }
  if (repo.openIssues !== null) {
    rows.push({ label: 'Open issues and PRs', value: formatCount(repo.openIssues) });
  }

  return (
    <section aria-labelledby="insights-glance-heading" className="panel">
      <div className="panel-head">
        <h3 id="insights-glance-heading">At a glance</h3>
      </div>
      {rows.length === 0 ? (
        <p className="note empty">GitHub has not provided repository metadata for this summary.</p>
      ) : (
        <dl className="stats">
          {rows.map((row) => (
            <div key={row.label} className="stat">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {repo.pushedAt !== null && (
        <p className="note">
          The last-pushed timestamp is GitHub repository metadata, not proof of recent development
          activity.
        </p>
      )}
      {repo.openIssues !== null && (
        <p className="note">GitHub&apos;s open count includes pull requests as well as issues.</p>
      )}
    </section>
  );
}

function weekLabel(week: number): string {
  const date = new Date(week * 1000);
  return Number.isNaN(date.getTime())
    ? `Week ${String(week)}`
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

export function WeeklyActivityChart({
  weeks,
}: {
  readonly weeks: readonly WeeklyCommitActivity[];
}) {
  const width = 1000;
  const height = 190;
  const left = 44;
  const right = 8;
  const top = 12;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const baseline = top + plotHeight;
  const slot = weeks.length === 0 ? plotWidth : plotWidth / weeks.length;
  const max = Math.max(0, ...weeks.map((week) => week.total));
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  const accessibleLabel =
    first === undefined || last === undefined
      ? 'GitHub-reported weekly commit activity has no returned weeks.'
      : `GitHub-reported weekly commits from ${weekLabel(first.week)} to ${weekLabel(last.week)}. The chart shows ${formatCount(weeks.length)} returned weeks.`;

  return (
    <>
      <svg
        className="insights-weekly-chart"
        data-report-chart-id="weekly-commit-activity"
        width={width}
        height={height}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        role="img"
        aria-label={accessibleLabel}
      >
        <title>Weekly commit activity</title>
        <desc>{accessibleLabel}</desc>
        <line className="timeline-axis" x1={left} y1={baseline} x2={width - right} y2={baseline} />
        <text className="timeline-text" x={left - 6} y={top + 10} textAnchor="end">
          {formatCount(max)}
        </text>
        <text className="timeline-text" x={left - 6} y={baseline} textAnchor="end">
          0
        </text>
        {weeks.map((week, index) => {
          if (week.total === 0 || max === 0) return null;
          const barHeight = (week.total / max) * plotHeight;
          return (
            <rect
              key={week.week}
              className="timeline-bar"
              x={left + index * slot + slot * 0.15}
              y={baseline - barHeight}
              width={Math.max(slot * 0.7, 1)}
              height={barHeight}
            >
              <title>{`${weekLabel(week.week)}: ${formatCount(week.total)} commits`}</title>
            </rect>
          );
        })}
        {first !== undefined && last !== undefined && (
          <>
            <text className="timeline-text" x={left} y={height - 10} textAnchor="start">
              {weekLabel(first.week)}
            </text>
            <text className="timeline-text" x={width - right} y={height - 10} textAnchor="end">
              {weekLabel(last.week)}
            </text>
          </>
        )}
      </svg>
      <ul className="visually-hidden" aria-label="Weekly commit counts">
        {weeks.map((week) => (
          <li key={week.week}>
            {weekLabel(week.week)}: {formatCount(week.total)} commits
          </li>
        ))}
      </ul>
    </>
  );
}

function MetricState<T>({
  state,
  label,
  onRefresh,
}: {
  readonly state: {
    readonly status: 'idle' | 'loading' | 'ready' | 'pending' | 'empty' | 'failed';
    readonly data: T | null;
    readonly error: { readonly text: string; readonly retryable: boolean } | null;
    readonly blockedUntil: number | null;
  };
  readonly label: string;
  readonly onRefresh: () => void;
}) {
  const hasData = state.data !== null;
  return (
    <>
      {state.status === 'idle' && <p role="status">Statistics have not been requested yet.</p>}
      {state.status === 'loading' && (
        <p role="status" className="loading">
          Loading {label}…
        </p>
      )}
      {state.status === 'pending' && (
        <p role="status" className="notice notice-info">
          GitHub is preparing these statistics. They are unavailable for now, not zero.
        </p>
      )}
      {state.status === 'empty' && (
        <p className="note empty">
          GitHub returned no statistics. This is not a zero-activity result.
        </p>
      )}
      {state.status === 'failed' && state.error !== null && (
        <div role="alert" className="notice notice-error">
          <p>{state.error.text}</p>
          {state.error.retryable && (
            <button
              type="button"
              disabled={state.blockedUntil !== null}
              onClick={() => {
                void onRefresh();
              }}
            >
              Try again
            </button>
          )}
          {!state.error.retryable && hasData && (
            <button
              type="button"
              onClick={() => {
                void onRefresh();
              }}
              aria-label={`Refresh ${label}`}
            >
              Refresh
            </button>
          )}
        </div>
      )}
      {state.blockedUntil !== null && (
        <p role="status" className="notice notice-warning">
          {describeBlockedUntil(state.blockedUntil)}
        </p>
      )}
      {hasData && state.status !== 'ready' && (
        <p role="status" className="notice notice-warning">
          The most recently returned statistics remain visible; this request did not provide a new
          usable result.
        </p>
      )}
      {(state.status === 'ready' || state.status === 'pending' || state.status === 'empty') && (
        <p>
          <button
            type="button"
            disabled={state.blockedUntil !== null}
            onClick={() => {
              void onRefresh();
            }}
            aria-label={
              state.status === 'pending' ? `Check again for ${label}` : `Refresh ${label}`
            }
          >
            {state.status === 'pending' ? 'Check again' : 'Refresh'}
          </button>
        </p>
      )}
    </>
  );
}

function DevelopmentActivity({
  state,
  refresh,
  onOpenActivity,
}: {
  readonly state: RepositoryStatistics['activity']['state'];
  readonly refresh: () => void;
  readonly onOpenActivity: (trigger: HTMLElement) => void;
}) {
  const metrics = state.data === null ? null : summarizeWeeklyActivity(state.data);
  const comparison = metrics?.comparison ?? null;
  const change =
    comparison === null
      ? null
      : comparison.changePercent > 0
        ? `up ${formatPercent(comparison.changePercent)}`
        : comparison.changePercent < 0
          ? `down ${formatPercent(Math.abs(comparison.changePercent))}`
          : 'unchanged';

  return (
    <section aria-labelledby="insights-activity-heading" className="panel">
      <div className="panel-head">
        <h3 id="insights-activity-heading">Development activity</h3>
      </div>
      <p className="note">
        GitHub-reported weekly commit activity, separate from the bounded commit sample in Activity.
        GitHub statistics exclude merge commits, and the newest returned week may be incomplete.
      </p>
      <MetricState state={state} label="weekly activity statistics" onRefresh={refresh} />
      {metrics !== null && (
        <>
          <dl className="stats">
            <div className="stat">
              <dt>Returned-range commits</dt>
              <dd>{formatCount(metrics.returnedRangeCommitTotal)}</dd>
            </div>
            <div className="stat">
              <dt>Active weeks</dt>
              <dd>
                {formatCount(metrics.activeWeeks)} of {formatCount(metrics.weeks.length)}
              </dd>
            </div>
            {comparison !== null && change !== null && (
              <div className="stat">
                <dt>Newest 26 vs preceding 26 weeks</dt>
                <dd>
                  {formatCount(comparison.newestCommits)} vs{' '}
                  {formatCount(comparison.precedingCommits)} ({change})
                </dd>
              </div>
            )}
          </dl>
          <WeeklyActivityChart weeks={metrics.weeks} />
        </>
      )}
      {state.status === 'ready' && state.data !== null && metrics === null && (
        <p className="note empty">GitHub returned no weekly activity rows.</p>
      )}
      <p>
        <button
          type="button"
          className="primary"
          data-activity-button
          onClick={(event) => onOpenActivity(event.currentTarget)}
        >
          Open Activity
        </button>
      </p>
    </section>
  );
}

function Contributors({
  state,
  refresh,
}: {
  readonly state: RepositoryStatistics['contributors']['state'];
  readonly refresh: () => void;
}) {
  const metrics = state.data === null ? null : summarizeContributors(state.data);
  const top = metrics?.linkedAccounts.slice(0, 5) ?? [];
  const other =
    metrics?.linkedAccounts.slice(5).reduce((sum, account) => sum + account.commits, 0) ?? 0;

  return (
    <section aria-labelledby="insights-contributors-heading" className="panel">
      <div className="panel-head">
        <h3 id="insights-contributors-heading">Contributors</h3>
      </div>
      <p className="note">
        GitHub-attributed accounts are not a verified count of unique people. No contributor email
        addresses are shown.
      </p>
      <MetricState state={state} label="contributor statistics" onRefresh={refresh} />
      {metrics !== null && (
        <>
          <dl className="stats">
            {top.map((account) => (
              <div key={account.accountId} className="stat">
                <dt>{account.login}</dt>
                <dd>{formatCommitCount(account.commits)}</dd>
              </div>
            ))}
            {other > 0 && (
              <div className="stat">
                <dt>Other linked accounts</dt>
                <dd>{formatCommitCount(other)}</dd>
              </div>
            )}
            {metrics.unattributedCommitTotal > 0 && (
              <div className="stat">
                <dt>Unattributed contributions</dt>
                <dd>{formatCommitCount(metrics.unattributedCommitTotal)}</dd>
              </div>
            )}
            <div className="stat">
              <dt>Returned contribution total</dt>
              <dd>{formatCommitCount(metrics.returnedContributionTotal)}</dd>
            </div>
          </dl>
        </>
      )}
      {state.status === 'ready' && state.data !== null && metrics === null && (
        <p className="note empty">GitHub returned no contributor rows.</p>
      )}
    </section>
  );
}

function useCollectionPages<T>(collection: SharedPageCollection<T>) {
  return useSyncExternalStore(collection.subscribe, collection.getSnapshot, collection.getSnapshot);
}

function useSharedList<T>({
  collection,
  describe,
  onUnauthorized,
}: {
  readonly collection: SharedPageCollection<T>;
  readonly describe: (error: unknown, now?: number) => ActivityFailure;
  readonly onUnauthorized: () => void;
}) {
  const loadPage = useCallback(
    (cursor: PageCursor | null, signal: AbortSignal) => collection.loadPage(cursor, signal),
    [collection],
  );
  const list = usePagedList({ loadPage, describe, onUnauthorized });
  const pages = useCollectionPages(collection);
  const state = useMemo<PagedListState<T>>(() => {
    if (pages.length === 0) return list.state;
    const items: T[] = [];
    let skipped = 0;
    let omitted = 0;
    for (const page of pages) {
      items.push(...page.items);
      skipped += page.skipped;
      omitted += page.omitted;
    }
    return {
      ...list.state,
      phase: 'ready',
      items,
      skipped,
      omitted,
      next: pages[pages.length - 1]?.next ?? list.state.next,
    };
  }, [list.state, pages]);

  // Pages completed by Activity are already cached; adopt them without issuing extra requests.
  useEffect(() => {
    const next = list.state.next;
    if (list.state.phase === 'ready' && next?.kind === 'more' && pages.length >= next.cursor.page) {
      list.loadMore();
    }
  }, [list, pages.length]);

  return { ...list, state };
}

function collaborationStatusText(
  status: ReturnType<typeof statusOf>,
  count: number,
  singular: string,
  plural: string,
) {
  const loaded = `${formatCount(count)} ${count === 1 ? singular : plural}`;
  if (status === 'loading') return 'Loading';
  if (status === 'complete') return `Complete · ${loaded} loaded`;
  if (status === 'failed') return 'Failed';
  if (status === 'partial_error') return `Partial, with an error · ${loaded} loaded`;
  return `Partial · ${loaded} loaded`;
}

function PullRequestSummary({
  collaboration,
  onUnauthorized,
}: {
  readonly collaboration: RepositoryCollaboration;
  readonly onUnauthorized: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { state, loadMore, retry, blocked } = useSharedList({
    collection: collaboration.pullRequests,
    describe: describePullFailure,
    onUnauthorized,
  });
  const status = statusOf(state);
  const counts = state.items.reduce(
    (result, pull) => {
      if (pull.state === 'open') {
        result.open += 1;
      } else if (pull.state === 'draft') {
        result.draft += 1;
      } else if (pull.state === 'merged') {
        result.merged += 1;
      } else {
        result.closedUnmerged += 1;
      }
      return result;
    },
    { open: 0, draft: 0, merged: 0, closedUnmerged: 0 },
  );
  const partial = partialListMessage({
    noun: 'pull requests',
    next: state.next,
    skipped: state.skipped,
  });

  return (
    <section aria-labelledby="insights-pulls-heading" className="panel">
      <div className="panel-head">
        <h4 id="insights-pulls-heading" ref={headingRef} tabIndex={-1}>
          Pull requests
        </h4>
        <span
          className={`chip ${status === 'complete' ? 'chip-ok' : status === 'failed' || status === 'partial_error' ? 'chip-error' : 'chip-warn'}`}
        >
          {collaborationStatusText(status, state.items.length, 'pull request', 'pull requests')}
        </span>
      </div>
      <p className="note">
        Counts below are for {formatCount(state.items.length)} loaded{' '}
        {state.items.length === 1 ? 'pull request' : 'pull requests'}, not exact repository-wide
        totals.
      </p>
      {state.phase === 'loading' && <p role="status">Loading pull requests…</p>}
      {state.phase === 'failed' && state.error !== null && (
        <FirstPageFailure
          error={state.error}
          blocked={blocked}
          focusTarget={headingRef}
          onRetry={retry}
        />
      )}
      {state.phase === 'failed' && state.blockedUntil !== null && (
        <p role="status" className="notice notice-warning">
          {describeBlockedUntil(state.blockedUntil)}
        </p>
      )}
      {state.phase === 'ready' && (
        <>
          {partial !== null && (
            <p role="status" className="notice notice-warning">
              {partial}
            </p>
          )}
          <dl className="stats">
            <div className="stat">
              <dt>Open</dt>
              <dd>{formatCount(counts.open)}</dd>
            </div>
            <div className="stat">
              <dt>Draft</dt>
              <dd>{formatCount(counts.draft)}</dd>
            </div>
            <div className="stat">
              <dt>Merged</dt>
              <dd>{formatCount(counts.merged)}</dd>
            </div>
            <div className="stat">
              <dt>Closed, unmerged</dt>
              <dd>{formatCount(counts.closedUnmerged)}</dd>
            </div>
          </dl>
          <MoreControls
            state={state}
            blocked={blocked}
            label="older pull requests"
            focusTarget={headingRef}
            onLoadMore={loadMore}
          />
        </>
      )}
    </section>
  );
}

function IssueSummary({
  collaboration,
  onUnauthorized,
}: {
  readonly collaboration: RepositoryCollaboration;
  readonly onUnauthorized: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { state, loadMore, retry, blocked } = useSharedList({
    collection: collaboration.issues,
    describe: describeIssueFailure,
    onUnauthorized,
  });
  const status = statusOf(state);
  const counts = state.items.reduce(
    (result, issue) => {
      result[issue.state] += 1;
      return result;
    },
    { open: 0, closed: 0 },
  );
  const partial = partialListMessage({ noun: 'issues', next: state.next, skipped: state.skipped });
  const omittedNote = omittedPullRequestsMessage(state.omitted);
  const mixedEntries = state.items.length + state.skipped + state.omitted;

  return (
    <section aria-labelledby="insights-issues-heading" className="panel">
      <div className="panel-head">
        <h4 id="insights-issues-heading" ref={headingRef} tabIndex={-1}>
          Issues
        </h4>
        <span
          className={`chip ${status === 'complete' ? 'chip-ok' : status === 'failed' || status === 'partial_error' ? 'chip-error' : 'chip-warn'}`}
        >
          {collaborationStatusText(status, state.items.length, 'issue', 'issues')}
        </span>
      </div>
      <p className="note">
        {formatCount(state.items.length)} {state.items.length === 1 ? 'issue' : 'issues'} loaded
        from {formatCount(mixedEntries)} examined entries in GitHub&apos;s mixed issue/pull-request
        endpoint. Counts are not exact repository-wide totals.
      </p>
      {state.phase === 'loading' && <p role="status">Loading issues…</p>}
      {state.phase === 'failed' && state.error !== null && (
        <FirstPageFailure
          error={state.error}
          blocked={blocked}
          focusTarget={headingRef}
          onRetry={retry}
        />
      )}
      {state.phase === 'failed' && state.blockedUntil !== null && (
        <p role="status" className="notice notice-warning">
          {describeBlockedUntil(state.blockedUntil)}
        </p>
      )}
      {state.phase === 'ready' && (
        <>
          {partial !== null && (
            <p role="status" className="notice notice-warning">
              {partial}
            </p>
          )}
          {omittedNote !== null && <p className="note">{omittedNote}</p>}
          <dl className="stats">
            <div className="stat">
              <dt>Open</dt>
              <dd>{formatCount(counts.open)}</dd>
            </div>
            <div className="stat">
              <dt>Closed</dt>
              <dd>{formatCount(counts.closed)}</dd>
            </div>
          </dl>
          <MoreControls
            state={state}
            blocked={blocked}
            label="older issues"
            focusTarget={headingRef}
            onLoadMore={loadMore}
          />
        </>
      )}
    </section>
  );
}

function CollaborationSummary({
  collaboration,
  onUnauthorized,
}: {
  readonly collaboration: RepositoryCollaboration;
  readonly onUnauthorized: () => void;
}) {
  return (
    <div className="insights-collaboration">
      <PullRequestSummary collaboration={collaboration} onUnauthorized={onUnauthorized} />
      <IssueSummary collaboration={collaboration} onUnauthorized={onUnauthorized} />
    </div>
  );
}

function RepositoryStructure({
  summary,
  onOpenArchitecture,
}: {
  readonly summary: CompactArchitectureSummary | null;
  readonly onOpenArchitecture: (trigger: HTMLElement) => void;
}) {
  return (
    <section aria-labelledby="insights-structure-heading" className="panel">
      <div className="panel-head">
        <h3 id="insights-structure-heading">Repository structure</h3>
      </div>
      {summary === null ? (
        <>
          <p className="note">
            Structure information has not been loaded in this session. Insights will not request the
            file tree automatically.
          </p>
          <p>
            <button
              type="button"
              className="primary"
              data-architecture-button
              onClick={(event) => onOpenArchitecture(event.currentTarget)}
            >
              Open Architecture
            </button>
          </p>
        </>
      ) : (
        <>
          <p className="note">
            Snapshot of {summary.branch} at commit <code>{summary.commitSha.slice(0, 7)}</code>.
          </p>
          <span className={`chip ${summary.totals.exact ? 'chip-ok' : 'chip-warn'}`}>
            {summary.totals.exact ? 'Complete' : 'Partial · lower bounds'}
          </span>
          <dl className="stats">
            <div className="stat">
              <dt>Files</dt>
              <dd>{boundedFigure(summary.totals.files, formatCount, summary.totals.exact)}</dd>
            </div>
            <div className="stat">
              <dt>Folders</dt>
              <dd>
                {boundedFigure(summary.totals.directories, formatCount, summary.totals.exact)}
              </dd>
            </div>
            <div className="stat">
              <dt>Total size</dt>
              <dd>{boundedFigure(summary.totals.bytes, formatBytes, summary.totals.bytesExact)}</dd>
            </div>
            <div className="stat">
              <dt>Deepest level</dt>
              <dd>{boundedFigure(summary.totals.maxDepth, formatCount, summary.totals.exact)}</dd>
            </div>
          </dl>
          {summary.totals.filesWithoutSize > 0 && (
            <p className="note">
              {formatCount(summary.totals.filesWithoutSize)} files have no reported size. The byte
              total is not exact.
            </p>
          )}
          <p>
            <button
              type="button"
              data-architecture-button
              onClick={(event) => onOpenArchitecture(event.currentTarget)}
            >
              Open Architecture
            </button>
          </p>
        </>
      )}
    </section>
  );
}

export function RepositoryInsights({
  repo,
  collaboration,
  architectureSummary,
  onBack,
  active = true,
  onOpenActivity,
  onOpenArchitecture,
}: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [collaborationRequested, setCollaborationRequested] = useState(false);
  const { statistics, endSession, enableStatistics } = useRepositoryStatisticsScope();

  useEffect(() => {
    if (active) headingRef.current?.focus();
  }, [active]);

  useEffect(() => {
    if (active) enableStatistics({ activity: true, contributors: true });
  }, [active, enableStatistics]);

  return (
    <section aria-labelledby="insights-heading" className="repository-insights">
      <div className="insights-head">
        <button type="button" onClick={onBack}>
          ← Back to repository overview
        </button>
        <h2 id="insights-heading" ref={headingRef} tabIndex={-1}>
          {repo.fullName} · Insights
        </h2>
      </div>

      <AtAGlance repo={repo} />
      <div className="insights-grid">
        <DevelopmentActivity
          state={statistics.activity.state}
          refresh={() => {
            void statistics.activity.refresh();
          }}
          onOpenActivity={onOpenActivity}
        />
        <Contributors
          state={statistics.contributors.state}
          refresh={() => {
            void statistics.contributors.refresh();
          }}
        />
      </div>
      <section aria-labelledby="insights-collaboration-heading" className="panel">
        <div className="panel-head">
          <h3 id="insights-collaboration-heading">Collaboration</h3>
        </div>
        <p className="note">
          The collaboration summary loads only when requested. Its counts describe loaded records,
          not exact repository-wide totals.
        </p>
        {!collaborationRequested ? (
          <p>
            <button
              type="button"
              className="primary"
              onClick={() => setCollaborationRequested(true)}
            >
              Load collaboration summary
            </button>
          </p>
        ) : (
          <CollaborationSummary collaboration={collaboration} onUnauthorized={endSession} />
        )}
      </section>
      <RepositoryStructure summary={architectureSummary} onOpenArchitecture={onOpenArchitecture} />
    </section>
  );
}
