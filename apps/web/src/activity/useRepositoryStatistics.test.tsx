import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubApiError, type GitHubRateLimit } from '../github/client.ts';
import {
  loadContributorStatistics,
  loadWeeklyCommitActivity,
  type StatisticsResponse,
} from '../github/statistics.ts';
import { TEST_TOKEN } from '../testing/fakeFetch.ts';
import type { RepositoryRef } from '../github/tree.ts';
import { useRepositoryStatistics } from './useRepositoryStatistics.ts';

vi.mock('../github/statistics.ts', () => ({
  loadContributorStatistics: vi.fn(),
  loadWeeklyCommitActivity: vi.fn(),
}));

const REPOSITORY: RepositoryRef = { owner: 'octo', name: 'alpha' };

function available<T>(data: T, rateLimit: GitHubRateLimit | null = null): StatisticsResponse<T> {
  return { kind: 'available', data, rateLimit };
}

function setup(onUnauthorized = vi.fn()) {
  return {
    ...renderHook(() => useRepositoryStatistics(TEST_TOKEN, REPOSITORY, onUnauthorized)),
    onUnauthorized,
  };
}

beforeEach(() => {
  vi.mocked(loadWeeklyCommitActivity).mockReset();
  vi.mocked(loadContributorStatistics).mockReset();
  vi.mocked(loadWeeklyCommitActivity).mockResolvedValue(available([]));
  vi.mocked(loadContributorStatistics).mockResolvedValue(available([]));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useRepositoryStatistics', () => {
  it.each([
    ['network', new GitHubApiError('network'), true, /connection/i],
    ['rate limit without a reset', new GitHubApiError('rate_limited'), true, /rate limit/i],
    ['forbidden', new GitHubApiError('forbidden'), false, /refused access/i],
    ['missing resource', new GitHubApiError('http', { status: 404 }), false, /GitHub/i],
    ['request timeout', new GitHubApiError('http', { status: 408 }), true, /GitHub/i],
    ['server error', new GitHubApiError('http', { status: 503 }), true, /GitHub/i],
    ['invalid response', new GitHubApiError('invalid_response'), false, /could not be used/i],
    ['unexpected error', new Error('private details'), false, /GitHub/i],
  ])('translates %s errors into independent retry state', async (_name, error, retryable, text) => {
    vi.mocked(loadWeeklyCommitActivity).mockRejectedValue(error);
    const { result, onUnauthorized } = setup();

    await waitFor(() => expect(result.current.activity.state.status).toBe('failed'));
    expect(result.current.activity.state.error).toMatchObject({ retryable });
    expect(result.current.activity.state.error?.text).toMatch(text);
    expect(result.current.contributors.state.status).toBe('ready');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('ends the session on unauthorized responses without failing the other metric', async () => {
    vi.mocked(loadWeeklyCommitActivity).mockRejectedValue(new GitHubApiError('unauthorized'));
    const { result, onUnauthorized } = setup();

    await waitFor(() => expect(result.current.activity.state.status).toBe('failed'));
    expect(result.current.activity.state.error).toMatchObject({ retryable: false });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(result.current.contributors.state.status).toBe('ready');
  });

  it('coalesces refresh while loading and blocks retries until the reported cooldown expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    let resolveActivity!: (response: StatisticsResponse<readonly never[]>) => void;
    vi.mocked(loadWeeklyCommitActivity).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveActivity = resolve;
        }),
    );
    const resetAt = Date.now() + 100;
    const { result } = setup();

    await act(async () => {
      await Promise.resolve();
    });
    expect(loadWeeklyCommitActivity).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.activity.refresh();
    });
    expect(loadWeeklyCommitActivity).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveActivity(available([], { remaining: 0, resetAt }));
      await Promise.resolve();
    });
    expect(result.current.activity.state.blockedUntil).toBe(resetAt);
    await act(async () => {
      await result.current.activity.refresh();
    });
    expect(loadWeeklyCommitActivity).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(result.current.activity.state.blockedUntil).toBeNull();
    vi.mocked(loadWeeklyCommitActivity).mockResolvedValue(available([]));
    await act(async () => {
      await result.current.activity.refresh();
    });
    expect(loadWeeklyCommitActivity).toHaveBeenCalledTimes(2);
  });

  it('does not retain an expiry timer for unreadable or non-exhausted rate-limit headers', async () => {
    const limits: (GitHubRateLimit | null)[] = [
      null,
      { remaining: 10, resetAt: null },
      { remaining: 0, resetAt: null },
    ];
    for (const rateLimit of limits) {
      vi.mocked(loadWeeklyCommitActivity).mockResolvedValue(available([], rateLimit));
      const { result, unmount } = setup();
      await waitFor(() => expect(result.current.activity.state.status).toBe('ready'));
      expect(result.current.activity.state.blockedUntil).toBeNull();
      unmount();
    }
  });

  it('aborts pending work when unmounted and ignores its late rejection', async () => {
    let rejectActivity!: (error: unknown) => void;
    vi.mocked(loadWeeklyCommitActivity).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectActivity = reject;
        }),
    );
    const { result, unmount } = setup();

    await act(async () => {
      await Promise.resolve();
    });
    const signal = vi.mocked(loadWeeklyCommitActivity).mock.calls[0]?.[2];
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      rejectActivity(new DOMException('Aborted', 'AbortError'));
      await Promise.resolve();
    });
    expect(result.current.activity.state.status).toBe('loading');
  });
});
