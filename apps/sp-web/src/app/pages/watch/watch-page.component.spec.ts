import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, map, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaybackInfo, PlaybackService } from '../../core/api/playback.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { PlayQueueService } from '../../core/play-queue/play-queue.service';
import { signal, type WritableSignal } from '@angular/core';
import { WatchPageComponent, previewLeft, samePage } from './watch-page.component';
import { NavigationHistoryService } from '../../core/navigation/navigation-history.service';

const baseInfo: PlaybackInfo = {
  sceneId: '12',
  title: 'Evening Scene',
  studio: 'Studio',
  duration: 1800,
  width: 1920,
  height: 1080,
  videoCodec: 'h264',
  audioCodec: 'aac',
  container: 'mp4',
  resumeTime: 95,
  playCount: 1,
  posterUrl: '/api/media/stash/scenes/12/screenshot',
  thumbnailsVttUrl: null,
  viewUrl: 'http://stash/scenes/12',
  expiresAt: Math.floor(Date.now() / 1000) + 6 * 3600,
  sources: [
    {
      kind: 'direct',
      label: 'Direct stream',
      mimeType: 'video/mp4',
      resolution: null,
      url: '/api/playback/stream/T/scene/12/stream',
    },
    {
      kind: 'mp4',
      label: 'MP4',
      mimeType: 'video/mp4',
      resolution: 'ORIGINAL',
      url: '/api/playback/stream/T/scene/12/stream.mp4?resolution=ORIGINAL',
    },
  ],
};

