import { SceneStatusBadgeComponent } from '../../shared/scene-status-badge/scene-status-badge.component';
import type { SceneStatus } from '../../core/api/discover.types';
import { SheetComponent } from '../../shared/sheet/sheet.component';
import { CatalogWantsComponent } from './catalog-wants/catalog-wants.component';
import {
  FilterChipComponent,
  FilterPanelDirective,
} from '../../shared/filter-bar/filter-chip.component';
import {
  FilterOption,
  FilterOptionsComponent,
} from '../../shared/filter-bar/filter-options.component';
import { PageTabsComponent } from '../../shared/page-tabs/page-tabs.component';
import { failureReason } from './failure-reason';
import { YouMayEnjoyComponent } from '../../shared/you-may-enjoy/you-may-enjoy.component';
import { StageTrackComponent } from '../../shared/stage-track/stage-track.component';
import {
  Stage,
  stagesForHandoff,
  stagesForStatus,
  timeLeftText,
  percentText,
} from '../../shared/stage-track/stage-track';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SelectionBarComponent } from '../../shared/selection-bar/selection-bar.component';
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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize, Subscription } from 'rxjs';
import { Message } from 'primeng/message';
import { AcquisitionService } from '../../core/api/acquisition.service';
import {
  DownloadHandoffApiService,
  ProcessingHandoff,
} from '../../core/api/download-handoff.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { OrganizerApiService, WaitingCheck } from '../../core/api/organizer.service';
import {
  AcquisitionCountsByLifecycle,
  AcquisitionFeedOptions,
  AcquisitionLifecycleFilter,
  AcquisitionLifecycleState,
  AcquisitionSceneItem,
  AcquisitionSort,
} from '../../core/api/acquisition.types';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { SceneTimelineComponent } from '../../shared/scene-timeline/scene-timeline.component';
import {
  SceneTimeline,
  TimelineAction,
  TimelineApiService,
  timelineTone,
} from '../../core/api/timeline.service';
import {
  buildReadinessPageAlert,
  firstUseEmptyStateCopy,
  initialIndexingGuidance,
} from '../../shared/readiness/first-run-readiness.utils';

type AcquisitionSectionTone = 'attention' | 'pending' | 'active' | 'passive' | 'done' | 'overview';

interface AcquisitionTab {
  lifecycle: AcquisitionLifecycleFilter;
  label: string;
  count: number;
  tone: AcquisitionSectionTone;
}

/** A failed download you started stays on Requests this long. */
const FAILED_HANDOFF_SHOWN_MS = 24 * 3600_000;
/** While something is downloading, the list refreshes itself this often. */
/** A download still on its way (not done, failed or stopped watching). */
const ACTIVE_HANDOFF_STAGES = ['queued', 'downloading', 'unpacking', 'moving', 'linking'];
const LIVE_REFRESH_MS = 15_000;
/** The API sends at most 50 at once: up to two pages refresh as one. */
const LIVE_REFRESH_MAX = 48;

interface AcquisitionSectionView {
  /** 'ANY' is the single flat list shown when sorting by date or title. */
  lifecycle: AcquisitionLifecycleFilter;
  label: string;
  description: string;
  tone: AcquisitionSectionTone;
  totalCount: number;
  items: AcquisitionSceneItem[];
}

interface AcquisitionUrlState {
  lifecycle: AcquisitionLifecycleFilter;
  q: string;
  sort: AcquisitionSort;
}

export const ACQUISITION_SORT_OPTIONS: ReadonlyArray<{ value: AcquisitionSort; label: string }> = [
  { value: 'status', label: 'By status' },
  { value: 'requested-desc', label: 'Recently added' },
  { value: 'requested-asc', label: 'Oldest added' },
  { value: 'released-desc', label: 'Newest release' },
  { value: 'released-asc', label: 'Oldest release' },
  { value: 'title', label: 'Title (A–Z)' },
];

const SEARCH_DEBOUNCE_MS = 300;

const COMPACT_KEY = 'stashboard.wanted.compact';

function readCompact(): boolean {
  try {
    return localStorage.getItem(COMPACT_KEY) === '1';
  } catch {
    return false;
  }
}

interface AcquisitionPageAlert {
  eyebrow: string;
  title: string;
  message: string;
}

@Component({
  selector: 'app-acquisition-page',
  imports: [
    CatalogWantsComponent,
    FilterChipComponent,
    FilterPanelDirective,
    FilterOptionsComponent,
    PageTabsComponent,
    StageTrackComponent,
    SkeletonComponent,
    RouterLink,
    Message,
    SelectionBarComponent,
    SceneTimelineComponent,
    YouMayEnjoyComponent,
    SheetComponent,
    SceneStatusBadgeComponent,
  ],
  templateUrl: './acquisition-page.component.html',
  styleUrl: './acquisition-page.component.scss',
})
export class AcquisitionPageComponent implements OnInit, AfterViewInit, OnDestroy {
  /** Wanted is a page of its own now, with no tabs. */
  protected readonly pageTabs = [] as const;
  private static readonly PAGE_SIZE = 24;
  private static readonly EMPTY_COUNTS: AcquisitionCountsByLifecycle = {
    REQUESTED: 0,
    DOWNLOADING: 0,
    IMPORT_PENDING: 0,
    FAILED: 0,
    UNMONITORED: 0,
    AVAILABLE: 0,
  };
  /** The order the API lists them in (and the Home "Still Waiting" rail shows). */
  private static readonly LIFECYCLE_ORDER: AcquisitionLifecycleState[] = [
    'FAILED',
    'DOWNLOADING',
    'IMPORT_PENDING',
    'REQUESTED',
  ];

  private readonly acquisitionService = inject(AcquisitionService);
  private readonly downloadsApi = inject(DownloadHandoffApiService);

  // ---------- downloads you started (Find downloads, Prowlarr) ----------

