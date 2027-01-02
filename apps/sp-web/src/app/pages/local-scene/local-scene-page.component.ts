import { OrganizerApiService } from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SceneEditSheetComponent } from './scene-edit-sheet.component';
import { backLabelFor } from '../../core/navigation/back-label';
import { HistoryBackDirective } from '../../core/navigation/history-back.directive';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { GlassArtService } from '../../core/theme/glass-art.service';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Subject,
  Subscription,
  catchError,
  combineLatest,
  debounceTime,
  of,
  switchMap,
} from 'rxjs';
import {
  LocalSceneDetails,
  LocalSceneFile,
  PlaybackService,
  SceneMarker,
} from '../../core/api/playback.service';
import {
  LocalLibraryService,
  LocalSceneCard,
  LocalSceneUpdate,
} from '../../core/api/local-library.service';
import { SceneCardComponent } from '../../shared/scene-card/scene-card.component';
import { SceneEvidenceComponent } from '../../shared/scene-evidence/scene-evidence.component';
import { PlaybackSettingsService } from '../../core/playback/playback-settings.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { ClipPreviewComponent } from '../../shared/scene-card/clip-preview.component';

const DESCRIPTION_PREVIEW_LENGTH = 280;

/**
 * A scene from your own Stash library: what it is, who is in it, and a Play
 * button for the built-in player. Opened from Library and Home cards.
 */
