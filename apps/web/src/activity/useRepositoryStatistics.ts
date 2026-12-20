import { useCallback, useEffect, useRef, useState } from 'react';
import { describeGitHubError, REPOSITORY_MESSAGES } from '../dashboard/messages.ts';
import { GitHubApiError, type GitHubRateLimit } from '../github/client.ts';
import {
  loadContributorStatistics,
  loadWeeklyCommitActivity,
  type ContributorActivity,
  type StatisticsResponse,
  type WeeklyCommitActivity,
} from '../github/statistics.ts';
import type { RepositoryRef } from '../github/tree.ts';

export type StatisticsStatus = 'idle' | 'loading' | 'ready' | 'pending' | 'empty' | 'failed';

export interface StatisticsFailure {
  readonly text: string;
  readonly retryable: boolean;
}

export interface StatisticsState<T> {
  readonly status: StatisticsStatus;
  readonly data: T | null;
  readonly error: StatisticsFailure | null;
  readonly rateLimit: GitHubRateLimit | null;
  readonly blockedUntil: number | null;
}

interface StatisticsOptions<T> {
  readonly accessToken: string;
  readonly repository: RepositoryRef;
  readonly enabled: boolean;
  readonly load: (
    token: string,
    repository: RepositoryRef,
    signal: AbortSignal,
  ) => Promise<StatisticsResponse<T>>;
  readonly onUnauthorized: () => void;
}

export interface RepositoryStatisticsEnablement {
  readonly activity: boolean;
  readonly contributors: boolean;
}

const INITIAL_STATE: StatisticsState<never> = {
  status: 'idle',
  data: null,
  error: null,
  rateLimit: null,
  blockedUntil: null,
};

const MAX_TIMEOUT_MS = 2_147_483_647;

function failureFor(error: unknown, now: number): StatisticsFailure {
  if (!(error instanceof GitHubApiError)) {
    return { text: REPOSITORY_MESSAGES.generic, retryable: false };
  }
  switch (error.kind) {
    case 'rate_limited':
      return { text: describeGitHubError(error, now), retryable: true };
    case 'forbidden':
      return {
        text: 'GitHub refused access to these repository statistics. Confirm the GitHub App can access this repository.',
        retryable: false,
      };
    case 'network':
      return { text: REPOSITORY_MESSAGES.network, retryable: true };
    case 'http':
      return {
        text: REPOSITORY_MESSAGES.generic,
        retryable: error.status === 408 || (error.status !== undefined && error.status >= 500),
      };
    case 'invalid_response':
      return {
        text: 'GitHub returned statistics that could not be used.',
        retryable: false,
      };
    case 'unauthorized':
      return { text: 'Your GitHub session has ended. Please sign in again.', retryable: false };
  }
}

function blockedUntil(rateLimit: GitHubRateLimit | null): number | null {
  return rateLimit?.remaining === 0 && rateLimit.resetAt !== null ? rateLimit.resetAt : null;
}

function useStatistics<T>({
  accessToken,
  repository,
  enabled,
  load,
  onUnauthorized,
}: StatisticsOptions<T>) {
  const [state, setState] = useState<StatisticsState<T>>(INITIAL_STATE);
  const stateRef = useRef(state);
  const activeRequest = useRef<AbortController | null>(null);
  const blockedUntilRef = useRef<number | null>(null);
  const repositoryKey = `${accessToken}:${repository.owner}/${repository.name}`;
  const previousRepositoryKey = useRef(repositoryKey);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (previousRepositoryKey.current === repositoryKey) return;
    previousRepositoryKey.current = repositoryKey;
    activeRequest.current?.abort();
    activeRequest.current = null;
    blockedUntilRef.current = null;
    stateRef.current = INITIAL_STATE;
    setState(INITIAL_STATE);
  }, [repositoryKey]);

  const refresh = useCallback(async () => {
    if (activeRequest.current !== null) return;
    const until = blockedUntilRef.current;
    if (until !== null && Date.now() < until) return;

    const controller = new AbortController();
    activeRequest.current = controller;
    setState((current) => ({ ...current, status: 'loading', error: null }));

    try {
      const result = await load(
        accessToken,
        { owner: repository.owner, name: repository.name },
        controller.signal,
      );
      if (controller.signal.aborted) return;

      const limit = result.rateLimit;
      const blockedAt = blockedUntil(limit);
      blockedUntilRef.current = blockedAt;
      if (result.kind === 'available') {
        setState({
          status: 'ready',
          data: result.data,
          error: null,
          rateLimit: limit,
          blockedUntil: blockedAt,
        });
      } else {
        setState((current) => ({
          ...current,
          status: result.kind,
          error: null,
          rateLimit: limit,
          blockedUntil: blockedAt,
        }));
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GitHubApiError && error.kind === 'unauthorized') onUnauthorized();
      const failure = failureFor(error, Date.now());
      const resetAt =
        error instanceof GitHubApiError && error.kind === 'rate_limited'
          ? (error.resetAt ?? null)
          : null;
      blockedUntilRef.current = resetAt;
      setState((current) => ({
        ...current,
        status: 'failed',
        error: failure,
        rateLimit: null,
        blockedUntil: resetAt,
      }));
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, [accessToken, onUnauthorized, repository.name, repository.owner, load]);

  useEffect(() => {
    if (!enabled) return;
    const currentStatus = stateRef.current.status;
    if (currentStatus === 'ready' || currentStatus === 'pending' || currentStatus === 'empty')
      return;
    let active = true;
    queueMicrotask(() => {
      if (active) void refresh();
    });
    return () => {
      active = false;
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [enabled, refresh]);

  const until = state.blockedUntil;
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(
      () => {
        blockedUntilRef.current = null;
        setState((current) =>
          current.blockedUntil === until ? { ...current, blockedUntil: null } : current,
        );
      },
      Math.min(Math.max(until - Date.now(), 0), MAX_TIMEOUT_MS),
    );
    return () => clearTimeout(timer);
  }, [until]);

  return { state, refresh };
}

export function useRepositoryStatistics(
  accessToken: string,
  repository: RepositoryRef,
  onUnauthorized: () => void,
  enabled: boolean | RepositoryStatisticsEnablement = true,
) {
  const activity = useStatistics<readonly WeeklyCommitActivity[]>({
    accessToken,
    repository,
    enabled: typeof enabled === 'boolean' ? enabled : enabled.activity,
    load: loadWeeklyCommitActivity,
    onUnauthorized,
  });
  const contributors = useStatistics<readonly ContributorActivity[]>({
    accessToken,
    repository,
    enabled: typeof enabled === 'boolean' ? enabled : enabled.contributors,
    load: loadContributorStatistics,
    onUnauthorized,
  });
  return { activity, contributors };
}
