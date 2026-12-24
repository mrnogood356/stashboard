import {
  type CatalogProviderType,
  integrationLabel,
  isCatalogProviderType,
} from '../../core/api/integrations.types';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { HideOwnedService, isOwned } from '../../core/preferences/hide-owned.service';
import { ImageObscurationToggleComponent } from '../../shared/image-obscuration-toggle/image-obscuration-toggle.component';
import { Observable } from 'rxjs';
import { GlassArtService } from '../../core/theme/glass-art.service';
import {
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  QueryList,
  ViewChild,
  ViewChildren,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MultiSelect } from 'primeng/multiselect';
import { Select } from 'primeng/select';
import {
  EMPTY,
  Subject,
  Subscription,
  catchError,
  debounceTime,
  filter,
  finalize,
  forkJoin,
  map,
  merge,
  of,
  switchMap,
  timeout,
} from 'rxjs';
import { DiscoverService } from '../../core/api/discover.service';
import {
  PerformerStudioOption,
  SceneFavoritesFilter,
  SceneFeedSort,
  SceneRequestContext,
  SceneTagMatchMode,
  SceneTagOption,
  SortDirection,
  isSceneStatusRequestable,
} from '../../core/api/discover.types';
import { HomeService } from '../../core/api/home.service';
import {
  HomeRailContentResponse,
  HomeRailConfig,
  HomeRailFormDraft,
  HomeRailItem,
  HomeRailSource,
  HomeStashSceneSort,
  HomeStashSceneRailConfig,
  HomeStashdbSceneRailConfig,
  HomeRailViewSummary,
  DEFAULT_HOME_ROW_DISPLAY,
  NO_SEE_ALL_ROW_KEYS,
  HomeRowDisplay,
  SaveHomeRailPayload,
} from '../../core/api/home.types';
import {
  catalogSortFor,
  chosenRowSort,
  librarySortFor,
  wantedSortFor,
} from '../../core/api/home-row-sort';
import { AuthStateStore } from '../../core/api/auth-state.store';
import { readUserCache, removeUserCache, writeUserCache } from '../../core/cache/user-cache';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import {
  SceneCardComponent,
  SceneCardMenuAction,
} from '../../shared/scene-card/scene-card.component';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { NeedsYouCardComponent } from './needs-you-card.component';
import { ProcessingCardComponent } from './processing-card.component';
import { HomeRowsEditorComponent } from './home-rows-editor.component';
import { SceneRequestModalComponent } from '../../shared/scene-request-modal/scene-request-modal.component';
import {
  buildReadinessPageAlert,
  firstUseEmptyStateCopy,
  initialIndexingGuidance,
} from '../../shared/readiness/first-run-readiness.utils';
import { joinTagNames } from '../../core/catalog/tag-names-param';
import { PlaybackSettingsService } from '../../core/playback/playback-settings.service';

type HomeRailView = HomeRailConfig & {
  pending: boolean;
  items: HomeRailItem[];
  error: string | null;
  seeAllLink: {
    path: '/library' | '/scenes' | '/acquisition' | '/calendar' | '/you-may-enjoy' | '/following';
    queryParams: Record<string, string>;
  } | null;
  summary: HomeRailViewSummary;
  /** How the row looks, with defaults filled in. */
  look: HomeRowDisplay;
};

/** One slide of the featured banner at the top of Home. */
interface FeaturedSlide {
  item: HomeRailItem;
  kicker: string;
  playId: string | null;
  detailsCommands: readonly unknown[] | null;
  resume: boolean;
}

const FEATURED_LIMIT = 5;
/** Home from an earlier visit is shown while it reloads, if not older than this. */
const HOME_CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Home left open (a tab, the phone app) checks for news this often, and when
 * you come back to it after at least this long away: a scene that was
 * downloading then is in your library now.
 */
const HOME_REFRESH_MS = 5 * 60_000;
const HOME_CACHE_RAILS_KEY = 'home.rails';
const homeCacheItemsKey = (railId: string) => `home.rail.${railId}`;
const FEATURED_INTERVAL_MS = 8000;

interface RailLoadResult {
  id: string;
  items: HomeRailItem[];
  error: string | null;
  /**
   * The row couldn't be loaded at all. Not set when it loaded with a note
   * instead of scenes ("Nothing … comes out soon"): that's its real content.
   */
  failed?: boolean;
  /** Which load of this row it answers; only the newest is shown. */
  load?: number;
}

interface RailContentState {
  itemsById: Record<string, HomeRailItem[]>;
  errorsById: Record<string, string>;
}

interface MultiSelectOption {
  label: string;
  value: string;
}

interface MultiSelectGroup {
  label: string;
  items: MultiSelectOption[];
}

type RailFavoritesOption = SceneFavoritesFilter | 'NONE';

@Component({
  selector: 'app-home-page',
  imports: [
    ImageObscurationToggleComponent,
    RouterLink,
    FormsModule,
    MultiSelect,
    Select,
    SceneCardComponent,
    SceneRequestModalComponent,
    NeedsYouCardComponent,
    ProcessingCardComponent,
    HomeRowsEditorComponent,
  ],
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
})
export class HomePageComponent implements OnInit, OnDestroy {
  private static readonly RAIL_LOAD_TIMEOUT_MS = 25_000;

  private static readonly SEARCH_DEBOUNCE_MS = 250;
  private static readonly DEFAULT_LIMIT = 16;
  private static readonly LIMIT_MIN = 6;
  private static readonly LIMIT_MAX = 30;
  private static readonly DEFAULT_SORT: SceneFeedSort = 'DATE';
  private static readonly DEFAULT_DIRECTION: SortDirection = 'DESC';
  private static readonly DEFAULT_TAG_MODE: SceneTagMatchMode = 'OR';

  protected static readonly SORT_OPTIONS: Array<{ value: SceneFeedSort; label: string }> = [
    { value: 'DATE', label: 'Release Date' },
    { value: 'TITLE', label: 'Title' },
    { value: 'TRENDING', label: 'Trending' },
    { value: 'CREATED_AT', label: 'Date added' },
    { value: 'UPDATED_AT', label: 'Date updated' },
  ];
  protected static readonly STASH_SORT_OPTIONS: Array<{
    value: HomeStashSceneSort;
    label: string;
  }> = [
    { value: 'CREATED_AT', label: 'Recently Added' },
    { value: 'UPDATED_AT', label: 'Recently Updated' },
    { value: 'TITLE', label: 'Title' },
  ];
  protected static readonly SOURCE_OPTIONS: Array<{ value: HomeRailSource; label: string }> = [
    { value: 'STASHDB', label: 'Catalog' },
    { value: 'STASH', label: 'Your library' },
  ];
  protected static readonly DIRECTION_OPTIONS: Array<{
    value: SortDirection;
    label: string;
  }> = [
    { value: 'DESC', label: 'Newest First' },
    { value: 'ASC', label: 'Oldest First' },
  ];
  protected static readonly FAVORITES_OPTIONS: Array<{
    value: RailFavoritesOption;
    label: string;
  }> = [
    { value: 'NONE', label: 'No Favorites Filter' },
    { value: 'ALL', label: 'All Favorites' },
    { value: 'PERFORMER', label: 'Favorite Performers' },
    { value: 'STUDIO', label: 'Favorite Studios' },
  ];
  protected static readonly TAG_MATCH_OPTIONS: Array<{
    value: SceneTagMatchMode;
    label: string;
  }> = [
    { value: 'OR', label: 'OR (Any)' },
    { value: 'AND', label: 'AND (All)' },
  ];

  private readonly discoverService = inject(DiscoverService);
  private readonly homeService = inject(HomeService);
  private readonly runtimeHealthService = inject(RuntimeHealthService);
  private readonly setupStatusStore = inject(SetupStatusStore);
  private readonly authState = inject(AuthStateStore);
  private readonly router = inject(Router);
  private readonly tagSearchTerms = new Subject<string>();
  private readonly studioSearchTerms = new Subject<string>();
  private loadSubscription: Subscription | null = null;
  private tagSearchSubscription: Subscription | null = null;
  private studioSearchSubscription: Subscription | null = null;
  private railFormMutationSubscription: Subscription | null = null;

