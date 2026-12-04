import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { finalize } from 'rxjs';
import { AppLockService } from '../app-lock/app-lock.service';
import { reportToServer } from './client-log';

/** A request open this long, with no answer, counts as the app being stuck. */
export const STALL_AFTER_MS = 10_000;
/** How often the watch looks. */
const CHECK_EVERY_MS = 2_000;
/** A stall the app didn't get to send (it was closed) waits here for the next start. */
const PENDING_KEY = 'stashboard.stall';
/** Requests named in one report. */
const LISTED = 5;

interface OpenRequest {
  method: string;
  path: string;
  startedAt: number;
}

/** Every request the app's HTTP client is waiting on, by an id of its own. */
const openRequests = new Map<number, OpenRequest>();
let nextId = 1;
/** When the last request got an answer (any answer, even an error). */
let lastAnswerAt = 0;

/** Notes each request while it's open, so a stall can say what was waiting. */
export const stallWatchInterceptor: HttpInterceptorFn = (request, next) => {
  const id = nextId++;
  openRequests.set(id, {
    method: request.method,
    path: request.url.split('?')[0],
    startedAt: Date.now(),
  });
  return next(request).pipe(
    finalize(() => {
      const open = openRequests.get(id);
      openRequests.delete(id);
      // A request cancelled by the page (it moved on) isn't an answer.
      if (open) {
        lastAnswerAt = Date.now();
      }
    }),
  );
};

/** What the app looked like when it got stuck, for the log. */
export interface StallRecord {
  startedAt: number;
  endedAt?: number;
  page: string;
  waiting: string[];
  /** Videos still downloading: each holds a connection to the server. */
  videosLoading: number;
  videos: number;
  locked: boolean;
  online: boolean;
  /** Seconds since the app came back to the screen, if it left. */
  sinceBack: number | null;
}

/**
 * Says in Stashboard's log when the app stops getting answers. When it's
 * stuck nothing reaches the server, so the server's log can't show it: the
 * app notes what it was waiting on, how many videos were downloading and
 * whether it was locked, and sends that once answers come again.
 */
@Injectable({ providedIn: 'root' })
export class StallWatchService implements OnDestroy {
  private readonly appLock = inject(AppLockService);
  private timer: ReturnType<typeof setInterval> | null = null;
  private stall: StallRecord | null = null;

  start(): void {
    if (this.timer || typeof window === 'undefined') {
      return;
    }
    // One the app was closed during: sent now.
    const saved = this.readSaved();
    if (saved) {
      this.forget();
      this.send(saved, 'the app was closed before it came back');
    }
    this.timer = setInterval(() => this.check(), CHECK_EVERY_MS);
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** One look; public for tests. */
  check(now = Date.now()): void {
    // A phone stops the app's timers while it's away: nothing to judge then.
    if (document.visibilityState !== 'visible') {
      return;
    }
    const stuck = [...openRequests.values()]
      .filter((request) => now - request.startedAt >= STALL_AFTER_MS)
      .sort((left, right) => left.startedAt - right.startedAt);
    if (!this.stall) {
      if (stuck.length > 0) {
        this.stall = this.describe(stuck, now);
        this.save(this.stall);
      }
      return;
    }
    // Over once something has answered since and nothing is left waiting.
    if (stuck.length === 0 && lastAnswerAt > this.stall.startedAt) {
      const stall = { ...this.stall, endedAt: now };
      this.stall = null;
      this.forget();
      this.send(stall);
    }
  }

  private describe(stuck: OpenRequest[], now: number): StallRecord {
    const videos = Array.from(document.querySelectorAll('video'));
    const back = this.appLock.backAt();
    return {
      startedAt: stuck[0].startedAt,
      page: window.location.pathname.slice(0, 200),
      waiting: stuck
        .slice(0, LISTED)
        .map(
          (request) =>
            `${request.method} ${request.path} (${Math.round((now - request.startedAt) / 1000)}s)`,
        ),
      videosLoading: videos.filter(
        (video) => video.networkState === HTMLMediaElement.NETWORK_LOADING,
      ).length,
      videos: videos.length,
      locked: this.appLock.locked(),
      online: navigator.onLine,
      sinceBack: back === null ? null : Math.round((stuck[0].startedAt - back) / 1000),
    };
  }

  private send(stall: StallRecord, ending?: string): void {
    const lasted = stall.endedAt
      ? `${Math.round((stall.endedAt - stall.startedAt) / 1000)}s`
      : 'an unknown time';
    reportToServer(
      'warn',
      `The app got no answers for ${lasted}, from ${new Date(stall.startedAt).toLocaleTimeString()}` +
        `${ending ? ` (${ending})` : ''}. Waiting on: ${stall.waiting.join('; ')}. ` +
        `Videos downloading: ${stall.videosLoading} of ${stall.videos}. ` +
        `Locked: ${stall.locked ? 'yes' : 'no'}. Online: ${stall.online ? 'yes' : 'no'}. ` +
        `Back in the app ${stall.sinceBack === null ? 'since it opened' : `${stall.sinceBack}s before`}.`,
      undefined,
      { every: true },
    );
  }

  private save(stall: StallRecord): void {
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(stall));
    } catch {
      // Only lost if the app is closed before it comes back.
    }
  }

  private readSaved(): StallRecord | null {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      return raw ? (JSON.parse(raw) as StallRecord) : null;
    } catch {
      return null;
    }
  }

  private forget(): void {
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch {
      // ignore
    }
  }
}

/** For tests: start from nothing open. */
export function resetStallWatch(): void {
  openRequests.clear();
  lastAnswerAt = 0;
}
