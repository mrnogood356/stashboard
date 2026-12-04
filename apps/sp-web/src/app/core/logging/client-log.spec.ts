import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DELIVER_TIMEOUT_MS,
  ReportingErrorHandler,
  deliverToServer,
  reportToServer,
} from './client-log';

describe('client log', () => {
  afterEach(() => vi.restoreAllMocks());

  function sentBodies(fetchMock: ReturnType<typeof vi.fn>) {
    return fetchMock.mock.calls.map(
      (call) => JSON.parse(String((call[1] as RequestInit).body)) as Record<string, string>,
    );
  }

  it('sends uncaught errors to the server log, with the stack', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    new ReportingErrorHandler().handleError(new TypeError('x is undefined'));

    expect(fetchMock).toHaveBeenCalledWith('/api/client-log', expect.anything());
    const [body] = sentBodies(fetchMock);
    expect(body['level']).toBe('error');
    expect(body['message']).toBe('TypeError: x is undefined');
    expect(body['detail']).toContain('TypeError');
    vi.unstubAllGlobals();
  });

  it('leaves out the browser’s detail-free “Script error.” from other sites’ scripts', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    new ReportingErrorHandler().handleError(new Error('Script error.'));
    new ReportingErrorHandler().handleError(new ErrorEvent('error', { message: 'Script error.' }));

    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('sends a line meant for every time each time, such as App Lock leaving twice in a minute', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    reportToServer('info', 'App Lock on the phone: left the app.', undefined, { every: true });
    reportToServer('info', 'App Lock on the phone: left the app.', undefined, { every: true });

    expect(sentBodies(fetchMock).map((body) => body['message'])).toEqual([
      'App Lock on the phone: left the app.',
      'App Lock on the phone: left the app.',
    ]);
    vi.unstubAllGlobals();
  });

  it('sends the same message only once a minute, and never throws', () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() => {
      reportToServer('warn', 'Unlock with PIN failed: Wrong PIN');
      reportToServer('warn', 'Unlock with PIN failed: Wrong PIN');
    }).not.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('gives up on a send the server never answers, so nothing waits on it for ever', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const sent = deliverToServer('warn', 'The app got no answers.');
      await vi.advanceTimersByTimeAsync(DELIVER_TIMEOUT_MS);
      await expect(sent).resolves.toBe(false);
      // The request itself is closed too, not left open.
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('only sends a keepalive request while the app is hidden', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    reportToServer('warn', 'Unlock with PIN failed: Wrong PIN.', undefined, { every: true });
    visibility.mockReturnValue('hidden');
    reportToServer('warn', 'Leaving with an error.', undefined, { every: true });

    expect(fetchMock.mock.calls.map(([, init]) => (init as RequestInit).keepalive)).toEqual([
      false,
      true,
    ]);
    vi.unstubAllGlobals();
  });
});
