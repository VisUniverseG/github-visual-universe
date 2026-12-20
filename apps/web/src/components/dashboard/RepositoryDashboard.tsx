import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCount } from '../../dashboard/format.ts';
import {
  DEFAULT_FILTERS,
  NO_LANGUAGE,
  applyFilters,
  hasActiveFilters,
  type Filters,
} from '../../dashboard/filters.ts';
import { REPOSITORY_MESSAGES } from '../../dashboard/messages.ts';
import { computeStats, languageDistribution } from '../../dashboard/stats.ts';
import { useRepositoryDataset } from '../../dashboard/useRepositoryDataset.ts';
import { RepositoryCollaboration } from '../../activity/collaboration.ts';
import { RepositoryStatisticsProvider } from '../../activity/RepositoryStatisticsProvider.tsx';
import { ActivityView } from '../activity/ActivityView.tsx';
import { ArchitectureView } from '../architecture/ArchitectureView.tsx';
import type { CompactArchitectureSummary } from '../../architecture/summary.ts';
import { DataStatus } from './DataStatus.tsx';
import { FilterBar, type LanguageOption } from './FilterBar.tsx';
import { LanguageChart } from './LanguageChart.tsx';
import { RepositoryCard } from './RepositoryCard.tsx';
import { RepositoryDetail } from './RepositoryDetail.tsx';
import { RepositoryInsights } from './RepositoryInsights.tsx';
import { RepositoryReports } from './RepositoryReports.tsx';
import { StatsGrid } from './StatsGrid.tsx';

type RepositoryViewKind = 'insights' | 'architecture' | 'activity' | 'reports';

interface ViewEntry {
  readonly kind: RepositoryViewKind;
  readonly repoId: number;
  readonly returnFocus: HTMLElement;
}

interface StoredArchitectureSummary {
  readonly repoId: number;
  readonly repositoryKey: string;
  readonly summary: CompactArchitectureSummary;
}

function repositoryKey(repo: {
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string | null;
}) {
  return `${repo.owner}/${repo.name}:${repo.defaultBranch ?? ''}`;
}

interface Props {
  readonly accessToken: string;
  /** Called when GitHub rejects the token (401). Must be referentially stable. */
  readonly onUnauthorized: () => void;
}