@Component({
  selector: 'app-local-scene-page',
  imports: [
    SceneEditSheetComponent,
    HistoryBackDirective,
    RouterLink,
    SceneCardComponent,
    SceneEvidenceComponent,
    ClipPreviewComponent,
  ],
  templateUrl: './local-scene-page.component.html',
  styleUrl: './local-scene-page.component.scss',
})
export class LocalScenePageComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly playback = inject(PlaybackService);
  private readonly library = inject(LocalLibraryService);
  protected readonly watchLater = inject(WatchLaterService);
  private readonly organizer = inject(OrganizerApiService);
  private readonly notifications = inject(AppNotificationsService);
  /** Sending the scene's fingerprints to its stash-boxes. */
  protected readonly fingerprintBusy = signal(false);
  /** Counts sends and scene loads, so only the latest send touches the page. */
  private fingerprintRequest = 0;
  protected readonly watchLaterBusy = signal(false);
  /** Settings → Playback: off hides Play, Resume and chapter links. */
  protected readonly playbackOn = inject(PlaybackSettingsService).playbackEnabled;
  /** Settings → Playback: card previews also play each chapter's clip. */
  protected readonly previewsOn = inject(PlaybackSettingsService).previewsEnabled;
  private subscription: Subscription | null = null;
  private tagSearchSubscription: Subscription | null = null;
  private readonly tagQueries = new Subject<string>();
  private sceneId: string | null = null;

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly scene = signal<LocalSceneDetails | null>(null);
  private readonly glassArt = inject(GlassArtService).follow(() => this.scene()?.imageUrl);
  protected readonly descriptionExpanded = signal(false);
  protected readonly backPath = signal('/library');
  protected readonly backQueryParams = signal<Params>({});
  protected readonly backLabel = signal('Back to Library');
  /** Saving an edit (rating, watched, organized, tags). */
  protected readonly saving = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly related = signal<LocalSceneCard[]>([]);
  protected readonly editingTags = signal(false);
  /** The Edit sheet (title, date, studio, performers…) is open. */
  protected readonly editing = signal(false);
  /** The scene whose Edit sheet the link asked for (edit=1): opened once it's in. */
  private editFor: string | null = null;
  protected readonly tagQuery = signal('');
  protected readonly tagResults = signal<Array<{ id: string; name: string }>>([]);
  protected readonly watched = computed(() => (this.scene()?.playCount ?? 0) > 0);
  protected readonly markers = computed<SceneMarker[]>(() => this.scene()?.markers ?? []);

  protected readonly file = computed<LocalSceneFile | null>(() => this.scene()?.files[0] ?? null);
  protected readonly resumeAt = computed(() => {
    const scene = this.scene();
    if (!scene || scene.resumeTime < 5) {
      return 0;
    }
    // Nearly finished counts as watched; Play starts from the beginning again.
    const duration = scene.duration ?? 0;
    return duration > 0 && scene.resumeTime > duration - 15 ? 0 : scene.resumeTime;
  });
  protected readonly progressPercent = computed(() => {
    const duration = this.scene()?.duration ?? 0;
    const resume = this.resumeAt();
    return duration > 0 && resume > 0 ? Math.min(100, (resume / duration) * 100) : 0;
  });
  protected readonly ratingStars = computed(() => {
    const rating = this.scene()?.rating100;
    return typeof rating === 'number' && rating > 0 ? Math.round(rating / 20) : 0;
  });

  protected toggleWatchLater(sceneId: string): void {
    this.watchLaterBusy.set(true);
    this.watchLater.toggle(sceneId).subscribe({
      next: () => this.watchLaterBusy.set(false),
      error: () => {
        this.watchLaterBusy.set(false);
        this.actionError.set('Couldn’t change Watch later. Try again in a moment.');
      },
    });
  }

  /** Sends the scene's fingerprints to the stash-boxes it's matched to, as Stash's Tagger does. */
  protected sendFingerprints(sceneId: string): void {
    if (this.fingerprintBusy()) {
      return;
    }
    this.fingerprintBusy.set(true);
    this.actionError.set(null);
    // The page is reused for other scenes: an answer for one you left is
    // still said (it went to Stash), but never shown as this scene's error.
    // Counting requests, not scene ids, covers leaving and coming back.
    const request = ++this.fingerprintRequest;
    const stillHere = () => this.fingerprintRequest === request;
    this.organizer.submitFingerprints(sceneId).subscribe({
      next: ({ sent, failed }) => {
        if (stillHere()) {
          this.fingerprintBusy.set(false);
        }
        if (sent.length > 0) {
          this.notifications.success('Fingerprints sent', `Sent to ${sent.join(' and ')}.`);
        }
        for (const entry of failed) {
          this.notifications.error(`Not sent to ${entry.name}`, entry.reason);
        }
      },
      error: (error: unknown) => {
        if (!stillHere()) {
          return;
        }
        this.fingerprintBusy.set(false);
        const message =
          error instanceof HttpErrorResponse
            ? (error.error as { message?: unknown } | null)?.message
            : null;
        this.actionError.set(
          typeof message === 'string' && message
            ? message
            : 'Couldn’t send the fingerprints. Check that Stash is running.',
        );
      },
    });
  }

  ngOnInit(): void {
    this.watchLater.ensureLoaded();
    this.tagSearchSubscription = this.tagQueries
      .pipe(
        debounceTime(200),
        switchMap((query) =>
          query.trim().length === 0
            ? of([])
            : this.library.searchTags(query.trim()).pipe(catchError(() => of([]))),
        ),
      )
      .subscribe((tags) => {
        const current = new Set(this.scene()?.tags.map((tag) => tag.id) ?? []);
        this.tagResults.set(tags.filter((tag) => !current.has(tag.id)).slice(0, 8));
      });

    this.subscription = combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(
      ([params, query]) => {
        this.applyReturnTo(query.get('returnTo'));
        // The snapshot is current when either emits: on a move to another
        // scene, the new query arrives before the new path, and mustn't be
        // taken for the old scene's.
        const sceneId = (this.route.snapshot?.paramMap ?? params).get('sceneId')?.trim() ?? '';
        // From Downloads' "Find a match": the edit sheet, with Fill from StashDB.
        // Kept until that scene is in (dropping edit=1 doesn't cancel it).
        if (query.get('edit') === '1' && sceneId) {
          this.editFor = sceneId;
        } else if (this.editFor !== sceneId) {
          // Gone to another scene without asking for Edit: forget the old ask.
          this.editFor = null;
        }
        if (!sceneId) {
          this.error.set('Scene id is missing from the link.');
          this.loading.set(false);
          return;
        }
        if (sceneId !== this.sceneId) {
          this.sceneId = sceneId;
          this.load();
        } else if (this.editFor === sceneId && this.scene()?.id === sceneId) {
          this.openEditFromLink();
        }
      },
    );
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    this.tagSearchSubscription?.unsubscribe();
    // A late answer after you left mustn't open it (or change the address).
    this.editFor = null;
  }

  // ---------- organizing (saved to Stash) ----------

  /** Tapping the current star count clears the rating. */
  protected setRating(stars: number): void {
    const next = this.ratingStars() === stars ? null : stars * 20;
    this.save({ rating100: next }, (scene) => ({ ...scene, rating100: next }));
  }

  protected toggleOrganized(): void {
    const next = !(this.scene()?.organized ?? false);
    this.save({ organized: next }, (scene) => ({ ...scene, organized: next }));
  }

  protected toggleWatched(): void {
    const scene = this.scene();
    if (!scene || this.saving()) {
      return;
    }
    const watched = !this.watched();
    this.applyOptimistic(
      (current) => ({
        ...current,
        playCount: watched ? Math.max(1, current.playCount + 1) : 0,
        resumeTime: 0,
      }),
      this.library.setWatched(scene.id, watched),
    );
  }

  protected toggleTagEditing(): void {
    this.editingTags.update((value) => !value);
    this.tagQuery.set('');
    this.tagResults.set([]);
  }

  protected onTagQuery(value: string): void {
    this.tagQuery.set(value);
    this.tagQueries.next(value);
  }

  protected addTag(tag: { id: string; name: string }): void {
    const scene = this.scene();
    if (!scene || scene.tags.some((existing) => existing.id === tag.id)) {
      return;
    }
    const tags = [...scene.tags, tag];
    this.tagQuery.set('');
    this.tagResults.set([]);
    this.save({ tagIds: tags.map((entry) => entry.id) }, (current) => ({ ...current, tags }));
  }

  protected removeTag(tagId: string): void {
    const scene = this.scene();
    if (!scene) {
      return;
    }
    const tags = scene.tags.filter((tag) => tag.id !== tagId);
    this.save({ tagIds: tags.map((entry) => entry.id) }, (current) => ({ ...current, tags }));
  }

  /** Saved from the Edit sheet: Stash's answer is what's shown now. */
  protected onEdited(saved: LocalSceneDetails): void {
    // A save for a scene you've since left isn't shown on this one.
    if (saved.id !== this.sceneId) {
      return;
    }
    this.scene.set(saved);
    this.editing.set(false);
  }

  protected chapterQueryParams(marker: SceneMarker): Params {
    return { returnTo: this.router.url, t: Math.floor(marker.seconds) };
  }

  private save(
    update: LocalSceneUpdate,
    optimistic: (scene: LocalSceneDetails) => LocalSceneDetails,
  ): void {
    const scene = this.scene();
    if (!scene || this.saving()) {
      return;
    }
    this.applyOptimistic(optimistic, this.library.updateScene(scene.id, update));
  }

  /** Shows the change right away, then keeps what Stash saved (or undoes it). */
  private applyOptimistic(
    optimistic: (scene: LocalSceneDetails) => LocalSceneDetails,
    request: ReturnType<LocalLibraryService['updateScene']>,
  ): void {
    const before = this.scene();
    if (!before) {
      return;
    }
    this.saving.set(true);
    this.actionError.set(null);
    this.scene.set(optimistic(before));
    // The page is reused for other scenes: an answer for one you left is not shown.
    const stillHere = () => this.sceneId === before.id;
    request.subscribe({
      next: (saved) => {
        if (!stillHere()) {
          return;
        }
        this.scene.set(saved);
        this.saving.set(false);
      },
      error: (error: unknown) => {
        if (!stillHere()) {
          return;
        }
        this.scene.set(before);
        this.saving.set(false);
        const message =
          error instanceof HttpErrorResponse &&
          typeof (error.error as { message?: unknown } | null)?.message === 'string'
            ? (error.error as { message: string }).message
            : 'Check that Stash is running and try again.';
        this.actionError.set(`Couldn't save that to Stash. ${message}`);
      },
    });
  }

  /** Opens the edit sheet once, then drops edit=1 so Back doesn't reopen it. */
  private openEditFromLink(): void {
    this.editFor = null;
    this.editing.set(true);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { edit: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected load(): void {
    const sceneId = this.sceneId;
    if (!sceneId) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.descriptionExpanded.set(false);
    this.related.set([]);
    this.editingTags.set(false);
    this.editing.set(false);
    this.actionError.set(null);
    this.saving.set(false);
    // A send for the scene left keeps going, but isn't this scene's.
    this.fingerprintRequest++;
    this.fingerprintBusy.set(false);
    this.playback.getSceneDetails(sceneId).subscribe({
      next: (scene) => {
        // Tapping two related scenes quickly: only the last one counts.
        if (this.sceneId !== sceneId) {
          return;
        }
        this.scene.set(scene);
        this.loading.set(false);
        if (this.editFor === scene.id) {
          this.openEditFromLink();
        }
        this.library.related(scene.id).subscribe({
          next: (items) => {
            if (this.sceneId === scene.id) {
              this.related.set(items);
            }
          },
          error: () => this.related.set([]),
        });
      },
      error: (error: unknown) => {
        if (this.sceneId !== sceneId) {
          return;
        }
        this.scene.set(null);
        this.error.set(this.describeError(error));
        this.loading.set(false);
      },
    });
  }

  protected currentUrl(): string {
    return this.router.url;
  }

  protected watchQueryParams(fromStart = false): Params {
    return fromStart ? { returnTo: this.router.url, t: 0 } : { returnTo: this.router.url };
  }

  protected toggleDescription(): void {
    this.descriptionExpanded.update((value) => !value);
  }

  protected displayedDescription(text: string | null): string | null {
    if (!text) {
      return null;
    }
    if (this.descriptionExpanded() || text.length <= DESCRIPTION_PREVIEW_LENGTH) {
      return text;
    }
    return `${text.slice(0, DESCRIPTION_PREVIEW_LENGTH).trimEnd()}…`;
  }

  protected isLongDescription(text: string | null): boolean {
    return (text?.length ?? 0) > DESCRIPTION_PREVIEW_LENGTH;
  }

  protected formatTime(seconds: number | null | undefined): string {
    const total = Math.max(0, Math.floor(seconds ?? 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (value: number) => value.toString().padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
  }

  protected formatDuration(seconds: number | null | undefined): string | null {
    if (!seconds || seconds <= 0) {
      return null;
    }
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) {
      return `${Math.max(1, minutes)} min`;
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest > 0 ? `${hours} hr ${rest} min` : `${hours} hr`;
  }

  protected formatDate(value: string | null): string | null {
    if (!value) {
      return null;
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
      return value;
    }
    // setFullYear, not the constructor: that reads years 0–99 as 1900–1999.
    const date = new Date(2000, 0, 1);
    date.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /** "4K", "1080p" and so on, from the file's frame size. */
  protected resolutionLabel(file: LocalSceneFile | null): string | null {
    if (!file?.width || !file.height) {
      return null;
    }
    const lines = Math.min(file.width, file.height);
    if (lines >= 2100) {
      return '4K';
    }
    if (lines >= 1400) {
      return '1440p';
    }
    if (lines >= 1000) {
      return '1080p';
    }
    if (lines >= 700) {
      return '720p';
    }
    return `${lines}p`;
  }

  protected formatSize(bytes: number | null): string | null {
    if (!bytes || bytes <= 0) {
      return null;
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
  }

  protected formatBitRate(bitsPerSecond: number | null): string | null {
    if (!bitsPerSecond || bitsPerSecond <= 0) {
      return null;
    }
    const mbps = bitsPerSecond / 1_000_000;
    return mbps >= 1 ? `${mbps.toFixed(1)} Mbps` : `${Math.round(bitsPerSecond / 1000)} kbps`;
  }

  protected formatFrameRate(fps: number | null): string | null {
    return fps && fps > 0 ? `${Math.round(fps * 100) / 100} fps` : null;
  }

  protected upper(value: string | null): string | null {
    return value ? value.toUpperCase() : null;
  }

  protected initial(name: string): string {
    return name.trim().charAt(0).toUpperCase() || '?';
  }

  protected stars(): number[] {
    return [1, 2, 3, 4, 5];
  }

  private describeError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const message = (error.error as { message?: unknown } | null)?.message;
      if (typeof message === 'string' && message) {
        return message;
      }
      if (error.status === 404) {
        return 'That scene is not in your Stash library.';
      }
    }
    return 'Could not load this scene. Check that Stash is running and try again.';
  }

  private applyReturnTo(raw: string | null): void {
    const fallback = { path: '/library', params: {} as Params };
    let target = fallback;
    const trimmed = raw?.trim() ?? '';
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      try {
        const tree = this.router.parseUrl(trimmed);
        const segments = tree.root.children['primary']?.segments ?? [];
        const path = `/${segments.map((segment) => segment.path).join('/')}`;
        if (path !== '/') {
          target = { path, params: tree.queryParams };
        }
      } catch {
        target = fallback;
      }
    }
    this.backPath.set(target.path);
    this.backQueryParams.set(target.params);
    this.backLabel.set(backLabelFor(target.path));
  }
}
