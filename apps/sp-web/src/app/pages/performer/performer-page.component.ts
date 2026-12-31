import { joinTagNames, splitTagNames } from '../../core/catalog/tag-names-param';
import { integrationLabel, isCatalogProviderType } from '../../core/api/integrations.types';
import { ScenePicker } from '../../shared/scene-pick/scene-picker';
import { ScenePickBarComponent } from '../../shared/scene-pick/scene-pick-bar.component';
import { ScenePickSlotComponent } from '../../shared/scene-pick/scene-pick-slot.component';
import { HistoryBackDirective } from '../../core/navigation/history-back.directive';
import { PendingScenesComponent } from '../../shared/pending-scenes/pending-scenes.component';
import { backLabelFor } from '../../core/navigation/back-label';
import { GlassArtService } from '../../core/theme/glass-art.service';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';
import {
  FilterChipComponent,
  FilterPanelDirective,
} from '../../shared/filter-bar/filter-chip.component';
import { FilterOptionsComponent } from '../../shared/filter-bar/filter-options.component';
import {
  SortChoice,
  facetOptions,
  pickedLabel,
  sortChoiceId,
  sortChoiceLabel,
  sortChoiceOptions,
} from '../../shared/filter-bar/filter-values';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import {
  combineLatest,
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
import { DiscoverService } from '../../core/api/discover.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import {
  DiscoverItem,
  PerformerDetails,
  PerformerGender,
  PerformerStudioOption,
  SceneFacets,
  SceneFeedSort,
  SceneRequestContext,
  SortDirection,
  SceneTagOption,
  isSceneStatusRequestable,
} from '../../core/api/discover.types';
import { SceneCardComponent } from '../../shared/scene-card/scene-card.component';
import { HideOwnedService, isOwned } from '../../core/preferences/hide-owned.service';
import { CollectionSwitchComponent } from '../../shared/collection-switch/collection-switch.component';
import { LocalLibraryService, LocalMatch } from '../../core/api/local-library.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import {
  MORE_SCENE_SORT_CHOICES,
  sceneSortChoicesFor,
  shownSceneSort,
} from '../../core/catalog/catalog-sorts';
import { OwnedNoteComponent } from '../../shared/owned-note/owned-note.component';
import { HiddenCountComponent } from '../../shared/hidden-count/hidden-count.component';
import { HideToggleComponent } from '../../shared/hide-toggle/hide-toggle.component';
import { FollowButtonComponent } from '../../shared/follow-button/follow-button.component';
import { SceneRequestModalComponent } from '../../shared/scene-request-modal/scene-request-modal.component';
import {
  PerformerFact,
  PerformerFactGroup,
  performerFactGroups,
  performerFacts,
  readableDate,
} from './performer-facts';

/** How far a finger moves sideways before it counts as a swipe. */
const SWIPE_PX = 40;

interface SelectedStudioChip {
  id: string;
  label: string;
}

interface MultiSelectOption {
  label: string;
  value: string;
}

interface MultiSelectGroup {
  label: string;
  items: MultiSelectOption[];
}

@Component({
  selector: 'app-performer-page',
  imports: [
    ScenePickSlotComponent,
    ScenePickBarComponent,
    PendingScenesComponent,
    HistoryBackDirective,
    SkeletonComponent,
    HideToggleComponent,
    FollowButtonComponent,
    RouterLink,
    Message,
    SceneCardComponent,
    OwnedNoteComponent,
    SceneRequestModalComponent,
    HiddenCountComponent,
    FilterChipComponent,
    FilterPanelDirective,
    FilterOptionsComponent,
    CollectionSwitchComponent,
  ],
  templateUrl: './performer-page.component.html',
  styleUrl: './performer-page.component.scss',
})
export class PerformerPageComponent implements OnInit, AfterViewInit, OnDestroy {
  private static readonly SCENES_PAGE_SIZE = 24;
  private static readonly SEARCH_DEBOUNCE_MS = 250;
  private static readonly DEFAULT_SORT: SceneFeedSort = 'DATE';
  private static readonly DEFAULT_DIRECTION: SortDirection = 'DESC';

  protected static readonly SCENE_SORT_OPTIONS: Array<{
    value: SceneFeedSort;
    label: string;
  }> = [
    { value: 'DATE', label: 'Date' },
    { value: 'TITLE', label: 'Title' },
    { value: 'TRENDING', label: 'Trending' },
    { value: 'CREATED_AT', label: 'Date added' },
    { value: 'UPDATED_AT', label: 'Date updated' },
  ];

