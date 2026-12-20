import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TEST_TOKEN, createFakeFetch, fakeRepo, type Handler } from '../../testing/fakeFetch.ts';
import { RepositoryDashboard } from './RepositoryDashboard.tsx';

const GH = 'https://api.github.com';
const onUnauthorized = vi.fn();

function routes(): Record<string, Handler> {
  return {
    [`GET ${GH}/user`]: () => Response.json({ login: 'octo' }),
    [`GET ${GH}/user/installations`]: () =>
      Response.json({ total_count: 1, installations: [{ id: 7, account: { login: 'octo' } }] }),
    [`GET ${GH}/user/installations/7/repositories`]: () =>
      Response.json({
        total_count: 2,
        repositories: [
          fakeRepo(1, 'alpha', { default_branch: 'main' }),
          fakeRepo(2, 'beta', { default_branch: 'main' }),
        ],
      }),
    [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/alpha/stats/contributors`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/beta/stats/commit_activity`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/beta/stats/contributors`]: () => Response.json([]),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onUnauthorized.mockClear();
});

it('navigates to Reports lazily, restores focus, and resets the builder when the repository changes', async () => {
  const net = createFakeFetch(routes());
  vi.stubGlobal('fetch', net.fetch);
  render(<RepositoryDashboard accessToken={TEST_TOKEN} onUnauthorized={onUnauthorized} />);
  await screen.findByText('Complete · 2 repositories');

  fireEvent.click(screen.getByRole('button', { name: 'octo/alpha' }));
  const openReports = screen.getByRole('button', { name: 'View Reports' });
  fireEvent.click(openReports);

  const heading = await screen.findByRole('heading', { name: 'octo/alpha · Reports' });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(net.requests.some((request) => /\/(pulls|issues)$/.test(request.url.pathname))).toBe(
    false,
  );
  expect(net.requests.some((request) => request.url.pathname.includes('/stats/'))).toBe(false);
  expect(net.requests.some((request) => request.url.pathname.includes('/git/trees/'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
  await waitFor(() => {
    expect(net.requests.filter((request) => request.url.pathname.includes('/stats/'))).toHaveLength(
      2,
    );
  });
  fireEvent.click(screen.getByRole('button', { name: '← Back to repository overview' }));
  fireEvent.click(screen.getByRole('button', { name: 'View Insights' }));
  await screen.findByRole('heading', { name: 'octo/alpha · Insights' });
  expect(net.requests.filter((request) => request.url.pathname.includes('/stats/'))).toHaveLength(
    2,
  );
  fireEvent.click(screen.getByRole('button', { name: '← Back to repository overview' }));
  fireEvent.click(screen.getByRole('button', { name: 'View Reports' }));
  await screen.findByRole('heading', { name: 'octo/alpha · Reports' });

  fireEvent.change(screen.getByLabelText('Report title'), {
    target: { value: 'Alpha custom report' },
  });
  fireEvent.click(screen.getByRole('button', { name: '← Back to repository overview' }));
  await waitFor(() => expect(document.activeElement).toBe(openReports));
  fireEvent.click(screen.getByRole('button', { name: 'Close details' }));

  fireEvent.click(screen.getByRole('button', { name: 'octo/beta' }));
  fireEvent.click(screen.getByRole('button', { name: 'View Reports' }));
  await screen.findByRole('heading', { name: 'octo/beta · Reports' });
  expect(screen.getByLabelText('Report title')).toHaveProperty('value', 'octo/beta report');
});
