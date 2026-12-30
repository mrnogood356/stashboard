import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { PlaybackService } from '../../core/api/playback.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { sceneTimeForClip, startWithoutClip } from './feed-full-video';
import { FeedPageComponent } from './feed-page.component';

/** Details, ratings and Watch later, stubbed for the feed. */
function sideServices(details: (id: string) => object = sceneDetails) {
  const saved = new Set<string>();
  const watchLater = {
    ensureLoaded: vi.fn(),
    has: (id: string) => saved.has(id),
    toggle: vi.fn((id: string) => {
      if (saved.has(id)) {
        saved.delete(id);
      } else {
        saved.add(id);
      }
      return of([...saved]);
    }),
  };
  return {
    watchLater,
    getSceneDetails: vi.fn((id: string) => of(details(id)) as any),
    providers: [{ provide: WatchLaterService, useValue: watchLater }],
  };
}

function sceneDetails(id: string) {
  return {
    id,
    rating100: null,
    performers: [{ id: `p${id}`, name: `Performer ${id}` }],
    tags: [
      { id: `t${id}`, name: `Tag ${id}` },
      { id: 'x1', name: 'Extra 1' },
      { id: 'x2', name: 'Extra 2' },
      { id: 'x3', name: 'Extra 3' },
    ],
  };
}