  private readonly discoverService = inject(DiscoverService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly studioSearchTerms = new Subject<string>();
  private readonly tagSearchTerms = new Subject<string>();
  private routeSubscription: Subscription | null = null;
  /** The performer's details on their way; a newer page cancels it. */
  private detailsRequest: Subscription | null = null;
  /** The performer's facets on their way; a newer load cancels it. */
  private facetsRequest: Subscription | null = null;
  /** Name lookups for picked studios the facets left unnamed. */
  private studioNameRequests = new Subscription();
  private readonly studioNamesAsked = new Set<string>();
  /** Names the lookups found, kept so a studio brought back by Back is named. */
  private readonly studioNamesFound = new Map<string, string>();
  /** This performer's facets came back or failed: they'll name no more studios. */
  private facetsSettled = false;
  /** Closed: a catalog switch still finishing does nothing more. */
  private destroyed = false;
  private studioSearchSubscription: Subscription | null = null;
  private tagSearchSubscription: Subscription | null = null;
  private observer: IntersectionObserver | null = null;
  private sentinelElement: HTMLDivElement | null = null;
  private sentinelIntersecting = false;
  private scenesFeedVersion = 0;
  private pendingScenesReload = false;
  private hasHydratedFilterState = false;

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

  protected readonly performerId = signal<string | null>(null);
  protected readonly performer = signal<PerformerDetails | null>(null);
  /** The photo behind adaptive glass, and the artwork accent's colour. */
  private readonly glassArt = inject(GlassArtService).follow(() => this.performer()?.imageUrl);
  protected readonly loadingPerformer = signal(false);
  protected readonly performerError = signal<string | null>(null);
  protected readonly activeImageIndex = signal(0);
  protected readonly favoritingPerformer = signal(false);

  protected readonly sceneSort = signal<SceneFeedSort>(PerformerPageComponent.DEFAULT_SORT);
  protected readonly sceneSortDirection = signal<SortDirection>(
    PerformerPageComponent.DEFAULT_DIRECTION,
  );
  protected readonly onlyFavoriteStudios = signal(false);
  protected readonly studioSearchTerm = signal('');
  protected readonly selectedStudios = signal<SelectedStudioChip[]>([]);
  protected readonly studioOptions = signal<PerformerStudioOption[]>([]);
  protected readonly studioSearchLoading = signal(false);
  protected readonly studioSearchError = signal<string | null>(null);
  protected readonly studioSelectedIds = signal<string[]>([]);
  protected readonly studioSelectOptions = signal<MultiSelectGroup[]>([]);
  protected readonly tagSearchTerm = signal('');
  protected readonly selectedTags = signal<SceneTagOption[]>([]);
  protected readonly tagOptions = signal<SceneTagOption[]>([]);
  protected readonly tagSearchLoading = signal(false);
  protected readonly tagSearchError = signal<string | null>(null);
  protected readonly tagSelectedIds = signal<string[]>([]);
  protected readonly tagSelectOptions = signal<MultiSelectOption[]>([]);
  protected readonly sceneSortOptions = PerformerPageComponent.SCENE_SORT_OPTIONS;

  /** Sort and direction as one plain choice, for the filter bar. */
  private static readonly SORT_CHOICES: SortChoice<SceneFeedSort>[] = [
    { label: 'Newest first', sort: 'DATE', direction: 'DESC' },
    { label: 'Oldest first', sort: 'DATE', direction: 'ASC' },
    { label: 'Trending', sort: 'TRENDING', direction: 'DESC' },
    { label: 'Title A to Z', sort: 'TITLE', direction: 'ASC' },
    { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
    { label: 'Recently updated', sort: 'UPDATED_AT', direction: 'DESC' },
    ...MORE_SCENE_SORT_CHOICES,
  ];
  /** The orders this catalog can list by. */
  protected readonly sortOptions = computed(() =>
    sortChoiceOptions(
      sceneSortChoicesFor(PerformerPageComponent.SORT_CHOICES, this.catalogBrowse.currentCatalog()),
    ),
  );
  /** The order the list is really in (ThePornDB lists one it can't do newest first). */
  private readonly shownSort = computed(() =>
    shownSceneSort(
      this.catalogBrowse.currentCatalog(),
      this.sceneSort(),
      this.sceneSortDirection(),
    ),
  );
  protected readonly sortValue = computed(() =>
    sortChoiceLabel(
      PerformerPageComponent.SORT_CHOICES,
      this.shownSort().sort,
      this.shownSort().direction,
    ),
  );
  protected readonly sortPicked = computed(() => [
    sortChoiceId(this.shownSort().sort, this.shownSort().direction),
  ]);

  /** Their own categories and studios, the most used first, with counts. */
  protected readonly facets = signal<SceneFacets | null>(null);
  protected readonly facetsLoading = signal(false);
  protected readonly categoryOptions = computed(() =>
    facetOptions(this.facets()?.tags ?? [], this.selectedTags()),
  );
  protected readonly studioFilterOptions = computed(() =>
    facetOptions(
      this.facets()?.studios ?? [],
      this.selectedStudios().map((studio) => ({ id: studio.id, name: studio.label })),
    ),
  );
  protected readonly categoryValue = computed(() =>
    pickedLabel(this.selectedTags().map((tag) => tag.name)),
  );
  protected readonly studioValue = computed(() =>
    pickedLabel(this.selectedStudios().map((studio) => studio.label)),
  );

  protected readonly loadingScenes = signal(false);
  protected readonly loadingMoreScenes = signal(false);
  protected readonly scenesError = signal<string | null>(null);
  protected readonly loadMoreScenesError = signal<string | null>(null);
  protected readonly scenesTotal = signal(0);
  protected readonly scenesPage = signal(0);
  protected readonly scenesHasMore = signal(true);
  /** Show scenes Settings → Hidden content leaves out, for this list only. */
  protected readonly showHidden = signal(false);
  /** Only the scenes you don't have yet, for this list. */
  protected readonly missingOnly = signal(false);
  protected readonly activeFilters = computed(
    () =>
      (this.missingOnly() ? 1 : 0) +
      (this.onlyFavoriteStudios() ? 1 : 0) +
      this.studioSelectedIds().length +
      this.tagSelectedIds().length,
  );
  /** How many scenes the loaded pages left out for Settings → Hidden content. */
  protected readonly hiddenCount = signal(0);
  protected readonly scenesInFlight = signal(false);
  protected readonly scenes = signal<DiscoverItem[]>([]);
  private readonly hideOwned = inject(HideOwnedService);
  /** What the grid shows: every scene, or only the ones you don't have. */
  protected readonly shownScenes = computed(() => {
    const shown = this.hideOwned.filter(this.scenes());
    return this.missingOnly() ? shown.filter((item) => !isOwned(item)) : shown;
  });
  protected readonly ownedCount = computed(() => this.scenes().filter(isOwned).length);
  /** Settings → Hidden already leaves out the scenes you have, everywhere. */
  protected readonly hidingOwned = this.hideOwned.hideOwned;
  private readonly localLibrary = inject(LocalLibraryService);
  private readonly catalogBrowse = inject(CatalogBrowseService);
  /** This performer in your Stash library, for the Your library switch. */
  protected readonly libraryMatch = signal<LocalMatch | null>(null);
  private libraryMatchRequest: Subscription | null = null;
  /** The address's provider and returnTo, as of the last navigation. */
  private readonly addressProvider = signal<string | null>(null);
  private readonly addressReturnTo = signal<string | null>(null);
  /** The catalog these scenes come from, like StashDB. */
  protected readonly catalogLabel = computed(() => {
    const provider = this.performer()?.provider ?? this.addressProvider()?.toUpperCase() ?? null;
    return isCatalogProviderType(provider)
      ? integrationLabel(provider)
      : this.catalogBrowse.instanceLabel();
  });

  protected readonly requestModalOpen = signal(false);
  protected readonly requestContext = signal<SceneRequestContext | null>(null);
  protected readonly backLinkPath = signal('/performers');
  protected readonly backLinkQueryParams = signal<Params>({});
  protected readonly backLinkLabel = signal('Back to Performers');

  ngOnInit(): void {
    this.setupStudioSearch();
    this.setupTagSearch();
    this.routeSubscription = combineLatest([
      this.route.paramMap,
      this.route.queryParamMap,
    ]).subscribe(([params, queryParamMap]) => {
      const resolvedBackLink = this.parseReturnTo(queryParamMap.get('returnTo'), '/performers');
      this.backLinkPath.set(resolvedBackLink.path);
      this.backLinkQueryParams.set(resolvedBackLink.queryParams);
      this.backLinkLabel.set(backLabelFor(resolvedBackLink.path, 'Back to Performers'));

      const nextPerformerId = params.get('performerId')?.trim() ?? '';
      if (!nextPerformerId) {
        this.performerId.set(null);
        this.performer.set(null);
        this.performerError.set('Performer id is missing from the route.');
        return;
      }

      const performerChanged = this.performerId() !== nextPerformerId;
      this.performerId.set(nextPerformerId);
      if (performerChanged) {
        this.loadPerformer();
      }

      this.missingOnly.set(queryParamMap.get('missing') === '1');
      this.addressProvider.set(queryParamMap.get('provider'));
      this.addressReturnTo.set(queryParamMap.get('returnTo'));
      if (performerChanged) {
        this.findInLibrary(nextPerformerId);
      }
      const changedByUrl = this.applyUrlFilterState(this.readUrlFilterState(queryParamMap));
      if (!this.hasHydratedFilterState || performerChanged || changedByUrl) {
        this.hasHydratedFilterState = true;
        this.resetScenesAndReload();
        return;
      }

      this.hasHydratedFilterState = true;
    });
  }

  ngAfterViewInit(): void {
    this.setupIntersectionObserver();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.routeSubscription?.unsubscribe();
    this.detailsRequest?.unsubscribe();
    this.libraryMatchRequest?.unsubscribe();
    this.facetsRequest?.unsubscribe();
    this.studioNameRequests.unsubscribe();
    this.studioSearchSubscription?.unsubscribe();
    this.tagSearchSubscription?.unsubscribe();
    if (this.observer && this.sentinelElement) {
      this.observer.unobserve(this.sentinelElement);
    }
    this.observer?.disconnect();
  }

  protected hasPerformer(): boolean {
    return this.performer() !== null;
  }

  protected retryPerformerLoad(): void {
    this.loadPerformer();
  }

  protected canToggleFavoritePerformer(performer: PerformerDetails): boolean {
    return performer.id.length > 0 && !this.favoritingPerformer();
  }

  protected toggleFavoritePerformer(performer: PerformerDetails): void {
    if (this.favoritingPerformer()) {
      return;
    }

    const nextFavorite = !performer.isFavorite;

    this.favoritingPerformer.set(true);
    this.discoverService
      .favoritePerformer(performer.id, nextFavorite)
      .pipe(
        finalize(() => {
          this.favoritingPerformer.set(false);
        }),
      )
      .subscribe({
        next: (result) => {
          this.performer.update((current) =>
            current ? { ...current, isFavorite: nextFavorite } : current,
          );

          if (nextFavorite && result.alreadyFavorited) {
            this.notifications.info('Performer already favorited');
            return;
          }

          this.notifications.success(
            nextFavorite ? 'Performer favorited' : 'Performer unfavorited',
          );
        },
        error: () => {
          this.notifications.error(
            nextFavorite ? 'Failed to favorite performer' : 'Failed to unfavorite performer',
          );
        },
      });
  }

  protected hasScenes(): boolean {
    return this.scenes().length > 0;
  }

  protected retryInitialScenesLoad(): void {
    if (this.scenesInFlight()) {
      return;
    }

    this.scenesError.set(null);
    this.loadNextScenesPage();
  }

  protected retryLoadMoreScenes(): void {
    if (this.scenesInFlight() || !this.scenesHasMore()) {
      return;
    }

    this.loadMoreScenesError.set(null);
    this.loadNextScenesPage();
  }

  protected selectedStudiosIds(): string[] {
    return this.selectedStudios().map((studio) => studio.id);
  }

  /** Picking scenes to request (or put on Wanted) many at once: a box on each card. */
  protected readonly picker = new ScenePicker({
    items: () => this.shownScenes(),
    requestable: (item) => this.isRequestable(item),
    requested: (id) => this.onRequestSubmitted(id),
  });

  protected isRequestable(item: DiscoverItem): boolean {
    // False for scenes from a browse-only catalog provider.
    return item.requestable !== false && isSceneStatusRequestable(item.status);
  }

  protected openRequestModal(item: SceneRequestContext): void {
    this.requestContext.set(item);
    this.requestModalOpen.set(true);
  }

  protected onRequestModalClosed(): void {
    this.requestModalOpen.set(false);
  }

  protected onRequestSubmitted(stashId: string): void {
    this.scenes.update((current) =>
      current.map((item) =>
        item.id === stashId ? { ...item, status: { state: 'REQUESTED' } } : item,
      ),
    );
  }

  protected onSceneSortChanged(nextValue: string): void {
    if (
      nextValue === 'DATE' ||
      nextValue === 'TITLE' ||
      nextValue === 'TRENDING' ||
      nextValue === 'CREATED_AT' ||
      nextValue === 'UPDATED_AT' ||
      nextValue === 'POPULARITY' ||
      nextValue === 'DURATION'
    ) {
      if (this.sceneSort() === nextValue) {
        return;
      }

      this.sceneSort.set(nextValue);
      this.syncUrlWithCurrentFilters(false);
      this.resetScenesAndReload();
    }
  }

  protected onSceneSortDirectionChanged(nextValue: string): void {
    if (nextValue !== 'ASC' && nextValue !== 'DESC') {
      return;
    }

    if (this.sceneSortDirection() === nextValue) {
      return;
    }

    this.sceneSortDirection.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetScenesAndReload();
  }

  protected toggleSceneSortDirection(): void {
    this.onSceneSortDirectionChanged(this.sceneSortDirection() === 'ASC' ? 'DESC' : 'ASC');
  }

  protected sceneSortDirectionIconClass(): string {
    return this.sceneSortDirection() === 'ASC'
      ? 'pi pi-sort-amount-up-alt'
      : 'pi pi-sort-amount-down-alt';
  }

  protected sceneSortDirectionToggleLabel(): string {
    return this.sceneSortDirection() === 'ASC'
      ? 'Sort direction: ascending. Toggle to descending.'
      : 'Sort direction: descending. Toggle to ascending.';
  }

  protected onOnlyFavoriteStudiosChanged(nextValue: boolean): void {
    if (this.onlyFavoriteStudios() === nextValue) {
      return;
    }

    this.onlyFavoriteStudios.set(nextValue);
    this.syncUrlWithCurrentFilters(false);
    this.resetScenesAndReload();
  }

  protected onStudioFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.studioSearchTerm.set(nextTerm);
    this.studioSearchTerms.next(nextTerm);
  }

  protected onStudioSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.studioSelectedIds.set(nextIds);

    const changed =
      nextIds.length !== this.selectedStudios().length ||
      nextIds.some((id) => !this.isStudioSelected(id));

    if (!changed) {
      return;
    }

    const previousLabels = new Map(
      this.selectedStudios().map((studio) => [studio.id, studio.label]),
    );
    const currentLabels = this.studioLabelMap();
    this.selectedStudios.set(
      nextIds.map((id) => ({
        id,
        label: currentLabels.get(id) ?? previousLabels.get(id) ?? id,
      })),
    );
    this.syncUrlWithCurrentFilters(false);
    this.resetScenesAndReload();
  }

