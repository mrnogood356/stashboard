import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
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
      duration: 1200,
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      sources: [{ kind: 'direct', url: `/stream/${id}.mp4`, resolution: 'ORIGINAL' }],
      markers,
    };
  }

  async function renderFeed(markers: Array<{ seconds: number }> = []) {
    const playback = { getInfo: vi.fn((id: string) => of(info(id, markers))) };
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
});
