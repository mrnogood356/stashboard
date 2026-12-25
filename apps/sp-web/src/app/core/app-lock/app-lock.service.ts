import { reportToServer } from '../logging/client-log';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, from, share, switchMap, timeout } from 'rxjs';

export interface AppLockStatus {
  enabled: boolean;
  locked: boolean;
  timeoutSeconds: number;
  hideInSwitcher: boolean;
  /** The installed phone app's eye, kept on the server; null until first sent. */
  imagesObscured?: boolean | null;
  hasPin: boolean;
  passkeys: Array<{ id: string; label: string; createdAt: string; lastUsedAt: string | null }>;
}

export interface AppLockSettingsInput {
  enabled: boolean;
  pin?: string;
  timeoutSeconds: number;
  hideInSwitcher: boolean;
  currentPassword: string;
}

/** How often the open app tells the server it's still in use. */
const ACTIVE_EVERY_MS = 10_000;

/**
 * When the app left the screen, kept on the device. Swiping the app away in
 * the switcher closes it within milliseconds, often before the lock sent on
 * leaving gets out: the next start finds this and locks then instead.
 */
const LEFT_AT_KEY = 'stashboard.appLock.leftAt';
/** Remembered on the device so the app-switcher cover works before the first request. */
const SHIELD_PREF_KEY = 'stashboard.hideInSwitcher';
const SHIELD_CLASS = 'app-shielded';
/** The strip at the bottom of the screen where iOS's home swipe starts. */
const HOME_SWIPE_STRIP_PX = 24;
/**
 * A coasting scroll that goes quiet this long while still this fast (pixels
 * a millisecond, about 10 a frame) was stopped by a touch, not slowing down.
 */
const COAST_STOP_GAP_MS = 60;
const COAST_STOP_SPEED = 0.6;
/** Scroll steps further apart than this aren't one movement. */
const SCROLL_STEP_GAP_MS = 50;
const COAST_STOP_REASON = 'a coasting scroll stopped suddenly';
/**
 * How long each unlock try waits for the server. Back from the background,
 * iOS can send the first try down a connection that died meanwhile, which
 * never answers: a short wait, then one more try on a fresh connection.
 */
const UNLOCK_TRIES_MS = [6_000, 15_000];

/**
 * App Lock on the device: tracks whether Stashboard is locked, unlocks with a PIN
 * or Face ID, and hides the screen from the app switcher. The server enforces
 * the lock; this keeps the screen in step with it.
 */
@Injectable({ providedIn: 'root' })
export class AppLockService implements OnDestroy {
  /** What put the cover up, and when: logged on leaving, to trace a miss. */
  private raisedBy: { reason: string; at: number } | null = null;
  /** Previews this paused when it covered the screen, to start again after. */
  private readonly pausedPreviews = new Set<HTMLVideoElement>();
  private readonly http = inject(HttpClient);

  readonly status = signal<AppLockStatus | null>(null);
  readonly locked = signal(false);
  readonly enabled = computed(() => this.status()?.enabled ?? false);
  /** Face ID needs WebAuthn, which iOS only allows on HTTPS. */
  readonly faceIdSupported = signal(
    typeof window !== 'undefined' &&
      window.isSecureContext &&
      typeof window.PublicKeyCredential !== 'undefined',
  );
  readonly faceIdReady = computed(
    () => this.faceIdSupported() && (this.status()?.passkeys.length ?? 0) > 0,
  );

  private hiddenAt: number | null = null;
  /** When the app was closed while away, found at start; settled once the status is read. */
  private closedAt: number | null = null;
  /** Status reads asked for so far, numbered. */
  private statusReads = 0;
  /** Reads asked for up to here were on their way when the app locked itself. */
  private readsBeforeLock = 0;
  /** When the app last came back to the screen. */
  private lastBackAt: number | null = null;
  private started = false;
  /** The app is reloading itself; the page going away isn't leaving the app. */
  private reloading = false;
  private readonly disposers: Array<() => void> = [];
  /** Called on unlock: requests refused while locked go through again. */
  private unlockWaiters: Array<() => void> = [];
  /** Requests waiting for the unlock, one per method, address and body. */
  private readonly waitingRequests = new Map<string, Observable<unknown>>();

