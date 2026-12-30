import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  QueryList,
  ViewChild,
  ViewChildren,
  effect,
  untracked,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  type FeedFilter,
  LocalLibraryService,
  LocalSceneCard,
} from '../../core/api/local-library.service';
import { NavigationHistoryService } from '../../core/navigation/navigation-history.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import {
  type LocalSceneDetails,
  PlaybackService,
  type PlaybackInfo,
} from '../../core/api/playback.service';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { releaseVideo } from '../../core/playback/release-video.util';
import { formatTime } from '../watch/player.utils';
import { FeedFullVideo, sceneTimeForClip, startWithoutClip } from './feed-full-video';
import { FeedMemory } from './feed-memory';

/** How long a press on a clip lasts before it keeps watching the scene. */
const HOLD_MS = 450;

const SOUND_KEY = 'stashboard.feedSound';

/**
 * A full-screen, swipe-up feed of preview clips from your library, in random
 * order. Only the clip on screen plays. Keep watching (or holding the clip)
 * plays the scene itself right there, from about where the clip was; a scene
 * with no clip plays itself from its first chapter. Play opens the player.
 */
@Component({
  selector: 'app-feed-page',
  imports: [RouterLink],
  templateUrl: './feed-page.component.html',
  styleUrl: './feed-page.component.scss',
})
export class FeedPageComponent implements AfterViewInit, OnDestroy {
  private readonly library = inject(LocalLibraryService);
  private readonly router = inject(Router);
  private readonly appLock = inject(AppLockService);
  private readonly playback = inject(PlaybackService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly fullVideo = new FeedFullVideo(
    () => {
      const probe = document.createElement('video');
      return {
        canPlayType: (type) => probe.canPlayType(type),
        hlsJsSupported: typeof window !== 'undefined' && 'MediaSource' in window,
      };
    },
    () => this.appLock.locked(),
  );
  /** Bumped by each open and close, so an older one's answers are ignored. */
  private openToken = 0;
  private readonly infos = new Map<string, PlaybackInfo>();
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private holdStart: { x: number; y: number } | null = null;
  private observer: IntersectionObserver | null = null;
  private seed = newSeed();
  private page = 0;
  /** Bumped when the feed starts over (a new filter): older pages are dropped. */
  private loadToken = 0;
  /** Bumped only when the feed starts over (a new filter), unlike loadToken. */
  private feedSession = 0;
  /**
   * Each scene's rating saves, one at a time so Stash applies them in order:
   * the rating Stash last confirmed, whether one is saving, and the newest tap
   * waiting to go next (taps made meanwhile are merged into it).
   */
  private readonly ratingSaves = new Map<string, RatingSaves>();
  /** Counts finished rating saves, so a details read knows which landed after it began. */
  private savesDone = 0;
  /** Each scene's last saved rating, and when (in savesDone) it landed. */
  private readonly lastSaved = new Map<string, { rating: number | null; at: number }>();
  /** Scenes seen lately, held back until the rest have been shown. */
  private deferred: LocalSceneCard[] = [];
  private readonly memory = new FeedMemory();
  protected readonly watchLater = inject(WatchLaterService);
  private hasMore = true;

  @ViewChild('track') private trackRef?: ElementRef<HTMLElement>;
  @ViewChildren('slide') private slides?: QueryList<ElementRef<HTMLElement>>;

  protected readonly items = signal<LocalSceneCard[]>([]);
  protected readonly active = signal(0);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sound = signal(readSound());
  /** Scenes whose preview clip failed; they show the picture instead. */
  protected readonly failed = signal<ReadonlySet<string>>(new Set());
  /**
   * The slide playing its scene itself, not its clip: kept watching, or a
   * scene with no clip. One at a time, only the slide on screen.
   */
  protected readonly full = signal<{ id: string; reason: 'continue' | 'no-clip' } | null>(null);
  protected readonly fullLoading = signal(false);
  protected readonly fullPaused = signal(false);
  protected readonly fullTime = signal(0);
  protected readonly fullDuration = signal(0);
  /** Scenes whose video couldn't be played here either: their picture stays. */
  protected readonly unplayable = signal<ReadonlySet<string>>(new Set());
  /** What the feed is narrowed to, and the names to show for it. */
  protected readonly filter = signal<FeedFilter>({});
  protected readonly filterName = signal<string | null>(null);
  protected readonly menuOpen = signal(false);
  protected readonly hiddenCount = signal(0);
  /** The scene on screen's performers, tags and rating, read as it comes up. */
  protected readonly details = signal<LocalSceneDetails | null>(null);
  protected readonly starsOpen = signal(false);
  /** A scene just marked Not interested, and where it was, for Undo. */
  protected readonly justHidden = signal<{ item: LocalSceneCard; index: number } | null>(null);
  /** Bumped by each details read and each rating, so older answers are ignored. */
  private detailsToken = 0;
  /** Ids already in the feed or held back, so a page read again adds none twice. */
  private readonly known = new Set<string>();
  private justHiddenTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Outside the app shell: keep track of history from here too, so the
    // player opened from the feed knows the feed is behind it.
    inject(NavigationHistoryService).start();
    // The feed is outside the app shell: stop every clip when App Lock comes up.
    effect(() => {
      if (this.appLock.locked()) {
        this.slides?.forEach((slide) => slide.nativeElement.querySelector('video')?.pause());
      } else {
        untracked(() => this.startNoClipOnScreen());
      }
    });
  }