  /** In flight, or failed in the last day; SABnzbd's, so not in Whisparr's list. */
  protected readonly handoffs = signal<ProcessingHandoff[]>([]);
  /** Downloads whose scene isn't already a card below, so nothing shows twice. */
  protected readonly extraHandoffs = computed(() => {
    if (!this.showsHandoffs()) {
      return [];
    }
    const shown = new Set(this.items().map((item) => item.id));
    const downloading = this.selectedLifecycle() === 'DOWNLOADING';
    return this.handoffs().filter(
      (handoff) =>
        (!handoff.sceneId || !shown.has(handoff.sceneId)) &&
        (!downloading || ['queued', 'downloading', 'unpacking'].includes(handoff.stage)),
    );
  });
  private handoffsRequest: Subscription | null = null;

  /** Only All and Downloading show them, and not while searching. */
  private showsHandoffs(): boolean {
    const lifecycle = this.selectedLifecycle();
    return !this.hasSearch() && (lifecycle === 'ANY' || lifecycle === 'DOWNLOADING');
  }

  /** Takes a failed download off the list; it stays recorded. */
  protected clearHandoff(handoff: ProcessingHandoff): void {
    this.handoffs.update((list) => list.filter((entry) => entry.id !== handoff.id));
    this.downloadsApi.clearHandoff(handoff.id).subscribe({
      error: () => {
        this.notifications.error('Couldn’t clear it', 'Try again.');
        this.loadHandoffs();
      },
    });
  }

  private loadHandoffs(): void {
    // A newer view wins over a request still in flight.
    this.handoffsRequest?.unsubscribe();
    this.handoffsRequest = null;
    // Read in every view: the cards show where their downloads are, even
    // where the downloads aren't listed on their own (Wanted, a search).
    this.handoffsRequest = this.downloadsApi.processing().subscribe({
      next: (processing) => {
        const since = Date.now() - FAILED_HANDOFF_SHOWN_MS;
        const active = processing.handoffs.filter((handoff) => handoff.stage !== 'ignored');
        const failed = processing.recentHandoffs.filter(
          (handoff) => handoff.stage === 'failed' && Date.parse(handoff.updatedAt) >= since,
        );
        const before = this.activeCardHandoffs();
        this.handoffs.set([...active, ...failed]);
        // A card's download just finished: fetch the cards once more, so the
        // card shows where the scene is now rather than its last step.
        const after = this.activeCardHandoffs();
        if ([...before].some((sceneId) => !after.has(sceneId))) {
          this.handoffFinishes += 1;
        }
      },
      // Keep what is shown; the next refresh tries again.
      error: () => undefined,
    });
  }

  /** The same four steps as a request, from where SABnzbd and Stashboard are. */
  protected handoffStages(handoff: ProcessingHandoff): Stage[] {
    return stagesForHandoff(handoff.stage, !!handoff.finalPath);
  }

