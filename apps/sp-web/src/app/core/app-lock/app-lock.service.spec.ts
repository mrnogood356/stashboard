import { provideHttpClient, withInterceptors, HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appLockInterceptor } from '../interceptors/app-lock.interceptor';
import { AppLockService, AppLockStatus } from './app-lock.service';

const status = (overrides: Partial<AppLockStatus> = {}): AppLockStatus => ({
  enabled: true,
  locked: false,
  timeoutSeconds: 60,
  hideInSwitcher: true,
  hasPin: true,
  passkeys: [],
  ...overrides,
});

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('AppLockService', () => {
  let service: AppLockService;
  let http: HttpTestingController;
  const beacon = vi.fn().mockReturnValue(true);

  let phone = true;
  // Tests share one window (isolate: false), so put matchMedia back afterwards
  // or later specs get this stub, which has no addEventListener.
  const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');

  beforeEach(() => {
    phone = true;
    // Installed to a phone's home screen, unless a test says otherwise.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: phone, media: query }),
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon });
    startApp();
  });

  /** A fresh start of the app, as when it's opened. */
  function startApp(): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([appLockInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(AppLockService);
    http = TestBed.inject(HttpTestingController);
    service.start();
  }

  afterEach(() => {
    vi.useRealTimers();
    beacon.mockClear();
    localStorage.removeItem('stashboard.appLock.leftAt');
    document.documentElement.classList.remove('app-shielded');
    setVisibility('visible');
    http.match(() => true).forEach((req) => req.flush(status()));
    TestBed.resetTestingModule();
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    } else {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  async function load(value: AppLockStatus): Promise<void> {
    const pending = service.refresh();
    http.expectOne('/api/app-lock/status').flush(value);
    await pending;
  }

  it('covers the screen the moment the app goes to the background', async () => {
    await load(status({ enabled: false, hideInSwitcher: true }));
    setVisibility('hidden');
    expect(document.documentElement.classList.contains('app-shielded')).toBe(true);
  });

  it('stops playing previews while covered, and starts them again after', async () => {
    await load(status({ enabled: false, hideInSwitcher: true }));
    const preview = document.createElement('video');
    preview.muted = true;
    const player = document.createElement('video');
    document.body.append(preview, player);
    let previewPaused = false;
    let playerPaused = false;
    Object.defineProperty(preview, 'paused', { get: () => previewPaused });
    Object.defineProperty(player, 'paused', { get: () => playerPaused });
    preview.pause = vi.fn(() => {
      previewPaused = true;
    });
    preview.play = vi.fn(() => {
      previewPaused = false;
      return Promise.resolve();
    });
    player.pause = vi.fn(() => {
      playerPaused = true;
    });

    window.dispatchEvent(new Event('blur'));
    expect(document.documentElement.classList.contains('app-shielded')).toBe(true);
    expect(preview.pause).toHaveBeenCalled();
    // The main player (sound on) is left to the phone.
    expect(player.pause).not.toHaveBeenCalled();

    setVisibility('hidden');
    setVisibility('visible');
    await Promise.resolve();
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
    expect(preview.play).toHaveBeenCalled();
    preview.remove();
    player.remove();
  });

  it('covers the screen when iOS takes over a touch for the home swipe', async () => {
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    service.ngOnDestroy();
    service.start();
    await load(status({ enabled: false, hideInSwitcher: true }));
    document.dispatchEvent(new Event('touchcancel'));
    expect(document.documentElement.classList.contains('app-shielded')).toBe(true);

    // Swipe abandoned: the next touch on the app takes the cover down.
    document.dispatchEvent(new Event('touchstart'));
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
    userAgent.mockRestore();
  });

  it('covers the screen when a coasting scroll stops dead, as the home swipe does', async () => {
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    vi.useFakeTimers();
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      service.ngOnDestroy();
      service.start();
      await load(status({ enabled: false, hideInSwitcher: true }));
      const shielded = () => document.documentElement.classList.contains('app-shielded');
      const list = document.createElement('div');
      let top = 0;
      Object.defineProperty(list, 'scrollTop', { get: () => top });
      Object.defineProperty(list, 'clientHeight', { value: 800 });
      Object.defineProperty(list, 'scrollHeight', { value: 10000 });
      document.body.append(list);
      const scrollBy = (pixels: number, ms = 16) => {
        now += ms;
        top += pixels;
        list.dispatchEvent(new Event('scroll'));
      };
      const touch = (type: string, clientY = window.innerHeight / 2) => {
        const event = new Event(type);
        Object.defineProperty(event, 'changedTouches', { value: [{ identifier: 1, clientY }] });
        document.dispatchEvent(event);
      };

      // A flick: the finger lifts and the list coasts on, fast.
      touch('touchstart');
      scrollBy(40);
      touch('touchend');
      scrollBy(30);
      scrollBy(30);
      expect(shielded()).toBe(false);
      // Then nothing: something stopped it dead.
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(true);
      // A touch, so still in the app: the cover comes down.
      touch('touchstart');
      expect(shielded()).toBe(false);
      touch('touchend');

      // Stopped dead again; this time it carries on scrolling: still here.
      scrollBy(30);
      scrollBy(30);
      scrollBy(30);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(true);
      scrollBy(30);
      expect(shielded()).toBe(false);
      vi.advanceTimersByTime(100);

      // Slowing down on its own to a stop isn't a touch.
      top = 3000;
      scrollBy(4);
      scrollBy(2);
      scrollBy(1);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(false);

      // Nor is coasting into the bottom of the list.
      top = 10000 - 800 - 30;
      scrollBy(30);
      scrollBy(30);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(false);

      // Dragging with the finger down and holding still isn't either.
      top = 3000;
      touch('touchstart');
      scrollBy(30);
      scrollBy(30);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(false);
      touch('touchend');

      // Back puts the page where it was in one jump: not a coast.
      vi.advanceTimersByTime(100);
      top = 0;
      scrollBy(0, 200);
      scrollBy(2500);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(false);
      // Even from further down the page it left.
      top = 0;
      scrollBy(0, 200);
      top = 2500;
      scrollBy(0);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(false);

      // Covered because the app lost focus: a scroll then doesn't uncover it.
      top = 3000;
      scrollBy(30, 200);
      scrollBy(30);
      scrollBy(30);
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(true);
      scrollBy(30);
      expect(shielded()).toBe(true);
      // Nor when focus went after the coasting stop had covered it.
      touch('touchstart');
      touch('touchend');
      expect(shielded()).toBe(false);
      scrollBy(30, 200);
      scrollBy(30);
      scrollBy(30);
      vi.advanceTimersByTime(100);
      expect(shielded()).toBe(true);
      window.dispatchEvent(new Event('blur'));
      scrollBy(30);
      expect(shielded()).toBe(true);
      list.remove();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
      userAgent.mockRestore();
    }
  });

  it('covers the screen as soon as a touch starts on the strip where the home swipe begins', async () => {
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    // An iPhone with the home bar: room for it at the bottom of the screen.
    vi.spyOn(
      service as unknown as { bottomSafeArea: () => number },
      'bottomSafeArea',
    ).mockReturnValue(34);
    service.ngOnDestroy();
    service.start();
    await load(status({ enabled: false, hideInSwitcher: true }));
    const shielded = () => document.documentElement.classList.contains('app-shielded');
    const touch = (type: string, identifier: number, clientY: number) => {
      const event = new Event(type);
      Object.defineProperty(event, 'changedTouches', { value: [{ identifier, clientY }] });
      document.dispatchEvent(event);
    };

    touch('touchstart', 1, window.innerHeight - 5);
    expect(shielded()).toBe(true);
    // Only a tap there after all: the cover comes down again.
    touch('touchend', 1, window.innerHeight - 5);
    expect(shielded()).toBe(false);

    // A touch higher up never raises it.
    touch('touchstart', 2, window.innerHeight / 2);
    expect(shielded()).toBe(false);

    // Another finger touching and lifting while the strip's finger is still
    // down doesn't take the cover down; only that finger lifting does.
    touch('touchstart', 3, window.innerHeight - 5);
    touch('touchstart', 4, window.innerHeight / 2);
    touch('touchend', 4, window.innerHeight / 2);
    expect(shielded()).toBe(true);
    touch('touchend', 3, window.innerHeight - 5);
    expect(shielded()).toBe(false);

    // Two fingers both on the strip: the second lifting leaves the cover up
    // while the first is still down.
    touch('touchstart', 7, window.innerHeight - 5);
    touch('touchstart', 8, window.innerHeight - 3);
    touch('touchend', 8, window.innerHeight - 3);
    expect(shielded()).toBe(true);
    touch('touchend', 7, window.innerHeight - 5);
    expect(shielded()).toBe(false);

    // iOS takes the strip's finger over (it never lifts): the next ordinary
    // touch, the app having stayed, still takes the cover down.
    touch('touchstart', 5, window.innerHeight - 5);
    document.dispatchEvent(new Event('touchcancel'));
    expect(shielded()).toBe(true);
    touch('touchstart', 6, window.innerHeight / 2);
    expect(shielded()).toBe(false);

    // Only one of two strip fingers is cancelled: the other is still down,
    // so an ordinary touch doesn't take the cover down until it lifts.
    touch('touchstart', 9, window.innerHeight - 5);
    touch('touchstart', 10, window.innerHeight - 3);
    touch('touchcancel', 10, window.innerHeight - 3);
    expect(shielded()).toBe(true);
    touch('touchstart', 11, window.innerHeight / 2);
    expect(shielded()).toBe(true);
    touch('touchend', 11, window.innerHeight / 2);
    touch('touchend', 9, window.innerHeight - 5);
    expect(shielded()).toBe(false);
    userAgent.mockRestore();
  });

  it('keeps the cover up on iOS when focus comes back before the app has left', async () => {
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)');
    service.ngOnDestroy();
    service.start();
    await load(status({ enabled: false, hideInSwitcher: true }));
    const shielded = () => document.documentElement.classList.contains('app-shielded');

    // The switcher opening: blur, then focus back mid-swipe, still visible.
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(shielded()).toBe(true);

    // Really away and back: the cover comes down.
    setVisibility('hidden');
    setVisibility('visible');
    await Promise.resolve();
    expect(shielded()).toBe(false);

    // Or a touch on the cover, when the swipe was abandoned.
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('touchstart'));
    expect(shielded()).toBe(false);
    userAgent.mockRestore();
  });

  it('ignores cancelled touches elsewhere, where scrolling cancels them', async () => {
    await load(status({ enabled: false, hideInSwitcher: true }));
    document.dispatchEvent(new Event('touchcancel'));
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
  });

  it('does nothing in a browser, and only the phone app tells the server', async () => {
    const httpClient = TestBed.inject(HttpClient);
    httpClient.get('/api/anything').subscribe();
    expect(http.expectOne('/api/anything').request.headers.get('X-Stashboard-App')).toBe('phone');

    phone = false;
    service.ngOnDestroy();
    service.start();
    await load(status({ enabled: true, hideInSwitcher: true }));
    setVisibility('hidden');
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);

    httpClient.get('/api/other').subscribe();
    expect(http.expectOne('/api/other').request.headers.has('X-Stashboard-App')).toBe(false);
  });

  it('does not cover the screen when hiding is turned off and the lock is off', async () => {
    await load(status({ enabled: false, hideInSwitcher: false }));
    setVisibility('hidden');
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
  });

  it('locks immediately on leaving when set to "Immediately"', async () => {
    await load(status({ timeoutSeconds: 0 }));
    setVisibility('hidden');

    expect(beacon).toHaveBeenCalledWith('/api/app-lock/lock');
    expect(service.locked()).toBe(true);
  });

  it('writes what it did to Stashboard’s log, as the phone has no console', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const traced = () =>
        fetchMock.mock.calls.map(
          ([, init]) =>
            (JSON.parse(String((init as RequestInit).body)) as { message: string }).message,
        );
      // The log skips a line it sent in the last minute (an earlier test's).
      vi.setSystemTime(Date.now() + 120_000);
      await load(status({ timeoutSeconds: 0 }));
      setVisibility('hidden');
      // pagehide right after: still one line for leaving.
      window.dispatchEvent(new Event('pagehide'));
      vi.setSystemTime(Date.now() + 12_000);
      setVisibility('visible');
      await Promise.resolve();
      expect(traced()).toEqual([
        'App Lock on the phone: left the app: locked now (lock sent to the server: yes); cover not up until now, so the app switcher may show the page.',
        'App Lock on the phone: back after 12s: locked.',
      ]);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/client-log');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('logs what had covered the screen before the app left', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      vi.setSystemTime(Date.now() + 120_000);
      await load(status({ enabled: false, hideInSwitcher: true }));
      window.dispatchEvent(new Event('blur'));
      setVisibility('hidden');
      const messages = fetchMock.mock.calls.map(
        ([, init]) =>
          (JSON.parse(String((init as RequestInit).body)) as { message: string }).message,
      );
      expect(messages).toEqual([
        expect.stringMatching(
          /^App Lock on the phone: left the app: App Lock is off; cover already up \(the app lost focus, \d+ ms before\)\.$/,
        ),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('locks on return after being away longer than the timeout', async () => {
    await load(status({ timeoutSeconds: 60 }));
    setVisibility('hidden');
    expect(service.locked()).toBe(false);

    vi.setSystemTime(Date.now() + 90_000);
    setVisibility('visible');
    await Promise.resolve();

    expect(service.locked()).toBe(true);
    http.expectOne('/api/app-lock/lock').flush(null);
    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
  });

  it('stays unlocked after a quick trip away', async () => {
    await load(status({ timeoutSeconds: 300 }));
    setVisibility('hidden');
    vi.setSystemTime(Date.now() + 20_000);
    setVisibility('visible');
    await Promise.resolve();
    http.expectOne('/api/app-lock/status').flush(status({ timeoutSeconds: 300 }));
    await Promise.resolve();

    expect(service.locked()).toBe(false);
  });

  it('tells the server it’s in use while open on screen, so watching never locks it', async () => {
    await load(status({ timeoutSeconds: 60 }));
    const report = () => (service as unknown as { reportActive(): void }).reportActive();

    report();
    http.expectOne('/api/app-lock/active').flush(null);

    setVisibility('hidden');
    report();
    http.expectNone('/api/app-lock/active');

    setVisibility('visible');
    await Promise.resolve();
    http.match('/api/app-lock/status').forEach((req) => req.flush(status({ timeoutSeconds: 60 })));
    service.markLocked();
    report();
    http.expectNone('/api/app-lock/active');
  });

  it('shows the lock screen when the server answers 423 Locked', () => {
    TestBed.inject(HttpClient)
      .get('/api/scenes')
      .subscribe({ error: () => undefined });
    http
      .expectOne('/api/scenes')
      .flush(
        { code: 'APP_LOCKED', message: 'Stashboard is locked.' },
        { status: 423, statusText: 'Locked' },
      );

    expect(service.locked()).toBe(true);
  });

  it('unlocks with the PIN', async () => {
    await load(status({ locked: true }));
    expect(service.locked()).toBe(true);

    const pending = service.unlockWithPin('2468');
    const request = http.expectOne('/api/app-lock/unlock/pin');
    expect(request.request.body).toEqual({ pin: '2468' });
    request.flush(null);
    await pending;

    expect(service.locked()).toBe(false);
  });

  it('never covers the lock screen when iOS cancels a touch on its keypad', async () => {
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    service.ngOnDestroy();
    service.start();
    await load(status({ locked: true, hideInSwitcher: true }));

    document.dispatchEvent(new Event('touchcancel'));
    window.dispatchEvent(new Event('blur'));

    expect(document.documentElement.classList.contains('app-shielded')).toBe(false);
    userAgent.mockRestore();
  });

  it('gives up on an unlock the server never answers, instead of hanging', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    await load(status({ locked: true }));

    const pending = service.unlockWithPin('2468').catch((error: unknown) => error);
    http.expectOne('/api/app-lock/unlock/pin');
    await vi.advanceTimersByTimeAsync(6_000);
    http.expectOne('/api/app-lock/unlock/pin');
    await vi.advanceTimersByTimeAsync(15_000);

    expect(service.describeError(await pending)).toMatch(/didn’t answer/);
    expect(service.locked()).toBe(true);
  });

  it('tries the unlock once more when the first try gets no answer', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    await load(status({ locked: true }));

    const pending = service.unlockWithPin('2468');
    http.expectOne('/api/app-lock/unlock/pin');
    await vi.advanceTimersByTimeAsync(6_000);
    http.expectOne('/api/app-lock/unlock/pin').flush(null);
    await pending;

    expect(service.locked()).toBe(false);
  });

  it('doesn’t try a wrong PIN again', async () => {
    await load(status({ locked: true }));

    const pending = service.unlockWithPin('1111').catch((error: unknown) => error);
    http
      .expectOne('/api/app-lock/unlock/pin')
      .flush({ message: 'Wrong PIN.' }, { status: 403, statusText: 'Forbidden' });

    expect(service.describeError(await pending)).toBe('Wrong PIN.');
    http.expectNone('/api/app-lock/unlock/pin');
    expect(service.locked()).toBe(true);
  });

  it('doesn’t lock when the app reloads itself, even set to "Immediately"', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign },
    });
    await load(status({ timeoutSeconds: 0 }));

    service.reloadTo('/scenes');
    window.dispatchEvent(new Event('pagehide'));
    setVisibility('hidden');

    expect(assign).toHaveBeenCalledWith('/scenes');
    expect(service.locked()).toBe(false);
    expect(beacon).not.toHaveBeenCalled();
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('doesn’t lock on pull to refresh or any other reload of the same page', async () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, reload },
    });
    await load(status({ timeoutSeconds: 0 }));

    service.reload();
    window.dispatchEvent(new Event('pagehide'));
    setVisibility('hidden');

    expect(reload).toHaveBeenCalled();
    expect(service.locked()).toBe(false);
    expect(beacon).not.toHaveBeenCalled();
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  /** The app swiped off in the switcher while away, then opened again later. */
  function reopen(afterMs: number): void {
    // Closed: nothing of the old page is left but what it kept on the device.
    http.match(() => true).forEach((req) => req.flush(null));
    service.ngOnDestroy();
    TestBed.resetTestingModule();
    vi.setSystemTime(Date.now() + afterMs);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    startApp();
  }

  it('locks when opened again after being closed, set to "Immediately"', async () => {
    await load(status({ timeoutSeconds: 0 }));
    setVisibility('hidden');
    // Closed before the lock it sent got out: the server never locked.
    reopen(3_000);
    await load(status({ timeoutSeconds: 0 }));

    expect(service.locked()).toBe(true);
    // Kept until the server has the lock.
    expect(localStorage.getItem('stashboard.appLock.leftAt')).not.toBeNull();
    http.expectOne('/api/app-lock/lock').flush(null);
    await Promise.resolve();
    expect(localStorage.getItem('stashboard.appLock.leftAt')).toBeNull();
  });

  it('locks when opened again after being closed for longer than the timeout', async () => {
    await load(status({ timeoutSeconds: 60 }));
    setVisibility('hidden');
    reopen(90_000);
    await load(status({ timeoutSeconds: 60 }));

    expect(service.locked()).toBe(true);
    http.expectOne('/api/app-lock/lock').flush(null);
  });

  it('stays unlocked when opened again soon after being closed, within the timeout', async () => {
    await load(status({ timeoutSeconds: 300 }));
    setVisibility('hidden');
    reopen(20_000);
    await load(status({ timeoutSeconds: 300 }));

    expect(service.locked()).toBe(false);
    http.expectNone('/api/app-lock/lock');
  });

  it('doesn’t lock a fresh start after coming back and reloading', async () => {
    await load(status({ timeoutSeconds: 0 }));
    setVisibility('hidden');
    setVisibility('visible');
    http.match('/api/app-lock/lock').forEach((req) => req.flush(null));
    const pending = service.unlockWithPin('1234');
    http.expectOne('/api/app-lock/unlock/pin').flush(null);
    await pending;
    // A reload later is a fresh start with nothing left behind.
    reopen(60_000);
    await load(status({ timeoutSeconds: 0 }));

    expect(service.locked()).toBe(false);
    http.expectNone('/api/app-lock/lock');
  });

  it('locks again at the next start when the lock it sends on reopening fails too', async () => {
    await load(status({ timeoutSeconds: 0 }));
    setVisibility('hidden');
    reopen(3_000);
    await load(status({ timeoutSeconds: 0 }));
    http
      .expectOne('/api/app-lock/lock')
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await Promise.resolve();
    expect(localStorage.getItem('stashboard.appLock.leftAt')).not.toBeNull();

    // Closed again from the lock screen; the server still never got the lock.
    reopen(3_000);
    await load(status({ timeoutSeconds: 0 }));

    expect(service.locked()).toBe(true);
    http.expectOne('/api/app-lock/lock').flush(null);
    await Promise.resolve();
    expect(localStorage.getItem('stashboard.appLock.leftAt')).toBeNull();
  });

  it('counts the exact time away, not rounded up to the timeout', async () => {
    await load(status({ timeoutSeconds: 60 }));
    setVisibility('hidden');
    reopen(59_500);
    await load(status({ timeoutSeconds: 60 }));

    expect(service.locked()).toBe(false);
    http.expectNone('/api/app-lock/lock');
  });

  it('doesn’t let a status read that was already on its way undo the lock', async () => {
    await load(status({ timeoutSeconds: 0 }));
    setVisibility('hidden');
    reopen(3_000);
    // Two pages ask at once as the app starts.
    const first = service.refresh();
    const second = service.refresh();
    const [one, two] = http.match('/api/app-lock/status');
    one.flush(status({ timeoutSeconds: 0 }));
    await first;
    expect(service.locked()).toBe(true);
    two.flush(status({ timeoutSeconds: 0 }));
    await second;

    expect(service.locked()).toBe(true);
    http.expectOne('/api/app-lock/lock').flush(null);
  });
});