export function RepositoryDashboard({ accessToken, onUnauthorized }: Props) {
  const { data, viewer, retry, loadMore, retryViewer } = useRepositoryDataset(
    accessToken,
    onUnauthorized,
  );
  const viewerLogin = viewer.kind === 'ok' ? viewer.login : null;
  const complete = data.phase === 'complete';
  // Figures are only final when every page loaded AND every entry was readable.
  const exact = complete && data.skipped === 0;

  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const returnFocusId = useRef<number | null>(null);
  const [viewStack, setViewStack] = useState<readonly ViewEntry[]>([]);
  const [insightsVisitedRepoId, setInsightsVisitedRepoId] = useState<number | null>(null);
  const [activityVisitedRepoId, setActivityVisitedRepoId] = useState<number | null>(null);
  const [reportsVisitedRepoId, setReportsVisitedRepoId] = useState<number | null>(null);
  const [architectureSummary, setArchitectureSummary] = useState<StoredArchitectureSummary | null>(
    null,
  );
  const [sessionToken, setSessionToken] = useState(accessToken);
  const sessionChanged = sessionToken !== accessToken;
  const focusAfterPop = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!sessionChanged) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setSessionToken(accessToken);
      setSelectedId(null);
      setViewStack([]);
      setInsightsVisitedRepoId(null);
      setActivityVisitedRepoId(null);
      setReportsVisitedRepoId(null);
      setArchitectureSummary(null);
      focusAfterPop.current = null;
    });
    return () => {
      active = false;
    };
  }, [accessToken, sessionChanged]);

  // Statistics and the chart always describe the whole loaded dataset, never the filtered view
  // and never just the latest page.
  const stats = useMemo(() => computeStats(data.items, viewerLogin), [data.items, viewerLogin]);
  const distribution = useMemo(() => languageDistribution(data.items), [data.items]);
  const visible = useMemo(
    () => applyFilters(data.items, filters, viewerLogin),
    [data.items, filters, viewerLogin],
  );
  const languageOptions = useMemo<LanguageOption[]>(
    () =>
      distribution.entries.map((entry) => ({
        value: entry.language ?? NO_LANGUAGE,
        label: `${entry.language ?? 'No language detected'} (${formatCount(entry.count)})`,
      })),
    [distribution],
  );

  const selected = useMemo(
    () =>
      sessionChanged || selectedId === null
        ? null
        : (data.items.find((item) => item.id === selectedId) ?? null),
    [data.items, selectedId, sessionChanged],
  );
  const collaboration = useMemo(
    () =>
      selected === null
        ? null
        : new RepositoryCollaboration(accessToken, { owner: selected.owner, name: selected.name }),
    [accessToken, selected],
  );

  useEffect(() => {
    return () => collaboration?.dispose();
  }, [collaboration]);

  // After the detail panel closes, return focus to the card that opened it.
  useEffect(() => {
    if (selectedId === null && returnFocusId.current !== null) {
      document
        .querySelector<HTMLElement>(`[data-repo-id="${String(returnFocusId.current)}"]`)
        ?.focus();
      returnFocusId.current = null;
    }
  }, [selectedId]);

  const activeStack = sessionChanged
    ? []
    : viewStack.filter((entry) => entry.repoId === selectedId);
  const activeEntry = activeStack[activeStack.length - 1] ?? null;
  const viewRepo =
    activeEntry === null
      ? null
      : (data.items.find((item) => item.id === activeEntry.repoId) ?? null);

  useEffect(() => {
    const target = focusAfterPop.current;
    if (target !== null) {
      focusAfterPop.current = null;
      target.focus();
    }
  }, [activeStack.length, activeEntry?.kind]);

  const clearSelectedRepositoryState = () => {
    setViewStack([]);
    setInsightsVisitedRepoId(null);
    setActivityVisitedRepoId(null);
    setReportsVisitedRepoId(null);
    setArchitectureSummary(null);
  };

  const selectRepository = (id: number) => {
    if (id !== selectedId) clearSelectedRepositoryState();
    setSelectedId(id);
  };

  const openRepositoryView = (kind: RepositoryViewKind, trigger: HTMLElement) => {
    if (selected === null) return;
    if (kind === 'insights') setInsightsVisitedRepoId(selected.id);
    if (kind === 'activity') setActivityVisitedRepoId(selected.id);
    if (kind === 'reports') setReportsVisitedRepoId(selected.id);
    setViewStack((current) => [
      ...current.filter((entry) => entry.repoId === selected.id),
      { kind, repoId: selected.id, returnFocus: trigger },
    ]);
  };

  const backFromView = () => {
    const last = activeStack[activeStack.length - 1];
    if (last !== undefined) focusAfterPop.current = last.returnFocus;
    setViewStack((current) => {
      return current.slice(0, -1);
    });
  };

  const closeDetail = () => {
    returnFocusId.current = selectedId;
    clearSelectedRepositoryState();
    setSelectedId(null);
  };

  const publishArchitectureSummary = useCallback(
    (summary: CompactArchitectureSummary) => {
      if (selected === null) return;
      setArchitectureSummary({
        repoId: selected.id,
        repositoryKey: repositoryKey(selected),
        summary,
      });
    },
    [selected],
  );
  const selectedSummary =
    selected !== null &&
    architectureSummary?.repoId === selected.id &&
    architectureSummary.repositoryKey === repositoryKey(selected)
      ? architectureSummary.summary
      : null;
  const parentView = activeStack.length > 1 ? activeStack[activeStack.length - 2] : null;
  const backLabel =
    parentView?.kind === 'insights'
      ? 'Insights'
      : parentView?.kind === 'reports'
        ? 'Reports'
        : 'repository overview';

  const hasItems = data.items.length > 0;
  const showEmpty = complete && !hasItems;
  const filtersActive = hasActiveFilters(filters);
  const reset = () => {
    setFilters((current) => ({ ...DEFAULT_FILTERS, sort: current.sort }));
  };

  return (
    <>
      <div className="dashboard" hidden={viewRepo !== null}>
        <DataStatus
          data={data}
          viewer={viewer}
          onRetry={retry}
          onLoadMore={loadMore}
          onRetryViewer={retryViewer}
        />

        {showEmpty && <p className="note empty">{REPOSITORY_MESSAGES.empty}</p>}

        {hasItems && (
          <>
            <div className="insights">
              <StatsGrid stats={stats} viewer={viewer} complete={exact} />
              <LanguageChart distribution={distribution} complete={exact} />
            </div>

            <section aria-labelledby="repos-heading" className="panel">
              <div className="panel-head">
                <h2 id="repos-heading">Repositories</h2>
                <span className="note" aria-live="polite">
                  Showing {formatCount(visible.length)} of {formatCount(data.items.length)}
                  {exact ? '' : ' (partial)'}
                </span>
              </div>

              <FilterBar
                filters={filters}
                onChange={setFilters}
                onReset={reset}
                canReset={filtersActive}
                languageOptions={languageOptions}
                ownershipAvailable={viewerLogin !== null}
                showOther={stats.other !== null && stats.other > 0}
              />

              <div className={selected ? 'repo-layout repo-layout-split' : 'repo-layout'}>
                {visible.length === 0 ? (
                  <div className="empty">
                    <p>{REPOSITORY_MESSAGES.noResults}</p>
                    <button type="button" onClick={reset}>
                      Reset filters
                    </button>
                  </div>
                ) : (
                  <div className="repo-grid">
                    {visible.map((repo) => (
                      <RepositoryCard
                        key={repo.id}
                        repo={repo}
                        selected={repo.id === selectedId}
                        onSelect={selectRepository}
                      />
                    ))}
                  </div>
                )}
                {selected && (
                  <RepositoryDetail
                    repo={selected}
                    onClose={closeDetail}
                    onOpenInsights={(trigger) => openRepositoryView('insights', trigger)}
                    onOpenArchitecture={(trigger) => openRepositoryView('architecture', trigger)}
                    onOpenActivity={(trigger) => openRepositoryView('activity', trigger)}
                    onOpenReports={(trigger) => openRepositoryView('reports', trigger)}
                  />
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {viewRepo && activeEntry?.kind === 'architecture' && (
        <ArchitectureView
          key={`architecture:${String(viewRepo.id)}:${viewRepo.defaultBranch ?? ''}`}
          repo={viewRepo}
          accessToken={accessToken}
          onUnauthorized={onUnauthorized}
          onBack={backFromView}
          backLabel={backLabel}
          onSummary={publishArchitectureSummary}
        />
      )}
      {selected &&
        collaboration?.belongsTo(selected) &&
        (insightsVisitedRepoId === selected.id || reportsVisitedRepoId === selected.id) && (
          <RepositoryStatisticsProvider
            key={`statistics:${String(selected.id)}`}
            accessToken={accessToken}
            repository={{ owner: selected.owner, name: selected.name }}
            onUnauthorized={onUnauthorized}
            loadOnMount={insightsVisitedRepoId === selected.id}
          >
            {insightsVisitedRepoId === selected.id && (
              <div
                hidden={activeEntry?.kind !== 'insights'}
                key={`insights:${String(selected.id)}`}
              >
                <RepositoryInsights
                  repo={selected}
                  collaboration={collaboration}
                  architectureSummary={selectedSummary}
                  onBack={backFromView}
                  active={activeEntry?.kind === 'insights'}
                  onOpenActivity={(trigger) => openRepositoryView('activity', trigger)}
                  onOpenArchitecture={(trigger) => openRepositoryView('architecture', trigger)}
                />
              </div>
            )}
            {reportsVisitedRepoId === selected.id && (
              <div hidden={activeEntry?.kind !== 'reports'} key={`reports:${String(selected.id)}`}>
                <RepositoryReports
                  repo={selected}
                  collaboration={collaboration}
                  architectureSummary={selectedSummary}
                  onBack={backFromView}
                  active={activeEntry?.kind === 'reports'}
                />
              </div>
            )}
          </RepositoryStatisticsProvider>
        )}
      {selected && collaboration?.belongsTo(selected) && activityVisitedRepoId === selected.id && (
        <div hidden={activeEntry?.kind !== 'activity'} key={`activity:${String(selected.id)}`}>
          <ActivityView
            repo={selected}
            collaboration={collaboration}
            accessToken={accessToken}
            onUnauthorized={onUnauthorized}
            onBack={backFromView}
            backLabel={backLabel}
            active={activeEntry?.kind === 'activity'}
          />
        </div>
      )}
    </>
  );
}