  protected onTagSelectionChanged(nextValue: string[] | null): void {
    const nextIds = this.dedupeStrings(nextValue ?? []);
    this.tagSelectedIds.set(nextIds);

    const previousTags = new Map(this.selectedTags().map((tag) => [tag.id, tag]));
    const currentTags = new Map(this.tagOptions().map((tag) => [tag.id, tag]));
    const next = nextIds
      .map((id) => currentTags.get(id) ?? previousTags.get(id))
      .filter((tag): tag is SceneTagOption => Boolean(tag));
    const current = this.selectedTags();
    const changed =
      next.length !== current.length || next.some((tag) => !this.isTagSelected(tag.id));

    this.selectedTags.set(next);
    this.rebuildTagSelectOptions(this.tagOptions());
    this.syncUrlWithCurrentFilters(false);

    if (!changed) {
      return;
    }

    this.resetScenesAndReload();
  }

  protected onTagFilterChanged(nextValue: string | null | undefined): void {
    const nextTerm = (nextValue ?? '').trimStart();
    this.tagSearchTerm.set(nextTerm);
    this.tagSearchTerms.next(nextTerm);
  }

  protected onStudioFilterPanelHide(): void {
    this.onStudioFilterChanged('');
  }

  protected onTagFilterPanelHide(): void {
    this.onTagFilterChanged('');
  }

