import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepositoryCollaboration } from '../../activity/collaboration.ts';
import { TEST_TOKEN, createFakeFetch, type Handler } from '../../testing/fakeFetch.ts';
import { makeItem } from '../../testing/fixtures.ts';
import type { CompactArchitectureSummary } from '../architecture/ArchitectureView.tsx';
import { RepositoryInsights } from './RepositoryInsights.tsx';

const GH = 'https://api.github.com';
const WEEKLY = `GET ${GH}/repos/octo/alpha/stats/commit_activity`;
const CONTRIBUTORS = `GET ${GH}/repos/octo/alpha/stats/contributors`;
const PULLS = `GET ${GH}/repos/octo/alpha/pulls`;
const PULLS_PAGE_2 = `GET ${GH}/repositories/1/pulls`;
const ISSUES = `GET ${GH}/repos/octo/alpha/issues`;
const onUnauthorized = vi.fn();
const onBack = vi.fn();
const onOpenActivity = vi.fn();
const onOpenArchitecture = vi.fn();
const repository = makeItem({
  id: 1,
  name: 'alpha',
  language: 'TypeScript',
  pushedAt: '2026-02-15T10:00:00Z',
  stars: 4,
  forks: 2,
  openIssues: 7,
  isArchived: true,
  isFork: false,
  defaultBranch: 'main',
});

const weekSeconds = 7 * 24 * 60 * 60;
const weekly = Array.from({ length: 52 }, (_, index) => {
  const total = index < 26 ? 1 : 2;
  return {
    week: 1_800_000_000 - (51 - index) * weekSeconds,
    total,
    days: [total, 0, 0, 0, 0, 0, 0],
  };
});

const contributorRows = [
  ...[10, 9, 8, 7, 6, 5].map((total, index) => ({
    total,
    author: {
      id: index + 1,
      login: `account${String(index + 1)}`,
      email: `private${String(index + 1)}@example.test`,
    },
    weeks: [],
  })),
  { total: 3, author: null, weeks: [] },
];

const LONG_LOGIN = 'a'.repeat(39);

function pull(number: number, overrides: Record<string, unknown> = {}) {
  return {
    number,
    state: 'closed',
    title: `PR ${String(number)}`,
    draft: false,
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-03T10:00:00Z',
    closed_at: '2026-10-03T10:00:00Z',
    merged_at: '2026-10-03T10:00:00Z',
    merge_commit_sha: 'a'.repeat(40),
    head: { ref: 'feature', repo: { full_name: 'octo/alpha' } },
    base: { ref: 'main' },
    user: { login: 'contributor' },
    ...overrides,
  };
}

function issue(number: number | string, overrides: Record<string, unknown> = {}) {
  return {
    number,
    state: 'open',
    title: `Issue ${String(number)}`,
    state_reason: null,
    user: { login: 'contributor' },
    labels: [],
    comments: 0,
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-03T10:00:00Z',
    closed_at: null,
    ...overrides,
  };
}

function routes(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    [WEEKLY]: () => Response.json(weekly),
    [CONTRIBUTORS]: () => Response.json(contributorRows),
    [PULLS]: () =>
      Response.json(
        [
          pull(1, {
            state: 'open',
            draft: true,
            closed_at: null,
            merged_at: null,
            merge_commit_sha: null,
          }),
          pull(2),
          pull(3, { merged_at: null, merge_commit_sha: null }),
          pull(4, {
            state: 'open',
            draft: false,
            closed_at: null,
            merged_at: null,
            merge_commit_sha: null,
          }),
        ],
        {
          headers: { Link: `<${GH}/repositories/1/pulls?page=2>; rel="next"` },
        },
      ),
    [PULLS_PAGE_2]: () => Response.json([]),
    [ISSUES]: () =>
      Response.json([
        issue(1),
        issue(2, { state: 'closed', state_reason: 'completed', closed_at: '2026-10-05T00:00:00Z' }),
        issue(3, { pull_request: { url: 'https://api.github.com/repos/octo/alpha/pulls/3' } }),
        issue('invalid'),
      ]),
    ...overrides,
  };
}

const resources: RepositoryCollaboration[] = [];

function createResource() {
  const resource = new RepositoryCollaboration(TEST_TOKEN, repository);
  resources.push(resource);
  return resource;
}

function renderInsights(
  collaboration = createResource(),
  architectureSummary: CompactArchitectureSummary | null = null,
) {
  return render(
    <RepositoryInsights
      repo={repository}
      accessToken={TEST_TOKEN}
      collaboration={collaboration}
      architectureSummary={architectureSummary}
      onUnauthorized={onUnauthorized}
      onBack={onBack}
      onOpenActivity={onOpenActivity}
      onOpenArchitecture={onOpenArchitecture}
    />,
  );
}

afterEach(() => {
  cleanup();
  resources.forEach((resource) => resource.dispose());
  resources.length = 0;
  vi.unstubAllGlobals();
  onUnauthorized.mockClear();
  onBack.mockClear();
  onOpenActivity.mockClear();
  onOpenArchitecture.mockClear();
});