  @ViewChildren('railViewport')
  private railViewports?: QueryList<ElementRef<HTMLDivElement>>;

  protected readonly loading = signal(false);
  protected readonly configError = signal<string | null>(null);
  protected readonly railConfigs = signal<HomeRailConfig[]>([]);
  protected readonly editorOpen = signal(false);

  protected readonly railFormOpen = signal(false);
  protected readonly editingRailId = signal<string | null>(null);
  protected readonly railFormSaving = signal(false);
  protected readonly railFormError = signal<string | null>(null);
  protected readonly railForm = signal<HomeRailFormDraft | null>(null);

  protected readonly tagSearchTerm = signal('');
  protected readonly tagSearchLoading = signal(false);
  protected readonly tagSearchError = signal<string | null>(null);
  protected readonly tagOptions = signal<SceneTagOption[]>([]);
  protected readonly tagSelectOptions = signal<MultiSelectOption[]>([]);
  protected readonly formTagSelectedIdsModel = signal<string[]>([]);

  protected readonly studioSearchTerm = signal('');
  protected readonly studioSearchLoading = signal(false);
  protected readonly studioSearchError = signal<string | null>(null);
  protected readonly studioOptions = signal<PerformerStudioOption[]>([]);
  protected readonly studioSelectOptions = signal<MultiSelectGroup[]>([]);
  protected readonly formStudioSelectedIdsModel = signal<string[]>([]);

  private readonly hideOwned = inject(HideOwnedService);
  /** How many times each row has been asked for, so an older answer is dropped. */
  private readonly railLoads = new Map<string, number>();
  /** One row's reload from the editor, cancelled by a newer one or by leaving Home. */
  private readonly rowLoadSubscriptions = new Map<string, Subscription>();
  /** Counts saves from the editor, so a row list asked for before one is dropped. */
  private rowEdits = 0;
  protected readonly railItemsById = signal<Record<string, HomeRailItem[]>>({});
  protected readonly railErrorsById = signal<Record<string, string>>({});
  protected readonly requestModalOpen = signal(false);
  protected readonly requestContext = signal<SceneRequestContext | null>(null);
  protected readonly pageAlert = computed(() =>
    buildReadinessPageAlert(
      'home',
      this.setupStatusStore.status(),
      this.runtimeHealthService.status(),
    ),
  );

  protected readonly sortOptions = HomePageComponent.SORT_OPTIONS;
  protected readonly stashSortOptions = HomePageComponent.STASH_SORT_OPTIONS;
  protected readonly directionOptions = HomePageComponent.DIRECTION_OPTIONS;
  protected readonly sourceOptions = HomePageComponent.SOURCE_OPTIONS;
  private readonly catalogBrowse = inject(CatalogBrowseService);
  /**
   * Which catalog a catalog row shows: the main one (MAIN) or another that's
   * ready to browse.
   */
  protected readonly catalogOptions = computed<Array<{ value: string; label: string }>>(() => {
    const instance = this.catalogBrowse.instanceKey();
    // A row saved on one catalog by name keeps it, even the main one's: that
    // stays put if the main catalog changes, unlike "Main catalog".
    const saved = this.railForm()?.catalog ?? null;
    const options = [
      { value: 'MAIN', label: `Main catalog (${this.catalogBrowse.instanceLabel()})` },
      ...this.catalogBrowse
        .options()
        .filter((option) => option.key !== instance || option.key === saved)
        .map((option) => ({ value: option.key, label: option.label })),
    ];
    if (saved && !options.some((option) => option.value === saved)) {
      options.push({ value: saved, label: integrationLabel(saved) });
    }
    return options;
  });
  protected readonly favoritesOptions = HomePageComponent.FAVORITES_OPTIONS;
  protected readonly tagMatchOptions = HomePageComponent.TAG_MATCH_OPTIONS;

  ngOnInit(): void {
    this.runtimeHealthService.ensureStarted();
    // Which catalogs a row can show.
    this.catalogBrowse.ensureLoaded();
    this.setupTagSearch();
    this.setupStudioSearch();
    this.loadHome();
    this.refreshWhileOpen();
  }

  private lastLoadedAt = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onVisibilityChange = () => this.refreshIfOld();

