import { loadIssuePage, MAX_ISSUE_PAGES, type IssueItem } from '../github/issues.ts';
import { loadPullPage, MAX_PULL_PAGES, type PullItem } from '../github/pulls.ts';
import type { ActivityPage, PageCursor } from '../github/activity.ts';
import type { RepositoryRef } from '../github/tree.ts';

type PageLoader<T> = (cursor: PageCursor | null, signal: AbortSignal) => Promise<ActivityPage<T>>;

interface InFlight<T> {
  readonly id: symbol;
  readonly controller: AbortController;
  readonly waiters: Set<(reason: Error) => void>;
  readonly promise: Promise<ActivityPage<T>>;
}

function cursorKey(cursor: PageCursor | null): string {
  return cursor === null ? 'first' : `${String(cursor.page)}:${cursor.nextUrl}`;
}

function abortReason(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error
    ? signal.reason
    : new DOMException('The operation was aborted', 'AbortError');
}

/**
 * Shares completed and in-flight pages for one list. The consumer signal cancels its own wait;
 * the underlying request is aborted only when no consumer still needs it.
 */
export class SharedPageCollection<T> {
  private readonly completed = new Map<string, ActivityPage<T>>();
  private readonly inFlight = new Map<string, InFlight<T>>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly ActivityPage<T>[] = [];
  private disposed = false;

  constructor(
    private readonly maxPages: number,
    private readonly fetchPage: PageLoader<T>,
  ) {}

  readonly getSnapshot = (): readonly ActivityPage<T>[] => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly loadPage = (
    cursor: PageCursor | null,
    signal?: AbortSignal,
  ): Promise<ActivityPage<T>> => {
    if (this.disposed) return Promise.reject(abortReason());
    if (signal?.aborted) return Promise.reject(abortReason(signal));

    const key = cursorKey(cursor);
    const cached = this.completed.get(key);
    if (cached !== undefined) return Promise.resolve(cached);

    let flight = this.inFlight.get(key);
    if (flight === undefined) {
      flight = this.startRequest(key, cursor);
    }
    return this.waitFor(flight, signal);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const flight of this.inFlight.values()) {
      for (const cancel of [...flight.waiters]) cancel(abortReason(flight.controller.signal));
      flight.controller.abort();
    }
    this.inFlight.clear();
    this.completed.clear();
    this.snapshot = [];
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }

  private startRequest(key: string, cursor: PageCursor | null): InFlight<T> {
    const controller = new AbortController();
    const id = Symbol();
    const promise = Promise.resolve()
      .then(() => this.fetchPage(cursor, controller.signal))
      .then((page) => {
        if (controller.signal.aborted || this.disposed) {
          throw abortReason(controller.signal);
        }
        this.completed.set(key, page);
        this.refreshSnapshot();
        return page;
      })
      .finally(() => {
        if (this.inFlight.get(key)?.id === id) this.inFlight.delete(key);
      });
    const flight: InFlight<T> = { id, controller, waiters: new Set(), promise };
    this.inFlight.set(key, flight);
    return flight;
  }

  private waitFor(flight: InFlight<T>, signal?: AbortSignal): Promise<ActivityPage<T>> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let cancel: (reason: Error) => void = () => {};
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
        flight.waiters.delete(cancel);
      };
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        action();
      };
      const onAbort = () => {
        finish(() => reject(abortReason(signal)));
        if (flight.waiters.size === 0) {
          const key = [...this.inFlight.entries()].find(([, current]) => current === flight)?.[0];
          if (key !== undefined) this.inFlight.delete(key);
          flight.controller.abort();
        }
      };
      cancel = (reason) => {
        finish(() => reject(reason));
        if (flight.waiters.size === 0) {
          const key = [...this.inFlight.entries()].find(([, current]) => current === flight)?.[0];
          if (key !== undefined) this.inFlight.delete(key);
          flight.controller.abort();
        }
      };

      flight.waiters.add(cancel);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }

      flight.promise.then(
        (page) => finish(() => resolve(page)),
        (error: unknown) =>
          finish(() =>
            reject(error instanceof Error ? error : new Error('Collaboration request failed')),
          ),
      );
    });
  }

  private refreshSnapshot(): void {
    const pages: ActivityPage<T>[] = [];
    let cursor: PageCursor | null = null;
    for (let pageNumber = 1; pageNumber <= this.maxPages; pageNumber += 1) {
      const page = this.completed.get(cursorKey(cursor));
      if (page === undefined) break;
      pages.push(page);
      if (page.next.kind !== 'more') break;
      cursor = page.next.cursor;
    }
    this.snapshot = pages;
    for (const listener of this.listeners) listener();
  }
}

/** The PR and Issue pages for the selected repository and signed-in session. */
export class RepositoryCollaboration {
  readonly repository: RepositoryRef;
  readonly pullRequests: SharedPageCollection<PullItem>;
  readonly issues: SharedPageCollection<IssueItem>;

  constructor(token: string, repository: RepositoryRef) {
    this.repository = { owner: repository.owner, name: repository.name };
    this.pullRequests = new SharedPageCollection(MAX_PULL_PAGES, (cursor, signal) =>
      loadPullPage(token, this.repository, cursor, signal),
    );
    this.issues = new SharedPageCollection(MAX_ISSUE_PAGES, (cursor, signal) =>
      loadIssuePage(token, this.repository, cursor, signal),
    );
  }

  belongsTo(repository: RepositoryRef): boolean {
    return this.repository.owner === repository.owner && this.repository.name === repository.name;
  }

  dispose(): void {
    this.pullRequests.dispose();
    this.issues.dispose();
  }
}