  protected studioSelectEmptyMessage(): string {
    if (this.studioSearchError()) {
      return this.studioSearchError() ?? 'Failed to load studio options.';
    }

    if (this.studioSearchTerm().trim().length === 0) {
      return 'Type to search studio networks.';
    }

    return 'No studios found for this query.';
  }

  protected tagSelectEmptyMessage(): string {
    if (this.tagSearchError()) {
      return this.tagSearchError() ?? 'Failed to load tag options.';
    }

    if (this.tagSearchTerm().trim().length === 0) {
      return 'Type to search scene tags.';
    }

    return 'No tags found for this query.';
  }

  protected isStudioSelected(studioId: string): boolean {
    return this.selectedStudios().some((studio) => studio.id === studioId);
  }

  protected isTagSelected(tagId: string): boolean {
    return this.selectedTags().some((tag) => tag.id === tagId);
  }

  /** More than one photo to flip through: one alone needs no controls. */
  protected hasCarouselImages(): boolean {
    return (this.performer()?.images.length ?? 0) > 1;
  }

  protected activeCarouselImageUrl(): string | null {
    const images = this.performer()?.images ?? [];
    if (images.length === 0) {
      return this.performer()?.imageUrl ?? null;
    }

    const index = this.activeImageIndex();
    if (index < 0 || index >= images.length) {
      return images[0]?.url ?? null;
    }

    return images[index]?.url ?? null;
  }