  /** Keeps an open Home current: on coming back to it, and every few minutes. */
  private refreshWhileOpen(): void {
    if (typeof document === 'undefined') {
      return;
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.scheduleRefresh();
  }

  /** The next check, counted from the last load rather than a fixed beat. */
  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    if (typeof document === 'undefined') {
      return;
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refreshIfOld();
      // Not refreshed (hidden, or a row being edited): look again later.
      if (!this.refreshTimer) {
        this.scheduleRefresh();
      }
    }, HOME_REFRESH_MS);
  }

  private refreshIfOld(): void {
    if (
      document.visibilityState !== 'visible' ||
      // Not while a row is being edited: its form would lose its place.
      this.railFormOpen() ||
      Date.now() - this.lastLoadedAt < HOME_REFRESH_MS
    ) {
      return;
    }
    this.loadHome();
  }

  private readonly localLibrary = inject(LocalLibraryService);
  private readonly notifications = inject(AppNotificationsService);
  /** Settings → Playback: off hides Play buttons and Continue Watching. */
  private readonly playbackSettings = inject(PlaybackSettingsService);

  protected readonly continueWatchingActions: readonly SceneCardMenuAction[] = [
    { id: 'remove', label: 'Remove from Continue Watching', icon: 'pi pi-times-circle' },
    { id: 'watched', label: 'Mark as watched', icon: 'pi pi-check' },
  ];

  /** Takes a scene off Continue Watching (forget the spot, or count it as watched). */
  protected onContinueWatchingAction(railId: string, sceneId: string, action: string): void {
    const request: Observable<unknown> =
      action === 'watched'
        ? this.localLibrary.setWatched(sceneId, true)
        : this.localLibrary.clearResume(sceneId);
    const before = this.railItemsById()[railId] ?? [];
    const index = before.findIndex((item) => item.id === sceneId);
    const removed = before[index];
    this.railItemsById.update((items) => ({
      ...items,
      [railId]: (items[railId] ?? []).filter((item) => item.id !== sceneId),
    }));
    this.saveRailItemsToCache(railId);
    request.subscribe({
      error: () => {
        // Put just this one back if Stash didn't save it; other removals stand.
        if (removed) {
          this.railItemsById.update((items) => {
            const current = [...(items[railId] ?? [])];
            // A refresh meanwhile may have brought it back already.
            if (current.some((item) => item.id === removed.id)) {
              return items;
            }
            current.splice(Math.min(index, current.length), 0, removed);
            return { ...items, [railId]: current };
          });
          this.saveRailItemsToCache(railId);
        }
        this.notifications.error("Couldn't update Stash", 'Try again in a moment.');
      },
    });
  }

  /** Up to five big slides: what you were watching, then new and unwatched scenes. */
  protected readonly featured = computed<FeaturedSlide[]>(() => {
    const rails = this.rails();
    const slides: FeaturedSlide[] = [];
    const seen = new Set<string>();
    const order: Array<[string | null, number]> = [
      ['CONTINUE_WATCHING', 2],
      ['RECENTLY_ADDED_LIBRARY', 2],
      ['UNWATCHED_LIBRARY', 2],
      [null, FEATURED_LIMIT],
    ];
    for (const [key, take] of order) {
      const candidates = rails.filter((rail) => (key ? rail.key === key : true));
      let taken = 0;
      for (const rail of candidates) {
        for (const item of rail.items) {
          if (slides.length >= FEATURED_LIMIT || taken >= take) {
            break;
          }
          if (seen.has(item.id) || !(item.imageUrl || item.cardImageUrl)) {
            continue;
          }
          seen.add(item.id);
          taken += 1;
          const local = item.source === 'STASH';
          slides.push({
            item,
            kicker: rail.title,
            playId: !this.playbackSettings.playbackEnabled()
              ? null
              : local
                ? item.id
                : (item.localSceneId ?? null),
            detailsCommands: local
              ? ['/library/scene', item.id]
              : this.isInternalSceneRoute(item)
                ? ['/scene', item.id]
                : null,
            resume: rail.key === 'CONTINUE_WATCHING' && (item.progress ?? 0) > 0,
          });
        }
      }
    }
    return slides;
  });
  protected readonly featuredIndex = signal(0);
  /**
   * Home keeps one scene's art behind the glass while it's open: not the
   * rotating slide, and not a new address each time watch progress bumps the
   * image's version. It moves on only when that scene leaves the featured list.
   */
  private homeArt: { id: string; url: string } | null = null;
  private readonly glassArt = inject(GlassArtService).follow(() => {
    const slides = this.featured();
    if (!this.homeArt || !slides.some((slide) => slide.item.id === this.homeArt?.id)) {
      const first = slides.find((slide) => slide.item.imageUrl ?? slide.item.cardImageUrl);
      const url = first?.item.imageUrl ?? first?.item.cardImageUrl;
      this.homeArt = first && url ? { id: first.item.id, url } : null;
    }
    return this.homeArt?.url;
  });
  private readonly injector = inject(Injector);
  private featuredTimer: ReturnType<typeof setInterval> | null = null;
  private featuredPaused = false;

  protected onFeaturedScroll(track: HTMLElement): void {
    const width = track.clientWidth || 1;
    const index = Math.round(track.scrollLeft / width);
    if (index !== this.featuredIndex()) {
      this.featuredIndex.set(index);
    }
  }

  protected showFeatured(track: HTMLElement, index: number, userAction = true): void {
    if (userAction) {
      this.featuredPaused = true;
    }
    const count = this.featured().length;
    if (count === 0) {
      return;
    }
    const target = ((index % count) + count) % count;
    track.scrollTo({ left: target * track.clientWidth, behavior: 'smooth' });
    this.featuredIndex.set(target);
  }

  protected pauseFeatured(): void {
    this.featuredPaused = true;
  }

  private featuredTrackEl: HTMLElement | null = null;

  @ViewChild('featuredTrack')
  private set featuredTrack(ref: ElementRef<HTMLElement> | undefined) {
    this.featuredTrackEl = ref?.nativeElement ?? null;
    if (this.featuredTrackEl) {
      this.startFeaturedRotation();
    }
  }

  /** Slowly moves through the featured slides until the user touches them. */
  private startFeaturedRotation(): void {
    if (this.featuredTimer || typeof window === 'undefined') {
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    this.featuredTimer = setInterval(() => {
      const track = this.featuredTrackEl;
      if (track?.isConnected && !this.featuredPaused && document.visibilityState === 'visible') {
        this.showFeatured(track, this.featuredIndex() + 1, false);
      }
    }, FEATURED_INTERVAL_MS);
  }

  ngOnDestroy(): void {
    if (this.featuredTimer) {
      clearInterval(this.featuredTimer);
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.loadSubscription?.unsubscribe();
    this.tagSearchSubscription?.unsubscribe();
    this.studioSearchSubscription?.unsubscribe();
    this.railFormMutationSubscription?.unsubscribe();
    for (const subscription of this.rowLoadSubscriptions.values()) {
      subscription.unsubscribe();
    }
    this.rowLoadSubscriptions.clear();
  }

  protected loadHome(): void {
    this.lastLoadedAt = Date.now();
    if (this.refreshTimer) {
      this.scheduleRefresh();
    }
    this.loadSubscription?.unsubscribe();
    this.configError.set(null);
    // Show Home from the last visit straight away, then refresh it in the background.
    const showingCache = this.restoreFromCache();
    this.loading.set(!showingCache);

    const editsBefore = this.rowEdits;
    this.loadSubscription = this.homeService
      .getRails()
      .pipe(
        map((rails) => this.sortRails(rails)),
        switchMap((rails) => {
          if (this.rowEdits !== editsBefore) {
            // A row was saved while this list was on its way, so it has the
            // old settings: ask again rather than put them back.
            queueMicrotask(() => this.loadHome());
            return EMPTY;
          }
          this.forgetMovedRows(rails);
          this.railConfigs.set(rails);
          writeUserCache(this.cacheUser(), HOME_CACHE_RAILS_KEY, rails);
          // Keep last visit's items until each rail's fresh ones arrive.
          const railIds = new Set(rails.map((rail) => rail.id));
          this.railItemsById.update((current) =>
            Object.fromEntries(Object.entries(current).filter(([id]) => railIds.has(id))),
          );
          this.railErrorsById.set({});
          // Show the page as soon as the rail list is known; each rail fills in on its own.
          this.loading.set(false);
          const enabledRails = rails.filter((rail) => rail.enabled);
          return enabledRails.length === 0
            ? of<RailLoadResult[]>([])
            : merge(...enabledRails.map((rail) => this.loadSingleRailSafe(rail)));
        }),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (result) => {
          if (Array.isArray(result)) {
            return;
          }
          this.applyRailResult(result);
        },
        error: () => {
          if (showingCache) {
            // Offline or slow: keep showing the last visit rather than an error.
            return;
          }
          this.configError.set('Home couldn’t load just now. Try again in a moment.');
          this.railConfigs.set([]);
        },
      });
  }

  /** Puts the last visit's rails on screen. True if there was anything to show. */
  private restoreFromCache(): boolean {
    const user = this.cacheUser();
    if (this.railConfigs().length > 0) {
      return true;
    }
    const rails = readUserCache<HomeRailConfig[]>(
      user,
      HOME_CACHE_RAILS_KEY,
      HOME_CACHE_MAX_AGE_MS,
    );
    if (!Array.isArray(rails) || rails.length === 0) {
      this.railItemsById.set({});
      this.railErrorsById.set({});
      return false;
    }

    const itemsById: Record<string, HomeRailItem[]> = {};
    for (const rail of rails) {
      const items = readUserCache<HomeRailItem[]>(
        user,
        homeCacheItemsKey(rail.id),
        HOME_CACHE_MAX_AGE_MS,
      );
      if (Array.isArray(items)) {
        itemsById[rail.id] = items;
      }
    }
    const sorted = this.sortRails(rails);
    this.railConfigs.set(sorted);
    this.railItemsById.set(itemsById);
    this.railErrorsById.set({});
    return true;
  }

  /**
   * Settings → Hidden → "Scenes you already have": a catalog row leaves out
   * scenes in your library. Library rows are your scenes, so they all stay.
   */
  private withoutOwned(items: HomeRailItem[]): HomeRailItem[] {
    return this.hideOwned.hideOwned()
      ? items.filter((item) => item.source === 'STASH' || !isOwned(item))
      : items;
  }

  private cacheUser(): string | null {
    const status = this.authState.status();
    return status?.authenticated ? status.username : null;
  }

  private saveRailItemsToCache(railId: string): void {
    const items = this.railItemsById()[railId];
    if (items && !(railId in this.railErrorsById())) {
      writeUserCache(this.cacheUser(), homeCacheItemsKey(railId), items);
    }
  }

  protected rails(): HomeRailView[] {
    const playback = this.playbackSettings.playbackEnabled();
    return this.railConfigs()
      .filter((rail) => rail.enabled && (playback || rail.key !== 'CONTINUE_WATCHING'))
      .map((rail) => ({
        ...rail,
        pending: !(rail.id in this.railItemsById()) && !(rail.id in this.railErrorsById()),
        items: this.withoutOwned(this.railItemsById()[rail.id] ?? []),
        error: this.railErrorsById()[rail.id] ?? null,
        seeAllLink: (rail.display?.seeAll ?? true) ? this.buildSeeAllLink(rail) : null,
        look: { ...DEFAULT_HOME_ROW_DISPLAY, ...(rail.display ?? {}) },
        summary: this.summarizeRail(rail),
      }));
  }

  protected showRail(rail: HomeRailView): boolean {
    return rail.pending || rail.items.length > 0 || rail.error !== null;
  }

  protected totalLoadedScenes(): number {
    return Object.values(this.railItemsById()).reduce(
      (total, items) => total + (items?.length ?? 0),
      0,
    );
  }

  protected activeRailCount(): number {
    return this.railConfigs().filter((rail) => rail.enabled).length;
  }

  protected customRailCount(): number {
    return this.railConfigs().filter((rail) => rail.kind === 'CUSTOM').length;
  }

  protected isNoRailsEnabledState(): boolean {
    return (
      !this.loading() &&
      !this.configError() &&
      this.railConfigs().length > 0 &&
      this.railConfigs().every((rail) => !rail.enabled)
    );
  }

  protected isPageEmptyState(): boolean {
    const enabledRails = this.rails();
    if (this.loading() || this.configError() || enabledRails.length === 0) {
      return false;
    }

    // Rows that came back with scenes aren't empty, even when every scene is
    // hidden as one you already have: that's said apart.
    return enabledRails.every(
      (rail) =>
        !rail.pending && (this.railItemsById()[rail.id] ?? []).length === 0 && rail.error === null,
    );
  }

  /** Every row came back, but each scene in them is one you have and hide. */
  protected isAllOwnedHiddenState(): boolean {
    const enabledRails = this.rails();
    if (this.loading() || this.configError() || enabledRails.length === 0) {
      return false;
    }
    return (
      !this.isPageEmptyState() &&
      enabledRails.every((rail) => !rail.pending && rail.items.length === 0 && rail.error === null)
    );
  }

  protected emptyStateTitle(): string {
    return firstUseEmptyStateCopy('home').title;
  }

  protected emptyStateMessage(): string {
    if (this.pageAlert()) {
      return 'Home rows may be empty because a service isn’t answering. Repair it in Settings → Integrations, then refresh Home.';
    }

    return firstUseEmptyStateCopy('home').message;
  }

  protected indexingGuidance(): string {
    return initialIndexingGuidance();
  }

  protected openEditor(): void {
    this.closeRailForm();
    this.editorOpen.set(true);
  }

  protected closeEditor(): void {
    this.closeRailForm();
    this.editorOpen.set(false);
  }

  /** The editor changed the rows' order, switches, or added or removed one. */
  protected onRowsChanged(rows: HomeRailConfig[]): void {
    this.rowEdits++;
    const sorted = this.sortRails(rows);
    this.forgetMovedRows(sorted);
    this.railConfigs.set(sorted);
    writeUserCache(this.cacheUser(), HOME_CACHE_RAILS_KEY, sorted);
    // Rows that just appeared (added or turned on) load their scenes now.
    const loaded = this.railItemsById();
    for (const row of sorted) {
      if (row.enabled && !(row.id in loaded) && !(row.id in this.railErrorsById())) {
        this.startRowLoad(row);
      }
    }
  }

  /** The editor changed how one row looks. */
  protected onRowChanged(row: HomeRailConfig): void {
    this.rowEdits++;
    const before = this.railConfigs().find((r) => r.id === row.id);
    this.railConfigs.update((rows) => rows.map((r) => (r.id === row.id ? row : r)));
    writeUserCache(this.cacheUser(), HOME_CACHE_RAILS_KEY, this.railConfigs());
    if (!before) {
      return;
    }
    if (this.rowScope(before) !== this.rowScope(row)) {
      // Moved to another catalog (in another browser): its scenes go.
      this.forgetRowItems(row.id);
      if (row.enabled) {
        this.startRowLoad(row);
      }
      return;
    }
    if (chosenRowSort(before) !== chosenRowSort(row)) {
      // The old scenes are in the old order: drop them, here and in the saved
      // copy, so the row waits for the new order and a failed load shows its
      // error instead of them, now or on a later visit.
      this.forgetRowItems(row.id);
    }
    if (rowLimit(before) !== rowLimit(row) || chosenRowSort(before) !== chosenRowSort(row)) {
      this.startRowLoad(row);
    }
  }

  protected openCreateRailForm(): void {
    this.editingRailId.set(null);
    this.railFormError.set(null);
    this.railForm.set(this.createEmptyRailForm());
    this.formTagSelectedIdsModel.set([]);
    this.formStudioSelectedIdsModel.set([]);
    this.tagSearchTerm.set('');
    this.studioSearchTerm.set('');
    this.rebuildRailFormTagSelectOptions([]);
    this.rebuildRailFormStudioSelectOptions([]);
    this.railFormOpen.set(true);
  }

  protected openEditRailForm(rail: HomeRailConfig): void {
    if (!rail.editable) {
      return;
    }

    this.editingRailId.set(rail.id);
    this.railFormError.set(null);
    const form = this.buildFormFromRail(rail);
    this.railForm.set(form);
    this.formTagSelectedIdsModel.set(form.selectedTags.map((tag) => tag.id));
    this.formStudioSelectedIdsModel.set(form.selectedStudios.map((studio) => studio.id));
    this.tagSearchTerm.set('');
    this.studioSearchTerm.set('');
    this.rebuildRailFormTagSelectOptions([]);
    this.rebuildRailFormStudioSelectOptions([]);
    this.railFormOpen.set(true);
  }

  protected closeRailForm(): void {
    this.railFormOpen.set(false);
    this.editingRailId.set(null);
    this.railFormError.set(null);
    this.railForm.set(null);
    this.formTagSelectedIdsModel.set([]);
    this.formStudioSelectedIdsModel.set([]);
    this.tagSearchTerm.set('');
    this.studioSearchTerm.set('');
    this.tagOptions.set([]);
    this.tagSelectOptions.set([]);
    this.studioOptions.set([]);
    this.studioSelectOptions.set([]);
    this.tagSearchError.set(null);
    this.studioSearchError.set(null);
  }

  protected saveRailForm(): void {
    const form = this.railForm();
    if (!form || this.railFormSaving()) {
      return;
    }

    const payload = this.buildRailPayload(form);
    if (!payload.title.trim()) {
      this.railFormError.set('Give the row a name.');
      return;
    }

    this.railFormMutationSubscription?.unsubscribe();
    this.railFormSaving.set(true);
    this.railFormError.set(null);

    const editingId = this.editingRailId();
    const request$ = editingId
      ? this.homeService.updateRail(editingId, payload)
      : this.homeService.createRail(payload);

    this.railFormMutationSubscription = request$
      .pipe(finalize(() => this.railFormSaving.set(false)))
      .subscribe({
        next: () => {
          this.closeRailForm();
          this.editorOpen.set(true);
          this.loadHome();
        },
        error: (error: { status?: number; error?: { message?: string | string[] } }) => {
          // A refusal (Home is full, a field it can't use) says why.
          const message = error?.status === 400 ? error.error?.message : undefined;
          this.railFormError.set(
            (Array.isArray(message) ? message[0] : message) ??
              'Couldn’t save this row. Try again in a moment.',
          );
        },
      });
  }

  protected updateRailForm<
    K extends keyof Pick<
      HomeRailFormDraft,
      | 'source'
      | 'title'
      | 'subtitle'
      | 'enabled'
      | 'sort'
      | 'direction'
      | 'titleQuery'
      | 'favorites'
      | 'tagMode'
      | 'favoritePerformersOnly'
      | 'favoriteStudiosOnly'
      | 'favoriteTagsOnly'
      | 'limit'
    >,
  >(field: K, value: HomeRailFormDraft[K]): void {
    this.railForm.update((current) => (current ? { ...current, [field]: value } : current));
  }

  /**
   * Picks the catalog a catalog row shows. Categories and studios belong to
   * one catalog, so the ones picked go.
   */
  protected updateRailCatalog(value: string): void {
    const catalog = isCatalogProviderType(value) ? value : null;
    this.railForm.update((current) =>
      current && current.catalog !== catalog
        ? { ...current, catalog, selectedTags: [], selectedStudios: [] }
        : current,
    );
    this.formTagSelectedIdsModel.set([]);
    this.formStudioSelectedIdsModel.set([]);
    this.tagOptions.set([]);
    this.studioOptions.set([]);
    this.rebuildRailFormTagSelectOptions([]);
    this.rebuildRailFormStudioSelectOptions([]);
    // Search what was typed again, in the new catalog.
    this.tagSearchTerms.next(this.tagSearchTerm());
    this.studioSearchTerms.next(this.studioSearchTerm());
  }

  /** A row's scene links open the scene in the catalog it came from. */
  protected sceneLinkParams(item: HomeRailItem): Record<string, string> | null {
    if (!this.isInternalSceneRoute(item)) {
      return null;
    }
    const params: Record<string, string> = { returnTo: this.currentRouteUrl() };
    if (item.source !== 'STASH' && item.source !== this.catalogBrowse.instanceKey()) {
      params['provider'] = item.source;
    }
    return params;
  }

  protected updateRailSource(nextSource: HomeRailSource): void {
    this.railForm.update((current) => {
      if (!current) {
        return current;
      }

      if (current.source === nextSource) {
        return current;
      }

      if (nextSource === 'STASH') {
        return {
          ...current,
          source: 'STASH',
          catalog: null,
          sort: 'CREATED_AT',
          titleQuery: '',
          favorites: 'NONE',
          tagMode: HomePageComponent.DEFAULT_TAG_MODE,
          favoritePerformersOnly: false,
          favoriteStudiosOnly: false,
          favoriteTagsOnly: false,
          selectedTags: [],
          selectedStudios: [],
        };
      }

      return {
        ...current,
        source: 'STASHDB',
        sort: 'DATE',
        titleQuery: '',
        favorites: current.favorites,
        favoritePerformersOnly: false,
        favoriteStudiosOnly: false,
        favoriteTagsOnly: false,
        selectedTags: [],
        selectedStudios: [],
      };
    });
    const updatedForm = this.railForm();
    this.formTagSelectedIdsModel.set(updatedForm?.selectedTags.map((tag) => tag.id) ?? []);
    this.formStudioSelectedIdsModel.set(
      updatedForm?.selectedStudios.map((studio) => studio.id) ?? [],
    );
    // The last search's results came from the other source.
    this.tagOptions.set([]);
    this.studioOptions.set([]);
    this.rebuildRailFormTagSelectOptions([]);
    this.rebuildRailFormStudioSelectOptions([]);
    this.tagSearchTerms.next(this.tagSearchTerm());
    this.studioSearchTerms.next(this.studioSearchTerm());
  }

  protected onRailFormTagSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.formTagSelectedIdsModel.set(nextIds);

    const previousTags = new Map((this.railForm()?.selectedTags ?? []).map((tag) => [tag.id, tag]));
    const currentTags = new Map(this.tagOptions().map((tag) => [tag.id, tag]));
    const nextSelected = nextIds
      .map((id) => currentTags.get(id) ?? previousTags.get(id))
      .filter((tag): tag is SceneTagOption => Boolean(tag));

    this.railForm.update((current) =>
      current
        ? {
            ...current,
            selectedTags: nextSelected,
          }
        : current,
    );
    this.rebuildRailFormTagSelectOptions(this.tagOptions());
  }

  protected onRailFormStudioSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.formStudioSelectedIdsModel.set(nextIds);

    const previousLabels = new Map(
      (this.railForm()?.selectedStudios ?? []).map((studio) => [studio.id, studio.label]),
    );
    const currentLabels = this.studioLabelMap();
    const nextSelected = nextIds.map((id) => ({
      id,
      label: currentLabels.get(id) ?? previousLabels.get(id) ?? id,
    }));

    this.railForm.update((current) =>
      current
        ? {
            ...current,
            selectedStudios: nextSelected,
          }
        : current,
    );
    this.rebuildRailFormStudioSelectOptions(this.studioOptions());
  }

  protected onRailFormTagFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.tagSearchTerm.set(nextTerm);
    this.tagSearchTerms.next(nextTerm);
  }

  protected onRailFormStudioFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.studioSearchTerm.set(nextTerm);
    this.studioSearchTerms.next(nextTerm);
  }

  protected onRailFormTagPanelHide(): void {
    this.onRailFormTagFilterChanged('');
  }

  protected onRailFormStudioPanelHide(): void {
    this.onRailFormStudioFilterChanged('');
  }

  protected tagSelectEmptyMessage(): string {
    if (this.tagSearchError()) {
      return this.tagSearchError() ?? 'Failed to load tag options.';
    }

    if (this.tagSearchTerm().trim().length === 0) {
      return this.isStashForm() ? 'Type to search local tags.' : 'Type to search tags.';
    }

    return 'No matching tags.';
  }

  protected studioSelectEmptyMessage(): string {
    if (this.studioSearchError()) {
      return this.studioSearchError() ?? 'Failed to load studio options.';
    }

    if (this.studioSearchTerm().trim().length === 0) {
      return this.isStashForm()
        ? 'Type to search local studios.'
        : 'Type to search studio networks.';
    }

    return 'No matching studios.';
  }

  protected currentRouteUrl(): string {
    return this.router.url;
  }

  protected isRequestable(item: HomeRailItem): boolean {
    return item.requestable && isSceneStatusRequestable(item.status);
  }

  protected openRequestModal(item: SceneRequestContext): void {
    this.requestContext.set(item);
    this.requestModalOpen.set(true);
  }

  protected onRequestModalClosed(): void {
    this.requestModalOpen.set(false);
  }

  protected onRequestSubmitted(stashId: string): void {
    this.railItemsById.update((current) => {
      const next: Record<string, HomeRailItem[]> = { ...current };
      for (const [railId, items] of Object.entries(current)) {
        next[railId] = items.map((item) =>
          item.id === stashId
            ? {
                ...item,
                requestable: false,
                status: { state: 'REQUESTED' },
              }
            : item,
        );
      }
      return next;
    });
    for (const railId of Object.keys(this.railItemsById())) {
      this.saveRailItemsToCache(railId);
    }
  }

  protected readonly skeletonRails = [0, 1, 2];
  protected readonly skeletonCards = [0, 1, 2, 3, 4, 5, 6];
  private readonly railEdges = signal<Record<string, { atStart: boolean; atEnd: boolean }>>({});

  protected canScrollRail(railId: string, direction: 'prev' | 'next'): boolean {
    const edges = this.railEdges()[railId];
    if (!edges) {
      return direction === 'next';
    }

    return direction === 'prev' ? !edges.atStart : !edges.atEnd;
  }

  protected updateRailEdges(railId: string, viewport: HTMLElement): void {
    const tolerance = 4;
    const atStart = viewport.scrollLeft <= tolerance;
    const atEnd = viewport.scrollLeft + viewport.clientWidth >= viewport.scrollWidth - tolerance;
    const current = this.railEdges()[railId];
    if (current && current.atStart === atStart && current.atEnd === atEnd) {
      return;
    }

    this.railEdges.update((edges) => ({ ...edges, [railId]: { atStart, atEnd } }));
  }

  protected scrollRail(railId: string, direction: 'prev' | 'next'): void {
    const viewport = this.findRailViewport(railId);
    if (!viewport) {
      return;
    }

    const delta = Math.max(viewport.clientWidth * 0.82, 320);
    viewport.scrollBy({
      left: direction === 'next' ? delta : -delta,
      behavior: 'smooth',
    });
  }

  protected sourceLabel(source: HomeRailSource): string {
    return source === 'STASH' ? 'Stash' : 'Catalog';
  }

  protected isStashRail(
    rail: HomeRailConfig,
  ): rail is Extract<HomeRailConfig, { source: 'STASH' }> {
    return rail.source === 'STASH';
  }

  protected isStashForm(): boolean {
    return this.railForm()?.source === 'STASH';
  }

  protected railFormSortOptions() {
    return this.isStashForm() ? this.stashSortOptions : this.sortOptions;
  }

  protected railFavoritesValue(rail: HomeRailConfig): string | null {
    return this.favoritesLabelForRail(rail);
  }

  protected railLocalFavoritesValue(rail: HomeRailConfig): string | null {
    return this.stashLocalFavoritesLabelForRail(rail);
  }

  protected railTagCount(rail: HomeRailConfig): number {
    return rail.config.tagIds.length;
  }

  protected railStudioCount(rail: HomeRailConfig): number {
    return rail.config.studioIds.length;
  }

  protected isInternalSceneRoute(item: HomeRailItem): boolean {
    return isCatalogProviderType(item.source);
  }

  private loadRailContent(rails: HomeRailConfig[]) {
    const enabledRails = rails.filter((rail) => rail.enabled);
    if (enabledRails.length === 0) {
      return of<RailContentState>({
        itemsById: {},
        errorsById: {},
      });
    }

    return forkJoin(enabledRails.map((rail) => this.loadSingleRailSafe(rail))).pipe(
      map((results) => {
        const itemsById: Record<string, HomeRailItem[]> = {};
        const errorsById: Record<string, string> = {};

        for (const result of results) {
          itemsById[result.id] = result.items;
          if (result.error) {
            errorsById[result.id] = result.error;
          }
        }

        return {
          itemsById,
          errorsById,
        } satisfies RailContentState;
      }),
    );
  }

  /** Reloads one row for the editor, dropping any reload of it still on its way. */
  private startRowLoad(row: HomeRailConfig): void {
    this.rowLoadSubscriptions.get(row.id)?.unsubscribe();
    this.rowLoadSubscriptions.set(
      row.id,
      this.loadSingleRailSafe(row).subscribe((result) => this.applyRailResult(result)),
    );
  }

  /** Loads one rail, never errors, and gives up after a timeout so one slow rail can't block Home. */
  private loadSingleRailSafe(rail: HomeRailConfig) {
    const load = (this.railLoads.get(rail.id) ?? 0) + 1;
    this.railLoads.set(rail.id, load);
    return this.loadSingleRail(rail).pipe(
      timeout({ first: HomePageComponent.RAIL_LOAD_TIMEOUT_MS }),
      map((response): RailLoadResult => ({ ...response, load })),
      catchError(() =>
        of<RailLoadResult>({
          id: rail.id,
          items: [],
          error: this.railLoadErrorMessage(rail),
          failed: true,
          load,
        }),
      ),
    );
  }

  private applyRailResult(result: RailLoadResult): void {
    if (result.load !== undefined && result.load !== this.railLoads.get(result.id)) {
      // A newer load of this row (a new sort or count) is on its way.
      return;
    }
    const shown = this.railItemsById()[result.id];
    if (result.failed && shown && this.withoutOwned(shown).length > 0) {
      // The refresh failed, but last visit's scenes are still worth showing.
      // A row that loaded empty, with a note, replaces them: what was there
      // has gone (a scene that came in, say).
      // (Not when they're all hidden as ones you have: then say it failed.)
      return;
    }
    this.keepAtStart(result.id);
    this.railItemsById.update((current) => ({ ...current, [result.id]: result.items }));
    if (result.error) {
      const error = result.error;
      this.railErrorsById.update((current) => ({ ...current, [result.id]: error }));
    } else {
      this.railErrorsById.update((current) => {
        if (!(result.id in current)) {
          return current;
        }
        const next = { ...current };
        delete next[result.id];
        return next;
      });
    }
    if (!result.failed) {
      // Kept for next visit, empty or not, so a row that's emptied out
      // doesn't come back from an older copy.
      writeUserCache(this.cacheUser(), homeCacheItemsKey(result.id), result.items);
    }
  }

  private railLoadErrorMessage(rail: HomeRailConfig): string {
    return `Unable to load ${rail.title.toLowerCase()} right now.`;
  }

  private loadSingleRail(rail: HomeRailConfig) {
    if (rail.source === 'STASH') {
      return this.homeService.getRailItems(rail.id).pipe(
        map((response: HomeRailContentResponse): RailLoadResult => ({
          id: rail.id,
          items: response.items,
          error: response.message,
        })),
      );
    }

    const chosen = catalogSortFor(chosenRowSort(rail));
    return this.discoverService
      .getScenesFeed(
        1,
        rowLimit(rail),
        chosen?.sort ?? rail.config.sort,
        chosen?.direction ?? rail.config.direction,
        rail.config.tagIds,
        rail.config.tagIds.length > 0 ? (rail.config.tagMode ?? 'OR') : undefined,
        rail.config.favorites ?? undefined,
        rail.config.studioIds,
        undefined,
        undefined,
        undefined,
        undefined,
        this.rowCatalog(rail),
      )
      .pipe(
        map((response): RailLoadResult => ({
          id: rail.id,
          items: response.items.map((item) => ({
            ...item,
            requestable: item.requestable,
            viewUrl: null,
          })),
          error: null,
        })),
      );
  }

  private buildSeeAllLink(rail: HomeRailConfig): {
    path: '/library' | '/scenes' | '/acquisition' | '/calendar' | '/you-may-enjoy' | '/following';
    queryParams: Record<string, string>;
  } | null {
    if (rail.key === 'STILL_WAITING') {
      const sort = wantedSortFor(chosenRowSort(rail));
      return { path: '/acquisition', queryParams: sort ? { sort } : {} };
    }

    if (rail.key === 'COMING_SOON') {
      return { path: '/calendar', queryParams: {} };
    }

    if (rail.key === 'YOU_MAY_ENJOY') {
      return { path: '/you-may-enjoy', queryParams: {} };
    }

    if (rail.key === 'FOLLOWING') {
      return { path: '/following', queryParams: { tab: 'recent' } };
    }

    if (rail.key && NO_SEE_ALL_ROW_KEYS.includes(rail.key)) {
      return null;
    }

    if (rail.source === 'STASHDB') {
      const chosen = catalogSortFor(chosenRowSort(rail));
      // A main row opens on the main catalog, not whichever Browse remembers,
      // so its link waits until the main catalog is known.
      const catalog = this.rowCatalog(rail) ?? this.catalogBrowse.instanceKey();
      if (!catalog) {
        return null;
      }
      return {
        path: '/scenes',
        queryParams: {
          ...(catalog ? { provider: catalog } : {}),
          ...this.buildDiscoverySeeAllQueryParams(rail.config),
          ...(chosen ? { sort: chosen.sort, dir: chosen.direction } : {}),
        },
      };
    }

    if (rail.source === 'STASH') {
      const chosen = librarySortFor(chosenRowSort(rail));
      return {
        path: '/library',
        queryParams: {
          ...this.buildLibrarySeeAllQueryParams(rail.config),
          ...(chosen ? { sort: chosen.sort, dir: chosen.direction } : {}),
        },
      };
    }

    return null;
  }

  private buildDiscoverySeeAllQueryParams(
    config: HomeStashdbSceneRailConfig,
  ): Record<string, string> {
    const params: Record<string, string> = {
      sort: config.sort,
      dir: config.direction,
    };

    if (config.favorites) {
      params['fav'] = config.favorites;
    }
    if (config.tagIds.length > 0) {
      params['tags'] = config.tagIds.join(',');
      params['tagNames'] = joinTagNames(config.tagNames);
      params['mode'] = config.tagMode ?? 'OR';
    }
    if (config.studioIds.length > 0) {
      params['studios'] = config.studioIds.join(',');
      params['studioNames'] = config.studioNames.join(',');
    }

    return params;
  }

  private buildLibrarySeeAllQueryParams(config: HomeStashSceneRailConfig): Record<string, string> {
    const params: Record<string, string> = {
      sort: config.sort,
      dir: config.direction,
    };

    if (config.titleQuery) {
      params['query'] = config.titleQuery;
    }
    if (config.tagIds.length > 0) {
      params['tags'] = config.tagIds.join(',');
      params['tagNames'] = joinTagNames(config.tagNames);
      params['mode'] = config.tagMode ?? 'OR';
    }
    if (config.studioIds.length > 0) {
      params['studios'] = config.studioIds.join(',');
      params['studioNames'] = config.studioNames.join(',');
    }
    if (config.favoritePerformersOnly) {
      params['favoritePerformersOnly'] = '1';
    }
    if (config.favoriteStudiosOnly) {
      params['favoriteStudiosOnly'] = '1';
    }
    if (config.favoriteTagsOnly) {
      params['favoriteTagsOnly'] = '1';
    }

    return params;
  }

  private summarizeRail(rail: HomeRailConfig): HomeRailViewSummary {
    return {
      sortLabel: this.sortLabelForRail(rail),
      favoritesLabel: this.favoritesLabelForRail(rail),
      stashLocalFavoritesLabel: this.stashLocalFavoritesLabelForRail(rail),
      titleQueryLabel: this.titleQueryLabelForRail(rail),
      tagCount: rail.config.tagIds.length,
      studioCount: rail.config.studioIds.length,
      limit: rail.config.limit,
    };
  }

  private sortRails(rails: HomeRailConfig[]): HomeRailConfig[] {
    return [...rails].sort((left, right) => left.sortOrder - right.sortOrder);
  }

  private cloneRails(rails: HomeRailConfig[]): HomeRailConfig[] {
    return rails.map((rail): HomeRailConfig => {
      switch (rail.source) {
        case 'STASHDB':
          return {
            ...rail,
            config: {
              ...rail.config,
              tagIds: [...rail.config.tagIds],
              tagNames: [...rail.config.tagNames],
              studioIds: [...rail.config.studioIds],
              studioNames: [...rail.config.studioNames],
            },
          };
        case 'STASH':
          return {
            ...rail,
            config: {
              ...rail.config,
              tagIds: [...rail.config.tagIds],
              tagNames: [...rail.config.tagNames],
              studioIds: [...rail.config.studioIds],
              studioNames: [...rail.config.studioNames],
            },
          };
      }
    });
  }

  /** The catalog a catalog row shows, when it's not the main one. */
  /**
   * Rows whose scenes now come from somewhere else (another catalog, saved
   * here or in another browser) drop the old scenes, even if their reload fails.
   */
  private forgetMovedRows(rails: HomeRailConfig[]): void {
    const before = new Map(this.railConfigs().map((rail) => [rail.id, rail]));
    for (const rail of rails) {
      const previous = before.get(rail.id);
      if (previous && this.rowScope(previous) !== this.rowScope(rail)) {
        this.forgetRowItems(rail.id);
      }
    }
  }

  /**
   * Drops a row's scenes and error, here and in the saved copy, so it loads
   * afresh and a failed load shows its error. A reload of the row still on
   * its way can't put them back.
   */
  private forgetRowItems(id: string): void {
    this.rowLoadSubscriptions.get(id)?.unsubscribe();
    this.rowLoadSubscriptions.delete(id);
    this.railLoads.set(id, (this.railLoads.get(id) ?? 0) + 1);
    this.railItemsById.update((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    this.railErrorsById.update((current) => {
      if (!(id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[id];
      return next;
    });
    removeUserCache(this.cacheUser(), homeCacheItemsKey(id));
  }

  /** Where a row's scenes come from: the library or one catalog. */
  private rowScope(rail: HomeRailConfig): string {
    return rail.source === 'STASH' ? 'STASH' : (this.rowCatalog(rail) ?? 'MAIN');
  }

  private rowCatalog(rail: HomeRailConfig): CatalogProviderType | null {
    return this.isStashdbConfig(rail.config) ? (rail.config.catalog ?? null) : null;
  }

  private buildFormFromRail(rail: HomeRailConfig): HomeRailFormDraft {
    const config = rail.config;
    return {
      title: rail.title,
      subtitle: rail.subtitle ?? '',
      enabled: rail.enabled,
      source: rail.source,
      catalog: this.isStashdbConfig(config) ? (config.catalog ?? null) : null,
      sort: config.sort,
      direction: config.direction,
      titleQuery: this.isStashConfig(config) ? (config.titleQuery ?? '') : '',
      favorites: this.isStashdbConfig(config) ? (config.favorites ?? 'NONE') : 'NONE',
      tagMode: config.tagMode ?? HomePageComponent.DEFAULT_TAG_MODE,
      favoritePerformersOnly: this.isStashConfig(config) ? config.favoritePerformersOnly : false,
      favoriteStudiosOnly: this.isStashConfig(config) ? config.favoriteStudiosOnly : false,
      favoriteTagsOnly: this.isStashConfig(config) ? config.favoriteTagsOnly : false,
      limit: config.limit,
      selectedTags: config.tagIds
        ? config.tagIds.map((id, index) => ({
            id,
            name: config.tagNames[index] ?? id,
            description: null,
            aliases: [],
          }))
        : [],
      selectedStudios: config.studioIds
        ? config.studioIds.map((id, index) => ({
            id,
            label: config.studioNames[index] ?? id,
          }))
        : [],
    };
  }

  private createEmptyRailForm(): HomeRailFormDraft {
    return {
      title: '',
      subtitle: '',
      enabled: true,
      source: 'STASHDB',
      catalog: null,
      sort: HomePageComponent.DEFAULT_SORT,
      direction: HomePageComponent.DEFAULT_DIRECTION,
      titleQuery: '',
      favorites: 'NONE',
      tagMode: HomePageComponent.DEFAULT_TAG_MODE,
      favoritePerformersOnly: false,
      favoriteStudiosOnly: false,
      favoriteTagsOnly: false,
      limit: HomePageComponent.DEFAULT_LIMIT,
      selectedTags: [],
      selectedStudios: [],
    };
  }

  private buildRailPayload(form: HomeRailFormDraft): SaveHomeRailPayload {
    if (form.source === 'STASH') {
      return {
        source: 'STASH',
        title: form.title.trim(),
        subtitle: form.subtitle.trim() || null,
        enabled: form.enabled,
        config: {
          sort: form.sort as HomeStashSceneSort,
          direction: form.direction,
          titleQuery: form.titleQuery.trim() || null,
          tagIds: form.selectedTags.map((tag) => tag.id),
          tagNames: form.selectedTags.map((tag) => tag.name),
          tagMode: form.selectedTags.length > 0 ? form.tagMode : null,
          studioIds: form.selectedStudios.map((studio) => studio.id),
          studioNames: form.selectedStudios.map((studio) => studio.label),
          favoritePerformersOnly: form.favoritePerformersOnly,
          favoriteStudiosOnly: form.favoriteStudiosOnly,
          favoriteTagsOnly: form.favoriteTagsOnly,
          limit: Math.min(
            Math.max(
              Math.round(Number(form.limit) || HomePageComponent.DEFAULT_LIMIT),
              HomePageComponent.LIMIT_MIN,
            ),
            HomePageComponent.LIMIT_MAX,
          ),
        },
      };
    }

    return {
      source: 'STASHDB',
      title: form.title.trim(),
      subtitle: form.subtitle.trim() || null,
      enabled: form.enabled,
      config: {
        catalog: form.catalog,
        sort: form.sort,
        direction: form.direction,
        favorites: form.favorites === 'NONE' ? null : form.favorites,
        tagIds: form.selectedTags.map((tag) => tag.id),
        tagNames: form.selectedTags.map((tag) => tag.name),
        tagMode: form.selectedTags.length > 0 ? form.tagMode : null,
        studioIds: form.selectedStudios.map((studio) => studio.id),
        studioNames: form.selectedStudios.map((studio) => studio.label),
        limit: Math.min(
          Math.max(
            Math.round(Number(form.limit) || HomePageComponent.DEFAULT_LIMIT),
            HomePageComponent.LIMIT_MIN,
          ),
          HomePageComponent.LIMIT_MAX,
        ),
      },
    };
  }

  private setupTagSearch(): void {
    this.tagSearchSubscription = this.tagSearchTerms
      .pipe(
        map((value) => ({ query: value.trim(), scope: this.railSearchScope() })),
        debounceTime(HomePageComponent.SEARCH_DEBOUNCE_MS),
        switchMap(({ query, scope }) => {
          if (!query) {
            this.tagOptions.set([]);
            this.tagSearchError.set(null);
            this.rebuildRailFormTagSelectOptions([]);
            return of<SceneTagOption[]>([]);
          }

          this.tagSearchLoading.set(true);
          this.tagSearchError.set(null);

          return this.searchRailTags(query).pipe(
            // An answer for a catalog the row no longer uses must not fill the picker.
            filter(() => this.railSearchScope() === scope),
            catchError(() => {
              this.tagSearchError.set('Failed to load tag options.');
              return of<SceneTagOption[]>([]);
            }),
            finalize(() => {
              this.tagSearchLoading.set(false);
            }),
          );
        }),
      )
      .subscribe((options) => {
        this.tagOptions.set(options);
        this.rebuildRailFormTagSelectOptions(options);
      });
  }

  private setupStudioSearch(): void {
    this.studioSearchSubscription = this.studioSearchTerms
      .pipe(
        map((value) => ({ query: value.trim(), scope: this.railSearchScope() })),
        debounceTime(HomePageComponent.SEARCH_DEBOUNCE_MS),
        switchMap(({ query, scope }) => {
          if (!query) {
            this.studioOptions.set([]);
            this.studioSearchError.set(null);
            this.rebuildRailFormStudioSelectOptions([]);
            return of<PerformerStudioOption[]>([]);
          }

          this.studioSearchLoading.set(true);
          this.studioSearchError.set(null);

          return this.searchRailStudios(query).pipe(
            // An answer for a catalog the row no longer uses must not fill the picker.
            filter(() => this.railSearchScope() === scope),
            catchError(() => {
              this.studioSearchError.set('Failed to load studio options.');
              return of<PerformerStudioOption[]>([]);
            }),
            finalize(() => {
              this.studioSearchLoading.set(false);
            }),
          );
        }),
      )
      .subscribe((options) => {
        this.studioOptions.set(options);
        this.rebuildRailFormStudioSelectOptions(options);
      });
  }

  private rebuildRailFormTagSelectOptions(searchResults: SceneTagOption[]): void {
    const merged = new Map<string, MultiSelectOption>();

    for (const selected of this.railForm()?.selectedTags ?? []) {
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

  private rebuildRailFormStudioSelectOptions(options: PerformerStudioOption[]): void {
    const grouped = options.map((network) => {
      const groupItems: MultiSelectOption[] = [
        {
          label: `${network.name} (Network)`,
          value: network.id,
        },
        ...network.childStudios.map((child) => ({
          label: child.name,
          value: child.id,
        })),
      ];

      return {
        label: network.name,
        items: groupItems,
      } satisfies MultiSelectGroup;
    });

    const seen = new Set(grouped.flatMap((group) => group.items.map((item) => item.value)));
    const selectedOnlyItems = (this.railForm()?.selectedStudios ?? [])
      .filter((studio) => !seen.has(studio.id))
      .map((studio) => ({
        label: studio.label,
        value: studio.id,
      }));

    if (selectedOnlyItems.length > 0) {
      grouped.unshift({
        label: 'Selected',
        items: selectedOnlyItems,
      });
    }

    this.studioSelectOptions.set(grouped);
  }

  private studioLabelMap(): Map<string, string> {
    const labels = new Map<string, string>();

    for (const option of this.studioOptions()) {
      labels.set(option.id, option.name);
      for (const child of option.childStudios) {
        labels.set(child.id, child.name);
      }
    }

    return labels;
  }

  private dedupeStrings(values: string[]): string[] {
    const deduped = new Set<string>();
    for (const value of values) {
      deduped.add(value);
    }
    return [...deduped];
  }

  /**
   * A row still at its start stays there when its fresh scenes replace last
   * visit's. New ones come in at the front (Recently added), and scroll
   * snapping would otherwise follow the card that was first, a few cards in.
   */
  private keepAtStart(railId: string): void {
    const viewport = this.findRailViewport(railId);
    if (!viewport || viewport.scrollLeft > 4) {
      return;
    }
    // Snapping re-snaps at the next layout, after Angular's render: hold it
    // off while the new cards go in, then turn it back on from the start.
    viewport.style.scrollSnapType = 'none';
    afterNextRender(
      {
        write: () => {
          viewport.scrollTo({ left: 0, behavior: 'instant' });
          requestAnimationFrame(() => {
            viewport.style.scrollSnapType = '';
            this.updateRailEdges(railId, viewport);
          });
        },
      },
      { injector: this.injector },
    );
  }

  private findRailViewport(railId: string): HTMLDivElement | null {
    return (
      this.railViewports?.find(
        (elementRef) => elementRef.nativeElement.dataset['railId'] === railId,
      )?.nativeElement ?? null
    );
  }

  private isStashdbConfig(config: HomeRailConfig['config']): config is HomeStashdbSceneRailConfig {
    return 'favorites' in config;
  }

  private isStashConfig(config: HomeRailConfig['config']): config is HomeStashSceneRailConfig {
    return !this.isStashdbConfig(config);
  }

  private favoritesLabelForRail(rail: HomeRailConfig): string {
    const config = rail.config;
    if (this.isStashConfig(config)) {
      return 'Local Library';
    }

    return (
      HomePageComponent.FAVORITES_OPTIONS.find(
        (option) => option.value === (config.favorites ?? 'NONE'),
      )?.label ?? 'No Favorites Filter'
    );
  }

  private sortLabelForRail(rail: HomeRailConfig): string {
    const options = rail.source === 'STASH' ? this.stashSortOptions : this.sortOptions;
    return options.find((option) => option.value === rail.config.sort)?.label ?? rail.config.sort;
  }

  private titleQueryLabelForRail(rail: HomeRailConfig): string | null {
    if (this.isStashConfig(rail.config) && rail.config.titleQuery) {
      return `Title contains "${rail.config.titleQuery}"`;
    }

    return null;
  }

  private stashLocalFavoritesLabelForRail(rail: HomeRailConfig): string | null {
    if (this.isStashConfig(rail.config)) {
      return this.stashLocalFavoritesSummary(
        rail.config.favoritePerformersOnly,
        rail.config.favoriteStudiosOnly,
        rail.config.favoriteTagsOnly,
      );
    }

    return null;
  }

  private stashLocalFavoritesSummary(
    favoritePerformersOnly: boolean,
    favoriteStudiosOnly: boolean,
    favoriteTagsOnly: boolean,
  ): string | null {
    const labels: string[] = [];
    if (favoritePerformersOnly) {
      labels.push('Favorite Performers');
    }
    if (favoriteStudiosOnly) {
      labels.push('Favorite Studios');
    }
    if (favoriteTagsOnly) {
      labels.push('Favorite Tags');
    }

    return labels.length > 0 ? `Stash Local ${labels.join(' + ')}` : null;
  }

  /** Where the row editor's tag and studio searches look: the library or one catalog. */
  private railSearchScope(): string {
    const form = this.railForm();
    return form?.source === 'STASH' ? 'STASH' : (form?.catalog ?? 'MAIN');
  }

  private searchRailTags(query: string) {
    return this.isStashForm()
      ? this.homeService.searchStashTags(query)
      : this.discoverService.searchSceneTags(query, this.railForm()?.catalog);
  }

  private searchRailStudios(query: string) {
    return this.isStashForm()
      ? this.homeService.searchStashStudios(query)
      : this.discoverService.searchPerformerStudios(query, this.railForm()?.catalog);
  }
}

/** How many scenes a row shows: its own count, or the one it was made with. */
function rowLimit(row: HomeRailConfig): number {
  return row.display?.limit ?? row.config.limit;
}
