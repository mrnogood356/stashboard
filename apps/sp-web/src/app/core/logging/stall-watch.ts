import { HttpErrorResponse, HttpEventType, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { finalize, tap } from 'rxjs';
import { AppLockService } from '../app-lock/app-lock.service';
import { deliverToServer } from './client-log';

/** A request open this long, with no answer, counts as the app being stuck. */
export const STALL_AFTER_MS = 10_000;
/** How often the watch looks. */
const CHECK_EVERY_MS = 2_000;
/**
 * Stalls not yet taken by the server (and the one going on, if any) wait
 * here, so one the app was closed during is sent at the next start.
 */
const PENDING_KEY = 'stashboard.stall';
/** Reports kept waiting at most; the oldest go first. */
const MAX_UNSENT = 5;
/** How often a report that couldn't be sent is tried again. */
const RESEND_EVERY_MS = 30_000;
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
  // Only an answer from the server counts: the page giving up on a request
  // (a timeout, moving on) or the phone failing to send it is no answer.
  const answered = () => {
    lastAnswerAt = Date.now();
  };
  return next(request).pipe(
    tap({
      next: (event) => {
        if (event.type === HttpEventType.Response) {
          answered();
        }
      },
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status !== 0) {
          answered();
        }
      },
    }),
    finalize(() => openRequests.delete(id)),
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
  /** Over, but not yet taken by the server, oldest first; kept on the device too. */
  private unsent: StallRecord[] = [];
  private sending = false;
  private lastSendAt = 0;

  start(): void {
    if (this.timer || typeof window === 'undefined') {
      return;
    }
    // One the app was closed during, or couldn't send: sent now.
    this.unsent = this.readSaved();
    this.persist();
    this.sendUnsent();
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
    if (this.unsent.length > 0 && now - this.lastSendAt >= RESEND_EVERY_MS) {
      this.sendUnsent(now);
    }
    const stuck = [...openRequests.values()]
      .filter((request) => now - request.startedAt >= STALL_AFTER_MS)
      .sort((left, right) => left.startedAt - right.startedAt);
    if (!this.stall) {
      if (stuck.length > 0) {
        this.stall = this.describe(stuck, now);
        this.persist();
      }
      return;
    }
    // Over once something has answered since and nothing is left waiting.
    if (stuck.length === 0 && lastAnswerAt > this.stall.startedAt) {
      this.unsent = [...this.unsent, { ...this.stall, endedAt: now }].slice(-MAX_UNSENT);
      this.stall = null;
      this.persist();
      this.sendUnsent(now);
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

  /**
   * Sends the oldest finished stall, then the next once the server has it.
   * Each stays kept until the server has it.
   */
  private sendUnsent(now = Date.now()): void {
    const stall = this.unsent[0];
    if (!stall || this.sending) {
      return;
    }
    this.sending = true;
    this.lastSendAt = now;
    void deliverToServer('warn', describeStall(stall)).then((taken) => {
      this.sending = false;
      if (!taken) {
        return;
      }
      // Only the one sent goes: a stall going on now stays kept.
      this.unsent = this.unsent.filter((kept) => kept !== stall);
      this.persist();
      this.sendUnsent();
    });
  }

  /** Keeps the waiting reports and the stall going on, if any, on the device. */
  private persist(): void {
    const kept = this.stall ? [...this.unsent, this.stall] : this.unsent;
    try {
      if (kept.length === 0) {
        localStorage.removeItem(PENDING_KEY);
      } else {
        localStorage.setItem(PENDING_KEY, JSON.stringify(kept));
      }
    } catch {
      // Only lost if the app is closed before it comes back.
    }
  }

  private readSaved(): StallRecord[] {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      if (!raw) {
        return [];
      }
      // Older versions kept a single stall.
      const saved = JSON.parse(raw) as StallRecord | StallRecord[];
      return (Array.isArray(saved) ? saved : [saved]).slice(-MAX_UNSENT);
    } catch {
      return [];
    }
  }
}

/** The stall as one log line. */
export function describeStall(stall: StallRecord): string {
  const lasted = stall.endedAt
    ? `${Math.round((stall.endedAt - stall.startedAt) / 1000)}s`
    : 'an unknown time (the app was closed before it came back)';
  return (
    `The app got no answers for ${lasted}, from ${new Date(stall.startedAt).toLocaleTimeString()}. ` +
    `Waiting on: ${stall.waiting.join('; ')}. ` +
    `Videos downloading: ${stall.videosLoading} of ${stall.videos}. ` +
    `Locked: ${stall.locked ? 'yes' : 'no'}. Online: ${stall.online ? 'yes' : 'no'}. ` +
    `Back in the app ${stall.sinceBack === null ? 'since it opened' : `${stall.sinceBack}s before`}.`
  );
}

/** For tests: start from nothing open. */
export function resetStallWatch(): void {
  openRequests.clear();
  lastAnswerAt = 0;
}
