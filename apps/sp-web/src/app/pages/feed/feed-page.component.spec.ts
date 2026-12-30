import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { PlaybackService } from '../../core/api/playback.service';
import { sceneTimeForClip, startWithoutClip } from './feed-full-video';
import { FeedPageComponent } from './feed-page.component';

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
  });

  afterEach(() => {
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
      providers: [provideRouter([]), { provide: LocalLibraryService, useValue: library }],
    }).compileComponents();
    const fixture = TestBed.createComponent(FeedPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(library.feed).toHaveBeenCalledWith(1, expect.any(Number));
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

  async function renderFeed(markers: Array<{ seconds: number }> = [], locked = signal(false)) {
    const playback = { getInfo: vi.fn((id: string) => of(info(id, markers)) as any) };
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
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
                of({ total: 3, page: 1, hasMore: false, items: ['1', '2', '3'].map(card) }),
              ),
          },
        },
        { provide: PlaybackService, useValue: playback },
        {
          provide: AppLockService,
          useValue: { locked, refresh: vi.fn().mockResolvedValue(null) },
        },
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
});