  /** Starts the background/foreground handling. Safe to call more than once. */
  start(): void {
    if (this.started || typeof document === 'undefined') {
      return;
    }
    // A browser on a computer, or a phone's browser tab, never locks.
    if (!this.isPhoneApp()) {
      // On an iPhone or iPad that's worth knowing: the lock is off there.
      if (this.isIos()) {
        this.trace(
          `not the home-screen app here (standalone: ${String(this.isStandalone())}, touch screen: ${String(window.matchMedia?.('(pointer: coarse)').matches ?? false)}), so it never locks`,
        );
      }
      return;
    }
    this.started = true;
    this.closedAt = this.readLeftAt();
    this.trace('watching the home-screen app');

    const listen = (target: Document | Window, type: string, handler: () => void) => {
      target.addEventListener(type, handler);
      this.disposers.push(() => target.removeEventListener(type, handler));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void this.onForeground();
      }
    };

    listen(document, 'visibilitychange', () =>
      document.visibilityState === 'hidden' ? this.onBackground() : onVisible(),
    );
    listen(window, 'pagehide', () => this.onBackground());
    // Losing focus is an early signal that the app switcher is opening, so
    // cover the screen right away.
    listen(window, 'blur', () => this.raiseShield('the app lost focus'));
    listen(window, 'focus', onVisible);
    const ios = this.isIos();
    // iOS paints nothing the page changes once it starts leaving, so blur and
    // visibilitychange come too late for the switcher's snapshot. The home
    // swipe starts as a touch on the page that iOS then takes over, which
    // cancels it: cover the screen then, while it still paints. The next touch
    // means the app never left, so take the cover down again. Only on iOS:
    // Android cancels touches when a scroll starts.
    // Only time away from the app counts toward locking: while it's open on
    // screen (watching, reading, nothing tapped) it tells the server so,
    // which otherwise sees no requests and would lock it as idle.
    const active = setInterval(() => this.reportActive(), ACTIVE_EVERY_MS);
    this.disposers.push(() => clearInterval(active));
    if (ios) {
      listen(document, 'touchcancel', () => this.raiseShield('iOS took over a touch'));
      // The home swipe starts on the strip at the very bottom of the screen.
      // Waiting for its touch to be cancelled is sometimes too late for the
      // switcher's picture, so a touch there covers the screen at once; one
      // that ends as a plain tap takes the cover down again.
      // Only iPhones with the home bar (a safe area at the bottom): on one
      // with a Home button that strip is the tab bar's labels.
      const hasHomeBar = this.bottomSafeArea() > 0;
      // The fingers that started on the strip, while they're down.
      const stripTouches = new Set<number>();
      const startTouch = (event: Event) => {
        if (document.visibilityState !== 'visible') {
          return;
        }
        // The touches that started now, not every finger already down.
        const started = Array.from((event as TouchEvent).changedTouches ?? []);
        const onStrip = hasHomeBar
          ? started.filter((touch) => touch.clientY >= window.innerHeight - HOME_SWIPE_STRIP_PX)
          : [];
        if (onStrip.length > 0) {
          onStrip.forEach((touch) => stripTouches.add(touch.identifier));
          this.raiseShield('a touch on the home-swipe strip');
        } else if (stripTouches.size === 0) {
          // Any other touch means the app never left: the cover comes down.
          this.lowerShield();
        }
      };
      document.addEventListener('touchstart', startTouch, { passive: true });
      this.disposers.push(() => document.removeEventListener('touchstart', startTouch));
      // The cover comes down once the last finger from the strip lifts.
      const endTouch = (event: Event) => {
        const ended = Array.from((event as TouchEvent).changedTouches ?? []);
        const liftedFromStrip = ended.filter((touch) => stripTouches.delete(touch.identifier));
        if (
          liftedFromStrip.length > 0 &&
          stripTouches.size === 0 &&
          document.visibilityState === 'visible'
        ) {
          this.lowerShield();
        }
      };
      document.addEventListener('touchend', endTouch, { passive: true });
      this.disposers.push(() => document.removeEventListener('touchend', endTouch));
      // iOS took those fingers over (the swipe went on): they never lift, so
      // forget them; the cover stays up until the app is really back. A
      // strip finger that wasn't cancelled is still down and still counts.
      const cancelTouch = (event: Event) => {
        const cancelled = (event as TouchEvent).changedTouches;
        if (!cancelled) {
          stripTouches.clear();
          return;
        }
        Array.from(cancelled).forEach((touch) => stripTouches.delete(touch.identifier));
      };
      document.addEventListener('touchcancel', cancelTouch, { passive: true });
      this.disposers.push(() => document.removeEventListener('touchcancel', cancelTouch));
      this.watchCoastingScrolls();
    }
  }

  /**
   * While a scroll is still coasting, iOS doesn't always hand the page the
   * touch that starts the home swipe in time, so the cover above never goes
   * up. But that touch stops the scroll dead, and a coasting scroll that
   * stops while still fast was stopped by a touch (slowing down on its own
   * ends slowly). So cover the screen then: it's either the home swipe, or
   * you stopping the scroll, and any touch or scroll after it means you're
   * still here and takes the cover down again.
   */
  private watchCoastingScrolls(): void {
    // Fingers on the screen, as far as the page has been told.
    let fingers = 0;
    let coastCover = false;
    let last: { target: EventTarget | null; position: number; at: number; speed: number } | null =
      null;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const scroller = (target: EventTarget | null): Element | null =>
      target instanceof Element ? target : document.scrollingElement;
    const lowerCoastCover = () => {
      // Only the cover this put up: not one something else raised meanwhile.
      if (coastCover && this.raisedBy?.reason === COAST_STOP_REASON) {
        this.lowerShield();
      }
      coastCover = false;
    };
    const count = (event: Event, change: number) => {
      const touches = (event as TouchEvent).changedTouches;
      fingers = touches ? Math.max(0, fingers + change * touches.length) : 0;
    };
    // A touch hands the cover to the touch handling above, which takes it
    // down, or keeps it up for a touch on the home-swipe strip.
    const down = (event: Event) => {
      count(event, 1);
      last = null;
      coastCover = false;
    };
    const up = (event: Event) => {
      count(event, -1);
      coastCover = false;
    };
    const scrolled = (event: Event) => {
      // Scrolling again: still here.
      lowerCoastCover();
      const element = scroller(event.target);
      if (!element) {
        return;
      }
      const now = performance.now();
      const position = element.scrollTop;
      const speed =
        last && last.target === event.target && now > last.at && now - last.at <= SCROLL_STEP_GAP_MS
          ? Math.abs(position - last.position) / (now - last.at)
          : 0;
      // Two fast steps in a row: Back putting the page where it was (a jump
      // to the top, then one down to where it was) isn't a coast.
      const coasting = speed >= COAST_STOP_SPEED && (last?.speed ?? 0) >= COAST_STOP_SPEED;
      last = { target: event.target, position, at: now, speed };
      clearTimeout(quiet);
      // A finger dragging still counts toward a flick's speed, but a scroll
      // that stops under a finger is just the finger stopping.
      if (fingers > 0) {
        return;
      }
      quiet = setTimeout(() => {
        const atEnd =
          element.scrollTop <= 0 ||
          element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
        // Coasting into the top or bottom stops it dead too: not a touch.
        if (fingers === 0 && coasting && !atEnd && document.visibilityState === 'visible') {
          const alreadyUp = document.documentElement.classList.contains(SHIELD_CLASS);
          this.raiseShield(COAST_STOP_REASON);
          coastCover = !alreadyUp;
        }
      }, COAST_STOP_GAP_MS);
    };
    for (const [type, handler] of [
      ['touchstart', down],
      ['touchend', up],
      ['touchcancel', up],
    ] as const) {
      document.addEventListener(type, handler, { passive: true });
      this.disposers.push(() => document.removeEventListener(type, handler));
    }
    document.addEventListener('scroll', scrolled, { passive: true, capture: true });
    this.disposers.push(() => {
      document.removeEventListener('scroll', scrolled, { capture: true });
      clearTimeout(quiet);
    });
  }

  ngOnDestroy(): void {
    this.disposers.splice(0).forEach((dispose) => dispose());
    this.started = false;
  }

  async refresh(): Promise<AppLockStatus | null> {
    try {
      const read = ++this.statusReads;
      const status = await firstValueFrom(this.http.get<AppLockStatus>('/api/app-lock/status'));
      // Asked before the app locked itself, it may not know of the lock yet:
      // it can't unlock the screen.
      const stale = read <= this.readsBeforeLock && this.locked() && !status.locked;
      this.applyStatus(stale ? { ...status, locked: true } : status);
      this.lockIfClosedWhileAway(status);
      return this.status();
    } catch {
      return null;
    }
  }

  /** Called when the server answers 423 (locked). */
  markLocked(): void {
    this.locked.set(true);
    this.lowerShield();
  }

  /** Resolves once the app is unlocked (straight away when it isn't locked). */
  whenUnlocked(): Promise<void> {
    if (!this.locked()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.unlockWaiters.push(resolve));
  }

  /**
   * Sends a request refused while locked again once unlocked, so the page
   * gets its data instead of an error and nothing has to reload. The same
   * request made again meanwhile (a page checking every few seconds) waits
   * on the first one, so they don't pile up.
   */
  afterUnlock<T>(key: string, send: () => Observable<T>): Observable<T> {
    const existing = this.waitingRequests.get(key) as Observable<T> | undefined;
    if (existing) {
      return existing;
    }
    const waiting = from(this.whenUnlocked()).pipe(
      switchMap(() => {
        this.waitingRequests.delete(key);
        return send();
      }),
      share(),
    );
    this.waitingRequests.set(key, waiting);
    return waiting;
  }

  async unlockWithPin(pin: string): Promise<void> {
    for (const [index, waitMs] of UNLOCK_TRIES_MS.entries()) {
      try {
        // Never left waiting: an answer that doesn't come is an error to retry.
        await firstValueFrom(
          this.http.post<void>('/api/app-lock/unlock/pin', { pin }).pipe(timeout(waitMs)),
        );
        break;
      } catch (error) {
        // Only a try that got no answer goes again; a wrong PIN doesn't.
        if (index === UNLOCK_TRIES_MS.length - 1 || !this.gotNoAnswer(error)) {
          throw error;
        }
        this.trace('the unlock got no answer, so trying once more');
      }
    }
    this.unlocked();
  }

  /** The request timed out or never reached the server (no status). */
  private gotNoAnswer(error: unknown): boolean {
    return (
      (error instanceof Error && error.name === 'TimeoutError') ||
      (error instanceof HttpErrorResponse && error.status === 0)
    );
  }

  async unlockWithFaceId(): Promise<void> {
    const { startAuthentication } = await import('@simplewebauthn/browser');
    const optionsJSON = await firstValueFrom(
      this.http.post<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
        '/api/app-lock/unlock/passkey/options',
        {},
      ),
    );
    const response = await startAuthentication({ optionsJSON });
    await firstValueFrom(this.http.post<void>('/api/app-lock/unlock/passkey', { response }));
    this.unlocked();
  }

  async registerFaceId(label?: string): Promise<void> {
    const { startRegistration } = await import('@simplewebauthn/browser');
    const optionsJSON = await firstValueFrom(
      this.http.post<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        '/api/app-lock/passkeys/options',
        { label },
      ),
    );
    const response = await startRegistration({ optionsJSON });
    await firstValueFrom(this.http.post<void>('/api/app-lock/passkeys', { response }));
    await this.refresh();
  }

  async removeFaceId(id: string): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`/api/app-lock/passkeys/${encodeURIComponent(id)}`),
    );
    await this.refresh();
  }

  async saveSettings(input: AppLockSettingsInput): Promise<AppLockStatus> {
    const status = await firstValueFrom(
      this.http.put<AppLockStatus>('/api/app-lock/settings', input),
    );
    this.applyStatus(status);
    return status;
  }

  /** Turns a failed unlock into words for the lock screen. */
  describeError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      // The server says how long to wait; the wait grows with each block.
      const message = (error.error as { message?: unknown } | null)?.message;
      if (typeof message === 'string' && message) {
        return message;
      }
      if (Array.isArray(message) && typeof message[0] === 'string') {
        return message[0];
      }
      if (error.status === 429) {
        return 'Too many tries. Wait a while and try again.';
      }
    }
    if (error instanceof Error && error.name === 'TimeoutError') {
      return 'Stashboard didn’t answer. Check your connection and try again.';
    }
    if (error instanceof Error && error.name === 'NotAllowedError') {
      return 'Face ID was cancelled.';
    }
    return 'That didn’t work. Try again.';
  }

  private reportActive(): void {
    if (document.visibilityState !== 'visible' || !this.enabled() || this.locked()) {
      return;
    }
    // A refusal (locked) shows the lock screen through the interceptor.
    this.http.post<void>('/api/app-lock/active', {}).subscribe({ error: () => undefined });
  }

  // ---------- background / foreground ----------

  /**
   * Reloads the page for the app's own reasons (switching catalogs, say).
   * The page unloading looks like leaving the app, which with "Immediately"
   * would lock it: this one doesn't count.
   */
  reloadTo(url: string): void {
    this.reloading = true;
    window.location.assign(url);
  }

  /** Reloads this page (pull to refresh, an update, a restore) without locking the app. */
  reload(): void {
    this.reloading = true;
    window.location.reload();
  }

  private onBackground(): void {
    if (this.reloading) {
      this.trace('left the app while reloading it, so not locking');
      return;
    }
    // Both pagehide and visibilitychange come as the app leaves: once is enough.
    const first = this.hiddenAt === null;
    // Whether the cover was up before iOS took its picture, and why: if the
    // switcher still shows the app, this says which signal missed.
    const raised = this.raisedBy;
    const cover = !this.shieldWanted()
      ? ''
      : this.locked()
        ? '; the lock screen covers the page'
        : raised
          ? `; cover already up (${raised.reason}, ${Math.round(performance.now() - raised.at)} ms before)`
          : '; cover not up until now, so the app switcher may show the page';
    this.raiseShield('leaving');
    this.hiddenAt ??= Date.now();
    const status = this.status();
    if (status?.enabled && !this.locked()) {
      this.rememberLeftAt(this.hiddenAt);
    }
    if (status?.enabled && status.timeoutSeconds === 0 && !this.locked()) {
      // Lock on the server as the app leaves; beacons survive the app closing.
      let sent = false;
      try {
        sent = navigator.sendBeacon?.('/api/app-lock/lock') ?? false;
      } catch {
        // The server's idle timeout still locks it.
      }
      this.lockHere();
      this.trace(
        `left the app: locked now (lock sent to the server: ${sent ? 'yes' : 'no'})${cover}`,
      );
    } else if (first) {
      this.trace(
        `left the app: ${
          !status
            ? 'App Lock settings not read yet, so not locking'
            : !status.enabled
              ? 'App Lock is off'
              : this.locked()
                ? 'already locked'
                : `locks if away ${status.timeoutSeconds}s or more`
        }${cover}`,
      );
    }
  }

  /**
   * One line in Stashboard's log about what App Lock did on the phone, which
   * has no console, so a lock that didn't happen can be traced. Debug: it's
   * for tracing a problem, not for every day.
   */
  private trace(what: string): void {
    // Every time: leaving twice within a minute is two lines, not one.
    reportToServer('debug', `App Lock on the phone: ${what}.`, undefined, { every: true });
  }

  private isStandalone(): boolean {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  }

  /** When the app last came back to the screen; null if it hasn't left. */
  backAt(): number | null {
    return this.lastBackAt;
  }

  private async onForeground(): Promise<void> {
    if (this.hiddenAt !== null) {
      this.lastBackAt = Date.now();
    }
    const status = this.status();
    if (this.hiddenAt !== null) {
      const away = Math.round((Date.now() - this.hiddenAt) / 1000);
      this.trace(
        `back after ${away}s: ${
          this.locked()
            ? 'locked'
            : status?.enabled && away >= status.timeoutSeconds
              ? 'locking now'
              : 'not locked'
        }`,
      );
    }
    if (status?.enabled && this.hiddenAt !== null && !this.locked()) {
      const awaySeconds = (Date.now() - this.hiddenAt) / 1000;
      if (awaySeconds >= status.timeoutSeconds) {
        this.lockHere();
        void firstValueFrom(this.http.post<void>('/api/app-lock/lock', {})).catch(() => undefined);
      }
    }
    const cameBack = this.hiddenAt !== null;
    this.hiddenAt = null;
    // Back without being closed: handled here, nothing for the next start.
    // While locked it stays until unlocked, in case the lock never reached
    // the server and the app is closed again from the lock screen.
    if (!this.locked()) {
      this.forgetLeftAt();
    }
    // On iOS, focus can come back mid-swipe while the switcher is still
    // opening, before it has taken its picture: taking the cover down then
    // shows the page in the switcher. There it comes down only once the app
    // was really away, or at the next touch (the swipe was abandoned).
    // The lock screen is opaque, so the cover can come down either way.
    if (cameBack || this.locked() || !this.isIos()) {
      this.lowerShield();
    }
    if (status?.enabled && !this.locked()) {
      // Ask the server too; it may have locked on its own idle timer.
      const fresh = await this.refresh();
      if (fresh?.locked) {
        this.locked.set(true);
      }
    }
  }

  private unlocked(): void {
    this.locked.set(false);
    this.hiddenAt = null;
    this.closedAt = null;
    this.forgetLeftAt();
    const status = this.status();
    if (status) {
      this.status.set({ ...status, locked: false });
    }
    // Requests refused while locked go through now.
    this.unlockWaiters.splice(0).forEach((resolve) => resolve());
  }

  /**
   * The app was closed while away (swiped off in the switcher, or iOS ended
   * it): lock now if it was away long enough, as it would have on return.
   */
  private lockIfClosedWhileAway(status: AppLockStatus): void {
    const closedAt = this.closedAt;
    if (closedAt === null) {
      return;
    }
    this.closedAt = null;
    if (!status.enabled || status.locked) {
      // Off, or the server has the lock: nothing left to do.
      this.forgetLeftAt();
      return;
    }
    const awaySeconds = Math.max(0, (Date.now() - closedAt) / 1000);
    const lock = awaySeconds >= status.timeoutSeconds;
    this.trace(
      `opened again ${Math.round(awaySeconds)}s after it was closed: ${lock ? 'locking now' : 'not locked'}`,
    );
    if (!lock) {
      this.forgetLeftAt();
      return;
    }
    this.lockHere();
    this.status.set({ ...status, locked: true });
    // Kept until the server has the lock (or it's unlocked), so closing the
    // app again before then still locks it at the next start.
    void firstValueFrom(this.http.post<void>('/api/app-lock/lock', {})).then(
      () => this.forgetLeftAt(),
      () => this.trace('the lock didn’t reach the server; it locks again at the next start'),
    );
  }

  /** Locks the screen here; status reads already on their way can't undo it. */
  private lockHere(): void {
    this.readsBeforeLock = this.statusReads;
    this.locked.set(true);
  }

  private rememberLeftAt(at: number): void {
    try {
      localStorage.setItem(LEFT_AT_KEY, String(at));
    } catch {
      // Then only the lock sent on leaving counts.
    }
  }

  private readLeftAt(): number | null {
    try {
      const at = Number(localStorage.getItem(LEFT_AT_KEY));
      return Number.isFinite(at) && at > 0 ? at : null;
    } catch {
      return null;
    }
  }

  private forgetLeftAt(): void {
    try {
      localStorage.removeItem(LEFT_AT_KEY);
    } catch {
      // ignore
    }
  }

  private applyStatus(status: AppLockStatus): void {
    this.status.set(status);
    this.locked.set(status.locked);
    try {
      localStorage.setItem(SHIELD_PREF_KEY, status.hideInSwitcher ? '1' : '0');
    } catch {
      // ignore
    }
  }

  private shieldWanted(): boolean {
    const status = this.status();
    if (status) {
      return status.hideInSwitcher || status.enabled;
    }
    try {
      return localStorage.getItem(SHIELD_PREF_KEY) === '1';
    } catch {
      return false;
    }
  }

  /**
   * Synchronous DOM change, so it lands before iOS takes the switcher snapshot.
   * Never over the lock screen: it hides the app already, and iOS cancels
   * touches on it (a key turning disabled mid-tap), which would leave a blank
   * cover over the keypad.
   */
  private raiseShield(reason: string): void {
    if (this.locked()) {
      return;
    }
    if (this.shieldWanted()) {
      // A cover up for the coasting stop alone becomes the new signal's.
      if (
        !document.documentElement.classList.contains(SHIELD_CLASS) ||
        this.raisedBy?.reason === COAST_STOP_REASON
      ) {
        this.raisedBy = { reason, at: performance.now() };
      }
      document.documentElement.classList.add(SHIELD_CLASS);
      this.pausePreviews();
    }
  }

  private lowerShield(): void {
    this.raisedBy = null;
    document.documentElement.classList.remove(SHIELD_CLASS);
    this.resumePreviews();
  }

  /**
   * Muted previews (card clips, the swipe feed) keep painting frames as the
   * app leaves, which can land in the switcher's picture: stop them while
   * covered, and start them again after. The main player is left alone.
   */
  private pausePreviews(): void {
    for (const video of Array.from(document.querySelectorAll('video'))) {
      if (video.muted && !video.paused) {
        video.pause();
        this.pausedPreviews.add(video);
      }
    }
  }

  private resumePreviews(): void {
    for (const video of this.pausedPreviews) {
      if (video.isConnected && video.paused) {
        void video.play()?.catch?.(() => undefined);
      }
    }
    this.pausedPreviews.clear();
  }

  /** The screen's safe area at the bottom, in pixels (the home bar's room). */
  private bottomSafeArea(): number {
    try {
      const probe = document.createElement('div');
      probe.style.cssText =
        'position:fixed;bottom:0;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';
      document.body.appendChild(probe);
      const inset = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
      probe.remove();
      return inset;
    } catch {
      return 0;
    }
  }

  private isIos(): boolean {
    // iPads ask for desktop sites and say "Macintosh", but have a touch screen.
    return (
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    );
  }

  /** Installed to a phone's home screen: the only place App Lock applies. */
  isPhoneApp(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    return Boolean(this.isStandalone() && touch);
  }
}