describe('RepositoryInsights', () => {
  it('renders independent weekly and contributor metrics without exposing email addresses', async () => {
    const net = createFakeFetch(routes());
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const activity = screen.getByRole('region', { name: 'Development activity' });
    await within(activity).findByText('52 of 52');
    expect(within(activity).getByText('78')).toBeTruthy();
    expect(within(activity).getByText(/52 vs 26 \(up 100%\)/)).toBeTruthy();
    expect(
      within(activity).getByRole('img', { name: /GitHub-reported weekly commits/ }),
    ).toBeTruthy();
    expect(within(activity).getByText(/exclude merge commits/)).toBeTruthy();

    const contributors = screen.getByRole('region', { name: 'Contributors' });
    expect(await within(contributors).findByText('account1')).toBeTruthy();
    expect(within(contributors).getByText('Other linked accounts')).toBeTruthy();
    expect(within(contributors).getByText('6 commits')).toBeTruthy();
    expect(within(contributors).getByText('Unattributed contributions')).toBeTruthy();
    expect(within(contributors).getByText('3 commits')).toBeTruthy();
    expect(document.body.textContent).not.toContain('@example.test');
    expect(document.body.textContent).toContain('not a verified count of unique people');

    expect(net.requests.map((request) => request.url.pathname).sort()).toEqual([
      '/repos/octo/alpha/stats/commit_activity',
      '/repos/octo/alpha/stats/contributors',
    ]);
  });

  it('renders a maximum-length contributor login inside its statistic card', async () => {
    const net = createFakeFetch(
      routes({
        [CONTRIBUTORS]: () =>
          Response.json([
            {
              total: 1,
              author: { id: 99, login: LONG_LOGIN },
              weeks: [],
            },
          ]),
      }),
    );
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const login = await screen.findByText(LONG_LOGIN);
    expect(login.tagName).toBe('DT');
    expect(login.closest('.stat')).not.toBeNull();
    expect(login.closest('.stats')).not.toBeNull();
  });

  it('loads collaboration only after an explicit action and preserves mixed-entry counts', async () => {
    const net = createFakeFetch(routes());
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    await screen.findByText('Returned-range commits');
    expect(net.requests.some((request) => request.url.pathname.endsWith('/pulls'))).toBe(false);
    expect(net.requests.some((request) => request.url.pathname.endsWith('/issues'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Load collaboration summary' }));
    const pulls = await screen.findByRole('region', { name: 'Pull requests' });
    const issues = await screen.findByRole('region', { name: 'Issues' });
    await within(pulls).findByText('Closed, unmerged');
    await waitFor(() => {
      expect(within(issues).getByText(/2 issues loaded from 4 examined entries/)).toBeTruthy();
    });

    const count = (region: HTMLElement, label: string) =>
      within(region).getByText(label).parentElement?.querySelector('dd')?.textContent;
    expect(count(pulls, 'Open')).toBe('1');
    expect(count(pulls, 'Draft')).toBe('1');
    expect(count(pulls, 'Merged')).toBe('1');
    expect(count(pulls, 'Closed, unmerged')).toBe('1');
    expect(
      within(issues).getByText(/1 pull request in GitHub.s response was left out/),
    ).toBeTruthy();
    expect(within(issues).getByText(/1 issue in GitHub.s response could not be read/)).toBeTruthy();
    expect(net.requests.filter((request) => request.url.pathname.endsWith('/pulls'))).toHaveLength(
      1,
    );
    expect(net.requests.filter((request) => request.url.pathname.endsWith('/issues'))).toHaveLength(
      1,
    );

    expect(within(pulls).getByText(/Older pull requests have not been loaded/)).toBeTruthy();
    fireEvent.click(within(pulls).getByRole('button', { name: 'Load older pull requests' }));
    await within(pulls).findByText('Complete · 4 pull requests loaded');
    expect(net.requests.filter((request) => request.url.pathname.endsWith('/pulls'))).toHaveLength(
      2,
    );
  });

  it('keeps activity and contributor failures independent and permits explicit refresh', async () => {
    let activityAttempts = 0;
    const net = createFakeFetch(
      routes({
        [WEEKLY]: () => {
          activityAttempts += 1;
          return activityAttempts === 1
            ? Response.json(weekly)
            : new Response(null, { status: 500 });
        },
      }),
    );
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const activity = screen.getByRole('region', { name: 'Development activity' });
    await within(activity).findByText('78');
    expect(await screen.findByText('account1')).toBeTruthy();
    fireEvent.click(
      within(activity).getByRole('button', { name: 'Refresh weekly activity statistics' }),
    );
    expect(await within(activity).findByRole('alert')).toBeTruthy();
    expect(within(activity).getByText('78')).toBeTruthy();
    expect(
      within(activity).getByText(/most recently returned statistics remain visible/),
    ).toBeTruthy();
    expect(screen.getByText('account1')).toBeTruthy();
    expect(activityAttempts).toBe(2);
  });

  it('does not present HTTP 202 as zero and allows a deliberate check again', async () => {
    const net = createFakeFetch(routes({ [WEEKLY]: () => new Response(null, { status: 202 }) }));
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const activity = screen.getByRole('region', { name: 'Development activity' });
    expect(await within(activity).findByText(/preparing these statistics/)).toBeTruthy();
    expect(within(activity).queryByText('Returned-range commits')).toBeNull();
    expect(
      net.requests.filter((request) => request.url.pathname.endsWith('/stats/commit_activity')),
    ).toHaveLength(1);
    fireEvent.click(
      within(activity).getByRole('button', { name: 'Check again for weekly activity statistics' }),
    );
    await waitFor(() => {
      expect(
        net.requests.filter((request) => request.url.pathname.endsWith('/stats/commit_activity')),
      ).toHaveLength(2);
    });
  });

  it('shows a permission failure without blocking contributor statistics', async () => {
    const net = createFakeFetch(routes({ [WEEKLY]: () => new Response(null, { status: 403 }) }));
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const activity = screen.getByRole('region', { name: 'Development activity' });
    expect(await within(activity).findByRole('alert')).toBeTruthy();
    expect(
      within(activity).getByText(/refused access to these repository statistics/),
    ).toBeTruthy();
    expect(within(activity).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(await screen.findByText('account1')).toBeTruthy();
    expect(
      net.requests.filter((request) => request.url.pathname.endsWith('/stats/contributors')),
    ).toHaveLength(1);
  });

  it('distinguishes HTTP 204 from zero and respects a reported rate-limit cooldown', async () => {
    const reset = Math.ceil(Date.now() / 1000) + 3600;
    const net = createFakeFetch(
      routes({
        [WEEKLY]: () => new Response(null, { status: 204 }),
        [CONTRIBUTORS]: () =>
          new Response(null, {
            status: 429,
            headers: {
              'retry-after': '3600',
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(reset),
            },
          }),
      }),
    );
    vi.stubGlobal('fetch', net.fetch);
    renderInsights();

    const activity = screen.getByRole('region', { name: 'Development activity' });
    expect(await within(activity).findByText(/not a zero-activity result/)).toBeTruthy();
    expect(within(activity).queryByText('Returned-range commits')).toBeNull();
    expect(
      (
        await within(activity).findByRole<HTMLButtonElement>('button', {
          name: 'Refresh weekly activity statistics',
        })
      ).disabled,
    ).toBe(false);

    const contributors = screen.getByRole('region', { name: 'Contributors' });
    expect(await within(contributors).findByRole('alert')).toBeTruthy();
    expect(
      within(contributors).getByRole('button', { name: 'Try again' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(within(contributors).getByRole('status').textContent).toMatch(/rate limit/i);
    expect(
      net.requests.filter((request) => request.url.pathname.endsWith('/stats/contributors')),
    ).toHaveLength(1);
  });

  it('does not fetch the tree for Insights and distinguishes exact from inexact structure totals', () => {
    const net = createFakeFetch(routes());
    vi.stubGlobal('fetch', net.fetch);
    const summary: CompactArchitectureSummary = {
      branch: 'main',
      commitSha: 'b'.repeat(40),
      totals: {
        files: 5,
        directories: 2,
        symlinks: 0,
        submodules: 0,
        bytes: 100,
        filesWithoutSize: 1,
        maxDepth: 3,
        unloadedDirectories: 0,
        exact: true,
        bytesExact: false,
      },
    };
    renderInsights(createResource(), summary);

    const structure = screen.getByRole('region', { name: 'Repository structure' });
    expect(within(structure).getByText('5')).toBeTruthy();
    expect(within(structure).getByText('≥ 100 B')).toBeTruthy();
    expect(within(structure).getByText(/byte total is not exact/)).toBeTruthy();
    expect(net.requests.every((request) => !request.url.pathname.includes('/git/trees/'))).toBe(
      true,
    );

    cleanup();
    renderInsights();
    const unloaded = screen.getByRole('region', { name: 'Repository structure' });
    expect(within(unloaded).getByText(/has not been loaded in this session/)).toBeTruthy();
    fireEvent.click(within(unloaded).getByRole('button', { name: 'Open Architecture' }));
    expect(onOpenArchitecture).toHaveBeenCalledTimes(1);
  });

  it('reuses completed collaboration pages after the React consumer remounts', async () => {
    const net = createFakeFetch(routes());
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = createResource();
    const first = renderInsights(collaboration);
    fireEvent.click(screen.getByRole('button', { name: 'Load collaboration summary' }));
    await screen.findByRole('region', { name: 'Pull requests' });
    await screen.findByText(/2 issues loaded from 4 examined entries/);
    first.unmount();

    renderInsights(collaboration);
    fireEvent.click(screen.getByRole('button', { name: 'Load collaboration summary' }));
    expect(await screen.findByText(/2 issues loaded from 4 examined entries/)).toBeTruthy();
    await waitFor(() => {
      expect(
        net.requests.filter((request) => request.url.pathname.endsWith('/pulls')),
      ).toHaveLength(1);
      expect(
        net.requests.filter((request) => request.url.pathname.endsWith('/issues')),
      ).toHaveLength(1);
    });
  });
});
