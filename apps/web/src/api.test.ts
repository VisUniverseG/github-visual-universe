import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApiHealth } from './api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchApiHealth', () => {
  it('times out a stalled request without retrying', async () => {
    const fetchMock = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('Timed out', 'TimeoutError'));
          },
          { once: true },
        );
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchApiHealth('http://localhost:8787', undefined, 1)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honours caller cancellation', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = fetchApiHealth('http://localhost:8787', controller.signal, 1_000);
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
