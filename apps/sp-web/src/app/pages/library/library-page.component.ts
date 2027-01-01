import { SavedFiltersComponent } from '../../shared/saved-filters/saved-filters.component';
import { ImageObscurationToggleComponent } from '../../shared/image-obscuration-toggle/image-obscuration-toggle.component';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';
import {
  FilterChipComponent,
  FilterPanelDirective,
} from '../../shared/filter-bar/filter-chip.component';
import {
  FilterOption,
  FilterOptionsComponent,
} from '../../shared/filter-bar/filter-options.component';
import {
  SortChoice,
  facetOptions,
  pickedLabel,
  sortChoiceId,
  sortChoiceLabel,
  sortChoiceOptions,
} from '../../shared/filter-bar/filter-values';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  Subject,
  Subscription,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  of,
  switchMap,
} from 'rxjs';
import { Message } from 'primeng/message';
import {
  LIBRARY_RESOLUTION_CHOICES,
  LibraryResolution,
  LibraryService,
} from '../../core/api/library.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SelectionBarComponent } from '../../shared/selection-bar/selection-bar.component';
import { BulkEditSheetComponent } from './bulk-edit-sheet.component';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import {
  LibrarySceneItem,
  LibrarySceneSort,
  LibrarySortDirection,
  LibraryStudioOption,
  LibraryTagMatchMode,
  LibraryTagOption,
  LibraryKind,
} from '../../core/api/library.types';
import {
  SceneCardComponent,
  type SceneCardMenuAction,
} from '../../shared/scene-card/scene-card.component';
import {
  buildReadinessPageAlert,
  firstUseEmptyStateCopy,
  initialIndexingGuidance,
} from '../../shared/readiness/first-run-readiness.utils';
import { joinTagNames, splitTagNames } from '../../core/catalog/tag-names-param';

interface MultiSelectOption {
  label: string;
  value: string;
}

interface SelectedChip {
  id: string;
  label: string;
}

interface LibraryPageAlert {
  title: string;
  message: string;
}

/** This device's choice of one scene a row on phones. */
const ONE_COLUMN_KEY = 'sp-library-one-column';

function readOneColumn(): boolean {
  try {
    return localStorage.getItem(ONE_COLUMN_KEY) === '1';
  } catch {
    return false;
  }
}

@Component({
  selector: 'app-library-page',
  imports: [
    ImageObscurationToggleComponent,
    SkeletonComponent,
    RouterLink,
    FormsModule,
    Message,
    SceneCardComponent,
    SelectionBarComponent,
    BulkEditSheetComponent,
    FilterChipComponent,
    FilterPanelDirective,
    FilterOptionsComponent,
    SavedFiltersComponent,
  ],
  templateUrl: './library-page.component.html',
  styleUrl: './library-page.component.scss',
})
export class LibraryPageComponent implements OnInit, AfterViewInit, OnDestroy {
  /** The address settings a saved filter keeps. */
  protected readonly savedFilterKeys = [
    'kind',
    'query',
    'sort',
    'dir',
    'favoritePerformersOnly',
    'favoriteStudiosOnly',
    'favoriteTagsOnly',
    'resolution',
    'mode',
    'tags',
    'tagNames',
    'studios',
    'studioNames',
  ] as const;
  private static readonly PAGE_SIZE = 24;
  private static readonly SEARCH_DEBOUNCE_MS = 250;
  private static readonly DEFAULT_SORT: LibrarySceneSort = 'RELEASE_DATE';
  private static readonly DEFAULT_DIRECTION: LibrarySortDirection = 'DESC';
  private static readonly DEFAULT_TAG_MODE: LibraryTagMatchMode = 'OR';
  private static readonly DATE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  protected static readonly SORT_OPTIONS: Array<{
    value: LibrarySceneSort;
    label: string;
  }> = [
    { value: 'RELEASE_DATE', label: 'Release Date' },
    { value: 'PRODUCTION_DATE', label: 'Production Date' },
    { value: 'UPDATED_AT', label: 'Recently Updated' },
    { value: 'CREATED_AT', label: 'Recently Added' },
    { value: 'TITLE', label: 'Title' },
  ];
  protected static readonly TAG_MATCH_OPTIONS: Array<{
    value: LibraryTagMatchMode;
    label: string;
  }> = [
    { value: 'OR', label: 'OR (Any)' },
    { value: 'AND', label: 'AND (All)' },
  ];
  private readonly libraryService = inject(LibraryService);
  private readonly localLibrary = inject(LocalLibraryService);
  private readonly watchLater = inject(WatchLaterService);
  private readonly notifications = inject(AppNotificationsService);

  // ---------- picking scenes for bulk actions ----------

  protected readonly selecting = signal(false);
  /**
   * Phones: one scene a row instead of two. Only the card nearest the middle
   * of the screen plays its preview, so with two side by side the right-hand
   * ones never do. Kept on this device.
   */
  protected readonly oneColumn = signal(readOneColumn());

  protected toggleOneColumn(): void {
    const next = !this.oneColumn();
    this.oneColumn.set(next);
    try {
      localStorage.setItem(ONE_COLUMN_KEY, next ? '1' : '0');
    } catch {
      // Private browsing: it lasts until the page closes.
    }
  }
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly bulkBusy = signal(false);
  /** The destructive action waiting for its second tap. */
  protected readonly confirmBulk = signal<'remove' | 'delete' | null>(null);

  /** The bulk edit sheet, open on the scenes picked when it opened. */
  protected readonly bulkEditIds = signal<string[] | null>(null);

  protected openBulkEdit(): void {
    if (this.picked().size > 0 && !this.bulkBusy()) {
      this.bulkEditIds.set([...this.picked()].slice(0, 100));
    }
  }

  protected onBulkEdited(edited: number): void {
    this.bulkEditIds.set(null);
    this.notifications.success(
      edited === 1 ? 'Changed 1 scene' : `Changed ${edited} scenes`,
      'Saved to Stash. The library catches up in a minute.',
    );
    this.stopSelecting();
  }