describe('WatchPageComponent', () => {
  let playback: {
    getInfo: ReturnType<typeof vi.fn>;
    saveActivity: ReturnType<typeof vi.fn>;
    addPlay: ReturnType<typeof vi.fn>;
    saveActivityOnExit: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    // jsdom has no media playback; stub what the player calls.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation((type: string) =>
      type.startsWith('video/mp4') ? 'probably' : '',
    );
    playback = {
      getInfo: vi.fn().mockReturnValue(of(baseInfo)),
      saveActivity: vi.fn().mockReturnValue(of(undefined)),
      addPlay: vi.fn().mockReturnValue(of(undefined)),
      saveActivityOnExit: vi.fn(),
    };
  });

  let library: {
    related: ReturnType<typeof vi.fn>;
    addMarker: ReturnType<typeof vi.fn>;
    searchTags: ReturnType<typeof vi.fn>;
  };
  let router: { navigateByUrl: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> };
  let watchLater: {
    ensureLoaded: ReturnType<typeof vi.fn>;
    has: ReturnType<typeof vi.fn>;
    toggle: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    library = {
      related: vi.fn().mockReturnValue(of([])),
      addMarker: vi
        .fn()
        .mockReturnValue(
          of({ markers: [{ id: 'new', title: 'Pool', seconds: 300, imageUrl: '/m' }] }),
        ),
      searchTags: vi.fn().mockReturnValue(of([{ id: '7', name: 'Pool' }])),
    };
    router = { navigateByUrl: vi.fn(), navigate: vi.fn().mockResolvedValue(true) };
    watchLater = {
      ensureLoaded: vi.fn(),
      has: vi.fn().mockReturnValue(false),
      toggle: vi.fn().mockReturnValue(of([])),
      remove: vi.fn().mockReturnValue(of([])),
    };
    sessionStorage.removeItem('stashboard.playQueue');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const navigationHistory = { start: vi.fn(), behind: signal<string | null>(null) };

  async function render(
    options: {
      sceneIds?: BehaviorSubject<string>;
      locked?: ReturnType<typeof signal<boolean>>;
      returnTo?: string;
      t?: string;
    } = {},
  ) {
    const sceneIds = options.sceneIds ?? new BehaviorSubject('12');
    await TestBed.configureTestingModule({
      imports: [WatchPageComponent],
      providers: [
        { provide: PlaybackService, useValue: playback },
        { provide: LocalLibraryService, useValue: library },
        { provide: WatchLaterService, useValue: watchLater },
        {
          provide: AppLockService,
          useValue: {
            locked: options.locked ?? signal(false),
            refresh: vi.fn().mockResolvedValue(null),
            status: signal(null),
            isPhoneApp: () => false,
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: sceneIds.pipe(map((sceneId) => convertToParamMap({ sceneId }))),
            snapshot: {
              paramMap: convertToParamMap({ sceneId: sceneIds.value }),
              queryParamMap: convertToParamMap({
                returnTo: options.returnTo ?? '/library',
                ...(options.t !== undefined ? { t: options.t } : {}),
              }),
            },
          },
        },
        { provide: Router, useValue: router },
        { provide: NavigationHistoryService, useValue: navigationHistory },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WatchPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('starts the original file and offers to start over from the resume point', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    expect(playback.getInfo).toHaveBeenCalledWith('12');
    expect(video.getAttribute('src') ?? video.src).toContain('/scene/12/stream');
    expect(video.hasAttribute('playsinline')).toBe(true);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Evening Scene');
    expect(text).toContain('Resumed at 1:35');
    expect(text).toContain('Start over');
  });

  it('stops the video for good on the way out, so it can’t keep playing in the background', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => undefined);
    const load = vi.spyOn(video, 'load').mockImplementation(() => undefined);
    const handlers: Array<[string, unknown]> = [];
    const session = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
    if (session) {
      vi.spyOn(session, 'setActionHandler').mockImplementation((action, handler) => {
        handlers.push([action, handler]);
      });
    }

    fixture.destroy();

    expect(pause).toHaveBeenCalled();
    expect(video.hasAttribute('src')).toBe(false);
    expect(load).toHaveBeenCalled();
    if (session) {
      expect(handlers).toContainEqual(['play', null]);
      expect(handlers).toContainEqual(['pause', null]);
    }
  });

  it('falls back to the converted stream when the original fails', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    video.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(video.src).toContain('stream.mp4?resolution=ORIGINAL');
  });

  it('saves the position to Stash when paused', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 300, writable: true });

    video.dispatchEvent(new Event('pause'));

    expect(playback.saveActivity).toHaveBeenCalledWith('12', 300, expect.any(Number));
  });

  it('saves progress when the app is hidden or closed', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 420, writable: true });

    window.dispatchEvent(new Event('pagehide'));

    expect(playback.saveActivityOnExit).toHaveBeenCalledWith('12', 420, expect.any(Number));
  });

  it('explains when the scene is not in Stash', async () => {
    playback.getInfo.mockReturnValue(
      throwError(() => ({
        status: 404,
        error: { message: 'That scene is not in your Stash library.' },
      })),
    );
    const fixture = await render();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('That scene is not in your Stash library.');
    expect(text).toContain('Go back');
    expect(text).toContain('Unavailable');
  });

  it('marks chapters on the seek bar and jumps to one from the menu', async () => {
    playback.getInfo.mockReturnValue(
      of({
        ...baseInfo,
        markers: [
          { id: 'm1', title: 'Intro', seconds: 0, imageUrl: '/m1' },
          { id: 'm2', title: 'Beach', seconds: 900, imageUrl: '/m2', previewUrl: '/m2.mp4' },
        ],
      }),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    // Only chapters inside the video get a mark (not one at 0:00).
    const ticks = fixture.nativeElement.querySelectorAll(
      '.seek-chapter',
    ) as NodeListOf<HTMLElement>;
    expect(ticks.length).toBe(1);
    expect(ticks[0].style.left).toBe('50%');

    (fixture.nativeElement.querySelector('[aria-label="Chapters"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(
      fixture.nativeElement.querySelectorAll(
        '.chapters-menu [role="menuitem"]',
      ) as NodeListOf<HTMLButtonElement>,
    );
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '0:00Intro',
      '15:00Beach',
    ]);
    // Each chapter shows its picture, ready to play Stash's marker clip.
    expect(
      items.map((item) => item.querySelector('.chapter-thumb img')?.getAttribute('src')),
    ).toEqual(['/m1', '/m2']);
    items[1].click();
    expect(video.currentTime).toBe(900);

    // On a phone, the Next chapter button does what ] does.
    video.currentTime = 10;
    (
      fixture.nativeElement.querySelector('[data-testid="next-chapter"]') as HTMLButtonElement
    ).click();
    expect(video.currentTime).toBe(900);
  });

  it('offers the next related scene when this one ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    library.related.mockReturnValue(
      of([
        {
          id: '13',
          title: 'Next Scene',
          imageUrl: null,
          cardImageUrl: '/next.jpg',
          studioId: null,
          studio: null,
          studioImageUrl: null,
          releaseDate: null,
          duration: 600,
          playCount: 0,
          progress: null,
          type: 'SCENE',
          source: 'STASH',
        },
      ]),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    video.dispatchEvent(new Event('ended'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.up-next')?.textContent).toContain('Next Scene');

    vi.advanceTimersByTime(8000);
    expect(router.navigate).toHaveBeenCalledWith(['/watch', '13'], {
      queryParams: { returnTo: '/library' },
      replaceUrl: true,
    });
    vi.useRealTimers();
  });

  it('plays a Watch later list in order, and a scene played to the end leaves the list', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    sessionStorage.setItem(
      'stashboard.playQueue',
      JSON.stringify({
        label: 'Watch later',
        kind: 'later',
        index: 0,
        items: [
          { sceneId: '12', title: 'Evening Scene', imageUrl: null },
          { sceneId: '40', title: 'Saved Scene', imageUrl: null },
        ],
      }),
    );
    const fixture = await render();
    expect(library.related).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelector('[data-testid="queue-label"]').textContent,
    ).toContain('Watch later · 1 of 2');
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    video.dispatchEvent(new Event('ended'));
    fixture.detectChanges();
    expect(watchLater.remove).toHaveBeenCalledWith('12');
    expect(fixture.nativeElement.querySelector('.up-next')?.textContent).toContain('Saved Scene');
    vi.advanceTimersByTime(8000);
    expect(router.navigate).toHaveBeenCalledWith(['/watch', '40'], {
      queryParams: { returnTo: '/library' },
      replaceUrl: true,
    });
    expect(TestBed.inject(PlayQueueService).queue()?.index).toBe(1);
    vi.useRealTimers();
  });

  it('plays a chapter list: starts at the chapter, and goes on when it ends', async () => {
    sessionStorage.setItem(
      'stashboard.playQueue',
      JSON.stringify({
        label: 'Chapters',
        kind: 'chapters',
        index: 0,
        items: [
          { sceneId: '12', title: 'Beach', imageUrl: null, start: 300, end: 330 },
          { sceneId: '12', title: 'Pool', imageUrl: null, start: 900, end: 940 },
          { sceneId: '55', title: 'Roof', imageUrl: null, start: 60, end: 90 },
        ],
      }),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(300);
    // No resume toast for a chapter.
    expect(fixture.nativeElement.querySelector('.resume-toast')).toBeNull();

    // The next chapter is in the same scene: it jumps there.
    video.currentTime = 331;
    video.dispatchEvent(new Event('timeupdate'));
    expect(video.currentTime).toBe(900);
    expect(router.navigate).not.toHaveBeenCalled();

    // Then on to another scene.
    video.currentTime = 941;
    video.dispatchEvent(new Event('timeupdate'));
    expect(router.navigate).toHaveBeenCalledWith(['/watch', '55'], expect.anything());
  });

  it('opened at a set time, it drops a list left playing earlier', async () => {
    sessionStorage.setItem(
      'stashboard.playQueue',
      JSON.stringify({
        label: 'Chapters',
        kind: 'chapters',
        index: 0,
        items: [{ sceneId: '12', title: 'Beach', imageUrl: null, start: 300, end: 330 }],
      }),
    );
    const fixture = await render({ t: '125' });
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(125);
    expect(fixture.nativeElement.querySelector('[data-testid="queue-label"]')).toBeNull();
    expect(TestBed.inject(PlayQueueService).queue()).toBeNull();
  });

  it('lets you cancel Up next', async () => {
    library.related.mockReturnValue(
      of([{ id: '13', title: 'Next Scene', cardImageUrl: null, imageUrl: null }]),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    video.dispatchEvent(new Event('ended'));
    fixture.detectChanges();
    const cancel = Array.from(
      fixture.nativeElement.querySelectorAll('.up-next button') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.includes('Cancel'));
    cancel!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.up-next')).toBeNull();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('adds a chapter at the current time with a tag', async () => {
    localStorage.removeItem('stashboard.lastMarkerTag');
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      value: 300.7,
      writable: true,
    });

    (
      fixture.nativeElement.querySelector('[aria-label="Add chapter"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    const sheet = fixture.nativeElement.querySelector('.chapter-sheet') as HTMLElement;
    expect(sheet.textContent).toContain('Add chapter at 5:00');

    const tagInput = sheet.querySelector('input[type="search"]') as HTMLInputElement;
    tagInput.value = 'po';
    tagInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (sheet.querySelector('.sheet-results button') as HTMLButtonElement).click();
    fixture.detectChanges();
    // Clicking the picked tag's name must not hit its "Change tag" button.
    (sheet.querySelector('.picked-tag') as HTMLElement).click();
    fixture.detectChanges();
    expect(sheet.querySelector('.picked-tag')?.textContent).toContain('Pool');
    (
      fixture.nativeElement.querySelector(
        '.chapter-sheet button[type="submit"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(library.addMarker).toHaveBeenCalledWith('12', {
      title: 'Pool',
      seconds: 300,
      primaryTagId: '7',
    });
    expect(fixture.nativeElement.querySelector('.chapter-sheet')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.seek-chapter').length).toBe(1);
  });

  it('starts nothing when the scene answers after you left the page', async () => {
    const answer = new Subject<PlaybackInfo>();
    playback.getInfo.mockReturnValue(answer);
    const fixture = await render();
    const play = vi.mocked(HTMLMediaElement.prototype.play);

    fixture.destroy();
    answer.next(baseInfo);

    expect(play).not.toHaveBeenCalled();
  });

  it('ignores a late answer for the scene you switched away from', async () => {
    const sceneIds = new BehaviorSubject('12');
    const first = new Subject<PlaybackInfo>();
    playback.getInfo
      .mockReturnValueOnce(first)
      .mockReturnValue(of({ ...baseInfo, sceneId: '13', title: 'Next Scene' }));
    const fixture = await render({ sceneIds });

    sceneIds.next('13');
    first.next(baseInfo);
    fixture.detectChanges();

    expect(playback.getInfo).toHaveBeenLastCalledWith('13');
    expect(fixture.nativeElement.textContent).toContain('Next Scene');
    expect(fixture.nativeElement.textContent).not.toContain('Evening Scene');
    fixture.destroy();
  });

  it('jumps by number, steps chapters, changes speed and volume from the keyboard', async () => {
    playback.getInfo.mockReturnValue(
      of({
        ...baseInfo,
        markers: [
          { id: 'm1', title: 'Intro', seconds: 0, imageUrl: '/m1' },
          { id: 'm2', title: 'Beach', seconds: 900, imageUrl: '/m2' },
        ],
      }),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    const press = (key: string) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key }));
      fixture.detectChanges();
    };
    const hud = () =>
      (
        fixture.nativeElement.querySelector('[data-testid="player-hud"]') as HTMLElement | null
      )?.textContent?.trim();

    press('2');
    expect(video.currentTime).toBe(360);
    press(']');
    expect(video.currentTime).toBe(900);
    expect(hud()).toBe('Beach');

    press('>');
    expect(video.playbackRate).toBe(1.25);
    expect(
      (fixture.nativeElement.querySelector('[data-testid="speed-button"]') as HTMLElement)
        .textContent,
    ).toContain('1.25×');

    video.volume = 0.5;
    press('ArrowDown');
    expect(video.volume).toBe(0.4);
    expect(hud()).toBe('Volume 40%');
    expect(localStorage.getItem('stashboard.player.volume')).toBe('0.4');
    localStorage.removeItem('stashboard.player.volume');
  });

  it('loops between two points with A, goes round at the end, and mirrors with X', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 1800 });
    video.dispatchEvent(new Event('loadedmetadata'));
    const press = (key: string) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key }));
      fixture.detectChanges();
    };
    video.currentTime = 100;
    press('a');
    video.currentTime = 100.2;
    press('a');
    // Too close to the start: still waiting for the end.
    expect(fixture.nativeElement.querySelector('[data-testid="player-hud"]').textContent).toContain(
      'after the start',
    );
    video.currentTime = 160;
    press('a');
    expect(video.currentTime).toBe(100);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="seek-loop"]')).not.toBeNull();

    video.currentTime = 161;
    video.dispatchEvent(new Event('timeupdate'));
    expect(video.currentTime).toBe(100);

    // Esc turns the loop off before it would leave the player.
    press('Escape');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="seek-loop"]')).toBeNull();

    press('x');
    expect(video.classList.contains('mirrored')).toBe(true);
    press('x');
    expect(video.classList.contains('mirrored')).toBe(false);
  });

  it('shows the subtitles Stash has, and keeps the language for the next scene', async () => {
    const sceneIds = new BehaviorSubject('12');
    const captions = (scene: string) => [
      {
        language: 'en',
        label: 'English (SRT)',
        url: `/api/playback/stream/T/scene/${scene}/caption?lang=en&type=srt`,
      },
      {
        language: 'de',
        label: 'German (VTT)',
        url: `/api/playback/stream/T/scene/${scene}/caption?lang=de&type=vtt`,
      },
    ];
    playback.getInfo.mockImplementation((sceneId: string) =>
      of({ ...baseInfo, sceneId, captions: captions(sceneId) }),
    );
    const fixture = await render({ sceneIds });
    const root = fixture.nativeElement as HTMLElement;
    // jsdom has no TextTrack: give every <track>, as it's drawn, a stand-in to read back.
    const stand = new WeakMap<HTMLTrackElement, { mode: TextTrackMode }>();
    Object.defineProperty(HTMLTrackElement.prototype, 'track', {
      configurable: true,
      get(this: HTMLTrackElement) {
        if (!stand.has(this)) {
          stand.set(this, { mode: 'disabled' });
        }
        return stand.get(this);
      },
    });
    const modes = () => Array.from(root.querySelectorAll<HTMLTrackElement>('video track'));
    const openMore = () => {
      root.querySelector<HTMLButtonElement>('[data-testid="more-button"]')!.click();
      fixture.detectChanges();
    };
    expect(modes().map((track) => track.getAttribute('srclang'))).toEqual(['en', 'de']);

    openMore();
    const options = root.querySelectorAll<HTMLButtonElement>('[data-testid="caption-option"]');
    expect(Array.from(options).map((option) => option.textContent?.trim())).toEqual([
      'English (SRT)',
      'German (VTT)',
    ]);
    options[1].click();
    fixture.detectChanges();
    expect(modes().map((track) => track.track.mode)).toEqual(['disabled', 'showing']);

    // The next scene: still German, on that scene's own file.
    sceneIds.next('13');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(modes()[1].getAttribute('src')).toContain('/scene/13/caption?lang=de');
    expect(modes().map((track) => track.track.mode)).toEqual(['disabled', 'showing']);
    openMore();
    const checked = root.querySelector('[data-testid="caption-option"][aria-checked="true"]');
    expect(checked?.textContent?.trim()).toBe('German (VTT)');

    root.querySelector<HTMLButtonElement>('[data-testid="captions-off"]')!.click();
    fixture.detectChanges();
    expect(modes().map((track) => track.track.mode)).toEqual(['disabled', 'disabled']);
    delete (HTMLTrackElement.prototype as { track?: unknown }).track;
  });

  it('drags the seek bar with a finger: follows the finger, seeks on release, and a cancelled touch seeks nowhere', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const video = root.querySelector('video') as HTMLVideoElement;
    const bar = root.querySelector('.seek') as HTMLElement;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 400,
      top: 0,
      height: 44,
    } as DOMRect);
    const touch = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
      Object.assign(event, { pointerType: 'touch', pointerId: 1 });
      bar.dispatchEvent(event);
      fixture.detectChanges();
    };
    const time = () => root.querySelector('.time')!.textContent!.trim().split(' / ')[0];
    video.currentTime = 10;

    touch('pointerdown', 100);
    touch('pointermove', 200);
    // Playback ticking along doesn't pull the bar back from the finger.
    video.dispatchEvent(new Event('timeupdate'));
    fixture.detectChanges();
    expect(time()).toBe('15:00');
    expect(bar.classList.contains('is-scrubbing')).toBe(true);
    touch('pointerup', 200);
    expect(video.currentTime).toBe(900);
    expect(bar.classList.contains('is-scrubbing')).toBe(false);

    // The phone takes the touch back halfway: nothing seeks, nothing stays stuck.
    touch('pointerdown', 300);
    touch('pointercancel', 300);
    expect(video.currentTime).toBe(900);
    expect(time()).toBe('15:00');
    expect(root.querySelector('.scrub-preview')).toBeNull();
    // A touch that isn't down doesn't scrub.
    touch('pointermove', 50);
    expect(root.querySelector('.scrub-preview')).toBeNull();
  });

  it('keeps the scrub preview on screen at either end of the bar', () => {
    // A 160px thumbnail on a 400px bar: its centre stays 84px from each end.
    expect(previewLeft(0, 400, 160)).toBe(21);
    expect(previewLeft(100, 400, 160)).toBe(79);
    expect(previewLeft(50, 400, 160)).toBe(50);
    // Thumbnail wider than the bar: centred.
    expect(previewLeft(10, 100, 300)).toBe(50);
  });

  it('loops a chapter from the chapter list', async () => {
    playback.getInfo.mockReturnValue(
      of({
        ...baseInfo,
        markers: [
          { id: 'm1', title: 'Intro', seconds: 0, imageUrl: '/m1' },
          { id: 'm2', title: 'Beach', seconds: 900, imageUrl: '/m2' },
          { id: 'm3', title: 'Pool', seconds: 1200, imageUrl: '/m3' },
        ],
      }),
    );
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    (fixture.nativeElement.querySelector('[aria-label="Chapters"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[aria-label="Loop chapter Beach"]') as HTMLButtonElement
    ).click();
    expect(video.currentTime).toBe(900);
    video.currentTime = 1201;
    video.dispatchEvent(new Event('timeupdate'));
    expect(video.currentTime).toBe(900);
  });

  it('keeps a muted video muted when you turn the volume down', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    video.volume = 0.5;
    video.muted = true;

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(video.volume).toBe(0.4);
    expect(video.muted).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(video.muted).toBe(false);
    localStorage.removeItem('stashboard.player.volume');
  });

  it('lists the shortcuts with "?", and any key closes the list', async () => {
    const fixture = await render();
    const shortcuts = () => fixture.nativeElement.querySelector('[data-testid="player-shortcuts"]');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
    fixture.detectChanges();
    expect(shortcuts()?.textContent).toContain('Jump to 0%–90%');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(shortcuts()).toBeNull();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('never pauses on a click on the picture: it closes a menu, else shows the controls', async () => {
    const fixture = await render();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    const component = fixture.componentInstance as unknown as {
      speedMenuOpen: WritableSignal<boolean>;
      controlsVisible: WritableSignal<boolean>;
    };
    const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;

    component.speedMenuOpen.set(true);
    surface.dispatchEvent(new PointerEvent('click', { pointerType: 'mouse', bubbles: true }));
    expect(component.speedMenuOpen()).toBe(false);

    component.controlsVisible.set(false);
    // Past the double-click window.
    await new Promise((resolve) => setTimeout(resolve, 320));
    surface.dispatchEvent(new PointerEvent('click', { pointerType: 'mouse', bubbles: true }));
    expect(component.controlsVisible()).toBe(true);
    expect(pause).not.toHaveBeenCalled();
    pause.mockRestore();
    fixture.destroy();
  });

  it('treats a tap as a tap when iOS reports its click as a mouse, and a menu-closing tap never counts as a double tap', async () => {
    const fixture = await render();
    const component = fixture.componentInstance as unknown as {
      speedMenuOpen: WritableSignal<boolean>;
      controlsVisible: WritableSignal<boolean>;
      skip(seconds: number): void;
    };
    const skip = vi.spyOn(component, 'skip');
    const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;
    const tap = (clientX: number) => {
      surface.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', clientX }));
      surface.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', clientX }));
      // iOS Safari: the click says "mouse".
      surface.dispatchEvent(
        new PointerEvent('click', { pointerType: 'mouse', clientX, bubbles: true }),
      );
    };

    component.controlsVisible.set(true);
    tap(10);
    // Touch behaviour: the tap toggled the controls rather than only showing them.
    expect(component.controlsVisible()).toBe(true);

    component.speedMenuOpen.set(true);
    await new Promise((resolve) => setTimeout(resolve, 320));
    tap(10);
    expect(component.speedMenuOpen()).toBe(false);
    tap(10);
    expect(skip).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('keeps the controls up while a menu is open, and hides them after it closes, however it closed', async () => {
    vi.useFakeTimers();
    try {
      const fixture = await render();
      const root = fixture.nativeElement as HTMLElement;
      const component = fixture.componentInstance as unknown as {
        controlsVisible: WritableSignal<boolean>;
      };
      const video = root.querySelector('video') as HTMLVideoElement;
      video.dispatchEvent(new Event('playing'));
      root.querySelector<HTMLButtonElement>('[data-testid="more-button"]')!.click();
      fixture.detectChanges();

      vi.advanceTimersByTime(10_000);
      expect(component.controlsVisible()).toBe(true);

      // Closed by an action, not a subtitle pick: the controls still go away.
      root.querySelector<HTMLButtonElement>('[data-testid="watch-later-toggle"]')!.click();
      fixture.detectChanges();
      vi.advanceTimersByTime(10_000);
      expect(component.controlsVisible()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks the chosen subtitle track as the default one, as Safari needs', async () => {
    playback.getInfo.mockReturnValue(
      of({
        ...baseInfo,
        captions: [
          { language: 'en', label: 'English (SRT)', url: '/c/en' },
          { language: 'de', label: 'German (VTT)', url: '/c/de' },
        ],
      }),
    );
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const defaults = () =>
      Array.from(root.querySelectorAll('video track')).map((track) =>
        track.hasAttribute('default'),
      );
    expect(defaults()).toEqual([false, false]);
    root.querySelector<HTMLButtonElement>('[data-testid="more-button"]')!.click();
    fixture.detectChanges();
    root.querySelectorAll<HTMLButtonElement>('[data-testid="caption-option"]')[1].click();
    fixture.detectChanges();
    expect(defaults()).toEqual([false, true]);
  });

  it('plays at 2× while you hold the picture, then goes back to your speed', async () => {
    vi.useFakeTimers();
    try {
      const fixture = await render();
      const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
      const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;

      surface.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
      vi.advanceTimersByTime(500);
      fixture.detectChanges();
      expect(video.playbackRate).toBe(2);
      expect(fixture.nativeElement.querySelector('.hold-badge')).toBeTruthy();

      surface.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
      fixture.detectChanges();
      expect(video.playbackRate).toBe(1);
      expect(fixture.nativeElement.querySelector('.hold-badge')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes when the picture is pulled down on a phone, and springs back from a short pull', async () => {
    const fixture = await render();
    const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;
    const shell = fixture.nativeElement.querySelector('.player') as HTMLElement;
    const touch = (type: string, clientY: number) =>
      surface.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', clientX: 100, clientY }),
      );

    // A short pull follows the finger, then springs back.
    touch('pointerdown', 100);
    touch('pointermove', 160);
    fixture.detectChanges();
    expect(shell.style.transform).toContain('translateY(60px)');
    touch('pointerup', 160);
    fixture.detectChanges();
    expect(shell.style.transform).toBe('');
    expect(router.navigateByUrl).not.toHaveBeenCalledWith('/library');

    // A long one closes the player.
    touch('pointerdown', 100);
    touch('pointermove', 400);
    touch('pointerup', 400);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/library');

    // A sideways drag is not a pull.
    router.navigateByUrl.mockClear();
    surface.dispatchEvent(
      new PointerEvent('pointerdown', { pointerType: 'touch', clientX: 0, clientY: 100 }),
    );
    surface.dispatchEvent(
      new PointerEvent('pointermove', { pointerType: 'touch', clientX: 300, clientY: 160 }),
    );
    surface.dispatchEvent(
      new PointerEvent('pointerup', { pointerType: 'touch', clientX: 300, clientY: 160 }),
    );
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('lets one finger own a pull: a second finger cancels it, and never closes the player', async () => {
    const fixture = await render();
    const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;
    const shell = fixture.nativeElement.querySelector('.player') as HTMLElement;
    const touch = (type: string, pointerId: number, clientY: number) =>
      surface.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', pointerId, clientX: 100, clientY }),
      );

    touch('pointerdown', 1, 500);
    touch('pointermove', 1, 560);
    fixture.detectChanges();
    expect(shell.style.transform).toContain('translateY(60px)');
    // A second finger lower down: the pull is cancelled and springs back.
    touch('pointerdown', 2, 100);
    touch('pointermove', 1, 510);
    fixture.detectChanges();
    expect(shell.style.transform).toBe('');
    touch('pointerup', 1, 510);
    touch('pointerup', 2, 100);
    fixture.detectChanges();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(shell.style.transform).toBe('');
    fixture.destroy();
  });

  it('keeps a new pull when an earlier finger’s touch is cancelled', async () => {
    const fixture = await render();
    const surface = fixture.nativeElement.querySelector('.surface') as HTMLElement;
    const shell = fixture.nativeElement.querySelector('.player') as HTMLElement;
    const touch = (type: string, pointerId: number, clientY: number) =>
      surface.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', pointerId, clientX: 100, clientY }),
      );

    touch('pointerdown', 1, 100);
    touch('pointerdown', 2, 100); // cancels 1's pull
    touch('pointerup', 1, 100);
    touch('pointerup', 2, 100);
    touch('pointerdown', 3, 100);
    touch('pointermove', 3, 160);
    // The phone cancels finger 1's touch late: finger 3's pull carries on.
    touch('pointercancel', 1, 100);
    fixture.detectChanges();
    expect(shell.style.transform).toContain('translateY(60px)');
    touch('pointermove', 3, 400);
    touch('pointerup', 3, 400);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/library');
    fixture.destroy();
  });

  it('ignores player keys while App Lock is up', async () => {
    const locked = signal(false);
    const fixture = await render({ locked });
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear();

    locked.set(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));

    expect(play).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('goes back to the page behind it instead of opening it again', async () => {
    const fixture = await render({ returnTo: '/feed' });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    const component = fixture.componentInstance as any;
    expect(navigationHistory.start).toHaveBeenCalled();

    vi.useFakeTimers();
    // The feed is behind the player: back to it, so it isn't on the history twice.
    navigationHistory.behind.set('/feed');
    component.goBack();
    expect(back).toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalledWith('/feed');

    // A second tap while that Back is on its way doesn't go back again, past the feed.
    component.goBack();
    expect(back).toHaveBeenCalledTimes(1);

    // Opened directly, or what's behind isn't known: the feed opens, each time.
    vi.advanceTimersByTime(1500);
    vi.useRealTimers();
    back.mockClear();
    for (const behind of [null, '/home']) {
      router.navigateByUrl.mockClear();
      navigationHistory.behind.set(behind);
      component.goBack();
      expect(router.navigateByUrl).toHaveBeenCalledWith('/feed');
    }
    expect(back).not.toHaveBeenCalled();
    navigationHistory.behind.set(null);
    back.mockRestore();
    fixture.destroy();
  });

  it('tells the same page apart from another, whatever the query', () => {
    expect(samePage('/feed?x=1', '/feed')).toBe(true);
    expect(samePage('/library/', '/library?tab=all')).toBe(true);
    expect(samePage('/home', '/feed')).toBe(false);
    expect(samePage(null, '/feed')).toBe(false);
  });

  it('goes back only to a path inside the app', async () => {
    const fixture = await render({ returnTo: '//evil.example' });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);

    (fixture.componentInstance as any).goBack();

    expect(router.navigateByUrl).not.toHaveBeenCalledWith('//evil.example');
    back.mockRestore();
    fixture.destroy();
  });
});
