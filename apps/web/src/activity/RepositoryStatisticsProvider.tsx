import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { RepositoryRef } from '../github/tree.ts';
import {
  useRepositoryStatistics,
  type RepositoryStatisticsEnablement,
} from './useRepositoryStatistics.ts';

export type RepositoryStatistics = ReturnType<typeof useRepositoryStatistics>;

interface RepositoryStatisticsScope {
  readonly statistics: RepositoryStatistics;
  readonly enableStatistics: (selection: RepositoryStatisticsEnablement) => void;
  readonly endSession: () => void;
}

const RepositoryStatisticsContext = createContext<RepositoryStatisticsScope | null>(null);

interface Props {
  readonly accessToken: string;
  readonly repository: RepositoryRef;
  readonly onUnauthorized: () => void;
  readonly loadOnMount?: boolean;
  readonly children: ReactNode;
}

/** Shares lazy-loaded statistics between Insights and Reports for one selected repository. */
export function RepositoryStatisticsProvider({
  accessToken,
  repository,
  onUnauthorized,
  loadOnMount = true,
  children,
}: Props) {
  const endedRef = useRef(false);
  const repositoryKey = `${repository.owner}/${repository.name}`;
  const [selectionState, setSelectionState] = useState<{
    readonly repositoryKey: string;
    readonly selection: RepositoryStatisticsEnablement | null;
  }>({ repositoryKey, selection: null });
  const enableStatistics = useCallback(
    (selection: RepositoryStatisticsEnablement) => {
      setSelectionState({ repositoryKey, selection });
    },
    [repositoryKey],
  );
  const exactSelection =
    selectionState.repositoryKey === repositoryKey ? selectionState.selection : null;
  const endSession = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    onUnauthorized();
  }, [onUnauthorized]);
  const statistics = useRepositoryStatistics(accessToken, repository, endSession, {
    activity: exactSelection?.activity ?? loadOnMount,
    contributors: exactSelection?.contributors ?? loadOnMount,
  });

  const value = useMemo(
    () => ({ statistics, enableStatistics, endSession }),
    [statistics, enableStatistics, endSession],
  );

  return (
    <RepositoryStatisticsContext.Provider value={value}>
      {children}
    </RepositoryStatisticsContext.Provider>
  );
}

export function useRepositoryStatisticsScope(): RepositoryStatisticsScope {
  const scope = useContext(RepositoryStatisticsContext);
  if (scope === null) {
    throw new Error('Repository statistics must be read inside RepositoryStatisticsProvider.');
  }
  return scope;
}
