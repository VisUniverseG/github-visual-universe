import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepositoryCollaboration } from '../../activity/collaboration.ts';
import { RepositoryStatisticsProvider } from '../../activity/RepositoryStatisticsProvider.tsx';
import type { CompactArchitectureSummary } from '../../architecture/summary.ts';
import { TEST_TOKEN, createFakeFetch, type Handler } from '../../testing/fakeFetch.ts';
import { makeItem } from '../../testing/fixtures.ts';
import { RepositoryReports } from './RepositoryReports.tsx';

const GH = 'https://api.github.com';
const onUnauthorized = vi.fn();
const onBack = vi.fn();
const repository = makeItem({
  id: 1,
  name: 'alpha',
  language: 'TypeScript',
  updatedAt: '2026-03-01T10:00:00Z',
});

it.each([
  ['neither', false, false, []],
  ['Development Activity only', true, false, ['/repos/octo/alpha/stats/commit_activity']],
  ['Contributors only', false, true, ['/repos/octo/alpha/stats/contributors']],
  [
    'both statistics sections',
    true,
    true,
    ['/repos/octo/alpha/stats/commit_activity', '/repos/octo/alpha/stats/contributors'],
  ],
])(
  'loads only selected statistics: %s',
  async (_label, activitySelected, contributorsSelected, expectedPaths) => {
    const net = renderReports();
    if (!activitySelected) {
      fireEvent.click(screen.getByRole('checkbox', { name: /Development activity/ }));
    }
    if (!contributorsSelected) {
      fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
    }

    expect(net.requests.some((request) => request.url.pathname.includes('/stats/'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    if (activitySelected) {
      await within(screen.getByRole('region', { name: 'Development Activity' })).findByText(
        'Empty',
      );
    }
    if (contributorsSelected) {
      await within(screen.getByRole('region', { name: 'Contributors' })).findByText('Empty');
    }

    const requestedPaths = net.requests
      .filter((request) => request.url.pathname.includes('/stats/'))
      .map((request) => request.url.pathname)
      .sort();
    expect(requestedPaths).toEqual([...expectedPaths].sort());
  },
);

it('replaces exact statistics selection across repeated generations in the same provider', async () => {
  const net = renderReports();
  fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

  await waitFor(() =>
    expect(
      net.requests.filter((request) => request.url.pathname.endsWith('/stats/commit_activity')),
    ).toHaveLength(1),
  );
  expect(
    net.requests.filter((request) => request.url.pathname.endsWith('/stats/contributors')),
  ).toHaveLength(0);

  fireEvent.click(screen.getByRole('checkbox', { name: /Development activity/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

  await waitFor(() =>
    expect(
      net.requests.filter((request) => request.url.pathname.endsWith('/stats/contributors')),
    ).toHaveLength(1),
  );
  expect(
    net.requests.filter((request) => request.url.pathname.endsWith('/stats/commit_activity')),
  ).toHaveLength(1);

  fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
  await act(async () => Promise.resolve());
  expect(net.requests.filter((request) => request.url.pathname.includes('/stats/'))).toHaveLength(
    2,
  );

  fireEvent.click(screen.getByRole('checkbox', { name: /Development activity/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
  await act(async () => Promise.resolve());
  expect(net.requests.filter((request) => request.url.pathname.includes('/stats/'))).toHaveLength(
    2,
  );

  fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
  await act(async () => Promise.resolve());
  expect(net.requests.filter((request) => request.url.pathname.includes('/stats/'))).toHaveLength(
    2,
  );
});

const week = Date.UTC(2026, 9, 4) / 1000;

function pull(number: number) {
  return {
    number,
    state: 'open',
    title: 'Boundary Pull Request',
    draft: false,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-02T00:00:00Z',
    closed_at: null,
    merged_at: null,
    merge_commit_sha: null,
    head: { ref: 'feature', repo: { full_name: 'octo/alpha' } },
    base: { ref: 'main' },
    user: { login: 'contributor' },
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
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-02T00:00:00Z',
    closed_at: null,
    ...overrides,
  };
}

function architectureSummary(exact: boolean, bytesExact: boolean): CompactArchitectureSummary {
  return {
    branch: 'main',
    commitSha: 'b'.repeat(40),
    totals: {
      files: 4,
      directories: 2,
      symlinks: 0,
      submodules: 0,
      bytes: 2048,
      filesWithoutSize: 0,
      maxDepth: 3,
      unloadedDirectories: 0,
      exact,
      bytesExact,
    },
  };
}

function routes(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/alpha/stats/contributors`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/alpha/pulls`]: () => Response.json([]),
    [`GET ${GH}/repos/octo/alpha/issues`]: () => Response.json([]),
    ...overrides,
  };
}

const resources: RepositoryCollaboration[] = [];

function renderReports(
  overrides: Record<string, Handler> = {},
  summary: CompactArchitectureSummary | null = null,
) {
  const net = createFakeFetch(routes(overrides));
  vi.stubGlobal('fetch', net.fetch);
  const collaboration = new RepositoryCollaboration(TEST_TOKEN, repository);
  resources.push(collaboration);
  render(
    <RepositoryStatisticsProvider
      accessToken={TEST_TOKEN}
      onUnauthorized={onUnauthorized}
      repository={{ owner: repository.owner, name: repository.name }}
      loadOnMount={false}
    >
      <RepositoryReports
        repo={repository}
        collaboration={collaboration}
        architectureSummary={summary}
        onBack={onBack}
        active
      />
    </RepositoryStatisticsProvider>,
  );
  return net;
}

afterEach(() => {
  cleanup();
  resources.forEach((resource) => resource.dispose());
  resources.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  onUnauthorized.mockClear();
  onBack.mockClear();
});

describe('RepositoryReports', () => {
  it('prints only the selected generated section after an explicit click', async () => {
    const net = renderReports({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => Response.json([pull(7)]),
    });
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const printButton = screen.getByRole('button', { name: 'Print / Save as PDF' });
    expect(printButton).toHaveProperty('disabled', true);
    expect(print).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /Repository overview/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Development activity/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findByText('Boundary Pull Request')).toBeTruthy();
    await waitFor(() => expect(printButton).toHaveProperty('disabled', false));
    expect(printButton).toHaveProperty('disabled', false);
    expect(print).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Repository Overview' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Pull Requests' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Pull requests CSV' })).toBeTruthy();
    const requestsBeforePrint = net.requests.length;

    fireEvent.click(printButton);

    expect(print).toHaveBeenCalledOnce();
    expect(net.requests).toHaveLength(requestsBeforePrint);
    expect(screen.getByRole('region', { name: 'Pull Requests' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Pull requests CSV' })).toBeTruthy();
  });

  it('reports when browser printing is unavailable', async () => {
    renderReports();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    vi.stubGlobal('print', undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }));

    expect(screen.getByRole('alert').textContent).toContain(
      'Printing is not available in this browser.',
    );
  });

  it('surfaces browser print errors without affecting the generated preview or CSV exports', async () => {
    renderReports();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    vi.spyOn(window, 'print').mockImplementation(() => {
      throw new Error('Print dialog could not open.');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }));

    expect(screen.getByRole('alert').textContent).toContain('Print dialog could not open.');
    expect(screen.getByRole('region', { name: 'Report preview' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Repository overview CSV' })).toBeTruthy();
  });

  it('scopes print styles to the generated preview and applies page-break rules', () => {
    const styles = readFileSync(resolve(process.cwd(), 'src', 'styles.css'), 'utf8');

    expect(styles).toContain('@media print');
    expect(styles).toContain('#report-print-content');
    expect(styles).toContain('body *');
    expect(styles).toContain('visibility: hidden !important');
    expect(styles).toContain('break-inside: avoid-page');
    expect(styles).toContain('break-before: page');
    expect(styles).toContain('@page');
  });

  it('starts with the repository-specific defaults and supports title and section changes', () => {
    const net = renderReports();

    expect(net.requests.some((request) => request.url.pathname.includes('/stats/'))).toBe(false);
    expect(screen.getByLabelText('Report title')).toHaveProperty('value', 'octo/alpha report');
    expect(screen.getByRole('checkbox', { name: /Repository overview/ })).toHaveProperty(
      'checked',
      true,
    );
    expect(screen.getByRole('checkbox', { name: /Development activity/ })).toHaveProperty(
      'checked',
      true,
    );
    expect(screen.getByRole('checkbox', { name: /Contributors/ })).toHaveProperty('checked', true);
    expect(screen.getByRole('checkbox', { name: /Pull Requests/ })).toHaveProperty(
      'checked',
      false,
    );

    fireEvent.change(screen.getByLabelText('Report title'), {
      target: { value: 'Release summary' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));

    expect(screen.getByLabelText('Report title')).toHaveProperty('value', 'Release summary');
    expect(screen.getByRole('checkbox', { name: /Pull Requests/ })).toHaveProperty('checked', true);
    expect(screen.getByRole('checkbox', { name: /Contributors/ })).toHaveProperty('checked', false);
    expect(screen.queryByRole('region', { name: 'Report preview' })).toBeNull();
  });

  it('validates date ranges and explains snapshot-only sections', () => {
    renderReports();

    fireEvent.change(screen.getByLabelText('Start date (UTC)'), {
      target: { value: '2026-10-02' },
    });
    expect(screen.getByRole('alert').textContent).toContain('Choose both dates');
    expect(screen.getByRole('button', { name: 'Generate Preview' })).toHaveProperty(
      'disabled',
      true,
    );

    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-10-01' },
    });
    expect(screen.getByRole('alert').textContent).toContain('on or before');

    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-10-03' },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(screen.getByText('2026-10-02 through 2026-10-03 (inclusive, UTC)')).toBeTruthy();
    expect(screen.getByText(/Metadata is not date-filtered/)).toBeTruthy();
  });

  it('loads selected bounded data only on preview generation and labels partial samples', async () => {
    const net = renderReports({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () =>
        Response.json([pull(7)], {
          headers: { Link: `<${GH}/repositories/1/pulls?page=2>; rel="next"` },
        }),
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));

    expect(net.requests.some((request) => request.url.pathname.endsWith('/pulls'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findByText('Boundary Pull Request')).toBeTruthy();
    expect(screen.getByText('Partial')).toBeTruthy();
    expect(screen.getByText(/1 loaded records from 1 examined entries/)).toBeTruthy();
    expect(screen.getByText(/does not reconstruct historical state/i)).toBeTruthy();
    expect(
      net.requests.filter((request) => request.url.pathname === '/repos/octo/alpha/pulls'),
    ).toHaveLength(1);

    expect(screen.queryByRole('button', { name: 'Export PNG' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export SVG' })).toBeNull();
    expect(
      screen.getByText(
        /Chart-level SVG and PNG exports are currently available only for Weekly Commit Activity/,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Print / Save as PDF' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(screen.getByRole('button', { name: 'Download Pull requests CSV' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('offers only datasets from the generated preview and downloads only on explicit action', async () => {
    const net = renderReports();
    expect(screen.queryByRole('button', { name: /Download .* CSV/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Download .* activity as (SVG|PNG)/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    expect(screen.getByRole('button', { name: 'Download Repository overview CSV' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download Development activity CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download Pull requests CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Download Weekly commit activity as/ })).toBeNull();

    const requestsBeforeDownload = net.requests.length;
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-csv');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    expect(createObjectUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Download Repository overview CSV' }));

    expect(createObjectUrl).toHaveBeenCalledOnce();
    expect(anchorClick).toHaveBeenCalledOnce();
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:test-csv');
    expect(net.requests).toHaveLength(requestsBeforeDownload);
    expect(screen.getByRole('status').textContent).toContain('download initiated');
  });

  it('exports only the generated weekly activity chart and preserves CSV and print actions', async () => {
    const net = renderReports({
      [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () =>
        Response.json([{ week, total: 2, days: [2, 0, 0, 0, 0, 0, 0] }]),
    });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:weekly-svg');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    expect(createObjectUrl).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    expect(await screen.findByRole('img', { name: /GitHub-reported weekly commits/ })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Download Weekly commit activity as SVG' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Download Weekly commit activity as PNG' }),
    ).toBeTruthy();
    expect(createObjectUrl).not.toHaveBeenCalled();

    const requestsBeforeExport = net.requests.length;
    fireEvent.click(screen.getByRole('button', { name: 'Download Weekly commit activity as SVG' }));

    expect(createObjectUrl).toHaveBeenCalledOnce();
    const svgBlob = createObjectUrl.mock.calls[0]?.[0];
    if (!(svgBlob instanceof Blob)) throw new Error('Chart export did not create an SVG Blob.');
    expect(svgBlob.type).toBe('image/svg+xml;charset=utf-8');
    expect(svgBlob.size).toBeGreaterThan(0);
    expect(anchorClick).toHaveBeenCalledOnce();
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:weekly-svg');
    expect(screen.getByRole('button', { name: 'Download Development activity CSV' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Print / Save as PDF' })).toBeTruthy();

    vi.stubGlobal('Image', undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Download Weekly commit activity as PNG' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'This browser does not support SVG image loading.',
    );
    expect(net.requests).toHaveLength(requestsBeforeExport);
  });

  it('clears generated exports and disables print when a configuration edit invalidates the preview', async () => {
    renderReports();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    expect(screen.getByRole('button', { name: 'Download Repository overview CSV' })).toBeTruthy();
    const printButton = screen.getByRole('button', { name: 'Print / Save as PDF' });
    await waitFor(() => expect(printButton).toHaveProperty('disabled', false));

    fireEvent.change(screen.getByLabelText('Report title'), {
      target: { value: 'Updated report' },
    });

    expect(screen.queryByRole('region', { name: 'Report preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Download .* CSV/ })).toBeNull();
    expect(printButton).toHaveProperty('disabled', true);
  });

  it('surfaces browser download setup failures', async () => {
    renderReports();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    await screen.findByRole('region', { name: 'Report preview' });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('Object URLs unavailable.');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Download Repository overview CSV' }));

    expect(screen.getByRole('alert').textContent).toContain('Object URLs unavailable.');
  });

  it('shows a failed section when the selected collaboration request fails', async () => {
    renderReports({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => new Response('{}', { status: 500 }),
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findByText('Failed')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/unexpected response/i);
  });

  it('keeps structure unavailable without triggering a tree request', async () => {
    const net = renderReports();
    fireEvent.click(screen.getByRole('checkbox', { name: /Repository structure/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    await screen.findByRole('region', { name: 'Report preview' });
    expect(screen.getByText('Not loaded')).toBeTruthy();
    expect(net.requests.some((request) => request.url.pathname.includes('/git/trees/'))).toBe(
      false,
    );
  });

  it('renders all available report sections with returned weekly and bounded data', async () => {
    const net = renderReports({
      [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () =>
        Response.json([{ week, total: 2, days: [2, 0, 0, 0, 0, 0, 0] }]),
      [`GET ${GH}/repos/octo/alpha/stats/contributors`]: () =>
        Response.json([
          {
            total: 2,
            author: { id: 1, login: 'linked-account', email: 'private@example.test' },
            weeks: [{ w: week, a: 2, d: 0, c: 2 }],
          },
          { total: 1, author: null, weeks: [{ w: week, a: 0, d: 0, c: 1 }] },
          {
            total: 0,
            author: { id: 2, login: 'no-weekly-data' },
            weeks: [],
          },
        ]),
      [`GET ${GH}/repos/octo/alpha/pulls`]: () =>
        Response.json([
          pull(1),
          { ...pull(2), draft: true },
          { ...pull(3), state: 'closed', merged_at: '2026-10-04T10:00:00Z' },
          { ...pull(4), state: 'closed' },
        ]),
      [`GET ${GH}/repos/octo/alpha/issues`]: () =>
        Response.json([
          issue(1),
          issue(2, { state: 'closed', closed_at: '2026-10-04T10:00:00Z' }),
          issue('invalid'),
          issue(4, { pull_request: { url: `${GH}/repos/octo/alpha/pulls/4` } }),
        ]),
    });

    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Issues/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Repository structure/ }));
    fireEvent.change(screen.getByLabelText('Start date (UTC)'), {
      target: { value: '2026-10-01' },
    });
    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-10-04' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findAllByText('Boundary Pull Request')).toHaveLength(4);
    expect(await screen.findByText('Issue 1')).toBeTruthy();
    expect(await screen.findByText('linked-account')).toBeTruthy();
    expect(screen.getByText('Unattributed contributions')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Weekly commit activity' })).toBeTruthy();
    expect(screen.getAllByText('Partial').length).toBeGreaterThan(0);
    expect(screen.getByText(/Accounts without weekly data: 1/)).toBeTruthy();
    expect(screen.getByText(/1 records could not be read/)).toBeTruthy();
    expect(screen.getByText(/1 Pull Requests were omitted/)).toBeTruthy();
    expect(
      screen.getByRole('region', { name: 'Scrollable weekly commit activity table' }),
    ).toHaveProperty('tabIndex', 0);
    expect(screen.getByRole('region', { name: 'Scrollable issues table' })).toHaveProperty(
      'tabIndex',
      0,
    );
    expect(screen.queryByText('private@example.test')).toBeNull();
    expect(net.requests.some((request) => request.url.pathname.includes('/git/trees/'))).toBe(
      false,
    );
  });

  it.each([
    [true, true, '4'],
    [false, false, 'At least 4'],
  ])(
    'reports exact and estimated Architecture totals (exact=%s, bytesExact=%s)',
    async (exact, bytesExact, expectedFiles) => {
      renderReports({}, architectureSummary(exact, bytesExact));
      fireEvent.click(screen.getByRole('checkbox', { name: /Repository structure/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

      const structure = await screen.findByRole('region', { name: 'Repository Structure' });
      expect(within(structure).getByText(expectedFiles)).toBeTruthy();
      expect(
        within(structure).getByText(exact ? /totals are exact/ : /lower-bound estimates/),
      ).toBeTruthy();
      expect(within(structure).getByText(/Current Architecture snapshot: main/)).toBeTruthy();
    },
  );

  it('shows loading for selected records until the shared first page resolves', async () => {
    let resolvePullRequest!: (response: Response) => void;
    const pendingPullRequest = new Promise<Response>((resolve) => {
      resolvePullRequest = resolve;
    });
    renderReports({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => pendingPullRequest,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    const pullSection = screen.getByRole('region', { name: 'Pull Requests' });
    expect(await within(pullSection).findByText('Loading')).toBeTruthy();
    const printButton = screen.getByRole('button', { name: 'Print / Save as PDF' });
    expect(printButton).toHaveProperty('disabled', true);
    resolvePullRequest(Response.json([pull(5)]));
    expect(await within(pullSection).findByText('Boundary Pull Request')).toBeTruthy();
    await waitFor(() => expect(printButton).toHaveProperty('disabled', false));
  });

  it('filters issues on the chosen event date and counts records with unknown dates', async () => {
    const net = renderReports({
      [`GET ${GH}/repos/octo/alpha/issues`]: () =>
        Response.json([
          issue(1, { state: 'closed', closed_at: '2026-10-02T12:00:00Z' }),
          issue(2, { state: 'open', closed_at: null }),
        ]),
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Issues/ }));
    fireEvent.change(screen.getByLabelText('Start date (UTC)'), {
      target: { value: '2026-10-02' },
    });
    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-10-02' },
    });
    fireEvent.change(screen.getByLabelText('Issue date field'), {
      target: { value: 'closedAt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findByText('Issue 1')).toBeTruthy();
    expect(screen.getByText(/1 event dates are unknown/)).toBeTruthy();
    expect(screen.getByText('closedAt')).toBeTruthy();
    expect(
      net.requests.filter((request) => request.url.pathname === '/repos/octo/alpha/issues'),
    ).toHaveLength(1);
  });

  it('restores defaults and clears a valid date range', () => {
    renderReports();
    fireEvent.change(screen.getByLabelText('Start date (UTC)'), {
      target: { value: '2026-10-01' },
    });
    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-10-02' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear date filter' }));
    expect(screen.getByLabelText('Start date (UTC)')).toHaveProperty('value', '');
    expect(screen.getByLabelText('End date (UTC)')).toHaveProperty('value', '');

    fireEvent.click(screen.getByRole('checkbox', { name: /Pull Requests/ }));
    fireEvent.change(screen.getByLabelText('Report title'), {
      target: { value: 'Custom title' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Restore defaults' }));
    expect(screen.getByLabelText('Report title')).toHaveProperty('value', 'octo/alpha report');
    expect(screen.getByRole('checkbox', { name: /Pull Requests/ })).toHaveProperty(
      'checked',
      false,
    );
  });

  it('shows the empty preview state and blocks an empty title', async () => {
    const net = renderReports();
    fireEvent.click(screen.getByRole('checkbox', { name: /Repository overview/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Development activity/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Contributors/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    expect(screen.getByText('Choose at least one section to build a report preview.')).toBeTruthy();
    expect(net.requests.some((request) => request.url.pathname.includes('/stats/'))).toBe(false);
    await screen.findByRole('button', { name: 'Generate Preview' });

    fireEvent.change(screen.getByLabelText('Report title'), { target: { value: ' ' } });
    expect(screen.getByRole('button', { name: 'Generate Preview' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('alert').textContent).toContain('Enter a report title');
  });

  it.each([
    [202, 'Pending'],
    [204, 'Empty'],
    [500, 'Failed'],
  ])('shows %s statistics without substituting zero metrics', async (httpStatus, status) => {
    renderReports({
      [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () =>
        new Response(null, { status: httpStatus }),
      [`GET ${GH}/repos/octo/alpha/stats/contributors`]: () =>
        new Response(null, { status: httpStatus }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));
    const activity = screen.getByRole('region', { name: 'Development Activity' });

    expect(await within(activity).findByText(status)).toBeTruthy();
    if (status === 'Pending') {
      expect(within(activity).getByRole('status')).toBeTruthy();
    }
    if (status === 'Failed') {
      expect(within(activity).getByRole('alert').textContent).toMatch(/unexpected response/i);
    }
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Print / Save as PDF' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
  });

  it('ends the session once when an issue request is unauthorized', async () => {
    renderReports({
      [`GET ${GH}/repos/octo/alpha/issues`]: () => new Response('{}', { status: 401 }),
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Issues/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    expect(await screen.findByText('Failed')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/answer could not be used/i);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('explains when a date range has no matching weekly contributor records', async () => {
    renderReports({
      [`GET ${GH}/repos/octo/alpha/stats/commit_activity`]: () =>
        Response.json([{ week, total: 1, days: [1, 0, 0, 0, 0, 0, 0] }]),
      [`GET ${GH}/repos/octo/alpha/stats/contributors`]: () =>
        Response.json([
          {
            total: 1,
            author: { id: 1, login: 'linked-account' },
            weeks: [{ w: week, a: 1, d: 0, c: 1 }],
          },
        ]),
    });
    fireEvent.change(screen.getByLabelText('Start date (UTC)'), {
      target: { value: '2026-09-01' },
    });
    fireEvent.change(screen.getByLabelText('End date (UTC)'), {
      target: { value: '2026-09-02' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Preview' }));

    const contributors = screen.getByRole('region', { name: 'Contributors' });
    expect(
      await within(contributors).findByText(/No returned weekly contributor buckets overlap/),
    ).toBeTruthy();
  });
});
