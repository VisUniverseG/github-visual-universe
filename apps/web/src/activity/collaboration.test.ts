import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_TOKEN, createFakeFetch } from '../testing/fakeFetch.ts';
import { RepositoryCollaboration } from './collaboration.ts';

const GH = 'https://api.github.com';
const TARGET = { owner: 'octo', name: 'alpha' };

afterEach(() => {
  vi.unstubAllGlobals();
});

function openPull(number: number) {
  return {
    number,
    state: 'open',
    title: `Pull request ${String(number)}`,
    draft: false,
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-03T10:00:00Z',
    closed_at: null,
    merged_at: null,
    merge_commit_sha: null,
    head: { ref: 'feature' },
    base: { ref: 'main' },
    user: { login: 'octo' },
  };
}

function issue(number: number, extra: Record<string, unknown> = {}) {
  return {
    number,
    state: 'open',
    title: `Issue ${String(number)}`,
    state_reason: null,
    user: { login: 'octo' },
    labels: [],
    comments: 0,
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-03T10:00:00Z',
    closed_at: null,
    ...extra,
  };
}

const nextIssues = `${GH}/repositories/1/issues?per_page=100&page=2`;

describe('RepositoryCollaboration', () => {
  it('deduplicates in-flight requests and publishes the loaded page for other views', async () => {
    let resolveResponse!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => pending,
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const firstController = new AbortController();
    const secondController = new AbortController();
    const listener = vi.fn();
    collaboration.pullRequests.subscribe(listener);

    const first = collaboration.pullRequests.loadPage(null, firstController.signal);
    const second = collaboration.pullRequests.loadPage(null, secondController.signal);
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    resolveResponse(Response.json([openPull(1)]));

    const [firstPage, secondPage] = await Promise.all([first, second]);
    expect(firstPage).toBe(secondPage);
    expect(collaboration.pullRequests.getSnapshot()).toEqual([firstPage]);
    expect(listener).toHaveBeenCalledTimes(1);
    collaboration.dispose();
  });

  it('stops notifying a consumer after its subscription is removed', async () => {
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => Response.json([openPull(1)]),
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const listener = vi.fn();
    const unsubscribe = collaboration.pullRequests.subscribe(listener);
    unsubscribe();

    await collaboration.pullRequests.loadPage(null);

    expect(listener).not.toHaveBeenCalled();
    expect(net.requests).toHaveLength(1);
    collaboration.dispose();
  });

  it('retains issue pages, cursors, and GitHub skipped and omitted counts', async () => {
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/issues`]: () =>
        Response.json(
          [issue(1), issue(2, { pull_request: { url: 'ignored' } }), { number: 'invalid' }],
          { headers: { Link: `<${nextIssues}>; rel="next"` } },
        ),
      [`GET ${GH}/repositories/1/issues`]: () => Response.json([issue(3)]),
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);

    const first = await collaboration.issues.loadPage(null);
    expect(first.items.map((entry) => entry.number)).toEqual([1]);
    expect(first.skipped).toBe(1);
    expect(first.omitted).toBe(1);
    expect(first.next.kind).toBe('more');
    if (first.next.kind !== 'more') throw new Error('Expected another issue page');

    const second = await collaboration.issues.loadPage(first.next.cursor);
    expect(second.items.map((entry) => entry.number)).toEqual([3]);
    expect(second.next).toEqual({ kind: 'end' });
    expect(collaboration.issues.getSnapshot()).toEqual([first, second]);

    await collaboration.issues.loadPage(null);
    await collaboration.issues.loadPage(first.next.cursor);
    expect(net.requests).toHaveLength(2);
    expect(collaboration.issues.getSnapshot().reduce((sum, page) => sum + page.omitted, 0)).toBe(1);
    expect(collaboration.issues.getSnapshot().reduce((sum, page) => sum + page.skipped, 0)).toBe(1);
    collaboration.dispose();
  });

  it('keeps resources isolated by repository', async () => {
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => Response.json([openPull(1)]),
      [`GET ${GH}/repos/octo/beta/pulls`]: () => Response.json([openPull(2)]),
    });
    vi.stubGlobal('fetch', net.fetch);
    const alpha = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const beta = new RepositoryCollaboration(TEST_TOKEN, { owner: 'octo', name: 'beta' });

    const alphaPage = await alpha.pullRequests.loadPage(null);
    const betaPage = await beta.pullRequests.loadPage(null);

    expect(alpha.pullRequests.getSnapshot()).toEqual([alphaPage]);
    expect(beta.pullRequests.getSnapshot()).toEqual([betaPage]);
    expect(alphaPage.items[0]?.number).toBe(1);
    expect(betaPage.items[0]?.number).toBe(2);
    alpha.dispose();
    beta.dispose();
  });

  it('aborts obsolete requests and does not publish a late response', async () => {
    let resolveResponse!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => pending,
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const request = collaboration.pullRequests.loadPage(null);

    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    const signal = net.requests[0]?.init.signal;
    collaboration.dispose();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal?.aborted).toBe(true);

    resolveResponse(Response.json([openPull(1)]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(collaboration.pullRequests.getSnapshot()).toEqual([]);
  });

  it('aborts the underlying request when its last consumer leaves', async () => {
    let resolveResponse!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => pending,
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const consumer = new AbortController();
    const request = collaboration.pullRequests.loadPage(null, consumer.signal);

    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    const signal = net.requests[0]?.init.signal;
    consumer.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal?.aborted).toBe(true);

    resolveResponse(Response.json([openPull(1)]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(collaboration.pullRequests.getSnapshot()).toEqual([]);
    collaboration.dispose();
  });

  it('does not abort a shared request while another consumer still needs it', async () => {
    let resolveResponse!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const net = createFakeFetch({
      [`GET ${GH}/repos/octo/alpha/pulls`]: () => pending,
    });
    vi.stubGlobal('fetch', net.fetch);
    const collaboration = new RepositoryCollaboration(TEST_TOKEN, TARGET);
    const firstController = new AbortController();
    const secondController = new AbortController();
    const first = collaboration.pullRequests.loadPage(null, firstController.signal);
    const second = collaboration.pullRequests.loadPage(null, secondController.signal);

    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    const signal = net.requests[0]?.init.signal;
    firstController.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal?.aborted).toBe(false);
    resolveResponse(Response.json([openPull(1)]));

    await expect(second).resolves.toMatchObject({ items: [{ number: 1 }] });
    collaboration.dispose();
  });
});