  protected startSelecting(): void {
    this.selecting.set(true);
    this.picked.set(new Set());
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
    this.picked.set(new Set());
    this.confirmBulk.set(null);
  }

  protected isPicked(id: string): boolean {
    return this.picked().has(id);
  }

  protected togglePick(id: string): void {
    const next = new Set(this.picked());
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    this.picked.set(next);
    this.confirmBulk.set(null);
  }

  protected pickAll(): void {
    this.picked.set(new Set(this.items().map((item) => item.id)));
  }

  protected pickNone(): void {
    this.picked.set(new Set());
  }

  /** Runs one action on the picked scenes; removing or deleting needs a second tap. */
  protected runBulk(action: 'organize' | 'remove' | 'delete'): void {
    const ids = [...this.picked()];
    if (ids.length === 0 || this.bulkBusy()) {
      return;
    }
    if (action !== 'organize' && this.confirmBulk() !== action) {
      this.confirmBulk.set(action);
      setTimeout(() => {
        if (this.confirmBulk() === action) {
          this.confirmBulk.set(null);
        }
      }, 5000);
      return;
    }
    this.confirmBulk.set(null);
    this.bulkBusy.set(true);
    this.localLibrary.bulkScenes(action, ids.slice(0, 100)).subscribe({
      next: (result) => {
        this.bulkBusy.set(false);
        const done = result.done.length;
        const what =
          action === 'organize'
            ? `Marked ${done} organized`
            : action === 'remove'
              ? `Removed ${done} from Stash`
              : `Deleted ${done}`;
        if (result.failed.length) {
          this.notifications.error(
            `${what}, ${result.failed.length} didn’t work`,
            result.failed[0].reason,
          );
        } else {
          this.notifications.success(what, done === 1 ? '1 scene.' : `${done} scenes.`);
        }
        if (action !== 'organize') {
          const gone = new Set(result.done);
          this.items.update((items) => items.filter((item) => !gone.has(item.id)));
          this.total.update((total) => Math.max(0, total - gone.size));
        }
        this.stopSelecting();
      },
      error: (error: { error?: { message?: string } }) => {
        this.bulkBusy.set(false);
        this.notifications.error('That didn’t work', error?.error?.message ?? 'Try again.');
      },
    });
  }
  private readonly runtimeHealthService = inject(RuntimeHealthService);
  private readonly setupStatusStore = inject(SetupStatusStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly queryTerms = new Subject<string>();
  private readonly studioSearchTerms = new Subject<string>();
  private readonly tagSearchTerms = new Subject<string>();
  private querySubscription: Subscription | null = null;
  private studioSearchSubscription: Subscription | null = null;
  private tagSearchSubscription: Subscription | null = null;
  private queryParamSubscription: Subscription | null = null;
  private observer: IntersectionObserver | null = null;
  private sentinelElement: HTMLDivElement | null = null;
  private sentinelIntersecting = false;
  private feedVersion = 0;
  private pendingReload = false;
  private hasHydratedFromUrl = false;

  @ViewChild('loadMoreSentinel')
  set loadMoreSentinel(elementRef: ElementRef<HTMLDivElement> | undefined) {
    const nextElement = elementRef?.nativeElement ?? null;
    if (this.sentinelElement === nextElement) {
      return;
    }

    if (this.observer && this.sentinelElement) {
      this.observer.unobserve(this.sentinelElement);
    }

    this.sentinelElement = nextElement;

    if (this.observer && this.sentinelElement) {
      this.observer.observe(this.sentinelElement);
    }
  }

  protected readonly loading = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly loadMoreError = signal<string | null>(null);
  protected readonly total = signal(0);
  protected readonly page = signal(0);
  protected readonly hasMore = signal(true);
  protected readonly inFlight = signal(false);
  protected readonly latestSyncAt = signal<string | null>(null);
  protected readonly items = signal<LibrarySceneItem[]>([]);
  protected readonly queryTerm = signal('');
  protected readonly selectedSort = signal<LibrarySceneSort>(LibraryPageComponent.DEFAULT_SORT);
  protected readonly selectedDirection = signal<LibrarySortDirection>(
    LibraryPageComponent.DEFAULT_DIRECTION,
  );
  protected readonly favoritePerformersOnly = signal(false);
  protected readonly favoriteStudiosOnly = signal(false);
  protected readonly favoriteTagsOnly = signal(false);
  /** One quality only (from the Stats page's groups); null for all. */
  protected readonly resolution = signal<LibraryResolution | null>(null);
  /** Scenes or Movies ("kind=movies" in the address): split by Whisparr's movie folders. */
  protected readonly kind = signal<LibraryKind>('SCENES');
  /** Where Whisparr's movies are, as Stash sees it; null when Whisparr has none. */
  protected readonly movieFolder = signal<string | null | undefined>(undefined);
  /** False when Movies is empty because Whisparr isn't set up at all. */
  protected readonly whisparrReady = signal(true);
  protected readonly resolutionChoices: FilterOption[] = LIBRARY_RESOLUTION_CHOICES;
  protected readonly resolutionValue = computed(
    () =>
      LIBRARY_RESOLUTION_CHOICES.find((choice) => choice.id === this.resolution())?.label ?? null,
  );
  protected readonly resolutionPicked = computed(() => {
    const picked = this.resolution();
    return picked ? [picked] : [];
  });
  protected readonly selectedTagMode = signal<LibraryTagMatchMode>(
    LibraryPageComponent.DEFAULT_TAG_MODE,
  );
  protected readonly tagSearchTerm = signal('');
  protected readonly selectedTags = signal<LibraryTagOption[]>([]);
  protected readonly selectedTagIdsModel = signal<string[]>([]);
  protected readonly tagOptions = signal<LibraryTagOption[]>([]);
  protected readonly tagSelectOptions = signal<MultiSelectOption[]>([]);
  protected readonly tagSearchLoading = signal(false);
  protected readonly tagSearchError = signal<string | null>(null);
  protected readonly studioSearchTerm = signal('');
  protected readonly selectedStudios = signal<SelectedChip[]>([]);
  protected readonly studioSelectedIdsModel = signal<string[]>([]);
  protected readonly studioOptions = signal<LibraryStudioOption[]>([]);
  protected readonly studioSelectOptions = signal<MultiSelectOption[]>([]);
  protected readonly studioSearchLoading = signal(false);
  protected readonly studioSearchError = signal<string | null>(null);
  protected readonly sortOptions = LibraryPageComponent.SORT_OPTIONS;
  protected readonly tagMatchOptions = LibraryPageComponent.TAG_MATCH_OPTIONS;

  /** Sort and direction as one plain choice, for the filter bar. */
  private static readonly SORT_CHOICES: SortChoice<LibrarySceneSort>[] = [
    { label: 'Newest first', sort: 'RELEASE_DATE', direction: 'DESC' },
    { label: 'Oldest first', sort: 'RELEASE_DATE', direction: 'ASC' },
    { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
    { label: 'Recently updated', sort: 'UPDATED_AT', direction: 'DESC' },
    { label: 'Filmed, newest first', sort: 'PRODUCTION_DATE', direction: 'DESC' },
    { label: 'Title A to Z', sort: 'TITLE', direction: 'ASC' },
  ];
  protected readonly sortChoices = sortChoiceOptions(LibraryPageComponent.SORT_CHOICES);
  protected readonly sortValue = computed(() =>
    sortChoiceLabel(
      LibraryPageComponent.SORT_CHOICES,
      this.selectedSort(),
      this.selectedDirection(),
    ),
  );
  protected readonly sortPicked = computed(() => [
    sortChoiceId(this.selectedSort(), this.selectedDirection()),
  ]);

  /** Your most used categories and studios, with counts, before anything is typed. */
  private readonly topTags = signal<LibraryTagOption[]>([]);
  private readonly topStudios = signal<LibraryStudioOption[]>([]);
  protected readonly categoryValue = computed(() =>
    pickedLabel(this.selectedTags().map((tag) => tag.name)),
  );
  protected readonly studioValue = computed(() =>
    pickedLabel(this.selectedStudios().map((studio) => studio.label)),
  );
  protected readonly categoryChoices = computed<FilterOption[]>(() =>
    this.tagSearchTerm().trim()
      ? this.tagOptions().map((tag) => ({ id: tag.id, label: tag.name, count: tag.count }))
      : facetOptions(
          this.topTags().map((tag) => ({ ...tag, count: tag.count ?? 0 })),
          this.selectedTags(),
        ),
  );
  protected readonly studioChoices = computed<FilterOption[]>(() =>
    this.studioSearchTerm().trim()
      ? this.studioOptions().map((studio) => ({
          id: studio.id,
          label: studio.name,
          count: studio.count,
        }))
      : facetOptions(
          this.topStudios().map((studio) => ({ ...studio, count: studio.count ?? 0 })),
          this.selectedStudios().map((studio) => ({ id: studio.id, name: studio.label })),
        ),
  );

  protected onCategoriesPicked(ids: string[]): void {
    const known = new Map(this.tagOptions().map((tag) => [tag.id, tag]));
    for (const tag of this.topTags()) {
      if (!known.has(tag.id)) {
        known.set(tag.id, tag);
      }
    }
    this.tagOptions.set([...known.values()]);
    this.onTagSelectionChanged(ids);
  }

  protected onStudiosPicked(ids: string[]): void {
    const known = new Map(this.studioOptions().map((studio) => [studio.id, studio]));
    for (const studio of this.topStudios()) {
      if (!known.has(studio.id)) {
        known.set(studio.id, studio);
      }
    }
    this.studioOptions.set([...known.values()]);
    this.onStudioSelectionChanged(ids);
  }

  protected onSortPicked(ids: string[]): void {
    const choice = LibraryPageComponent.SORT_CHOICES.find(
      (option) => sortChoiceId(option.sort, option.direction) === ids[0],
    );
    if (
      !choice ||
      (choice.sort === this.selectedSort() && choice.direction === this.selectedDirection())
    ) {
      return;
    }
    this.selectedSort.set(choice.sort);
    this.selectedDirection.set(choice.direction);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  private loadTopOptions(): void {
    this.libraryService.searchTags('').subscribe({
      next: (tags) => this.topTags.set(tags),
      error: () => undefined,
    });
    this.libraryService.searchStudios('').subscribe({
      next: (studios) => this.topStudios.set(studios),
      error: () => undefined,
    });
  }
  protected readonly pageAlert = computed<LibraryPageAlert | null>(() => {
    const alert = buildReadinessPageAlert(
      'library',
      this.setupStatusStore.status(),
      this.runtimeHealthService.status(),
    );
    if (!alert) {
      return null;
    }

    const freshnessHint =
      alert.eyebrow === 'Can’t reach a service'
        ? this.latestSyncAt()
          ? ` Showing your library as of ${this.formatDateTime(this.latestSyncAt())}.`
          : ''
        : '';

    return {
      title: alert.title,
      message: `${alert.message}${freshnessHint}`,
    };
  });

  /** The card's ⋯ menu: save to, or remove from, Watch later. */
  protected cardActions(sceneId: string): SceneCardMenuAction[] {
    return this.watchLater.has(sceneId)
      ? [{ id: 'watch-later', label: 'Remove from Watch later', icon: 'pi pi-bookmark-fill' }]
      : [{ id: 'watch-later', label: 'Watch later', icon: 'pi pi-bookmark' }];
  }

  protected onCardAction(sceneId: string, action: string): void {
    if (action !== 'watch-later') {
      return;
    }
    const saved = this.watchLater.has(sceneId);
    this.watchLater.toggle(sceneId).subscribe({
      next: () =>
        this.notifications.success(saved ? 'Removed from Watch later' : 'Saved to Watch later'),
      error: () =>
        this.notifications.error("Couldn't change Watch later", 'Try again in a moment.'),
    });
  }

  ngOnInit(): void {
    this.watchLater.ensureLoaded();
    this.runtimeHealthService.ensureStarted();
    this.setupQuerySearch();
    this.setupStudioSearch();
    this.setupTagSearch();
    this.setupUrlStateSync();
    this.loadTopOptions();
  }

  ngAfterViewInit(): void {
    this.setupIntersectionObserver();
  }

  ngOnDestroy(): void {
    if (this.observer && this.sentinelElement) {
      this.observer.unobserve(this.sentinelElement);
    }
    this.observer?.disconnect();
    this.querySubscription?.unsubscribe();
    this.studioSearchSubscription?.unsubscribe();
    this.tagSearchSubscription?.unsubscribe();
    this.queryParamSubscription?.unsubscribe();
  }

  protected hasItems(): boolean {
    return this.items().length > 0;
  }

  protected retryInitialLoad(): void {
    if (this.inFlight()) {
      return;
    }

    this.error.set(null);
    this.loadNextPage();
  }

  protected retryLoadMore(): void {
    if (this.inFlight() || !this.hasMore()) {
      return;
    }

    this.loadMoreError.set(null);
    this.loadNextPage();
  }

  protected onQueryChanged(nextValue: string): void {
    const normalized = nextValue.trimStart();
    if (this.queryTerm() === normalized) {
      return;
    }

    this.queryTerm.set(normalized);
    this.syncUrlWithCurrentFilters(false);
    this.queryTerms.next(normalized);
  }

  protected onSortChanged(nextValue: string): void {
    if (
      nextValue !== 'UPDATED_AT' &&
      nextValue !== 'CREATED_AT' &&
      nextValue !== 'RELEASE_DATE' &&
      nextValue !== 'PRODUCTION_DATE' &&
      nextValue !== 'TITLE'
    ) {
      return;
    }

    if (this.selectedSort() === nextValue) {
      return;
    }

    this.selectedSort.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected onDirectionChanged(nextValue: string): void {
    if (nextValue !== 'ASC' && nextValue !== 'DESC') {
      return;
    }

    if (this.selectedDirection() === nextValue) {
      return;
    }

    this.selectedDirection.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected toggleSortDirection(): void {
    this.onDirectionChanged(this.selectedDirection() === 'ASC' ? 'DESC' : 'ASC');
  }

  protected sortDirectionIconClass(): string {
    return this.selectedDirection() === 'ASC'
      ? 'pi pi-sort-amount-up-alt'
      : 'pi pi-sort-amount-down-alt';
  }

  protected sortDirectionToggleLabel(): string {
    return this.selectedDirection() === 'ASC'
      ? 'Sort direction: ascending. Toggle to descending.'
      : 'Sort direction: descending. Toggle to ascending.';
  }

  protected hasActiveFilters(): boolean {
    return (
      this.queryTerm().trim().length > 0 ||
      this.selectedSort() !== LibraryPageComponent.DEFAULT_SORT ||
      this.selectedDirection() !== LibraryPageComponent.DEFAULT_DIRECTION ||
      this.favoritePerformersOnly() ||
      this.favoriteStudiosOnly() ||
      this.favoriteTagsOnly() ||
      this.resolution() !== null ||
      this.selectedTagMode() !== LibraryPageComponent.DEFAULT_TAG_MODE ||
      this.selectedTags().length > 0 ||
      this.selectedStudios().length > 0
    );
  }

  protected hasNarrowingFilters(): boolean {
    return this.activeFilterCount() > 0;
  }

  protected resetFilters(): void {
    if (!this.hasActiveFilters()) {
      return;
    }

    this.queryTerm.set('');
    this.selectedSort.set(LibraryPageComponent.DEFAULT_SORT);
    this.selectedDirection.set(LibraryPageComponent.DEFAULT_DIRECTION);
    this.favoritePerformersOnly.set(false);
    this.favoriteStudiosOnly.set(false);
    this.favoriteTagsOnly.set(false);
    this.resolution.set(null);
    this.selectedTagMode.set(LibraryPageComponent.DEFAULT_TAG_MODE);
    this.selectedTags.set([]);
    this.selectedTagIdsModel.set([]);
    this.tagSearchTerm.set('');
    this.tagOptions.set([]);
    this.tagSelectOptions.set([]);
    this.tagSearchError.set(null);
    this.selectedStudios.set([]);
    this.studioSelectedIdsModel.set([]);
    this.studioSearchTerm.set('');
    this.studioOptions.set([]);
    this.studioSelectOptions.set([]);
    this.studioSearchError.set(null);
    this.queryTerms.next('');
    this.tagSearchTerms.next('');
    this.studioSearchTerms.next('');
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected activeFilterCount(): number {
    return (
      (this.queryTerm().trim().length > 0 ? 1 : 0) +
      this.selectedStudios().length +
      this.selectedTags().length +
      (this.favoritePerformersOnly() ? 1 : 0) +
      (this.favoriteStudiosOnly() ? 1 : 0) +
      (this.favoriteTagsOnly() ? 1 : 0) +
      (this.resolution() ? 1 : 0)
    );
  }

  protected libraryStateLabel(): string {
    const total = this.total();
    const countLabel = this.hasNarrowingFilters()
      ? `${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'}`
      : `${total.toLocaleString()} scene${total === 1 ? '' : 's'}`;

    return countLabel;
  }

  /** Scenes or Movies: the address says which, so Back and links keep it. */
  protected showKind(kind: LibraryKind): void {
    if (kind === this.kind()) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { kind: kind === 'MOVIES' ? 'movies' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Movies are shown as posters, like a shelf of DVDs, not as scenes. */
  protected readonly showsPosters = computed(() => this.kind() === 'MOVIES');

  /**
   * The cards shown: a movie's picture is its poster (the Stash group's
   * front cover), or its own screenshot until the poster is there.
   */
  protected readonly cards = computed(() =>
    this.showsPosters()
      ? this.items().map((item) =>
          item.posterUrl
            ? { ...item, imageUrl: item.posterUrl, cardImageUrl: item.posterUrl }
            : item,
        )
      : this.items(),
  );

  /** Movies, while Whisparr has none: nothing can be told to be a movie. */
  protected readonly noMovieFolder = computed(
    () => this.kind() === 'MOVIES' && this.movieFolder() === null,
  );

  protected emptyStateTitle(): string {
    if (this.kind() === 'MOVIES' && !this.hasNarrowingFilters()) {
      return 'No movies in your library yet';
    }
    if (this.hasNarrowingFilters()) {
      return 'Nothing matches the current library view';
    }
    return this.latestSyncAt()
      ? 'No scenes in your library yet'
      : firstUseEmptyStateCopy('library').title;
  }

  protected emptyStateMessage(): string {
    if (this.kind() === 'MOVIES' && !this.hasNarrowingFilters()) {
      return 'No movies found here yet. A movie shows here once Whisparr downloads it into a folder of its own and Stash scans it; one kept straight in a root folder never does.';
    }
    if (this.hasNarrowingFilters()) {
      return 'Clear or adjust the current filters to bring local scenes back into view. If you just imported something, Stash or indexing may still be catching up.';
    }

    if (this.pageAlert()) {
      return 'This may be empty because Stash isn’t answering. Fix it in Settings → Integrations, then run Sync now in Settings → Indexing.';
    }

    if (this.latestSyncAt()) {
      return 'Stashboard didn’t find any scenes in Stash for this view. Once Stash has some, run Sync now in Settings → Indexing.';
    }

    return firstUseEmptyStateCopy('library').message;
  }

  protected indexingGuidance(): string {
    return initialIndexingGuidance();
  }

  protected queryFilterLabel(): string {
    return `Query: ${this.queryTerm().trim()}`;
  }

  protected clearQueryFilter(): void {
    this.onQueryChanged('');
  }

  protected clearStudioFilter(studioId: string): void {
    this.onStudioSelectionChanged(this.selectedStudioIds().filter((id) => id !== studioId));
  }

  protected clearTagFilter(tagId: string): void {
    this.onTagSelectionChanged(this.selectedTagIds().filter((id) => id !== tagId));
  }

  protected clearFavoritePerformersFilter(): void {
    this.onFavoritePerformersOnlyChanged(false);
  }

  protected clearFavoriteStudiosFilter(): void {
    this.onFavoriteStudiosOnlyChanged(false);
  }

  protected clearFavoriteTagsFilter(): void {
    this.onFavoriteTagsOnlyChanged(false);
  }

  protected onTagFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.tagSearchTerm.set(nextTerm);
    this.tagSearchTerms.next(nextTerm);
  }

  protected onStudioFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.studioSearchTerm.set(nextTerm);
    this.studioSearchTerms.next(nextTerm);
  }

  protected onTagFilterPanelHide(): void {
    this.onTagFilterChanged('');
  }

  protected onStudioFilterPanelHide(): void {
    this.onStudioFilterChanged('');
  }

  protected onFavoritePerformersOnlyChanged(nextValue: boolean): void {
    if (this.favoritePerformersOnly() === nextValue) {
      return;
    }

    this.favoritePerformersOnly.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected onFavoriteStudiosOnlyChanged(nextValue: boolean): void {
    if (this.favoriteStudiosOnly() === nextValue) {
      return;
    }

    this.favoriteStudiosOnly.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected onResolutionPicked(ids: string[]): void {
    const next = (ids[0] as LibraryResolution | undefined) ?? null;
    if (this.resolution() === next) {
      return;
    }
    this.resolution.set(next);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected onFavoriteTagsOnlyChanged(nextValue: boolean): void {
    if (this.favoriteTagsOnly() === nextValue) {
      return;
    }

    this.favoriteTagsOnly.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected studioSelectEmptyMessage(): string {
    if (this.studioSearchError()) {
      return this.studioSearchError() ?? 'Failed to load studio options.';
    }

    if (this.studioSearchTerm().trim().length === 0) {
      return 'Type to search local studios.';
    }

    return 'No matching studios.';
  }

  protected tagSelectEmptyMessage(): string {
    if (this.tagSearchError()) {
      return this.tagSearchError() ?? 'Failed to load tag options.';
    }

    if (this.tagSearchTerm().trim().length === 0) {
      return 'Type to search local tags.';
    }

    return 'No matching tags.';
  }

  protected onStudioSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.studioSelectedIdsModel.set(nextIds);

    const changed = !this.areStringArraysEqual(this.selectedStudioIds(), nextIds);
    if (!changed) {
      return;
    }

    const previousLabels = new Map(
      this.selectedStudios().map((studio) => [studio.id, studio.label]),
    );
    const currentLabels = new Map(this.studioOptions().map((option) => [option.id, option.name]));
    this.selectedStudios.set(
      nextIds.map((id) => ({
        id,
        label: currentLabels.get(id) ?? previousLabels.get(id) ?? id,
      })),
    );
    this.rebuildStudioSelectOptions(this.studioOptions());
    this.syncUrlWithCurrentFilters(false);
    this.resetFeedAndReload();
  }

  protected onTagSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.selectedTagIdsModel.set(nextIds);

    const previousTags = new Map(this.selectedTags().map((tag) => [tag.id, tag]));
    const currentTags = new Map(this.tagOptions().map((tag) => [tag.id, tag]));
    const nextSelected = nextIds
      .map((id) => currentTags.get(id) ?? previousTags.get(id))
      .filter((tag): tag is LibraryTagOption => Boolean(tag));
    const current = this.selectedTags();
    const changed =
      nextSelected.length !== current.length ||
      nextSelected.some((tag) => !this.isTagSelected(tag.id));

    this.selectedTags.set(nextSelected);
    this.rebuildTagSelectOptions(this.tagOptions());
    this.syncUrlWithCurrentFilters(false);

    if (!changed) {
      return;
    }

    this.resetFeedAndReload();
  }

  protected onTagMatchModeChanged(nextValue: string): void {
    if (nextValue !== 'OR' && nextValue !== 'AND') {
      return;
    }

    if (this.selectedTagMode() === nextValue) {
      return;
    }

    this.selectedTagMode.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    if (this.selectedTags().length > 0) {
      this.resetFeedAndReload();
    }
  }

  protected currentRouteUrl(): string {
    return this.router.url;
  }

  private formatDateTime(value: string | null): string {
    if (!value) {
      return 'Unknown';
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return value;
    }

    return LibraryPageComponent.DATE_TIME_FORMATTER.format(parsed);
  }

  private loadNextPage(): void {
    if (this.inFlight() || !this.hasMore()) {
      return;
    }

    const nextPage = this.page() + 1;
    const isInitialPage = nextPage === 1;
    const requestVersion = this.feedVersion;
    this.inFlight.set(true);

    if (isInitialPage) {
      this.loading.set(true);
      this.error.set(null);
    } else {
      this.loadingMore.set(true);
      this.loadMoreError.set(null);
    }

    this.libraryService
      .getScenesFeed(nextPage, LibraryPageComponent.PAGE_SIZE, {
        query: this.queryTerm().trim() || undefined,
        sort: this.selectedSort(),
        direction: this.selectedDirection(),
        tagIds: this.selectedTagIds(),
        tagMode: this.selectedTagMode(),
        studioIds: this.selectedStudioIds(),
        favoritePerformersOnly: this.favoritePerformersOnly(),
        favoriteStudiosOnly: this.favoriteStudiosOnly(),
        favoriteTagsOnly: this.favoriteTagsOnly(),
        resolution: this.resolution() ?? undefined,
        kind: this.kind(),
      })
      .pipe(
        finalize(() => {
          this.inFlight.set(false);

          if (requestVersion !== this.feedVersion) {
            if (this.pendingReload) {
              this.pendingReload = false;
              this.loadNextPage();
            }
            return;
          }

          if (isInitialPage) {
            this.loading.set(false);
          } else {
            this.loadingMore.set(false);
          }

          if (this.sentinelIntersecting && this.hasMore()) {
            this.loadNextPage();
          }
        }),
      )
      .subscribe({
        next: (response) => {
          if (requestVersion !== this.feedVersion) {
            return;
          }

          this.total.set(response.total);
          this.page.set(response.page);
          this.hasMore.set(response.hasMore);
          this.latestSyncAt.set(response.latestSyncAt);
          this.movieFolder.set(response.movieFolder);
          this.whisparrReady.set(response.whisparrReady !== false);
          this.items.update((current) =>
            isInitialPage ? response.items : [...current, ...response.items],
          );
        },
        error: (error) => {
          if (requestVersion !== this.feedVersion) {
            return;
          }

          if (isInitialPage) {
            this.error.set(
              this.describeFeedError(error, 'Failed to load the local library feed from the API.'),
            );
          } else {
            this.loadMoreError.set(
              this.describeFeedError(error, 'Failed to load more local library scenes.'),
            );
          }
        },
      });
  }

  private resetFeedAndReload(): void {
    this.feedVersion += 1;
    this.pendingReload = false;
    this.page.set(0);
    this.total.set(0);
    this.hasMore.set(true);
    this.latestSyncAt.set(null);
    this.items.set([]);
    this.loading.set(false);
    this.loadingMore.set(false);
    this.error.set(null);
    this.loadMoreError.set(null);
    if (this.inFlight()) {
      this.pendingReload = true;
      return;
    }

    this.loadNextPage();
  }

  private describeFeedError(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const message = error.error?.message;
      if (typeof message === 'string' && message.trim().length > 0) {
        return message;
      }

      if (Array.isArray(message) && message.length > 0) {
        return message.join(' ');
      }
    }

    return fallback;
  }

  private selectedTagIds(): string[] {
    return this.selectedTags().map((tag) => tag.id);
  }

  private selectedStudioIds(): string[] {
    return this.selectedStudios().map((studio) => studio.id);
  }

  private setupUrlStateSync(): void {
    this.queryParamSubscription = this.route.queryParamMap.subscribe((queryParamMap) => {
      const urlState = this.readUrlState(queryParamMap);
      const changed = this.applyUrlState(urlState);
      if (!this.hasHydratedFromUrl || changed) {
        this.hasHydratedFromUrl = true;
        this.resetFeedAndReload();
        return;
      }

      this.hasHydratedFromUrl = true;
    });
  }

  private readUrlState(queryParamMap: import('@angular/router').ParamMap): {
    query: string;
    sort: LibrarySceneSort;
    direction: LibrarySortDirection;
    favoritePerformersOnly: boolean;
    favoriteStudiosOnly: boolean;
    favoriteTagsOnly: boolean;
    resolution: LibraryResolution | null;
    kind: LibraryKind;
    mode: LibraryTagMatchMode;
    tagIds: string[];
    tagNamesById: Map<string, string>;
    studioIds: string[];
    studioNamesById: Map<string, string>;
  } {
    const query = queryParamMap.get('query')?.trim() ?? '';
    const sortParam = queryParamMap.get('sort');
    const sort: LibrarySceneSort =
      sortParam === 'UPDATED_AT' ||
      sortParam === 'CREATED_AT' ||
      sortParam === 'RELEASE_DATE' ||
      sortParam === 'PRODUCTION_DATE' ||
      sortParam === 'TITLE'
        ? sortParam
        : LibraryPageComponent.DEFAULT_SORT;
    const directionParam = queryParamMap.get('dir');
    const direction: LibrarySortDirection =
      directionParam === 'ASC' || directionParam === 'DESC'
        ? directionParam
        : LibraryPageComponent.DEFAULT_DIRECTION;
    const favoritePerformersOnly = ['1', 'true'].includes(
      queryParamMap.get('favoritePerformersOnly') ?? '',
    );
    const favoriteStudiosOnly = ['1', 'true'].includes(
      queryParamMap.get('favoriteStudiosOnly') ?? '',
    );
    const favoriteTagsOnly = ['1', 'true'].includes(queryParamMap.get('favoriteTagsOnly') ?? '');
    const resolutionParam = queryParamMap.get('resolution');
    const resolution =
      LIBRARY_RESOLUTION_CHOICES.find((choice) => choice.id === resolutionParam)?.id ?? null;
    const modeParam = queryParamMap.get('mode');
    const mode: LibraryTagMatchMode =
      modeParam === 'OR' || modeParam === 'AND' ? modeParam : LibraryPageComponent.DEFAULT_TAG_MODE;

    const rawTagIds = (queryParamMap.get('tags') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const rawTagNames = splitTagNames(queryParamMap.get('tagNames'));
    const tagNamesById = new Map<string, string>();
    rawTagIds.forEach((id, index) => {
      const name = rawTagNames[index];
      if (name) {
        tagNamesById.set(id, name);
      }
    });

    const rawStudioIds = (queryParamMap.get('studios') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const rawStudioNames = (queryParamMap.get('studioNames') ?? '')
      .split(',')
      .map((value) => value.trim());
    const studioNamesById = new Map<string, string>();
    rawStudioIds.forEach((id, index) => {
      const name = rawStudioNames[index];
      if (name) {
        studioNamesById.set(id, name);
      }
    });

    return {
      query,
      sort,
      direction,
      favoritePerformersOnly,
      favoriteStudiosOnly,
      favoriteTagsOnly,
      resolution: resolution as LibraryResolution | null,
      kind: queryParamMap.get('kind') === 'movies' ? 'MOVIES' : 'SCENES',
      mode,
      tagIds: this.dedupeStrings(rawTagIds),
      tagNamesById,
      studioIds: this.dedupeStrings(rawStudioIds),
      studioNamesById,
    };
  }

  private applyUrlState(state: {
    query: string;
    sort: LibrarySceneSort;
    direction: LibrarySortDirection;
    favoritePerformersOnly: boolean;
    favoriteStudiosOnly: boolean;
    favoriteTagsOnly: boolean;
    resolution: LibraryResolution | null;
    kind: LibraryKind;
    mode: LibraryTagMatchMode;
    tagIds: string[];
    tagNamesById: Map<string, string>;
    studioIds: string[];
    studioNamesById: Map<string, string>;
  }): boolean {
    const currentSelectedIds = this.selectedTagIds();
    const currentSelectedStudioIds = this.selectedStudioIds();
    const tagsChanged = !this.areStringArraysEqual(currentSelectedIds, state.tagIds);
    const studiosChanged = !this.areStringArraysEqual(currentSelectedStudioIds, state.studioIds);
    const changed =
      this.queryTerm() !== state.query ||
      this.selectedSort() !== state.sort ||
      this.selectedDirection() !== state.direction ||
      this.favoritePerformersOnly() !== state.favoritePerformersOnly ||
      this.favoriteStudiosOnly() !== state.favoriteStudiosOnly ||
      this.favoriteTagsOnly() !== state.favoriteTagsOnly ||
      this.resolution() !== state.resolution ||
      this.kind() !== state.kind ||
      this.selectedTagMode() !== state.mode ||
      tagsChanged ||
      studiosChanged;

    if (!changed) {
      return false;
    }

    this.queryTerm.set(state.query);
    this.selectedSort.set(state.sort);
    this.selectedDirection.set(state.direction);
    this.favoritePerformersOnly.set(state.favoritePerformersOnly);
    this.favoriteStudiosOnly.set(state.favoriteStudiosOnly);
    this.favoriteTagsOnly.set(state.favoriteTagsOnly);
    this.resolution.set(state.resolution);
    this.kind.set(state.kind);
    this.selectedTagMode.set(state.mode);
    this.selectedTagIdsModel.set(state.tagIds);

    if (tagsChanged) {
      const previousTags = new Map(this.selectedTags().map((tag) => [tag.id, tag]));
      this.selectedTags.set(
        state.tagIds.map((id) => ({
          id,
          name: state.tagNamesById.get(id) ?? previousTags.get(id)?.name ?? id,
        })),
      );
    }

    if (studiosChanged) {
      const previousStudios = new Map(
        this.selectedStudios().map((studio) => [studio.id, studio.label]),
      );
      this.selectedStudios.set(
        state.studioIds.map((id) => ({
          id,
          label: state.studioNamesById.get(id) ?? previousStudios.get(id) ?? id,
        })),
      );
      this.studioSelectedIdsModel.set(state.studioIds);
    }

    this.rebuildTagSelectOptions(this.tagOptions());
    this.rebuildStudioSelectOptions(this.studioOptions());
    return true;
  }

  private syncUrlWithCurrentFilters(replaceUrl: boolean): void {
    const next = {
      query: this.queryTerm().trim().length > 0 ? this.queryTerm().trim() : null,
      sort: this.selectedSort() === LibraryPageComponent.DEFAULT_SORT ? null : this.selectedSort(),
      dir:
        this.selectedDirection() === LibraryPageComponent.DEFAULT_DIRECTION
          ? null
          : this.selectedDirection(),
      favoritePerformersOnly: this.favoritePerformersOnly() ? '1' : null,
      favoriteStudiosOnly: this.favoriteStudiosOnly() ? '1' : null,
      favoriteTagsOnly: this.favoriteTagsOnly() ? '1' : null,
      resolution: this.resolution(),
      mode:
        this.selectedTagMode() === LibraryPageComponent.DEFAULT_TAG_MODE
          ? null
          : this.selectedTagMode(),
      tags: this.selectedTagIds().length > 0 ? this.selectedTagIds().join(',') : null,
      tagNames:
        this.selectedTags().length > 0
          ? joinTagNames(this.selectedTags().map((tag) => tag.name))
          : null,
      studios: this.selectedStudioIds().length > 0 ? this.selectedStudioIds().join(',') : null,
      studioNames:
        this.selectedStudios().length > 0
          ? this.selectedStudios()
              .map((studio) => studio.label.trim())
              .join(',')
          : null,
    };

    const current = this.route.snapshot.queryParamMap;
    if (
      (current.get('query') ?? null) === next.query &&
      (current.get('sort') ?? null) === next.sort &&
      (current.get('dir') ?? null) === next.dir &&
      (current.get('favoritePerformersOnly') ?? null) === next.favoritePerformersOnly &&
      (current.get('favoriteStudiosOnly') ?? null) === next.favoriteStudiosOnly &&
      (current.get('favoriteTagsOnly') ?? null) === next.favoriteTagsOnly &&
      (current.get('resolution') ?? null) === next.resolution &&
      (current.get('mode') ?? null) === next.mode &&
      (current.get('tags') ?? null) === next.tags &&
      (current.get('tagNames') ?? null) === next.tagNames &&
      (current.get('studios') ?? null) === next.studios &&
      (current.get('studioNames') ?? null) === next.studioNames
    ) {
      return;
    }

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: next,
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private setupQuerySearch(): void {
    this.querySubscription = this.queryTerms
      .pipe(
        map((value) => value.trim()),
        debounceTime(LibraryPageComponent.SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
      )
      .subscribe(() => {
        this.resetFeedAndReload();
      });
  }

  private setupTagSearch(): void {
    this.tagSearchSubscription = this.tagSearchTerms
      .pipe(
        map((value) => value.trim()),
        debounceTime(LibraryPageComponent.SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
        switchMap((query) => {
          if (!query) {
            this.tagOptions.set([]);
            this.tagSelectOptions.set(this.selectedTagsToSelectOptions());
            this.tagSearchError.set(null);
            return of<LibraryTagOption[]>([]);
          }

          this.tagSearchLoading.set(true);
          this.tagSearchError.set(null);

          return this.libraryService.searchTags(query).pipe(
            catchError(() => {
              this.tagSearchError.set('Failed to load tag options.');
              return of<LibraryTagOption[]>([]);
            }),
            finalize(() => {
              this.tagSearchLoading.set(false);
            }),
          );
        }),
      )
      .subscribe((options) => {
        this.tagOptions.set(options);
        this.rebuildTagSelectOptions(options);
      });
  }

  private setupStudioSearch(): void {
    this.studioSearchSubscription = this.studioSearchTerms
      .pipe(
        map((value) => value.trim()),
        debounceTime(LibraryPageComponent.SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
        switchMap((query) => {
          if (!query) {
            this.studioOptions.set([]);
            this.rebuildStudioSelectOptions([]);
            this.studioSearchError.set(null);
            return of<LibraryStudioOption[]>([]);
          }

          this.studioSearchLoading.set(true);
          this.studioSearchError.set(null);

          return this.libraryService.searchStudios(query).pipe(
            catchError(() => {
              this.studioSearchError.set('Failed to load studio options.');
              return of<LibraryStudioOption[]>([]);
            }),
            finalize(() => {
              this.studioSearchLoading.set(false);
            }),
          );
        }),
      )
      .subscribe((options) => {
        this.studioOptions.set(options);
        this.rebuildStudioSelectOptions(options);
      });
  }

  private selectedTagsToSelectOptions(): MultiSelectOption[] {
    return this.selectedTags().map((tag) => ({
      label: tag.name,
      value: tag.id,
    }));
  }

  private rebuildTagSelectOptions(searchResults: LibraryTagOption[]): void {
    const merged = new Map<string, MultiSelectOption>();

    for (const selected of this.selectedTags()) {
      merged.set(selected.id, {
        label: selected.name,
        value: selected.id,
      });
    }

    for (const tag of searchResults) {
      merged.set(tag.id, {
        label: tag.name,
        value: tag.id,
      });
    }

    this.tagSelectOptions.set([...merged.values()]);
  }

  private rebuildStudioSelectOptions(options: LibraryStudioOption[]): void {
    const merged = new Map<string, MultiSelectOption>();

    for (const selected of this.selectedStudios()) {
      merged.set(selected.id, {
        label: selected.label,
        value: selected.id,
      });
    }

    for (const option of options) {
      merged.set(option.id, {
        label: option.name,
        value: option.id,
      });
    }

    this.studioSelectOptions.set([...merged.values()]);
  }

  private isTagSelected(tagId: string): boolean {
    return this.selectedTags().some((tag) => tag.id === tagId);
  }

  private dedupeStrings(values: string[]): string[] {
    const deduped = new Set<string>();
    for (const value of values) {
      deduped.add(value);
    }
    return [...deduped];
  }

  private areStringArraysEqual(left: string[], right: string[]): boolean {
    if (left.length !== right.length) {
      return false;
    }

    for (let i = 0; i < left.length; i += 1) {
      if (left[i] !== right[i]) {
        return false;
      }
    }

    return true;
  }

  private setupIntersectionObserver(): void {
    if (!this.observer) {
      this.observer = new IntersectionObserver(
        (entries) => {
          const [entry] = entries;
          if (!entry) {
            return;
          }

          this.sentinelIntersecting = entry.isIntersecting;
          if (!entry.isIntersecting) {
            return;
          }

          if (this.inFlight() || !this.hasMore()) {
            return;
          }

          this.loadNextPage();
        },
        {
          root: null,
          rootMargin: '300px 0px',
          threshold: 0.01,
        },
      );
    }

    if (this.sentinelElement) {
      this.observer.observe(this.sentinelElement);
    }
  }
}