  protected handoffProgressText(handoff: ProcessingHandoff): string | null {
    const left = timeLeftText(handoff.timeLeft);
    const parts = [
      handoff.progress !== null ? `${percentText(handoff.progress)}%` : null,
      left,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  }

  private handoffsActive(): boolean {
    return this.handoffs().some((handoff) => ACTIVE_HANDOFF_STAGES.includes(handoff.stage));
  }

  /**
   * A card on screen whose download (hidden behind the card) is on its way:
   * the card's own step moves with it, so it's fetched again too.
   */
  private cardHasActiveHandoff(): boolean {
    return this.activeCardHandoffs().size > 0;
  }

  /** Scenes on screen whose download is on its way. */
  private activeCardHandoffs(): Set<string> {
    const active = new Set(
      this.handoffs()
        .filter((handoff) => handoff.sceneId && ACTIVE_HANDOFF_STAGES.includes(handoff.stage))
        .map((handoff) => handoff.sceneId as string),
    );
    return new Set(
      this.items()
        .map((item) => item.id)
        .filter((id) => active.has(id)),
    );
  }
  private readonly notifications = inject(AppNotificationsService);
  private readonly timelineApi = inject(TimelineApiService);

  // ---------- "where it is now" on each card ----------

  /** The short timeline for each loaded card, by scene; one request per page of cards. */
  protected readonly timelines = signal<ReadonlyMap<string, SceneTimeline>>(new Map());
  protected readonly timelineTone = timelineTone;

  protected onTimelineAction(item: AcquisitionSceneItem, action: TimelineAction): void {
    if (action.kind === 'pick-release') {
      this.pickRelease(item);
    } else {
      this.openScene(item);
    }
  }

  /** The scene's page, where "Status details" has the raw facts. */
  protected openScene(item: AcquisitionSceneItem): void {
    void this.router.navigate(['/scene', item.id], {
      queryParams: { returnTo: this.currentRouteUrl() },
    });
  }

  /** Fetches the cards' one-liners in one go; without them the cards still work. */
  private loadTimelines(ids: string[], version: number): void {
    const wanted = ids.filter((id) => !this.timelines().has(id));
    if (wanted.length === 0) {
      return;
    }
    this.timelineApi.scenes(wanted).subscribe({
      next: (items) => {
        if (version !== this.feedVersion) {
          return;
        }
        const next = new Map(this.timelines());
        for (const item of items) {
          next.set(item.stashId, item);
        }
        this.timelines.set(next);
      },
      error: () => undefined,
    });
  }

  // ---------- Cards or Compact ----------

  /** Compact rows, for running down a long list; remembered on this device. */
  protected readonly compact = signal(readCompact());

  protected setCompact(on: boolean): void {
    this.compact.set(on);
    try {
      localStorage.setItem(COMPACT_KEY, on ? '1' : '0');
    } catch {
      // Private mode or storage full: the choice holds for this visit.
    }
  }

  /**
   * Where a scene is, for the status dot every list shares. A download ahead
   * of Whisparr counts: downloading, or already in the library and waiting
   * for Stash.
   */
  protected cardStatus(item: AcquisitionSceneItem): SceneStatus {
    const stage = this.aheadHandoff(item)?.stage;
    if (stage === 'moving' || stage === 'linking') {
      return { state: 'IMPORT_PENDING' };
    }
    if (stage) {
      return { state: 'DOWNLOADING' };
    }
    return { state: item.status.state as SceneStatus['state'] };
  }

  /**
   * What Compact adds after the dot, where its progress bar is hidden:
   * queued, how far along, or done in SABnzbd but not yet brought in.
   */
  protected compactDetail(item: AcquisitionSceneItem): string | null {
    const handoff = this.aheadHandoff(item);
    if (handoff?.stage === 'queued') {
      return 'Queued';
    }
    if (handoff?.stage === 'moving' || handoff?.stage === 'linking') {
      return null;
    }
    if (!handoff && item.download?.after === 'downloaded') {
      return 'Downloaded';
    }
    if (!handoff && item.download?.after === 'unpacking') {
      return 'Unpacking';
    }
    const progress = handoff ? handoff.progress : (item.download?.progress ?? null);
    return (handoff || item.status.state === 'DOWNLOADING') && progress !== null
      ? `${percentText(progress)}%`
      : null;
  }

  // ---------- the side panel ----------

  /** The scene whose panel is open; the card's latest copy fills it. */
  private readonly detailId = signal<string | null>(null);
  protected readonly detailItem = computed(() => {
    const id = this.detailId();
    return id ? (this.items().find((item) => item.id === id) ?? null) : null;
  });
  protected readonly panelBusy = signal(false);
  protected readonly confirmPanelRemove = signal(false);

  /** A tap on a card: picks it while selecting, else opens its panel. */
  protected openDetails(item: AcquisitionSceneItem): void {
    if (this.selecting()) {
      this.togglePick(item.id);
      return;
    }
    this.confirmPanelRemove.set(false);
    this.detailId.set(item.id);
  }

  protected closeDetails(): void {
    this.detailId.set(null);
    this.confirmPanelRemove.set(false);
  }

  /**
   * The panel's opening line: why it stopped, why it's set aside, or where
   * it is. None for one waiting on Stash: its own reason follows.
   */
  protected panelSummary(item: AcquisitionSceneItem): string | null {
    const detail = this.operationalDetail(item) ?? (this.lifecycleHelperText(item) || null);
    if (detail) {
      return detail;
    }
    if (item.status.state === 'UNMONITORED') {
      return 'Whisparr has this scene but isn’t monitoring it, so it won’t look for a release, and Find missing skips it. Monitor it in Whisparr, or request it again from the scene page, to start looking.';
    }
    if (item.status.state === 'IMPORT_PENDING') {
      return null;
    }
    return this.timelines().get(item.id)?.now ?? null;
  }

  /** Search again, or remove (a second tap), for the scene in the panel. */
  protected runForItem(action: 'search' | 'remove', item: AcquisitionSceneItem): void {
    if (this.panelBusy()) {
      return;
    }
    if (action === 'remove' && !this.confirmPanelRemove()) {
      this.confirmPanelRemove.set(true);
      return;
    }
    this.confirmPanelRemove.set(false);
    this.panelBusy.set(true);
    this.acquisitionService
      .bulk(action, [item.id])
      .pipe(finalize(() => this.panelBusy.set(false)))
      .subscribe({
        next: (result) => {
          if (result.failed.length) {
            this.notifications.error('That didn’t work', result.failed[0].reason);
            return;
          }
          if (action === 'search') {
            this.notifications.success('Searching again', item.title);
            return;
          }
          this.notifications.success('Removed from Whisparr', item.title);
          this.closeDetails();
          this.resetFeedAndReload();
        },
        error: (error: { error?: { message?: string } }) =>
          this.notifications.error('That didn’t work', error?.error?.message ?? 'Try again.'),
      });
  }

  // ---------- picking scenes for bulk actions ----------

  protected readonly selecting = signal(false);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly bulkBusy = signal(false);
  protected readonly confirmRemove = signal(false);

  protected startSelecting(): void {
    this.selecting.set(true);
    this.picked.set(new Set());
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
    this.picked.set(new Set());
    this.confirmRemove.set(false);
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
    this.confirmRemove.set(false);
  }

  protected pickAll(): void {
    this.picked.set(new Set(this.items().map((item) => item.id)));
  }

  protected pickNone(): void {
    this.picked.set(new Set());
  }

  /** Searches again for, or removes, the picked scenes; removing needs a second tap. */
  protected runBulk(action: 'search' | 'remove'): void {
    const ids = [...this.picked()];
    if (ids.length === 0 || this.bulkBusy()) {
      return;
    }
    if (action === 'remove' && !this.confirmRemove()) {
      this.confirmRemove.set(true);
      setTimeout(() => this.confirmRemove.set(false), 5000);
      return;
    }
    this.confirmRemove.set(false);
    this.bulkBusy.set(true);
    this.acquisitionService.bulk(action, ids.slice(0, 100)).subscribe({
      next: (result) => {
        this.bulkBusy.set(false);
        const what =
          action === 'search'
            ? `Searching again for ${result.done}`
            : `Removed ${result.done} from Whisparr`;
        if (result.failed.length) {
          this.notifications.error(
            `${what}, ${result.failed.length} didn’t work`,
            result.failed[0].reason,
          );
        } else {
          this.notifications.success(
            what,
            result.done === 1 ? '1 scene.' : `${result.done} scenes.`,
          );
        }
        this.stopSelecting();
        if (action === 'remove') {
          this.resetFeedAndReload();
        }
      },
      error: (error: { error?: { message?: string } }) => {
        this.bulkBusy.set(false);
        this.notifications.error('That didn’t work', error?.error?.message ?? 'Try again.');
      },
    });
  }
  private readonly organizerService = inject(OrganizerApiService);
  private readonly releaseSearch = inject(ReleaseSearchService);
  private grabbedSubscription?: Subscription;
  private readonly runtimeHealthService = inject(RuntimeHealthService);
  private readonly setupStatusStore = inject(SetupStatusStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private queryParamSubscription: Subscription | null = null;
  private observer: IntersectionObserver | null = null;
  private sentinelElement: HTMLDivElement | null = null;
  private sentinelIntersecting = false;
  private feedVersion = 0;
  private pendingReload = false;
  private hasHydratedFromUrl = false;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private liveRefreshing = false;
  /**
   * Card downloads that finished, and how many of them a fetch of the cards
   * has caught up with. A finish while a fetch is on its way isn't counted
   * as caught up: that fetch may hold the card's earlier step.
   */
  private handoffFinishes = 0;
  private handoffFinishesFetched = 0;

  /** The list of scenes wanted from other catalogs; refreshed with the page. */
  @ViewChild(CatalogWantsComponent) private catalogWantsList?: CatalogWantsComponent;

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
  protected readonly checkingWaiting = signal(false);
  protected readonly waitingCheck = signal<WaitingCheck | null>(null);
  protected readonly waitingCheckError = signal<string | null>(null);
  /** A waiting scene's fix that failed, kept with that scene so no other panel shows it. */
  private readonly waitingFixError = signal<{ sceneId: string; message: string } | null>(null);
  /** Why each scene waits for import, by scene, from the last check. */
  protected readonly waitingReasons = computed(
    () => new Map((this.waitingCheck()?.left ?? []).map((scene) => [scene.stashId, scene])),
  );
  /** Waiting scenes the check explained that aren't among the cards loaded. */
  protected readonly waitingNotShown = computed(() => {
    const shown = new Set(this.items().map((item) => item.id));
    return (this.waitingCheck()?.left ?? []).filter((scene) => !shown.has(scene.stashId));
  });
  /** The page checks "Waiting for Stash" by itself once, so every card says why. */
  private waitingAutoChecked = false;
  protected readonly loadingMore = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly loadMoreError = signal<string | null>(null);
  protected readonly total = signal(0);
  protected readonly page = signal(0);
  protected readonly hasMore = signal(true);
  protected readonly inFlight = signal(false);
  protected readonly items = signal<AcquisitionSceneItem[]>([]);
  protected readonly runtimeHealth = this.runtimeHealthService.status;
  protected readonly selectedLifecycle = signal<AcquisitionLifecycleFilter>('ANY');
  protected readonly sortChoices: FilterOption[] = ACQUISITION_SORT_OPTIONS.map((option) => ({
    id: option.value,
    label: option.label,
  }));
  protected readonly sortLabel = computed(
    () =>
      ACQUISITION_SORT_OPTIONS.find((option) => option.value === this.selectedSort())?.label ??
      'Sort',
  );
  /** The search the list is showing; `searchDraft` is what is typed so far. */
  protected readonly searchQuery = signal('');
  protected readonly searchDraft = signal('');
  protected readonly selectedSort = signal<AcquisitionSort>('status');
  protected readonly countsByLifecycle = signal<AcquisitionCountsByLifecycle>(
    AcquisitionPageComponent.EMPTY_COUNTS,
  );
  protected readonly tabs = computed<AcquisitionTab[]>(() =>
    (
      [
        'ANY',
        'REQUESTED',
        'DOWNLOADING',
        'IMPORT_PENDING',
        'FAILED',
        'UNMONITORED',
        'AVAILABLE',
      ] as const
    ).map((lifecycle) => ({
      lifecycle,
      label: this.filterLabel(lifecycle),
      count: this.countForLifecycle(lifecycle),
      tone: lifecycle === 'ANY' ? 'overview' : this.lifecycleTone(lifecycle),
    })),
  );
  protected readonly visibleSections = computed<AcquisitionSectionView[]>(() => {
    const items = this.items();
    const selectedLifecycle = this.selectedLifecycle();

    // Sorted by date or title: one list in that order, not grouped by stage.
    if (selectedLifecycle === 'ANY' && this.selectedSort() !== 'status') {
      return [
        {
          lifecycle: 'ANY',
          label: 'All tracked',
          description: '',
          tone: 'overview',
          totalCount: this.total(),
          items,
        },
      ];
    }

    if (selectedLifecycle !== 'ANY') {
      return [
        this.buildSection(selectedLifecycle, items, this.countForLifecycle(selectedLifecycle)),
      ];
    }

    return AcquisitionPageComponent.LIFECYCLE_ORDER.map((lifecycle) =>
      this.buildSection(
        lifecycle,
        items.filter((item) => item.status.state === lifecycle),
        this.countForLifecycle(lifecycle),
      ),
    ).filter((section) => section.items.length > 0);
  });
  protected readonly pageAlert = computed<AcquisitionPageAlert | null>(() => {
    return buildReadinessPageAlert(
      'acquisition',
      this.setupStatusStore.status(),
      this.runtimeHealth(),
    );
  });

  ngOnInit(): void {
    this.runtimeHealthService.ensureStarted();
    this.setupUrlStateSync();
    this.liveTimer = setInterval(() => this.liveRefresh(), LIVE_REFRESH_MS);
    // A release picked from a card is downloading now: show it moving.
    this.grabbedSubscription = this.releaseSearch.grabbed.subscribe(() =>
      this.resetFeedAndReload(),
    );
  }

  ngAfterViewInit(): void {
    this.setupIntersectionObserver();
  }

  ngOnDestroy(): void {
    if (this.observer && this.sentinelElement) {
      this.observer.unobserve(this.sentinelElement);
    }
    this.observer?.disconnect();
    this.queryParamSubscription?.unsubscribe();
    this.grabbedSubscription?.unsubscribe();
    this.handoffsRequest?.unsubscribe();
    this.cancelSearchTimer();
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
    }
  }

  protected hasSearch(): boolean {
    return this.searchQuery().length > 0;
  }

  protected onSearchInput(value: string): void {
    this.searchDraft.set(value);
    this.cancelSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.applySearch(value);
    }, SEARCH_DEBOUNCE_MS);
  }

  /** Enter searches right away instead of waiting for the pause. */
  protected submitSearch(): void {
    this.cancelSearchTimer();
    this.applySearch(this.searchDraft());
  }

  protected clearSearch(): void {
    this.cancelSearchTimer();
    this.searchDraft.set('');
    this.applySearch('');
  }

  protected selectSort(value: string): void {
    const next = this.readSort(value);
    if (this.selectedSort() === next) {
      return;
    }

    this.selectedSort.set(next);
    this.syncUrlWithCurrentFilter(false);
    this.resetFeedAndReload();
  }

  private applySearch(value: string): void {
    const next = value.trim();
    if (this.searchQuery() === next) {
      return;
    }

    this.searchQuery.set(next);
    this.syncUrlWithCurrentFilter(true);
    this.resetFeedAndReload();
  }

  private cancelSearchTimer(): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  private feedOptions(): AcquisitionFeedOptions {
    return { q: this.searchQuery(), sort: this.selectedSort() };
  }

  protected hasItems(): boolean {
    return this.items().length > 0;
  }

  protected retryInitialLoad(): void {
    if (this.inFlight()) {
      return;
    }

    this.runtimeHealthService.requestRefresh();
    this.error.set(null);
    this.loadNextPage();
  }

  /** Whisparr's interactive search for this scene, right from the list. */
  protected pickRelease(item: AcquisitionSceneItem): void {
    this.releaseSearch.open({ stashId: item.id, title: item.title, source: 'whisparr' });
  }

  /**
   * What went wrong for a waiting scene's panel: its own fix that failed, or
   * the check of every waiting scene (which covers this one too).
   */
  /** A failed fix for this scene alone (rows for scenes without a card show it too). */
  protected fixErrorFor(sceneId: string): string | null {
    const fix = this.waitingFixError();
    return fix?.sceneId === sceneId ? fix.message : null;
  }

  protected panelWaitingError(sceneId: string): string | null {
    const fix = this.waitingFixError();
    return fix?.sceneId === sceneId ? fix.message : this.waitingCheckError();
  }

  /** Fixes what it can for "waiting for import" and says why the rest wait. */
  protected checkWaiting(): void {
    if (this.checkingWaiting()) {
      return;
    }
    this.checkingWaiting.set(true);
    this.waitingCheckError.set(null);
    this.organizerService
      .checkWaiting()
      .pipe(finalize(() => this.checkingWaiting.set(false)))
      .subscribe({
        next: (result) => {
          this.waitingCheck.set(result);
          if (result.fixed > 0) {
            this.resetFeedAndReload();
          }
        },
        error: () => this.waitingCheckError.set('Couldn’t check these scenes. Try again.'),
      });
  }

  /** Stash has the file under the wrong scene: link it to this one instead. */
  protected linkToWaitingScene(stashId: string): void {
    if (this.checkingWaiting()) {
      return;
    }
    this.checkingWaiting.set(true);
    this.waitingFixError.set(null);
    this.organizerService
      .linkToWaitingScene(stashId)
      .pipe(finalize(() => this.checkingWaiting.set(false)))
      .subscribe({
        next: (result) => {
          // Each fix ends with a fresh check: an older check's error no longer holds.
          this.waitingCheckError.set(null);
          this.waitingCheck.set(result);
          this.resetFeedAndReload();
        },
        error: (error: { error?: { message?: unknown } }) => {
          const message = error?.error?.message;
          this.waitingFixError.set({
            sceneId: stashId,
            message:
              typeof message === 'string' && message
                ? message
                : 'Couldn’t link it to this scene. Try again.',
          });
        },
      });
  }

  /** Match scenes, searched for this file among all scenes (it's matched, just wrongly). */
  protected pickMatchParams(path: string | null): Record<string, string> {
    const name =
      (path ?? '')
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.[^.]+$/, '') ?? '';
    return { q: name, scope: 'all' };
  }

  /** Counts Whisparr's scene as the one Stash has, so it stops waiting. */
  protected markSameScene(stashId: string): void {
    if (this.checkingWaiting()) {
      return;
    }
    this.checkingWaiting.set(true);
    this.waitingFixError.set(null);
    this.organizerService
      .markSameScene(stashId)
      .pipe(finalize(() => this.checkingWaiting.set(false)))
      .subscribe({
        next: (result) => {
          // Each fix ends with a fresh check: an older check's error no longer holds.
          this.waitingCheckError.set(null);
          this.waitingCheck.set(result);
          this.resetFeedAndReload();
        },
        error: (error: { error?: { message?: unknown } }) => {
          const message = error?.error?.message;
          this.waitingFixError.set({
            sceneId: stashId,
            message:
              typeof message === 'string' && message
                ? message
                : 'Couldn’t link that scene. Try again.',
          });
        },
      });
  }

  protected retryLoadMore(): void {
    if (this.inFlight() || !this.hasMore()) {
      return;
    }

    this.loadMoreError.set(null);
    this.loadNextPage();
  }

  protected selectLifecycle(next: AcquisitionLifecycleFilter): void {
    if (this.selectedLifecycle() === next) {
      return;
    }

    this.selectedLifecycle.set(next);
    this.syncUrlWithCurrentFilter(false);
    this.resetFeedAndReload();
  }

  protected countForLifecycle(lifecycle: AcquisitionLifecycleFilter): number {
    const counts = this.countsByLifecycle();

    switch (lifecycle) {
      case 'REQUESTED':
        return counts.REQUESTED;
      case 'DOWNLOADING':
        return counts.DOWNLOADING;
      case 'IMPORT_PENDING':
        return counts.IMPORT_PENDING;
      case 'FAILED':
        return counts.FAILED;
      case 'UNMONITORED':
        return counts.UNMONITORED ?? 0;
      case 'AVAILABLE':
        return counts.AVAILABLE ?? 0;
      case 'ANY':
      default:
        return counts.REQUESTED + counts.DOWNLOADING + counts.IMPORT_PENDING + counts.FAILED;
    }
  }

  protected pageSummaryText(): string {
    if (this.hasSearch()) {
      return `${this.countLabel(this.total(), 'scene')} match “${this.searchQuery()}”.`;
    }

    const totalTracked = this.countForLifecycle('ANY');
    const failedCount = this.countForLifecycle('FAILED');
    const selectedLifecycle = this.selectedLifecycle();

    if (selectedLifecycle === 'ANY') {
      if (totalTracked === 0) {
        return 'Nothing is active right now. New requests begin in Scenes and completed imports continue in Library.';
      }

      if (failedCount > 0) {
        return `${this.countLabel(failedCount, 'scene')} need attention first. The remaining sections show what is still progressing normally.`;
      }

      return `${this.countLabel(totalTracked, 'scene')} are moving through Whisparr and toward your library right now.`;
    }

    return `${this.total()} ${this.filterLabel(selectedLifecycle).toLowerCase()} scenes match the current focus.`;
  }

  /** Requested → Downloading → Waiting for Stash → In library, with where it is now. */
  protected stages(item: AcquisitionSceneItem): Stage[] {
    const handoff = this.aheadHandoff(item);
    return handoff
      ? this.handoffStages(handoff)
      : stagesForStatus(item.status.state, item.queueState);
  }

  /** Active downloads Stashboard sent, by the scene they're for. */
  private readonly activeHandoffByScene = computed(
    () =>
      new Map(
        this.handoffs()
          .filter((handoff) => handoff.sceneId && ACTIVE_HANDOFF_STAGES.includes(handoff.stage))
          .map((handoff) => [handoff.sceneId as string, handoff]),
      ),
  );

  /**
   * The download Stashboard sent for a card that still says Wanted: Whisparr
   * doesn't know about it yet, so the card shows where the download is.
   */
  protected aheadHandoff(item: AcquisitionSceneItem): ProcessingHandoff | null {
    const state = item.status.state;
    if (state !== 'REQUESTED' && state !== 'NOT_REQUESTED') {
      return null;
    }
    return this.activeHandoffByScene().get(item.id) ?? null;
  }

  /** "45% · 6 min left", or null when Whisparr hasn't said. */
  protected downloadText(item: AcquisitionSceneItem): string | null {
    const download = item.download;
    if (download?.after === 'downloaded') {
      return 'Downloaded · Whisparr brings it in next';
    }
    if (download?.after === 'unpacking') {
      return 'Downloaded · unpacking';
    }
    if (!download || (download.progress === null && !download.timeLeft)) {
      return null;
    }
    const left = timeLeftText(download.timeLeft);
    return [download.progress !== null ? `${percentText(download.progress)}%` : null, left]
      .filter(Boolean)
      .join(' · ');
  }

  /** "May 14, 2026 · Velvet Films": the release date and studio on one line. */
  protected cardMeta(releaseDate: string | null, studio: string | null): string | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(releaseDate ?? '');
    const date = match
      ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString(
          undefined,
          { year: 'numeric', month: 'short', day: 'numeric' },
        )
      : releaseDate;
    const line = [date, studio].filter(Boolean).join(' · ');
    return line || null;
  }

  /** "Added today", "Added yesterday", "Added 3 days ago". */
  protected addedText(item: AcquisitionSceneItem): string | null {
    const added = item.addedAt ? new Date(item.addedAt) : null;
    if (!added || Number.isNaN(added.getTime())) {
      return null;
    }
    const startOfDay = (date: Date) =>
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const days = Math.round((startOfDay(new Date()) - startOfDay(added)) / 86_400_000);
    if (days <= 0) {
      return 'Added today';
    }
    return days === 1 ? 'Added yesterday' : `Added ${days} days ago`;
  }

  /** The track says where it is; only a failure with no reason needs words. */
  protected lifecycleHelperText(item: AcquisitionSceneItem): string {
    return item.status.state === 'FAILED' && !this.operationalDetail(item)
      ? 'This stopped and needs a look.'
      : '';
  }

  /** Whisparr's own words, kept behind a plain-words reason. */
  protected rawFailure(item: AcquisitionSceneItem): string | null {
    return item.status.state === 'FAILED' && failureReason(item.errorMessage)
      ? (item.errorMessage?.trim() ?? null)
      : null;
  }

  protected operationalDetail(item: AcquisitionSceneItem): string | null {
    if (item.status.state === 'FAILED') {
      if (item.errorMessage?.trim()) {
        const plain = failureReason(item.errorMessage);
        return plain
          ? `${plain.reason} ${plain.next}`
          : `Whisparr reported: ${item.errorMessage.trim()}`;
      }

      // Downloaded but Whisparr won't import it: the file isn't in the library.
      if (/^import\s*(blocked|failed)$/i.test(item.queueState?.trim() ?? '')) {
        return 'Whisparr downloaded it but couldn’t import it. Import it by hand in Whisparr.';
      }

      if (item.queueStatus?.trim()) {
        return `Whisparr marked this item as ${this.humanizeStatus(item.queueStatus)}.`;
      }

      return 'Open Whisparr to inspect the failed queue item and retry or repair it there.';
    }

    if (item.status.state === 'IMPORT_PENDING') {
      if (item.queueState?.trim()) {
        return `Whisparr is in ${this.humanizeStatus(item.queueState)} while Stash catches up.`;
      }

      return null;
    }

    if (item.status.state === 'DOWNLOADING') {
      if (item.queueStatus?.trim() && item.queueStatus.trim().toLowerCase() !== 'downloading') {
        return `Whisparr currently reports ${this.humanizeStatus(item.queueStatus)}.`;
      }

      return null;
    }

    if (item.status.state === 'REQUESTED' && item.queueStatus?.trim()) {
      return `Whisparr currently reports ${this.humanizeStatus(item.queueStatus)}.`;
    }

    return null;
  }

  protected emptyStateTitle(): string {
    if (this.hasSearch()) {
      return `Nothing matches “${this.searchQuery()}”`;
    }

    switch (this.selectedLifecycle()) {
      case 'FAILED':
        return 'No failed scenes right now';
      case 'IMPORT_PENDING':
        return 'Nothing is waiting on import';
      case 'DOWNLOADING':
        return 'Nothing is downloading right now';
      case 'REQUESTED':
        return 'No queued requests are waiting to start';
      case 'UNMONITORED':
        return 'Nothing is set aside';
      case 'AVAILABLE':
        return 'Nothing new in the last two weeks';
      case 'ANY':
      default:
        return firstUseEmptyStateCopy('acquisition').title;
    }
  }

  protected emptyStateMessage(): string {
    if (this.hasSearch()) {
      return 'Search looks at scene titles and studio names. Try fewer words, or clear the search.';
    }

    if (this.selectedLifecycle() === 'ANY' && this.pageAlert()) {
      return 'This may look empty because Whisparr or Stash isn’t answering. Fix them in Settings → Integrations, then run Sync now in Settings → Indexing.';
    }

    switch (this.selectedLifecycle()) {
      case 'FAILED':
        return 'Nothing has failed. Wanted scenes that fail show up here.';
      case 'IMPORT_PENDING':
        return 'Downloads are not waiting on the final Stash handoff right now.';
      case 'DOWNLOADING':
        return 'Nothing is downloading right now.';
      case 'REQUESTED':
        return 'Whisparr is not holding any queued requests that have not started yet.';
      case 'UNMONITORED':
        return 'Scenes in Whisparr that aren’t monitored show up here. Whisparr doesn’t look for them, and neither does Find missing.';
      case 'AVAILABLE':
        return 'Wanted scenes show up here for two weeks once they’re in your library.';
      case 'ANY':
      default:
        return firstUseEmptyStateCopy('acquisition').message;
    }
  }

  protected indexingGuidance(): string {
    return initialIndexingGuidance();
  }

  protected currentRouteUrl(): string {
    return this.router.url;
  }

  protected countLabel(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
  }

  protected sectionVisibleCountLabel(section: AcquisitionSectionView): string {
    if (section.totalCount === section.items.length) {
      return this.countLabel(section.totalCount, 'scene');
    }

    return `${this.countLabel(section.items.length, 'scene')} shown of ${section.totalCount}`;
  }

  private buildSection(
    lifecycle: Exclude<AcquisitionLifecycleFilter, 'ANY'>,
    items: AcquisitionSceneItem[],
    totalCount: number,
  ): AcquisitionSectionView {
    return {
      lifecycle,
      label: this.filterLabel(lifecycle),
      description: this.lifecycleDescription(lifecycle),
      tone: this.lifecycleTone(lifecycle),
      totalCount,
      items,
    };
  }

  private filterLabel(lifecycle: AcquisitionLifecycleFilter): string {
    switch (lifecycle) {
      case 'REQUESTED':
        return 'Wanted';
      case 'DOWNLOADING':
        return 'Downloading';
      case 'IMPORT_PENDING':
        return 'Waiting for Stash';
      case 'FAILED':
        return 'Failed';
      case 'UNMONITORED':
        return 'Unmonitored';
      case 'AVAILABLE':
        return 'Added';
      case 'ANY':
      default:
        return 'All';
    }
  }

  private lifecycleDescription(lifecycle: Exclude<AcquisitionLifecycleFilter, 'ANY'>): string {
    switch (lifecycle) {
      case 'UNMONITORED':
        return 'In Whisparr but not monitored, so Whisparr and Find missing leave them alone. Request one again to start looking.';
      case 'AVAILABLE':
        return 'In your library now. From the last two weeks.';
      case 'FAILED':
        return 'These stopped. Check them in Whisparr and retry.';
      case 'IMPORT_PENDING':
        return 'Downloaded, and waiting to show up in Stash.';
      case 'DOWNLOADING':
        return '';
      case 'REQUESTED':
      default:
        return 'In Whisparr, waiting for a release to grab.';
    }
  }

  private lifecycleTone(
    lifecycle: Exclude<AcquisitionLifecycleFilter, 'ANY'>,
  ): Exclude<AcquisitionSectionTone, 'overview'> {
    switch (lifecycle) {
      case 'AVAILABLE':
        return 'done';
      case 'FAILED':
        return 'attention';
      case 'IMPORT_PENDING':
        return 'pending';
      case 'DOWNLOADING':
        return 'active';
      case 'REQUESTED':
      default:
        return 'passive';
    }
  }

  private humanizeStatus(value: string): string {
    return value
      .trim()
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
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

    this.acquisitionService
      .getScenesFeed(
        nextPage,
        AcquisitionPageComponent.PAGE_SIZE,
        this.selectedLifecycle(),
        this.feedOptions(),
      )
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

          this.countsByLifecycle.set(response.countsByLifecycle);
          if (!this.waitingAutoChecked && response.countsByLifecycle.IMPORT_PENDING > 0) {
            this.waitingAutoChecked = true;
            this.checkWaiting();
          }
          this.total.set(response.total);
          this.page.set(response.page);
          this.hasMore.set(response.hasMore);
          this.items.update((current) =>
            isInitialPage ? response.items : [...current, ...response.items],
          );
          this.loadTimelines(
            response.items.map((item) => item.id),
            requestVersion,
          );
        },
        error: () => {
          if (requestVersion !== this.feedVersion) {
            return;
          }

          if (isInitialPage) {
            this.error.set('Couldn’t load what you want. Try again.');
          } else {
            this.loadMoreError.set('More requests couldn’t load. Try again.');
          }
        },
      });
  }

  /**
   * While something on screen is downloading, quietly fetch the list again so
   * the bars move and finished ones move on. Up to two pages are replaced
   * outright; past that the loaded cards are updated where they are.
   */
  private liveRefresh(): void {
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    if (visible && this.handoffsActive()) {
      this.loadHandoffs();
    }
    if (visible) {
      this.catalogWantsList?.refresh();
    }
    if (
      this.liveRefreshing ||
      this.inFlight() ||
      this.loading() ||
      this.selecting() ||
      this.selectedLifecycle() === 'AVAILABLE' ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
      (!this.items().some((item) => item.status.state === 'DOWNLOADING') &&
        !this.cardHasActiveHandoff() &&
        this.handoffFinishes === this.handoffFinishesFetched)
    ) {
      return;
    }

    const pageAtStart = this.page();
    const loaded = pageAtStart * AcquisitionPageComponent.PAGE_SIZE;
    const replace = loaded <= LIVE_REFRESH_MAX;
    const version = this.feedVersion;
    const finishes = this.handoffFinishes;
    this.liveRefreshing = true;
    this.acquisitionService
      .getScenesFeed(
        1,
        replace ? loaded : LIVE_REFRESH_MAX,
        this.selectedLifecycle(),
        this.feedOptions(),
      )
      .pipe(finalize(() => (this.liveRefreshing = false)))
      .subscribe({
        next: (response) => {
          // A reload since then fetched every card afresh anyway.
          if (version !== this.feedVersion) {
            this.handoffFinishesFetched = Math.max(this.handoffFinishesFetched, finishes);
            return;
          }
          // Another page loaded since then wins: replacing the list now would
          // drop the newer cards. A finished download is tried next time.
          if (this.inFlight() || this.page() !== pageAtStart) {
            return;
          }
          // Caught up only once the cards are fetched: after a failed request
          // the next tick tries again.
          this.handoffFinishesFetched = Math.max(this.handoffFinishesFetched, finishes);
          this.countsByLifecycle.set(response.countsByLifecycle);
          if (replace) {
            this.total.set(response.total);
            this.hasMore.set(response.hasMore);
            this.items.set(response.items);
          } else {
            const fresh = new Map(response.items.map((item) => [item.id, item]));
            this.items.update((current) => current.map((item) => fresh.get(item.id) ?? item));
          }
          this.loadTimelines(
            response.items.map((item) => item.id),
            version,
          );
        },
        error: () => undefined,
      });
  }

  private setupUrlStateSync(): void {
    this.queryParamSubscription = this.route.queryParamMap.subscribe((queryParamMap) => {
      const lifecycle = this.readUrlState(queryParamMap);
      const changed = this.applyUrlState(lifecycle);

      if (!this.hasHydratedFromUrl || changed) {
        this.hasHydratedFromUrl = true;
        this.resetFeedAndReload();
        return;
      }

      this.hasHydratedFromUrl = true;
    });
  }

  private readUrlState(queryParamMap: import('@angular/router').ParamMap): AcquisitionUrlState {
    const lifecycle = queryParamMap.get('lifecycle');

    return {
      lifecycle:
        lifecycle === 'REQUESTED' ||
        lifecycle === 'DOWNLOADING' ||
        lifecycle === 'IMPORT_PENDING' ||
        lifecycle === 'FAILED' ||
        lifecycle === 'UNMONITORED' ||
        lifecycle === 'AVAILABLE'
          ? lifecycle
          : 'ANY',
      q: (queryParamMap.get('q') ?? '').trim(),
      sort: this.readSort(queryParamMap.get('sort')),
    };
  }

  private readSort(value: string | null): AcquisitionSort {
    return ACQUISITION_SORT_OPTIONS.find((option) => option.value === value)?.value ?? 'status';
  }

  private applyUrlState(state: AcquisitionUrlState): boolean {
    if (state.q !== this.searchQuery()) {
      this.cancelSearchTimer();
      this.searchDraft.set(state.q);
    }

    if (
      this.selectedLifecycle() === state.lifecycle &&
      this.searchQuery() === state.q &&
      this.selectedSort() === state.sort
    ) {
      return false;
    }

    this.selectedLifecycle.set(state.lifecycle);
    this.searchQuery.set(state.q);
    this.selectedSort.set(state.sort);
    return true;
  }

  private syncUrlWithCurrentFilter(replaceUrl: boolean): void {
    const next = {
      lifecycle: this.selectedLifecycle() === 'ANY' ? null : this.selectedLifecycle(),
      q: this.searchQuery() || null,
      sort: this.selectedSort() === 'status' ? null : this.selectedSort(),
    };
    const current = this.route.snapshot.queryParamMap;

    if (
      (current.get('lifecycle') ?? null) === next.lifecycle &&
      (current.get('q') ?? null) === next.q &&
      (current.get('sort') ?? null) === next.sort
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

  private resetFeedAndReload(): void {
    this.feedVersion += 1;
    this.pendingReload = false;
    this.page.set(0);
    this.total.set(0);
    this.hasMore.set(true);
    this.items.set([]);
    // Things have moved on: ask again rather than show old answers.
    this.timelines.set(new Map());
    this.loading.set(false);
    this.loadingMore.set(false);
    this.error.set(null);
    this.loadMoreError.set(null);
    this.loadHandoffs();

    if (this.inFlight()) {
      this.pendingReload = true;
      return;
    }

    this.loadNextPage();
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