  private photoTouch: { x: number; y: number } | null = null;

  /** One photo back or on, wrapping round. */
  protected stepPhoto(by: number): void {
    const count = this.performer()?.images.length ?? 0;
    if (count < 2) {
      return;
    }
    this.activeImageIndex.set((this.activeImageIndex() + by + count) % count);
  }

  protected photoPointerDown(event: PointerEvent): void {
    this.photoTouch = event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : null;
  }

  /** A sideways swipe on the photo flips it; a tap or a scroll doesn't. */
  protected photoPointerUp(event: PointerEvent): void {
    const start = this.photoTouch;
    this.photoTouch = null;
    if (!start) {
      return;
    }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
      this.stepPhoto(dx < 0 ? 1 : -1);
    }
  }

  protected setActiveImage(index: number): void {
    const imageCount = this.performer()?.images.length ?? 0;
    if (imageCount === 0) {
      return;
    }

    const nextIndex = Math.min(Math.max(index, 0), imageCount - 1);
    this.activeImageIndex.set(nextIndex);
  }

  protected performerInitial(name: string): string {
    return name.trim().charAt(0).toUpperCase();
  }

  protected formattedGender(gender: PerformerGender | null): string | null {
    if (!gender) {
      return null;
    }

    return gender
      .split('_')
      .map((token) => token.charAt(0) + token.slice(1).toLowerCase())
      .join(' ');
  }

  protected metadataRows(performer: PerformerDetails): PerformerFact[] {
    return performerFacts(performer);
  }

  protected factGroups(performer: PerformerDetails): PerformerFactGroup[] {
    return performerFactGroups(performer);
  }

  protected readableDate(value: string | null): string | null {
    return readableDate(value);
  }

  /** A pick from the Category list: its names are the counted ones. */
  protected onCategoriesPicked(ids: string[]): void {
    const known = new Map(this.tagOptions().map((tag) => [tag.id, tag]));
    for (const facet of this.facets()?.tags ?? []) {
      if (!known.has(facet.id)) {
        known.set(facet.id, { id: facet.id, name: facet.name, description: null, aliases: [] });
      }
    }
    this.tagOptions.set([...known.values()]);
    this.onTagSelectionChanged(ids);
  }

  protected onStudiosPicked(ids: string[]): void {
    const known = new Map(this.studioOptions().map((studio) => [studio.id, studio]));
    for (const facet of this.facets()?.studios ?? []) {
      if (!known.has(facet.id)) {
        known.set(facet.id, { id: facet.id, name: facet.name, childStudios: [] });
      }
    }
    this.studioOptions.set([...known.values()]);
    this.onStudioSelectionChanged(ids);
  }

  protected onSortPicked(ids: string[]): void {
    const choice = PerformerPageComponent.SORT_CHOICES.find(
      (option) => sortChoiceId(option.sort, option.direction) === ids[0],
    );
    if (
      !choice ||
      (choice.sort === this.sceneSort() && choice.direction === this.sceneSortDirection())
    ) {
      return;
    }
    this.sceneSort.set(choice.sort);
    this.sceneSortDirection.set(choice.direction);
    this.syncUrlWithCurrentFilters(false);
    this.resetScenesAndReload();
  }

  protected clearFilters(): void {
    this.missingOnly.set(false);
    if (this.onlyFavoriteStudios()) {
      this.onlyFavoriteStudios.set(false);
    }
    this.selectedTags.set([]);
    this.tagSelectedIds.set([]);
    this.selectedStudios.set([]);
    this.studioSelectedIds.set([]);
    this.syncUrlWithCurrentFilters(false);
    this.resetScenesAndReload();
  }

  /**
   * A studio picked from the address (a studio's Performers list) is known
   * only by its id until now: name it, so the Studio chip doesn't show the id.
   */
  private nameStudiosFromFacets(facets: SceneFacets): void {
    const names = new Map(facets.studios.map((studio) => [studio.id, studio.name]));
    const picked = this.selectedStudios();
    if (picked.some((studio) => studio.label === studio.id && names.has(studio.id))) {
      this.selectedStudios.set(
        picked.map((studio) =>
          studio.label === studio.id && names.has(studio.id)
            ? { ...studio, label: names.get(studio.id)! }
            : studio,
        ),
      );
    }
  }

  /**
   * A category picked from an older address (no names in it) is known only
   * by its id until now: name it, so the Category chip doesn't show the id.
   */
  private nameTagsFromFacets(facets: SceneFacets): void {
    const names = new Map(facets.tags.map((tag) => [tag.id, tag.name]));
    const picked = this.selectedTags();
    if (picked.some((tag) => tag.name === tag.id && names.has(tag.id))) {
      this.selectedTags.set(
        picked.map((tag) =>
          tag.name === tag.id && names.has(tag.id) ? { ...tag, name: names.get(tag.id)! } : tag,
        ),
      );
      this.rebuildTagSelectOptions(this.tagOptions());
      this.syncUrlWithCurrentFilters(true);
    }
  }

  private facetTagName(id: string): string | undefined {
    return this.facets()?.tags.find((tag) => tag.id === id)?.name;
  }

  private loadFacets(performerId: string): void {
    // Cancelled first, so its finishing doesn't end this load's spinner.
    this.facetsRequest?.unsubscribe();
    this.studioNameRequests.unsubscribe();
    this.studioNameRequests = new Subscription();
    this.studioNamesAsked.clear();
    this.studioNamesFound.clear();
    this.facetsSettled = false;
    this.facets.set(null);
    this.facetsLoading.set(true);
    this.facetsRequest = this.discoverService
      .getPerformerFacets(performerId)
      .pipe(finalize(() => this.facetsLoading.set(false)))
      .subscribe({
        next: (facets) => {
          if (this.performerId() === performerId) {
            this.facets.set(facets);
            this.facetsSettled = true;
            this.nameStudiosFromFacets(facets);
            this.nameTagsFromFacets(facets);
            this.lookUpUnnamedStudios(performerId);
          }
        },
        // Without counts the lists still hold what's picked.
        error: () => {
          this.facetsSettled = true;
          this.lookUpUnnamedStudios(performerId);
        },
      });
  }

  /**
   * Facets come from the performer's newest 500 scenes, so an older studio
   * can still be known only by its id: ask the catalog for its name.
   */
  private lookUpUnnamedStudios(performerId: string): void {
    const unnamed = this.selectedStudios().filter(
      (studio) => studio.label === studio.id && !this.studioNamesAsked.has(studio.id),
    );
    if (unnamed.length === 0) {
      return;
    }
    for (const studio of unnamed) {
      this.studioNamesAsked.add(studio.id);
      this.studioNameRequests.add(
        // No catalog named: like the facets, it asks the page's current one.
        this.discoverService.getStudioDetails(studio.id).subscribe({
          next: (details) => {
            if (this.performerId() !== performerId || !details.name) {
              return;
            }
            this.studioNamesFound.set(studio.id, details.name);
            this.selectedStudios.update((picked) =>
              picked.map((chip) =>
                chip.id === studio.id && chip.label === chip.id
                  ? { ...chip, label: details.name }
                  : chip,
              ),
            );
          },
          // The chip keeps the id; the filter works either way. Picking the
          // studio again asks again.
          error: () => {
            this.studioNamesAsked.delete(studio.id);
          },
        }),
      );
    }
  }

  protected onMissingOnlyChanged(missingOnly: boolean): void {
    this.missingOnly.set(missingOnly);
    this.syncUrlWithCurrentFilters(true);
  }

  /** Where Your library goes back to: the same place as this page's Back. */
  protected returnToParams(): Params {
    const returnTo = this.addressReturnTo();
    return returnTo ? { returnTo } : {};
  }

  /** Finds this performer in your library; without Stash, there's no switch. */
  private findInLibrary(catalogId: string): void {
    this.libraryMatchRequest?.unsubscribe();
    this.libraryMatch.set(null);
    this.libraryMatchRequest = this.localLibrary.byCatalogId('performer', catalogId).subscribe({
      next: (match) => {
        if (this.performerId() === catalogId) {
          this.libraryMatch.set(match);
        }
      },
      error: () => undefined,
    });
  }

  protected currentRouteUrl(): string {
    return this.router.url;
  }

  private loadPerformer(): void {
    const currentPerformerId = this.performerId();
    if (!currentPerformerId) {
      return;
    }

    // Only the performer on the page counts: an earlier one's answer, late,
    // mustn't show them or move this page to their catalog.
    // Cancelled first, so its finishing doesn't end this load's spinner.
    this.detailsRequest?.unsubscribe();
    this.loadingPerformer.set(true);
    this.performerError.set(null);
    this.loadFacets(currentPerformerId);

    this.detailsRequest = this.discoverService
      .getPerformerDetails(currentPerformerId)
      .pipe(
        finalize(() => {
          this.loadingPerformer.set(false);
        }),
      )
      .subscribe({
        next: (details) => {
          if (details.fromOtherCatalog && details.provider) {
            // Opened from a link that didn't say which catalog (Following,
            // a scene from Home): carry on in the one the performer is in,
            // so their scenes come from there too.
            void this.adoptCatalog(details.provider).then(() => {
              if (this.destroyed || this.performerId() !== currentPerformerId) {
                return;
              }
              this.performer.set(details);
              this.activeImageIndex.set(0);
              this.loadFacets(currentPerformerId);
              this.resetScenesAndReload();
            });
            return;
          }
          this.performer.set(details);
          this.activeImageIndex.set(0);
        },
        error: () => {
          this.performerError.set('Failed to load performer details.');
        },
      });
  }

  /** Puts the catalog in the address, so this page's requests go there. */
  private adoptCatalog(provider: string): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { provider },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected onShowHiddenChanged(showHidden: boolean): void {
    if (this.showHidden() === showHidden) {
      return;
    }

    this.showHidden.set(showHidden);
    this.resetScenesAndReload();
  }

  private loadNextScenesPage(): void {
    const currentPerformerId = this.performerId();
    if (!currentPerformerId || this.scenesInFlight() || !this.scenesHasMore()) {
      return;
    }

    const nextPage = this.scenesPage() + 1;
    const isInitialPage = nextPage === 1;
    const requestVersion = this.scenesFeedVersion;
    this.scenesInFlight.set(true);

    if (isInitialPage) {
      this.loadingScenes.set(true);
      this.scenesError.set(null);
    } else {
      this.loadingMoreScenes.set(true);
      this.loadMoreScenesError.set(null);
    }

    this.discoverService
      .getPerformerScenesFeed(
        currentPerformerId,
        nextPage,
        PerformerPageComponent.SCENES_PAGE_SIZE,
        {
          // The order shown: ThePornDB lists one it can't do newest first.
          sort: this.shownSort().sort,
          direction: this.shownSort().direction,
          studioIds: this.selectedStudiosIds(),
          tagIds: this.selectedTags().map((tag) => tag.id),
          onlyFavoriteStudios: this.onlyFavoriteStudios(),
          showHidden: this.showHidden(),
        },
      )
      .pipe(
        finalize(() => {
          this.scenesInFlight.set(false);

          if (requestVersion !== this.scenesFeedVersion) {
            if (this.pendingScenesReload) {
              this.pendingScenesReload = false;
              this.loadNextScenesPage();
            }
            return;
          }

          if (isInitialPage) {
            this.loadingScenes.set(false);
          } else {
            this.loadingMoreScenes.set(false);
          }

          if (this.sentinelIntersecting && this.scenesHasMore()) {
            this.loadNextScenesPage();
          }
        }),
      )
      .subscribe({
        next: (response) => {
          if (requestVersion !== this.scenesFeedVersion) {
            return;
          }

          this.scenesTotal.set(response.total);
          this.scenesPage.set(response.page);
          this.scenesHasMore.set(response.hasMore);
          this.scenes.update((current) =>
            isInitialPage ? response.items : [...current, ...response.items],
          );
          this.hiddenCount.update((count) => count + (response.hidden ?? 0));
        },
        error: () => {
          if (requestVersion !== this.scenesFeedVersion) {
            return;
          }

          if (isInitialPage) {
            this.scenesError.set('Failed to load performer scenes.');
          } else {
            this.loadMoreScenesError.set('Failed to load more performer scenes.');
          }
        },
      });
  }

  private resetScenesAndReload(): void {
    this.scenesFeedVersion += 1;
    this.pendingScenesReload = false;
    this.scenesPage.set(0);
    this.scenesTotal.set(0);
    this.hiddenCount.set(0);
    this.scenesHasMore.set(true);
    this.scenes.set([]);
    this.loadingScenes.set(false);
    this.loadingMoreScenes.set(false);
    this.scenesError.set(null);
    this.loadMoreScenesError.set(null);

    if (this.scenesInFlight()) {
      this.pendingScenesReload = true;
      return;
    }

    this.loadNextScenesPage();
  }

  private setupStudioSearch(): void {
    this.studioSearchSubscription = this.studioSearchTerms
      .pipe(
        map((value) => value.trim()),
        debounceTime(PerformerPageComponent.SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
        switchMap((query) => {
          if (!query) {
            this.studioOptions.set([]);
            this.studioSelectOptions.set([]);
            this.studioSearchError.set(null);
            return of<PerformerStudioOption[]>([]);
          }

          this.studioSearchLoading.set(true);
          this.studioSearchError.set(null);

          return this.discoverService.searchPerformerStudios(query).pipe(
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
        this.studioSelectOptions.set(
          options.map((network) => ({
            label: network.name,
            items: [
              {
                label: `${network.name} (Network)`,
                value: network.id,
              },
              ...network.childStudios.map((child) => ({
                label: child.name,
                value: child.id,
              })),
            ],
          })),
        );
      });
  }

  private readUrlFilterState(queryParamMap: import('@angular/router').ParamMap): {
    sort: SceneFeedSort;
    direction: SortDirection;
    onlyFavoriteStudios: boolean;
    studioIds: string[];
    tagIds: string[];
    tagNamesById: Map<string, string>;
  } {
    const sortParam = queryParamMap.get('sort');
    const sort: SceneFeedSort =
      sortParam === 'DATE' ||
      sortParam === 'TITLE' ||
      sortParam === 'TRENDING' ||
      sortParam === 'CREATED_AT' ||
      sortParam === 'UPDATED_AT' ||
      sortParam === 'POPULARITY' ||
      sortParam === 'DURATION'
        ? sortParam
        : PerformerPageComponent.DEFAULT_SORT;
    const directionParam = queryParamMap.get('dir');
    const direction: SortDirection =
      directionParam === 'ASC' || directionParam === 'DESC'
        ? directionParam
        : PerformerPageComponent.DEFAULT_DIRECTION;

    const onlyFavoriteStudiosParam = queryParamMap.get('favStudios');
    const onlyFavoriteStudios =
      onlyFavoriteStudiosParam === '1' || onlyFavoriteStudiosParam === 'true';

    const studioIds = this.dedupeStrings(
      (queryParamMap.get('studios') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    );

    const rawTagIds = (queryParamMap.get('tags') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    // The names go in the address with the ids, so a reload shows names, not ids.
    const rawTagNames = splitTagNames(queryParamMap.get('tagNames'));
    const tagNamesById = new Map<string, string>();
    rawTagIds.forEach((id, index) => {
      const name = rawTagNames[index];
      if (name) {
        tagNamesById.set(id, name);
      }
    });
    const tagIds = this.dedupeStrings(rawTagIds);

    return {
      sort,
      direction,
      onlyFavoriteStudios,
      studioIds,
      tagIds,
      tagNamesById,
    };
  }

  private applyUrlFilterState(state: {
    sort: SceneFeedSort;
    direction: SortDirection;
    onlyFavoriteStudios: boolean;
    studioIds: string[];
    tagIds: string[];
    tagNamesById: Map<string, string>;
  }): boolean {
    const currentStudioIds = this.selectedStudiosIds();
    const currentTagIds = this.selectedTags().map((tag) => tag.id);
    const studiosChanged = !this.areStringArraysEqual(currentStudioIds, state.studioIds);
    const tagsChanged = !this.areStringArraysEqual(currentTagIds, state.tagIds);
    const changed =
      this.sceneSort() !== state.sort ||
      this.sceneSortDirection() !== state.direction ||
      this.onlyFavoriteStudios() !== state.onlyFavoriteStudios ||
      studiosChanged ||
      tagsChanged;

    if (!changed) {
      return false;
    }

    this.sceneSort.set(state.sort);
    this.sceneSortDirection.set(state.direction);
    this.onlyFavoriteStudios.set(state.onlyFavoriteStudios);

    if (studiosChanged) {
      const previousLabels = new Map(
        this.selectedStudios().map((studio) => [studio.id, studio.label]),
      );
      const facetNames = new Map(
        (this.facets()?.studios ?? []).map((studio) => [studio.id, studio.name]),
      );
      this.selectedStudios.set(
        state.studioIds.map((id) => ({
          id,
          label:
            previousLabels.get(id) ?? facetNames.get(id) ?? this.studioNamesFound.get(id) ?? id,
        })),
      );
      this.studioSelectedIds.set(state.studioIds);
      // Facets already in (or failed): they won't name these, so ask now.
      const performerId = this.performerId();
      if (performerId && this.facetsSettled) {
        this.lookUpUnnamedStudios(performerId);
      }
    }

    if (tagsChanged) {
      const previousTags = new Map(this.selectedTags().map((tag) => [tag.id, tag]));
      this.selectedTags.set(
        state.tagIds.map((id) => {
          const existing = previousTags.get(id);
          if (existing) {
            return existing;
          }

          return {
            id,
            name: state.tagNamesById.get(id) ?? this.facetTagName(id) ?? id,
            description: null,
            aliases: [],
          } satisfies SceneTagOption;
        }),
      );
      this.tagSelectedIds.set(state.tagIds);
    }

    this.rebuildTagSelectOptions(this.tagOptions());
    return true;
  }

  private syncUrlWithCurrentFilters(replaceUrl: boolean): void {
    const next = {
      sort: this.sceneSort() === PerformerPageComponent.DEFAULT_SORT ? null : this.sceneSort(),
      dir:
        this.sceneSortDirection() === PerformerPageComponent.DEFAULT_DIRECTION
          ? null
          : this.sceneSortDirection(),
      favStudios: this.onlyFavoriteStudios() ? '1' : null,
      studios: this.selectedStudiosIds().length > 0 ? this.selectedStudiosIds().join(',') : null,
      tags:
        this.selectedTags().length > 0
          ? this.selectedTags()
              .map((tag) => tag.id)
              .join(',')
          : null,
      tagNames:
        this.selectedTags().length > 0
          ? joinTagNames(this.selectedTags().map((tag) => tag.name))
          : null,
    };

    const missing = this.missingOnly() ? '1' : null;
    const current = this.route.snapshot.queryParamMap;
    if (
      (current.get('missing') ?? null) === missing &&
      (current.get('sort') ?? null) === next.sort &&
      (current.get('dir') ?? null) === next.dir &&
      (current.get('favStudios') ?? null) === next.favStudios &&
      (current.get('studios') ?? null) === next.studios &&
      (current.get('tags') ?? null) === next.tags &&
      (current.get('tagNames') ?? null) === next.tagNames
    ) {
      return;
    }

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { ...next, missing },
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private setupTagSearch(): void {
    this.tagSearchSubscription = this.tagSearchTerms
      .pipe(
        map((value) => value.trim()),
        debounceTime(PerformerPageComponent.SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
        switchMap((query) => {
          if (!query) {
            this.tagOptions.set([]);
            this.tagSearchError.set(null);
            return of<SceneTagOption[]>([]);
          }

          this.tagSearchLoading.set(true);
          this.tagSearchError.set(null);

          return this.discoverService.searchSceneTags(query).pipe(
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
        this.rebuildTagSelectOptions(options);
      });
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

  private parseReturnTo(
    rawReturnTo: string | null,
    fallback: string,
  ): { path: string; queryParams: Params } {
    const trimmed = rawReturnTo?.trim();
    if (!trimmed) {
      return { path: fallback, queryParams: {} };
    }

    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
      return { path: fallback, queryParams: {} };
    }

    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
      return { path: fallback, queryParams: {} };
    }

    try {
      const parsed = this.router.parseUrl(trimmed);
      const primarySegments = parsed.root.children['primary']?.segments ?? [];
      const path = `/${primarySegments.map((segment) => segment.path).join('/')}`;
      const canonicalPath = path === '/discover' ? '/scenes' : path;
      return {
        path: canonicalPath === '/' ? fallback : canonicalPath,
        queryParams: parsed.queryParams,
      };
    } catch {
      return { path: fallback, queryParams: {} };
    }
  }

  private rebuildTagSelectOptions(searchResults: SceneTagOption[]): void {
    const merged = new Map<string, MultiSelectOption>();

    for (const tag of this.selectedTags()) {
      merged.set(tag.id, {
        label: tag.name,
        value: tag.id,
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

          if (this.scenesInFlight() || !this.scenesHasMore()) {
            return;
          }

          this.loadNextScenesPage();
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
