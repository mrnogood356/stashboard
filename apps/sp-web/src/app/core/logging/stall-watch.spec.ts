import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, timeout } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLockService } from '../app-lock/app-lock.service';
import * as clientLog from './client-log';
import {
  STALL_AFTER_MS,
  StallWatchService,
  resetStallWatch,
  stallWatchInterceptor,
} from './stall-watch';

describe('StallWatchService', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let watch: StallWatchService;
  let deliver: ReturnType<typeof vi.spyOn>;
  const locked = signal(true);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T11:00:00'));
    resetStallWatch();
    localStorage.clear();
    const backAt = Date.now() - 3_000;
    deliver = vi.spyOn(clientLog, 'deliverToServer').mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([stallWatchInterceptor])),
        provideHttpClientTesting(),
        { provide: AppLockService, useValue: { locked, backAt: () => backAt } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    watch = TestBed.inject(StallWatchService);
  });

  afterEach(() => {
    deliver.mockRestore();
    vi.useRealTimers();
  });

  it('says nothing while requests are answered in time', () => {
    http.get('/api/home').subscribe();
    vi.advanceTimersByTime(STALL_AFTER_MS - 1);
    watch.check();
    backend.expectOne('/api/home').flush({});
    watch.check();

    expect(deliver).not.toHaveBeenCalled();
  });

  it('logs what was waiting once answers come again', async () => {
    http.post('/api/app-lock/unlock/pin', { pin: '1234' }).subscribe({ error: () => undefined });
    vi.advanceTimersByTime(STALL_AFTER_MS);
    watch.check();
    expect(deliver).not.toHaveBeenCalled();
    expect(localStorage.getItem('stashboard.stall')).toContain('unlock/pin');

    vi.advanceTimersByTime(5 * 60_000);
    backend.expectOne('/api/app-lock/unlock/pin').flush(null);
    watch.check();
    await vi.advanceTimersByTimeAsync(0);

    expect(deliver).toHaveBeenCalledTimes(1);
    const line = deliver.mock.calls[0][1] as string;
    expect(line).toContain('no answers for 310s');
    expect(line).toContain('POST /api/app-lock/unlock/pin (10s)');
    expect(line).toContain('Locked: yes');
    expect(line).toContain('Back in the app 3s before');
    expect(localStorage.getItem('stashboard.stall')).toBeNull();
  });

  it('doesn’t take a request the page gave up on for an answer', async () => {
    // The unlock gives up after 15 s: the phone still can't reach the server.
    const unlock = firstValueFrom(http.post('/api/app-lock/unlock/pin', {}).pipe(timeout(15_000)));
    unlock.catch(() => undefined);
    vi.advanceTimersByTime(STALL_AFTER_MS);
    watch.check();
    await vi.advanceTimersByTimeAsync(6_000);
    watch.check();

    expect(deliver).not.toHaveBeenCalled();

    // Once something is answered, it's over and sent.
    http.get('/api/home').subscribe();
    backend.expectOne('/api/home').flush({});
    watch.check();
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('keeps a report the server didn’t take and tries again', async () => {
    deliver.mockResolvedValueOnce(false);
    http.get('/api/home').subscribe();
    vi.advanceTimersByTime(STALL_AFTER_MS);
    watch.check();
    backend.expectOne('/api/home').flush({});
    watch.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(localStorage.getItem('stashboard.stall')).toContain('/api/home');

    await vi.advanceTimersByTimeAsync(30_000);
    watch.check();
    await vi.advanceTimersByTimeAsync(0);

    expect(deliver).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('stashboard.stall')).toBeNull();
  });

  it('sends a stall saved before the app was closed on the next start', async () => {
    localStorage.setItem(
      'stashboard.stall',
      JSON.stringify({
        startedAt: Date.now() - 60_000,
        page: '/home',
        waiting: ['GET /api/home (10s)'],
        videosLoading: 6,
        videos: 8,
        locked: false,
        online: true,
        sinceBack: null,
      }),
    );

    watch.start();
    await vi.advanceTimersByTimeAsync(0);
    watch.ngOnDestroy();

    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][1]).toContain('the app was closed before it came back');
    expect(deliver.mock.calls[0][1]).toContain('Videos downloading: 6 of 8');
    expect(localStorage.getItem('stashboard.stall')).toBeNull();
  });
});
