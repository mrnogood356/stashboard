import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
  let report: ReturnType<typeof vi.spyOn>;
  const locked = signal(true);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T11:00:00'));
    resetStallWatch();
    const backAt = Date.now() - 3_000;
    localStorage.clear();
    report = vi.spyOn(clientLog, 'reportToServer').mockImplementation(() => undefined);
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
    report.mockRestore();
    vi.useRealTimers();
  });

  it('says nothing while requests are answered in time', () => {
    http.get('/api/home').subscribe();
    vi.advanceTimersByTime(STALL_AFTER_MS - 1);
    watch.check();
    backend.expectOne('/api/home').flush({});
    watch.check();

    expect(report).not.toHaveBeenCalled();
  });

  it('logs what was waiting once answers come again', () => {
    http.post('/api/app-lock/unlock/pin', { pin: '1234' }).subscribe({ error: () => undefined });
    vi.advanceTimersByTime(STALL_AFTER_MS);
    watch.check();
    expect(report).not.toHaveBeenCalled();
    expect(localStorage.getItem('stashboard.stall')).toContain('unlock/pin');

    vi.advanceTimersByTime(5 * 60_000);
    backend.expectOne('/api/app-lock/unlock/pin').flush(null);
    watch.check();

    expect(report).toHaveBeenCalledTimes(1);
    const line = report.mock.calls[0][1] as string;
    expect(line).toContain('no answers for 310s');
    expect(line).toContain('POST /api/app-lock/unlock/pin (10s)');
    expect(line).toContain('Locked: yes');
    expect(line).toContain('Back in the app 3s before');
    expect(localStorage.getItem('stashboard.stall')).toBeNull();
  });

  it('sends a stall saved before the app was closed on the next start', () => {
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
    watch.ngOnDestroy();

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][1]).toContain('the app was closed before it came back');
    expect(report.mock.calls[0][1]).toContain('Videos downloading: 6 of 8');
    expect(localStorage.getItem('stashboard.stall')).toBeNull();
  });
});