  ngAfterViewInit(): void {
    // Opened directly (not through the shell), App Lock still needs its status
    // to lock after the timeout.
    void this.appLock.refresh();
    this.watchLater.ensureLoaded();
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const index = Number((entry.target as HTMLElement).dataset['index']);
            if (!Number.isNaN(index)) {
              this.activate(index);
            }
          }
        }
      },
      { root: this.trackRef?.nativeElement ?? null, threshold: [0.6] },
    );
    this.slides?.changes.subscribe(() => this.observeSlides());
    this.loadMore();
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.cancelHold();
    if (this.justHiddenTimer) {
      clearTimeout(this.justHiddenTimer);
    }
    this.openToken += 1;
    this.fullVideo.stop();
    // Leaving the feed stops every clip in it, sound and all.
    this.trackRef?.nativeElement.querySelectorAll('video').forEach((video) => releaseVideo(video));
  }

  protected loadMore(): void {
    if (this.loading()) {
      return;
    }
    if (!this.hasMore) {
      // Everything else shown: now the ones seen lately.
      if (this.deferred.length > 0) {
        const later = this.deferred;
        this.deferred = [];
        this.items.update((items) => [...items, ...later]);
      }
      return;
    }
    const token = this.loadToken;
    this.loading.set(true);
    this.error.set(null);
    this.library.feed(this.page + 1, this.seed, this.filter()).subscribe({
      next: (result) => {
        if (token !== this.loadToken) {
          return;
        }
        this.page = result.page;
        this.hasMore = result.hasMore;
        const fresh: LocalSceneCard[] = [];
        for (const item of result.items) {
          if (this.memory.isHidden(item.id) || this.known.has(item.id)) {
            continue;
          }
          this.known.add(item.id);
          (this.memory.isSeen(item.id) ? this.deferred : fresh).push(item);
        }
        this.items.update((items) => [...items, ...fresh]);
        this.loading.set(false);
        // A page of only seen or hidden scenes: on to the next (or the held-back ones).
        if (this.items().length < this.active() + 4) {
          this.loadMore();
        }
      },
      error: () => {
        if (token !== this.loadToken) {
          return;
        }
        this.loading.set(false);
        this.error.set("Couldn't load your library. Check that Stash is running.");
      },
    });
  }

  /** Starts the feed over, narrowed to this (or everything). */
  protected applyFilter(filter: FeedFilter, name: string | null = null): void {
    this.menuOpen.set(false);
    this.starsOpen.set(false);
    this.closeFull();
    this.filter.set(filter);
    this.filterName.set(name);
    this.loadToken += 1;
    this.feedSession += 1;
    this.seed = newSeed();
    this.page = 0;
    this.hasMore = true;
    this.deferred = [];
    this.known.clear();
    this.justHidden.set(null);
    this.loading.set(false);
    this.items.set([]);
    this.active.set(0);
    this.details.set(null);
    if (this.trackRef) {
      this.trackRef.nativeElement.scrollTop = 0;
    }
    this.loadMore();
  }

  /** The title's words for what the feed shows. */
  protected filterLabel(): string {
    const filter = this.filter();
    if (this.filterName()) {
      return this.filterName()!;
    }
    if (filter.unwatched) {
      return 'Unwatched';
    }
    if (filter.minStars) {
      return `${filter.minStars}★ and up`;
    }
    return 'For you';
  }

  protected isPlainFilter(kind: 'all' | 'unwatched' | 'rated'): boolean {
    const filter = this.filter();
    const narrowed = !!(filter.performerId || filter.studioId || filter.tagId);
    if (kind === 'all') {
      return !narrowed && !filter.unwatched && !filter.minStars;
    }
    return kind === 'unwatched' ? !!filter.unwatched : !!filter.minStars;
  }

  private moveInMenu(direction: 1 | -1): void {
    const buttons = Array.from(
      this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.feed-menu button'),
    );
    if (buttons.length === 0) {
      return;
    }
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? (direction > 0 ? 0 : buttons.length - 1) : at + direction;
    buttons[(next + buttons.length) % buttons.length].focus();
  }

  protected toggleMenu(): void {
    this.hiddenCount.set(this.memory.hiddenCount);
    this.menuOpen.update((open) => !open);
  }

  /** More like this: the feed, narrowed to one performer, studio or tag. */
  protected moreLike(kind: 'performerId' | 'studioId' | 'tagId', id: string, name: string): void {
    this.applyFilter({ [kind]: id }, name);
  }

  protected toggleWatchLater(item: LocalSceneCard): void {
    this.watchLater.toggle(item.id).subscribe({ error: () => undefined });
  }

  protected stars(): number {
    const rating = this.details()?.rating100;
    return typeof rating === 'number' && rating > 0 ? Math.round(rating / 20) : 0;
  }

  /** Rates the scene on screen; its current star count again clears it. */
  protected rate(item: LocalSceneCard, stars: number): void {
    const details = this.details();
    if (details?.id !== item.id) {
      // Not read yet: the button waits for it.
      return;
    }
    const next = this.stars() === stars ? null : stars * 20;
    this.starsOpen.set(false);
    // This rating is now the newest word: older reads are ignored.
    this.detailsToken += 1;
    this.details.set({ ...details, rating100: next });
    const saves = this.ratingSaves.get(item.id) ?? {
      confirmed: details.rating100 ?? null,
      saving: false,
      sending: null,
      next: null,
    };
    this.ratingSaves.set(item.id, saves);
    const tap: RatingTap = { rating: next, pagesRead: this.page, session: this.feedSession };
    // Merged with a tap still waiting: the newest rating, the earliest pages.
    saves.next = saves.next
      ? { ...tap, pagesRead: Math.min(saves.next.pagesRead, tap.pagesRead) }
      : tap;
    if (!saves.saving) {
      this.sendRating(item.id, saves);
    }
  }

  /** Sends the scene's waiting rating; the next one waits until this one is done. */
  private sendRating(id: string, saves: RatingSaves): void {
    const tap = saves.next;
    if (!tap) {
      // All done.
      this.ratingSaves.delete(id);
      return;
    }
    saves.next = null;
    saves.saving = true;
    saves.sending = tap.rating;
    this.library.updateScene(id, { rating100: tap.rating }).subscribe({
      next: () => {
        saves.saving = false;
        saves.confirmed = tap.rating;
        this.savesDone += 1;
        this.lastSaved.set(id, { rating: tap.rating, at: this.savesDone });
        // The last one saved: show it, even if a details read since had the old one.
        const shown = this.details();
        if (!saves.next && shown?.id === id) {
          this.details.set({ ...shown, rating100: tap.rating });
        }
        const minStars = this.filter().minStars;
        // Below the Rated cut-off once saved: out of Stash's pages. A reread that
        // finds nothing moved adds nothing. A new filter since doesn't count.
        if (minStars && (tap.rating ?? 0) < minStars * 20 && tap.session === this.feedSession) {
          this.rereadAfterLeaving(tap.pagesRead);
        }
        this.sendRating(id, saves);
      },
      error: () => {
        saves.saving = false;
        // Not saved. With nothing newer waiting, show what Stash last confirmed.
        if (!saves.next) {
          const shown = this.details();
          if (shown?.id === id) {
            this.details.set({ ...shown, rating100: saves.confirmed });
          }
        }
        this.sendRating(id, saves);
      },
    });
  }

  /**
   * A saved rating took a scene out of the Rated feed, so every scene after it
   * moved up one place in Stash's pages. Reads again from the last page read
   * when it was rated (known ids keep anything from being added twice), and
   * drops any page asked for before the save, which could have skipped one.
   */
  private rereadAfterLeaving(pagesRead: number): void {
    // Even with no page read yet (an earlier rating's reread went back to the
    // start), a page asked for before this save is dropped.
    this.loadToken += 1;
    this.loading.set(false);
    this.page = Math.max(0, Math.min(this.page, pagesRead - 1));
    this.hasMore = true;
    if (this.items().length < this.active() + 4) {
      this.loadMore();
    }
  }

  /** Not interested: taken out of the feed on this device, and on to the next. */
  protected notInterested(item: LocalSceneCard): void {
    const index = this.items().findIndex((each) => each.id === item.id);
    this.memory.hide(item.id);
    if (index < 0) {
      return;
    }
    if (this.full()?.id === item.id) {
      this.closeFull();
    }
    this.justHidden.set({ item, index });
    if (this.justHiddenTimer) {
      clearTimeout(this.justHiddenTimer);
    }
    this.justHiddenTimer = setTimeout(() => this.justHidden.set(null), 5000);
    this.items.update((items) => items.filter((each) => each.id !== item.id));
    // The next scene takes its place (or the one before, if it was last).
    const next = Math.min(index, this.items().length - 1);
    if (next >= 0) {
      this.activate(next, true);
    } else {
      this.details.set(null);
      this.loadMore();
    }
  }

  protected undoHide(): void {
    const hidden = this.justHidden();
    this.justHidden.set(null);
    if (!hidden) {
      return;
    }
    this.memory.unhide(hidden.item.id);
    if (this.items().some((each) => each.id === hidden.item.id)) {
      return;
    }
    const index = Math.min(hidden.index, this.items().length);
    this.items.update((items) => [...items.slice(0, index), hidden.item, ...items.slice(index)]);
    this.activate(index, true);
  }

  /** Every scene marked Not interested comes back: the feed starts over with them. */
  protected showHiddenAgain(): void {
    this.memory.unhideAll();
    this.hiddenCount.set(0);
    this.applyFilter(this.filter(), this.filterName());
  }

  /** Clips near the one on screen get a video element; the rest stay pictures. */
  protected nearActive(index: number): boolean {
    return Math.abs(index - this.active()) <= 1;
  }

  protected previewUrl(item: LocalSceneCard): string {
    return `/api/playback/scenes/${encodeURIComponent(item.id)}/preview`;
  }

  protected onPreviewError(id: string): void {
    this.failed.update((set) => new Set([...set, id]));
    if (this.items()[this.active()]?.id === id) {
      this.startNoClipOnScreen();
    }
  }

  protected toggleSound(): void {
    const next = !this.sound();
    this.sound.set(next);
    try {
      localStorage.setItem(SOUND_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
    const video = this.videoAt(this.active());
    if (video) {
      video.muted = !next;
      void video.play().catch(() => undefined);
    }
  }

  protected step(direction: 1 | -1): void {
    const track = this.trackRef?.nativeElement;
    if (track) {
      track.scrollBy({ top: direction * track.clientHeight, behavior: 'smooth' });
    }
  }

  protected close(): void {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      void this.router.navigateByUrl('/home');
    }
  }

  protected formatDuration(seconds: number | null): string | null {
    if (!seconds) {
      return null;
    }
    const minutes = Math.round(seconds / 60);
    return minutes >= 60
      ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
      : `${Math.max(1, minutes)} min`;
  }

  /** Plays this slide's scene itself, from about where its clip was. */
  protected keepWatching(index: number): void {
    const item = this.items()[index];
    // Only the slide on screen (a hold may end after a scroll moved on).
    if (!item || index !== this.active() || this.full()?.id === item.id) {
      return;
    }
    const clip = this.videoAt(index);
    const startAt = clip ? sceneTimeForClip(clip.currentTime, clip.duration, item.duration) : 0;
    this.openFull(item, 'continue', startAt);
  }

  protected isFull(item: LocalSceneCard): boolean {
    return this.full()?.id === item.id;
  }

  /** Play opens the player where the feed got to, when it's playing the scene. */
  protected watchParams(item: LocalSceneCard): Record<string, string | number> {
    return this.isFull(item) && this.fullTime() > 0
      ? { returnTo: '/feed', t: Math.floor(this.fullTime()) }
      : { returnTo: '/feed' };
  }

  protected toggleFullPause(event?: Event): void {
    event?.stopPropagation();
    const video = this.videoAt(this.active());
    if (!video || !this.full()) {
      return;
    }
    if (video.paused) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }

  protected seekFull(event: MouseEvent): void {
    event.stopPropagation();
    const video = this.videoAt(this.active());
    const bar = event.currentTarget as HTMLElement;
    const duration = this.fullDuration();
    if (!video || !duration) {
      return;
    }
    const rect = bar.getBoundingClientRect();
    const share = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    video.currentTime = share * duration;
  }

  /** On the bar: ← and → move 10 seconds (the feed's own keys stay up/down). */
  protected seekFullKey(event: KeyboardEvent): void {
    const step = event.key === 'ArrowRight' ? 10 : event.key === 'ArrowLeft' ? -10 : 0;
    const video = this.videoAt(this.active());
    if (!step || !video) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    video.currentTime = Math.max(0, video.currentTime + step);
  }

  protected onFullTime(event: Event): void {
    const video = event.target as HTMLVideoElement;
    this.fullTime.set(video.currentTime);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      this.fullDuration.set(video.duration);
    }
  }

  protected onFullPlaying(): void {
    this.fullLoading.set(false);
    this.fullPaused.set(false);
  }

  protected onFullPause(): void {
    this.fullPaused.set(true);
  }

  protected onFullWaiting(): void {
    this.fullLoading.set(true);
  }

  /** Whole seconds, for the bar's slider values. */
  protected fullNow(): number {
    return Math.floor(this.fullTime());
  }

  protected fullMax(): number {
    return Math.floor(this.fullDuration());
  }

  protected fullText(): string {
    return `${formatTime(this.fullTime())} of ${formatTime(this.fullDuration())}`;
  }

  protected fullPercent(): number {
    const duration = this.fullDuration();
    return duration > 0 ? Math.min(100, (this.fullTime() / duration) * 100) : 0;
  }

  /** Holding a clip keeps watching it; a swipe (the finger moving) doesn't. */
  protected onClipDown(event: PointerEvent, index: number): void {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    this.cancelHold();
    this.holdStart = { x: event.clientX, y: event.clientY };
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.keepWatching(index);
    }, HOLD_MS);
  }

  protected onClipMove(event: PointerEvent): void {
    const start = this.holdStart;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      this.cancelHold();
    }
  }

  protected cancelHold(): void {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
    }
    this.holdTimer = null;
    this.holdStart = null;
  }

  private openFull(
    item: LocalSceneCard,
    reason: 'continue' | 'no-clip',
    startAt: number | null,
  ): void {
    this.fullVideo.stop();
    const token = ++this.openToken;
    const current = () => token === this.openToken && this.full()?.id === item.id;
    this.full.set({ id: item.id, reason });
    this.fullLoading.set(true);
    this.fullPaused.set(false);
    this.fullTime.set(startAt ?? 0);
    this.fullDuration.set(item.duration ?? 0);
    const begin = (info: PlaybackInfo) => {
      if (!current()) {
        return;
      }
      // After Angular swaps the clip for the scene's own <video>.
      setTimeout(() => {
        const index = this.items().findIndex((entry) => entry.id === item.id);
        const video = this.videoAt(index);
        if (!current() || !video) {
          return;
        }
        if (this.appLock.locked()) {
          // Held back by App Lock: back to the clip; unlocking starts a
          // scene with no clip again, and Keep watching is still there.
          this.closeFull();
          return;
        }
        video.muted = !this.sound();
        const started = this.fullVideo.start(video, info, startAt ?? startWithoutClip(info), {
          fail: () => current() && this.fullFailed(item.id, true),
          blocked: () => {
            if (current()) {
              this.fullLoading.set(false);
              this.fullPaused.set(true);
            }
          },
          muted: () => this.sound.set(false),
          // Back to the clip; unlocking starts a scene with no clip again.
          held: () => current() && this.closeFull(),
        });
        if (!started) {
          this.fullFailed(item.id, true);
        }
      });
    };
    const known = this.infos.get(item.id);
    // Its links are signed for a while: older ones are read again.
    if (known && known.expiresAt * 1000 > Date.now() + 60_000) {
      begin(known);
      return;
    }
    this.playback.getInfo(item.id).subscribe({
      next: (info) => {
        this.infos.set(item.id, info);
        begin(info);
      },
      // Couldn't be read just now: not unplayable, so it can be tried again.
      error: () => current() && this.fullFailed(item.id, false),
    });
  }

  /**
   * Back to the clip (or picture) after the scene itself didn't play.
   * `unplayable` only when every source failed; a failed lookup can retry.
   */
  private fullFailed(id: string, unplayable: boolean): void {
    if (unplayable) {
      this.unplayable.update((set) => new Set([...set, id]));
    }
    if (this.full()?.id !== id) {
      return;
    }
    this.closeFull();
    // The clip comes back paused: start it again if it's still on screen.
    setTimeout(() => {
      const index = this.items().findIndex((entry) => entry.id === id);
      if (index === this.active() && !this.full()) {
        this.playPreview(index);
      }
    });
  }

  private closeFull(): void {
    this.openToken += 1;
    this.fullVideo.stop();
    this.full.set(null);
    this.fullLoading.set(false);
    this.fullPaused.set(false);
  }

  /** The slide on screen, with no clip, plays its scene (after App Lock, say). */
  private startNoClipOnScreen(): void {
    const item = this.items()[this.active()];
    if (
      item &&
      this.failed().has(item.id) &&
      !this.unplayable().has(item.id) &&
      !this.isFull(item)
    ) {
      this.openFull(item, 'no-clip', null);
    }
  }

  /** Plays a slide's clip, with sound if allowed, muted if sound is refused. */
  private playPreview(index: number): void {
    const video = this.videoAt(index);
    if (!video || this.appLock.locked()) {
      return;
    }
    video.muted = !this.sound();
    void video.play().catch(() => {
      // Autoplay with sound was refused; fall back to muted.
      video.muted = true;
      this.sound.set(false);
      void video.play().catch(() => undefined);
    });
  }

  @HostListener('document:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    // While App Lock is up, keys belong to the lock screen.
    if (this.appLock.locked()) {
      return;
    }
    if (this.menuOpen() && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      // In the filter menu: move between its buttons, not the feed.
      event.preventDefault();
      this.moveInMenu(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'j') {
      event.preventDefault();
      this.step(1);
    } else if (event.key === 'ArrowUp' || event.key === 'k') {
      event.preventDefault();
      this.step(-1);
    } else if (event.key === 'm') {
      this.toggleSound();
    } else if (event.key === ' ' && this.full() && !onControl(event.target)) {
      event.preventDefault();
      this.toggleFullPause();
    } else if (event.key === 'Escape') {
      if (this.menuOpen() || this.starsOpen()) {
        this.menuOpen.set(false);
        this.starsOpen.set(false);
        return;
      }
      this.close();
    }
  }

  /** `again`: the slide at this index changed (one was taken out or put back). */
  private activate(index: number, again = false): void {
    if (!again && index === this.active() && this.videoAt(index)?.paused === false) {
      return;
    }
    this.active.set(index);
    if (again) {
      // Keep the slide on screen in view once the list has changed.
      setTimeout(() => this.slides?.get(index)?.nativeElement.scrollIntoView?.({ block: 'start' }));
    }
    this.cancelHold();
    this.starsOpen.set(false);
    const item = this.items()[index];
    if (item) {
      this.memory.markSeen(item.id);
      this.loadDetails(item.id);
    }
    // Swiped on: the scene playing itself goes back to being a clip.
    if (this.full() && this.full()?.id !== item?.id) {
      this.closeFull();
    }
    // No clip to show: the scene itself plays, from its first chapter.
    this.startNoClipOnScreen();
    // Let Angular render the video for the new slide, then play only it.
    setTimeout(() => {
      this.slides?.forEach((slide, slideIndex) => {
        const video = slide.nativeElement.querySelector('video');
        if (!video) {
          return;
        }
        if (slideIndex === index && this.full()) {
          // Started (and its sound set) by openFull.
          return;
        }
        if (slideIndex === index) {
          this.playPreview(index);
        } else {
          video.pause();
        }
      });
    });
    if (index >= this.items().length - 3) {
      this.loadMore();
    }
  }

  /** Its performers, tags and rating, for the slide on screen only. */
  private loadDetails(id: string): void {
    if (this.details()?.id === id) {
      return;
    }
    this.details.set(null);
    this.readDetails(id);
  }

  private readDetails(id: string): void {
    const token = ++this.detailsToken;
    const begun = this.savesDone;
    this.playback.getSceneDetails(id).subscribe({
      next: (details) => {
        if (token === this.detailsToken && this.items()[this.active()]?.id === id) {
          // A rating still saving, or saved since this read began, is newer than
          // what Stash had when it answered. A waiting clear (null) counts too.
          const saves = this.ratingSaves.get(id);
          const saved = this.lastSaved.get(id);
          const rating = saves
            ? saves.next
              ? saves.next.rating
              : saves.sending
            : saved && saved.at > begun
              ? saved.rating
              : details.rating100;
          this.details.set({ ...details, rating100: rating });
        }
      },
      error: () => {
        // Couldn't read it: show no details rather than a rating that may not be
        // Stash's. The star waits, and coming back to the scene reads it again.
        if (token === this.detailsToken && this.details()?.id === id) {
          this.details.set(null);
        }
      },
    });
  }

  private observeSlides(): void {
    if (!this.observer) {
      return;
    }
    this.observer.disconnect();
    this.slides?.forEach((slide) => this.observer?.observe(slide.nativeElement));
  }

  private videoAt(index: number): HTMLVideoElement | null {
    return this.slides?.get(index)?.nativeElement.querySelector('video') ?? null;
  }
}

function newSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

function readSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === '1';
  } catch {
    return false;
  }
}

/** Space on a focused button, link or the bar does what it does there. */
function onControl(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    !!target.closest('button, a, input, select, textarea, [role="slider"]')
  );
}

/** A rating tapped, and the feed as it stood then. */
interface RatingTap {
  rating: number | null;
  pagesRead: number;
  session: number;
}

interface RatingSaves {
  confirmed: number | null;
  saving: boolean;
  /** The rating being saved now. */
  sending: number | null;
  next: RatingTap | null;
}