describe('FeedPageComponent', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    localStorage.removeItem('stashboard.feedSound');
    localStorage.removeItem('stashboard.feedSeen');
    localStorage.removeItem('stashboard.feedHidden');
  });

  afterEach(async () => {
    // Let the feed's queued play/pause calls run while the mocks still stand.
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('shows shuffled library scenes with preview clips and a Play button', async () => {
    const items = ['1', '2', '3'].map((id) => ({
      id,
      title: `Scene ${id}`,
      imageUrl: `/img/${id}`,
      cardImageUrl: null,
      studioId: null,
      studio: 'Studio',
      studioImageUrl: null,
      releaseDate: '2025-01-01',
      duration: 600,
      playCount: 0,
      progress: null,
      type: 'SCENE',
      source: 'STASH',
    }));
    const library = {
      feed: vi.fn().mockReturnValue(of({ total: 3, page: 1, hasMore: false, items })),
    };
    await TestBed.configureTestingModule({
      imports: [FeedPageComponent],
      providers: [
        provideRouter([]),
        { provide: LocalLibraryService, useValue: library },
        ...sideServices().providers,
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(FeedPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(library.feed).toHaveBeenCalledWith(1, expect.any(Number), {});
    expect(root.querySelectorAll('.slide').length).toBe(3);
    // Only the first two (on screen and next) get a video; the rest stay pictures.
    expect(root.querySelectorAll('video').length).toBe(2);
    expect(root.querySelector('video')?.getAttribute('src')).toBe('/api/playback/scenes/1/preview');
    expect(root.querySelector('.slide .round.primary')?.getAttribute('href')).toContain('/watch/1');

    root.querySelector<HTMLButtonElement>('[aria-label="Sound on"]')!.click();
    expect(localStorage.getItem('stashboard.feedSound')).toBe('1');
  });

  it('checks App Lock, and stops the clips and keys while locked', async () => {
    const item = {
      id: '1',
      title: 'Scene 1',
      imageUrl: '/img/1',
      cardImageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      releaseDate: null,
      duration: 600,
      playCount: 0,
      progress: null,
      type: 'SCENE',
      source: 'STASH',
    };
    const appLock = { locked: signal(false), refresh: vi.fn().mockResolvedValue(null) };
    await TestBed.configureTestingModule({
      imports: [FeedPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: LocalLibraryService,
          useValue: {
            feed: vi
              .fn()
              .mockReturnValue(
                of({ total: 2, page: 1, hasMore: false, items: [item, { ...item, id: '2' }] }),
              ),
          },
        },
        { provide: AppLockService, useValue: appLock },
        ...sideServices().providers,
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(FeedPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    pause.mockClear();

    expect(appLock.refresh).toHaveBeenCalled();
    appLock.locked.set(true);
    fixture.detectChanges();
    expect(pause).toHaveBeenCalled();

    const component = fixture.componentInstance as any;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(component.active()).toBe(0);
  });

  function card(id: string) {
    return {
      id,
      title: `Scene ${id}`,
      imageUrl: `/img/${id}`,
      cardImageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      releaseDate: null,
      duration: 1200,
      playCount: 0,
      progress: null,
      type: 'SCENE',
      source: 'STASH',
    };
  }

  function info(id: string, markers: Array<{ seconds: number }> = []) {
    return {
      sceneId: id,
      expiresAt: Math.floor(Date.now() / 1000) + 6 * 3600,
      duration: 1200,
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      sources: [{ kind: 'direct', url: `/stream/${id}.mp4`, resolution: 'ORIGINAL' }],
      markers,
    };
  }

  async function renderFeed(
    markers: Array<{ seconds: number }> = [],
    locked = signal(false),
    options: {
      feed?: ReturnType<typeof vi.fn>;
      details?: (id: string) => object;
      updateScene?: ReturnType<typeof vi.fn>;
    } = {},
  ) {
    const side = sideServices(options.details);
    const playback = {
      getInfo: vi.fn((id: string) => of(info(id, markers)) as any),
      getSceneDetails: side.getSceneDetails,
    };
    const library = {
      feed:
        options.feed ??
        vi
          .fn()
          .mockReturnValue(
            of({ total: 3, page: 1, hasMore: false, items: ['1', '2', '3'].map(card) }),
          ),
      updateScene: options.updateScene ?? vi.fn(() => of({})),
    };
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    await TestBed.configureTestingModule({
      imports: [FeedPageComponent],
      providers: [
        provideRouter([]),
        { provide: LocalLibraryService, useValue: library },
        { provide: PlaybackService, useValue: playback },
        {
          provide: AppLockService,
          useValue: { locked, refresh: vi.fn().mockResolvedValue(null) },
        },
        ...side.providers,
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(FeedPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const settle = async () => {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    };
    return {
      fixture,
      playback,
      library,
      watchLater: side.watchLater,
      settle,
      root: fixture.nativeElement as HTMLElement,
      component: fixture.componentInstance as any,
    };
  }

  it('keeps watching the scene in the feed from about where its clip was', async () => {
    const { root, playback, settle } = await renderFeed();
    const clip = root.querySelector('video') as HTMLVideoElement;
    // Halfway through a 20-second clip of a 20-minute scene.
    Object.defineProperty(clip, 'duration', { value: 20, configurable: true });
    clip.currentTime = 10;
    (root.querySelector('[data-testid="feed-keep-watching-1"]') as HTMLButtonElement).click();
    await settle();

    expect(playback.getInfo).toHaveBeenCalledWith('1');
    const full = root.querySelector('[data-testid="feed-full-video"]') as HTMLVideoElement;
    expect(full.getAttribute('src')).toBe('/stream/1.mp4');
    full.dispatchEvent(new Event('loadedmetadata'));
    expect(full.currentTime).toBe(600);
    expect(root.querySelector('[data-testid="feed-full-bar"]')).not.toBeNull();
    // Play now opens the player where the feed got to.
    full.dispatchEvent(new Event('timeupdate'));
    await settle();
    expect(root.querySelector('.slide .round.primary')?.getAttribute('href')).toContain('t=600');
  });

  it('goes back to the clip once swiped past', async () => {
    const { root, component, settle } = await renderFeed();
    component.keepWatching(0);
    await settle();
    expect(root.querySelector('[data-testid="feed-full-video"]')).not.toBeNull();
    component.activate(1);
    await settle();
    expect(root.querySelector('[data-testid="feed-full-video"]')).toBeNull();
    expect(root.querySelector('video')?.getAttribute('src')).toBe('/api/playback/scenes/1/preview');
  });

  it('plays a scene with no preview clip from its first chapter', async () => {
    const { root, playback, component, settle } = await renderFeed([
      { seconds: 0 },
      { seconds: 245 },
    ]);
    component.onPreviewError('1');
    await settle();

    expect(playback.getInfo).toHaveBeenCalledWith('1');
    const full = root.querySelector('[data-testid="feed-full-video"]') as HTMLVideoElement;
    expect(full).not.toBeNull();
    full.dispatchEvent(new Event('loadedmetadata'));
    expect(full.currentTime).toBe(245);
  });

  it('places a clip’s moment in its scene, and starts a scene with no clip sensibly', () => {
    expect(sceneTimeForClip(5, 20, 1200)).toBe(300);
    expect(sceneTimeForClip(20, 20, 1200)).toBe(1170);
    expect(sceneTimeForClip(5, Number.NaN, 1200)).toBe(0);
    expect(startWithoutClip({ duration: 900, markers: [] })).toBe(300);
    expect(
      startWithoutClip({ duration: 900, markers: [{ seconds: 400 }, { seconds: 120 }] } as never),
    ).toBe(120);
    expect(startWithoutClip({ duration: null, markers: [] })).toBe(0);
  });

  it('gives the bar plain numbers, with the time in words', async () => {
    const { root, component, settle } = await renderFeed();
    component.keepWatching(0);
    await settle();
    const bar = root.querySelector('[data-testid="feed-full-bar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuemax')).toBe('1200');
    expect(bar.getAttribute('aria-valuetext')).toContain('of 20:00');
  });

  it('ignores a hold that ends after the feed moved to another slide', async () => {
    vi.useFakeTimers();
    try {
      const { root, component, playback } = await renderFeed();
      const clip = root.querySelector('video') as HTMLVideoElement;
      clip.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button: 0 }));
      component.activate(1);
      vi.advanceTimersByTime(600);
      expect(playback.getInfo).not.toHaveBeenCalled();
      // Nor does a late call for a slide that isn't on screen.
      component.keepWatching(0);
      expect(playback.getInfo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a scene’s links again once they have expired', async () => {
    const { component, playback, settle } = await renderFeed();
    component.keepWatching(0);
    await settle();
    component.infos.get('1').expiresAt = Math.floor(Date.now() / 1000) - 10;
    component.activate(1);
    await settle();
    component.activate(0);
    component.keepWatching(0);
    await settle();
    expect(playback.getInfo).toHaveBeenCalledTimes(2);
  });

  it('lets Keep watching be tried again when the scene couldn’t be read just then', async () => {
    const { root, playback, component, settle } = await renderFeed();
    playback.getInfo.mockReturnValueOnce(throwError(() => new Error('offline')));
    component.keepWatching(0);
    await settle();
    expect(root.querySelector('[data-testid="feed-full-video"]')).toBeNull();
    expect(root.querySelector('[data-testid="feed-keep-watching-1"]')).not.toBeNull();
  });

  it('ignores an older, slower answer for a scene opened again', async () => {
    const { root, playback, component, settle } = await renderFeed();
    const first = new Subject<any>();
    playback.getInfo.mockReturnValueOnce(first);
    component.keepWatching(0);
    component.activate(1);
    component.activate(0);
    component.keepWatching(0);
    await settle();
    first.error(new Error('late'));
    await settle();
    expect(root.querySelector('[data-testid="feed-full-video"]')).not.toBeNull();
    expect(component.unplayable().has('1')).toBe(false);
  });

  it('shows a play button, not a spinner, when the browser won’t start it', async () => {
    const { component, root, settle } = await renderFeed();
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new Error('NotAllowed'));
    localStorage.setItem('stashboard.feedSound', '1');
    component.sound.set(true);
    component.keepWatching(0);
    await settle();
    await settle();
    expect(component.fullLoading()).toBe(false);
    expect(component.fullPaused()).toBe(true);
    expect(component.sound()).toBe(false);
    expect(root.querySelector('.full-resume')).not.toBeNull();
  });

  it('starts nothing while App Lock is up, and a scene with no clip once unlocked', async () => {
    const locked = signal(false);
    const { component, playback, settle } = await renderFeed([], locked);
    locked.set(true);
    component.onPreviewError('1');
    await settle();
    expect(component.full()).toBeNull();
    locked.set(false);
    await settle();
    expect(component.full()).toEqual({ id: '1', reason: 'no-clip' });
    // Its links were read before the lock and are still good.
    expect(playback.getInfo).toHaveBeenCalledTimes(1);
  });

  it('leaves Space to a focused button while the scene plays', async () => {
    const { root, component, settle } = await renderFeed();
    component.keepWatching(0);
    await settle();
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    pause.mockClear();
    const button = root.querySelector('[aria-label="Sound on"]') as HTMLButtonElement;
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('starts the clip again when the scene itself can’t play', async () => {
    const { component, playback, settle } = await renderFeed();
    playback.getInfo.mockReturnValueOnce(of({ ...info('1'), sources: [] }));
    component.keepWatching(0);
    await settle();
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear();
    await settle();
    expect(component.full()).toBeNull();
    expect(component.unplayable().has('1')).toBe(true);
    expect(play).toHaveBeenCalled();
  });

  it('never tries again with sound while App Lock is up', async () => {
    const locked = signal(false);
    const { component, settle } = await renderFeed([], locked);
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    let refuse: (error: Error) => void = () => undefined;
    play.mockImplementation(() => new Promise<void>((_resolve, reject) => (refuse = reject)));
    component.sound.set(true);
    component.keepWatching(0);
    await settle();
    play.mockClear();
    // App Lock pauses the video while its play() is pending: it's refused.
    locked.set(true);
    refuse(new Error('AbortError'));
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(component.fullPaused()).toBe(true);
  });

  it('loads nothing when App Lock comes up before the scene is attached', async () => {
    const locked = signal(false);
    const { component, root, settle } = await renderFeed([], locked);
    const original = component.fullVideo.locked;
    // Locked by the time the source would be attached.
    component.fullVideo.locked = () => true;
    component.keepWatching(0);
    await settle();
    component.fullVideo.locked = original;
    expect(component.full()).toBeNull();
    expect(root.querySelector('[data-testid="feed-full-video"]')).toBeNull();
  });
  it('narrows the feed from the title menu, and starts it over', async () => {
    const { root, library, component, settle } = await renderFeed();
    component.activate(2);
    (root.querySelector('[data-testid="feed-filter"]') as HTMLButtonElement).click();
    await settle();
    (root.querySelector('[data-testid="feed-filter-unwatched"]') as HTMLButtonElement).click();
    await settle();

    expect(library.feed).toHaveBeenLastCalledWith(1, expect.any(Number), { unwatched: true });
    expect(component.active()).toBe(0);
    expect(root.querySelector('[data-testid="feed-filter"]')?.textContent).toContain('Unwatched');
    expect(root.querySelector('[data-testid="feed-menu"]')).toBeNull();

    (root.querySelector('[data-testid="feed-filter"]') as HTMLButtonElement).click();
    await settle();
    (root.querySelector('[data-testid="feed-filter-rated"]') as HTMLButtonElement).click();
    await settle();
    expect(library.feed).toHaveBeenLastCalledWith(1, expect.any(Number), { minStars: 4 });
    expect(root.querySelector('[data-testid="feed-filter"]')?.textContent).toContain('4★ and up');
  });

  it('shows who is in the scene on screen, and narrows to them when tapped', async () => {
    const { root, library, component, settle } = await renderFeed();
    component.activate(0);
    await settle();

    const performer = root.querySelector('[data-testid="feed-performer-p1"]') as HTMLButtonElement;
    expect(performer.textContent).toContain('Performer 1');
    // Up to three tags.
    expect(root.querySelector('[data-testid="feed-tag-t1"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="feed-tag-x3"]')).toBeNull();
    performer.click();
    await settle();

    expect(library.feed).toHaveBeenLastCalledWith(1, expect.any(Number), { performerId: 'p1' });
    expect(root.querySelector('[data-testid="feed-filter"]')?.textContent).toContain('Performer 1');
  });

  it('rates the scene on screen, and puts it back if Stash says no', async () => {
    const updateScene = vi
      .fn()
      .mockReturnValueOnce(of({}))
      .mockReturnValueOnce(throwError(() => new Error('down')));
    const { root, library, component, settle } = await renderFeed([], signal(false), {
      updateScene,
    });
    component.activate(0);
    await settle();
    (root.querySelector('[data-testid="feed-rate-1"]') as HTMLButtonElement).click();
    await settle();
    (root.querySelector('[data-testid="feed-star-4"]') as HTMLButtonElement).click();
    await settle();

    expect(library.updateScene).toHaveBeenCalledWith('1', { rating100: 80 });
    expect(component.stars()).toBe(4);

    (root.querySelector('[data-testid="feed-rate-1"]') as HTMLButtonElement).click();
    await settle();
    (root.querySelector('[data-testid="feed-star-2"]') as HTMLButtonElement).click();
    await settle();
    expect(library.updateScene).toHaveBeenLastCalledWith('1', { rating100: 40 });
    expect(component.stars()).toBe(4);
  });

  it('clears a rating when its star count is tapped again', async () => {
    const { library, component, settle } = await renderFeed([], signal(false), {
      details: (id) => ({ ...sceneDetails(id), rating100: 60 }),
    });
    component.activate(0);
    await settle();
    component.rate(component.items()[0], 3);
    expect(library.updateScene).toHaveBeenCalledWith('1', { rating100: null });
    expect(component.stars()).toBe(0);
  });

  it('saves a scene for later from the feed', async () => {
    const { root, watchLater, settle } = await renderFeed();
    const button = root.querySelector('[data-testid="feed-watch-later-1"]') as HTMLButtonElement;
    button.click();
    await settle();

    expect(watchLater.toggle).toHaveBeenCalledWith('1');
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('takes a scene out of the feed when not interested, with Undo, and on the next load', async () => {
    const { root, component, settle } = await renderFeed();
    const ids = () => component.items().map((item: { id: string }) => item.id);
    (root.querySelector('[data-testid="feed-hide-1"]') as HTMLButtonElement).click();
    await settle();

    // Gone at once: the next scene is on screen in its place.
    expect(ids()).toEqual(['2', '3']);
    expect(component.active()).toBe(0);
    expect(component.details()?.id).toBe('2');
    expect(JSON.parse(localStorage.getItem('stashboard.feedHidden')!)).toEqual(['1']);
    (root.querySelector('[data-testid="feed-undo-hide"]') as HTMLButtonElement).click();
    await settle();
    expect(ids()).toEqual(['1', '2', '3']);
    expect(component.details()?.id).toBe('1');
    expect(JSON.parse(localStorage.getItem('stashboard.feedHidden')!)).toEqual([]);
    expect(root.querySelector('[data-testid="feed-undo-hide"]')).toBeNull();

    // The last one: the one before it comes on screen.
    component.activate(2);
    component.notInterested(component.items()[2]);
    await settle();
    expect(ids()).toEqual(['1', '2']);
    expect(component.active()).toBe(1);

    component.notInterested(component.items()[1]);
    component.applyFilter({});
    await settle();
    expect(ids()).toEqual(['1']);
  });

  it('starts the feed over when hidden scenes are shown again', async () => {
    const { root, library, component, settle } = await renderFeed();
    component.notInterested(component.items()[0]);
    component.notInterested(component.items()[0]);
    component.notInterested(component.items()[0]);
    await settle();
    expect(component.items()).toEqual([]);

    (root.querySelector('[data-testid="feed-filter"]') as HTMLButtonElement).click();
    await settle();
    (root.querySelector('[data-testid="feed-show-hidden"]') as HTMLButtonElement).click();
    await settle();
    expect(component.items().map((item: { id: string }) => item.id)).toEqual(['1', '2', '3']);
    expect(library.feed).toHaveBeenCalledTimes(2);
  });

  it('moves between the filter menu’s buttons with the arrow keys, not the feed', async () => {
    const { root, component, settle } = await renderFeed();
    (root.querySelector('[data-testid="feed-filter"]') as HTMLButtonElement).click();
    await settle();
    const step = vi.spyOn(component, 'step');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));

    expect(step).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('feed-filter-unwatched');
    expect(root.querySelector('[data-testid="feed-menu"] [role]')).toBeNull();
  });

  it('keeps the newest rating when an older one fails, or an older read answers late', async () => {
    const first = new Subject<object>();
    const updateScene = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(of({}));
    const reads: Array<Subject<object>> = [];
    const { component, playback } = await renderFeed([], signal(false), { updateScene });
    playback.getSceneDetails.mockImplementation(() => {
      const read = new Subject<object>();
      reads.push(read);
      return read;
    });
    component.activate(0);
    reads[0].next(sceneDetails('1'));

    component.rate(component.items()[0], 4);
    component.rate(component.items()[0], 2);
    first.error(new Error('down'));
    expect(component.stars()).toBe(2);

    // Away and back: two reads for scene 1; the older one answers last.
    component.activate(1);
    component.activate(0);
    reads[2].next({ ...sceneDetails('1'), rating100: 40 });
    reads[0].next({ ...sceneDetails('1'), rating100: 0 });
    expect(component.stars()).toBe(2);
  });

  it('saves a scene’s ratings one at a time, so Stash keeps the newest', async () => {
    const first = new Subject<object>();
    const updateScene = vi.fn().mockReturnValueOnce(first).mockReturnValue(of({}));
    const { component } = await renderFeed([], signal(false), { updateScene });
    component.activate(0);
    component.rate(component.items()[0], 4);
    component.rate(component.items()[0], 3);
    component.rate(component.items()[0], 2);

    // Only the first is sent until it is done; the taps since are merged.
    expect(updateScene.mock.calls).toEqual([['1', { rating100: 80 }]]);
    first.next({});
    first.complete();
    expect(updateScene.mock.calls).toEqual([
      ['1', { rating100: 80 }],
      ['1', { rating100: 40 }],
    ]);
    expect(component.stars()).toBe(2);
  });

  it('shows the rating Stash last confirmed when the last save fails', async () => {
    const saves = Array.from({ length: 4 }, () => new Subject<object>());
    const pending = [...saves];
    const updateScene = vi.fn(() => saves.shift()!);
    const { component } = await renderFeed([], signal(false), { updateScene });
    component.activate(0);

    // 4 stars, then 2 before it saves: neither saves, and Stash still has none.
    component.rate(component.items()[0], 4);
    component.rate(component.items()[0], 2);
    pending[0].error(new Error('down'));
    expect(component.stars()).toBe(2);
    pending[1].error(new Error('down'));
    expect(component.stars()).toBe(0);

    // 3 stars saves, then 5 fails: back to the 3 that saved.
    component.rate(component.items()[0], 3);
    pending[2].next({});
    pending[2].complete();
    component.rate(component.items()[0], 5);
    pending[3].error(new Error('down'));
    expect(component.stars()).toBe(3);
  });

  it('keeps a rating still saving when the scene is read again, and shows it once saved', async () => {
    const save = new Subject<object>();
    const reads: Array<Subject<object>> = [];
    const { component, playback } = await renderFeed([], signal(false), {
      updateScene: vi.fn(() => save),
    });
    playback.getSceneDetails.mockImplementation(() => {
      const read = new Subject<object>();
      reads.push(read);
      return read;
    });
    component.activate(0);
    reads[0].next(sceneDetails('1'));
    component.rate(component.items()[0], 4);

    // Away and back before it saves: Stash still answers with no rating.
    component.activate(1);
    component.activate(0);
    reads[2].next({ ...sceneDetails('1'), rating100: null });
    expect(component.stars()).toBe(4);

    // Then the save lands: still the 4 stars.
    save.next({});
    save.complete();
    expect(component.stars()).toBe(4);
  });

  it('shows the saved rating once a save lands after a stale read', async () => {
    const save = new Subject<object>();
    const { component } = await renderFeed([], signal(false), {
      updateScene: vi.fn(() => save),
    });
    component.activate(0);
    component.rate(component.items()[0], 4);
    // A read that slipped through with the old rating.
    component.details.set({ ...component.details(), rating100: null });
    save.next({});
    save.complete();
    expect(component.stars()).toBe(4);
  });

  it('keeps the saved rating when a read begun before the save answers after it', async () => {
    const save = new Subject<object>();
    const reads: Array<Subject<object>> = [];
    const { component, playback } = await renderFeed([], signal(false), {
      updateScene: vi.fn(() => save),
    });
    playback.getSceneDetails.mockImplementation(() => {
      const read = new Subject<object>();
      reads.push(read);
      return read;
    });
    component.activate(0);
    reads[0].next(sceneDetails('1'));
    component.rate(component.items()[0], 4);
    component.activate(1);
    component.activate(0);
    // The save lands, then the read begun before it answers with the old rating.
    save.next({});
    save.complete();
    reads[2].next({ ...sceneDetails('1'), rating100: null });
    expect(component.stars()).toBe(4);
  });

  it('keeps a waiting clear when the scene is read again', async () => {
    const first = new Subject<object>();
    const reads: Array<Subject<object>> = [];
    const { component, playback } = await renderFeed([], signal(false), {
      updateScene: vi.fn().mockReturnValueOnce(first).mockReturnValue(of({})),
    });
    playback.getSceneDetails.mockImplementation(() => {
      const read = new Subject<object>();
      reads.push(read);
      return read;
    });
    component.activate(0);
    reads[0].next(sceneDetails('1'));
    // 4 stars, then 4 again (a clear) while the first is saving.
    component.rate(component.items()[0], 4);
    component.rate(component.items()[0], 4);
    component.activate(1);
    component.activate(0);
    reads[2].next({ ...sceneDetails('1'), rating100: null });
    expect(component.stars()).toBe(0);
  });

  it('waits for the scene’s details before it can be rated', async () => {
    const { root, component, playback, settle } = await renderFeed();
    playback.getSceneDetails.mockReturnValue(throwError(() => new Error('down')));
    component.activate(0);
    await settle();
    const button = root.querySelector('[data-testid="feed-rate-1"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  /** Rated scenes, two a page, as Stash would page them; `fail` pages error once. */
  function ratedFeed(rated: string[], fail = new Set<number>()) {
    return vi.fn((page: number) => {
      if (fail.delete(page)) {
        return throwError(() => new Error('down'));
      }
      return of({
        total: rated.length,
        page,
        hasMore: page * 2 < rated.length,
        items: rated.slice((page - 1) * 2, page * 2).map(card),
      });
    });
  }

  async function renderRated(feed: ReturnType<typeof ratedFeed>, save: Subject<object>) {
    const view = await renderFeed([], signal(false), {
      feed: feed as any,
      details: (id) => ({ ...sceneDetails(id), rating100: 100 }),
      updateScene: vi.fn(() => save),
    });
    view.component.applyFilter({ minStars: 4 });
    view.component.activate(0);
    return view;
  }

  function readToEnd(component: any) {
    for (let i = 0; i < 10 && component.hasMore; i++) {
      component.loadMore();
    }
    return component.items().map((item: { id: string }) => item.id);
  }

  it('reads the pages again once a rating takes a scene out of the Rated feed', async () => {
    const rated = ['1', '2', '3', '4', '5', '6', '7'];
    const feed = ratedFeed(rated);
    const save = new Subject<object>();
    const { component } = await renderRated(feed, save);
    expect(component.items().length).toBe(4);
    feed.mockClear();

    component.rate(component.items()[0], 1);
    // A page read before the save lands still has scene 1 in it.
    component.loadMore();
    expect(component.items().length).toBe(6);
    rated.splice(0, 1);
    save.next({});
    save.complete();

    // Everything after scene 1 moved up one: read again from page 2, nothing skipped.
    expect(readToEnd(component)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(feed.mock.calls.map((call) => call[0])).toEqual([3, 2, 3]);
  });

  it('reads the pages again for each of two ratings saved at once', async () => {
    const rated = Array.from({ length: 11 }, (_, i) => String(i + 1));
    const feed = ratedFeed(rated);
    const { component } = await renderRated(feed, new Subject<object>());
    const first = new Subject<object>();
    const second = new Subject<object>();
    component.library.updateScene = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    component.rate(component.items()[0], 1);
    component.activate(1);
    component.rate(component.items()[1], 1);

    // The first save lands, and its reread goes on past where the second was rated.
    rated.splice(0, 1);
    first.next({});
    component.loadMore();
    component.loadMore();
    component.loadMore();
    rated.splice(0, 1);
    second.next({});

    expect(readToEnd(component)).toEqual(Array.from({ length: 11 }, (_, i) => String(i + 1)));
  });

  it('reads the pages again when a second rating of a scene saves after the first fails', async () => {
    const rated = ['1', '2', '3', '4', '5', '6', '7'];
    const feed = ratedFeed(rated);
    const { component } = await renderRated(feed, new Subject<object>());
    const first = new Subject<object>();
    const second = new Subject<object>();
    component.library.updateScene = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    component.rate(component.items()[0], 1);
    component.starsOpen.set(true);
    component.rate(component.items()[0], 2);
    component.loadMore();

    first.error(new Error('down'));
    rated.splice(0, 1);
    second.next({});

    expect(readToEnd(component)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  it('drops a page asked for before a save, even while the reread is back at the start', async () => {
    // Four a page; a page can be held unanswered while ratings save.
    const rated = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const held: Array<Subject<object>> = [];
    let hold = false;
    const feed = vi.fn((page: number) => {
      const answer = () => ({
        total: rated.length,
        page,
        hasMore: page * 4 < rated.length,
        items: rated.slice((page - 1) * 4, page * 4).map(card),
      });
      if (hold) {
        const later = new Subject<object>();
        held.push(later);
        return later;
      }
      return of(answer());
    });
    const { component } = await renderRated(feed as any, new Subject<object>());
    expect(component.items().length).toBe(4);
    const first = new Subject<object>();
    const second = new Subject<object>();
    component.library.updateScene = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);

    component.rate(component.items()[0], 1);
    rated.splice(0, 1);
    first.next({});
    // The reread is back at the start; scene 2 comes up, and page 1 is asked for.
    hold = true;
    component.activate(1);
    component.rate(component.items()[1], 1);
    // Page 1 answers as it stood before the second save.
    held[0].next({ total: 9, page: 1, hasMore: true, items: ['2', '3', '4', '5'].map(card) });
    rated.splice(0, 1);
    hold = false;
    second.next({});

    expect(readToEnd(component)).toEqual(Array.from({ length: 10 }, (_, i) => String(i + 1)));
  });

  it('keeps its place when reading a page again fails', async () => {
    const rated = ['1', '2', '3', '4', '5'];
    const feed = ratedFeed(rated);
    const { component } = await renderRated(feed, new Subject<object>());
    const save = new Subject<object>();
    component.library.updateScene = vi.fn(() => save);
    component.rate(component.items()[0], 1);
    rated.splice(0, 1);
    feed.mockImplementationOnce(() => throwError(() => new Error('down')));
    save.next({});
    component.loadMore();
    expect(component.error()).not.toBeNull();

    // Try again: the same page, not the one after it.
    expect(readToEnd(component)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('shows scenes swiped past lately after the rest', async () => {
    localStorage.setItem('stashboard.feedSeen', JSON.stringify([['1', Date.now()]]));
    const feed = vi
      .fn()
      .mockReturnValueOnce(of({ total: 4, page: 1, hasMore: true, items: [card('1'), card('2')] }))
      .mockReturnValueOnce(
        of({ total: 4, page: 2, hasMore: false, items: [card('3'), card('4')] }),
      );
    const { component } = await renderFeed([], signal(false), { feed });

    expect(feed).toHaveBeenCalledTimes(2);
    expect(component.items().map((item: { id: string }) => item.id)).toEqual(['2', '3', '4', '1']);
  });
});
