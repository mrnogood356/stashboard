import { FilterRestoreService } from '../../core/navigation/filter-restore.service';
import { SavedFiltersApiService } from '../../core/api/saved-filters.service';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Event as RouterEvent,
  NavigationEnd,
  Router,
  Scroll,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { DiscoverService } from '../../core/api/discover.service';
import { SceneExplorerItem, ScenesFeedResponse } from '../../core/api/discover.types';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { RuntimeHealthResponse } from '../../core/api/runtime-health.types';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { SetupStatusResponse } from '../../core/api/setup.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ScenesPageComponent } from './scenes-page.component';
import { ScenesSearchCacheService } from './scenes-search-cache.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { CatalogWantsApiService } from '../../core/api/catalog-wants.service';
import { CatalogWantsStore } from '../../core/api/catalog-wants.store';

function buildScene(overrides: Partial<SceneExplorerItem> = {}): SceneExplorerItem {
  return {
    id: 'scene-1',
    title: 'Scene Title',
    description: 'Scene description',
    imageUrl: 'http://cdn.local/image.jpg',
    cardImageUrl: 'http://cdn.local/card.jpg',
    studioId: 'studio-1',
    studio: 'Studio Name',
    studioImageUrl: 'http://cdn.local/studio.jpg',
    releaseDate: '2026-03-01',
    duration: 640,
    type: 'SCENE',
    source: 'STASHDB',
    status: { state: 'NOT_REQUESTED' },
    requestable: true,
    ...overrides,
  };
}

function buildFeedResponse(
  items: SceneExplorerItem[] = [buildScene()],
  overrides: Partial<ScenesFeedResponse> = {},
): ScenesFeedResponse {
  return {
    total: items.length,
    page: 1,
    perPage: 24,
    hasMore: false,
    items,
    ...overrides,
  };
}

function buildSetupStatus(
  overrides: Partial<Omit<SetupStatusResponse, 'required'>> & {
    required?: Partial<SetupStatusResponse['required']>;
  } = {},
): SetupStatusResponse {
  return {
    setupComplete: overrides.setupComplete ?? true,
    required: {
      stash: true,
      catalog: true,
      whisparr: true,
      ...(overrides.required ?? {}),
    },
    catalogProvider: overrides.catalogProvider ?? 'STASHDB',
  };
}

const HEALTHY_RUNTIME_HEALTH: RuntimeHealthResponse = {
  degraded: false,
  failureThreshold: 3,
  services: {
    catalog: {
      service: 'CATALOG',
      status: 'HEALTHY',
      degraded: false,
      consecutiveFailures: 0,
      lastHealthyAt: '2026-04-02T00:00:00.000Z',
      lastFailureAt: null,
      lastErrorMessage: null,
      degradedAt: null,
    },
    stash: {
      service: 'STASH',
      status: 'HEALTHY',
      degraded: false,
      consecutiveFailures: 0,
      lastHealthyAt: '2026-04-02T00:00:00.000Z',
      lastFailureAt: null,
      lastErrorMessage: null,
      degradedAt: null,
    },
    whisparr: {
      service: 'WHISPARR',
      status: 'HEALTHY',
      degraded: false,
      consecutiveFailures: 0,
      lastHealthyAt: '2026-04-02T00:00:00.000Z',
      lastFailureAt: null,
      lastErrorMessage: null,
      degradedAt: null,
    },
  },
};

/** The Hide words box is in its filter chip's list: open it, then find it. */
async function openExclude(fixture: {
  nativeElement: HTMLElement;
  detectChanges(): void;
  whenStable(): Promise<unknown>;
}) {
  (
    fixture.nativeElement.querySelector('[data-testid="scenes-exclude"]') as HTMLButtonElement
  ).click();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture.nativeElement.querySelector('#scenes-exclude') as HTMLInputElement;
}

describe('ScenesPageComponent', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  async function renderPage(
    initialQueryParams: Record<string, string> = {},
    options?: {
      feedResponse?: ScenesFeedResponse;
      runtimeHealth?: RuntimeHealthResponse;
      setupStatus?: SetupStatusResponse;
      searchCache?: ScenesSearchCacheService;
      feedResponseForPage?: (page: number) => ScenesFeedResponse;
    },
  ) {
    const queryParamMap = convertToParamMap(initialQueryParams);
    const queryParamMap$ = new BehaviorSubject(queryParamMap);
    const discoverService = {
      getScenesFeed: vi.fn((page: number) =>
        of(options?.feedResponseForPage?.(page) ?? options?.feedResponse ?? buildFeedResponse()),
      ),
      searchSceneTags: vi.fn().mockReturnValue(of([])),
      searchPerformerStudios: vi.fn().mockReturnValue(of([])),
      bulkRequest: vi.fn((ids: string[]) =>
        of({
          requested: ids.filter((id) => id !== 'scene-bad'),
          alreadyHad: [] as string[],
          failed: ids.includes('scene-bad') ? [{ stashId: 'scene-bad', reason: 'No studio' }] : [],
        }),
      ),
    };
    const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const runtimeHealthService = {
      ensureStarted: vi.fn(),
      status: signal(options?.runtimeHealth ?? HEALTHY_RUNTIME_HEALTH).asReadonly(),
    };
    const setupStatusStore = {
      status: signal(options?.setupStatus ?? buildSetupStatus()),
      sync: vi.fn(),
    };
    const activatedRoute = {
      queryParamMap: queryParamMap$.asObservable(),
      snapshot: {
        queryParamMap,
      },
    };

    await TestBed.configureTestingModule({
      imports: [ScenesPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: SavedFiltersApiService,
          useValue: { list: () => of([]), save: vi.fn(), remove: vi.fn() },
        },
        {
          provide: DiscoverService,
          useValue: discoverService,
        },
        {
          provide: AppNotificationsService,
          useValue: notifications,
        },
        {
          provide: ActivatedRoute,
          useValue: activatedRoute,
        },
        {
          provide: RuntimeHealthService,
          useValue: runtimeHealthService,
        },
        {
          provide: SetupStatusStore,
          useValue: setupStatusStore,
        },
        {
          provide: ScenesSearchCacheService,
          useValue: options?.searchCache ?? new ScenesSearchCacheService(),
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ScenesPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return {
      fixture,
      discoverService,
      navigateSpy,
      runtimeHealthService,
      router,
      notifications,
      queryParamMap$,
    };
  }

  it('requests the scenes picked with their boxes, and keeps the ones that failed picked', async () => {
    const { fixture, discoverService, notifications } = await renderPage(
      {},
      {
        feedResponse: buildFeedResponse([
          buildScene({ id: 'scene-1', title: 'One' }),
          buildScene({ id: 'scene-bad', title: 'Bad' }),
          buildScene({
            id: 'scene-3',
            title: 'Owned',
            requestable: false,
            status: { state: 'AVAILABLE' },
          }),
        ]),
      },
    );
    const root = fixture.nativeElement as HTMLElement;
    // No Select to switch on: every card that can be picked has its box, and no bar yet.
    expect(root.querySelector('[data-testid="scenes-select"]')).toBeNull();
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).toBeNull();
    // Only scenes that can be requested can be picked.
    expect(root.querySelector('[data-testid="scenes-pick-scene-3"]')).toBeNull();
    const box = (id: string) => root.querySelector(`[data-testid="scenes-pick-${id}"] .pick-check`);
    expect(box('scene-1')?.classList.contains('on')).toBe(false);
    // Ticking one starts picking: the bar shows, and a tap on another card picks it too.
    (root.querySelector('[data-testid="scenes-pick-scene-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(box('scene-1')?.classList.contains('on')).toBe(true);
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).not.toBeNull();
    const covers = root.querySelectorAll<HTMLButtonElement>('app-scene-pick-slot .cover');
    expect(covers.length).toBe(2);
    covers[1].click();
    fixture.detectChanges();
    expect(box('scene-bad')?.classList.contains('on')).toBe(true);
    const run = root.querySelector('[data-testid="scenes-bulk-run"]') as HTMLButtonElement;
    expect(run.textContent).toContain('Request 2');
    run.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(discoverService.bulkRequest).toHaveBeenCalledWith(['scene-1', 'scene-bad']);
    expect(notifications.error).toHaveBeenCalledWith(
      '1 couldn’t be requested',
      expect.stringContaining('No studio'),
    );
    // The requested one can't be picked any more; the failed one stays picked.
    expect(root.querySelector('[data-testid="scenes-pick-scene-1"]')).toBeNull();
    expect(
      root.querySelector('[data-testid="scenes-pick-scene-bad"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('sends more than 100 picked scenes in batches the API accepts', async () => {
    const scenes = Array.from({ length: 120 }, (_, index) =>
      buildScene({ id: `scene-b${index}`, title: `B${index}` }),
    );
    const { fixture, discoverService, notifications } = await renderPage(
      {},
      { feedResponse: buildFeedResponse(scenes) },
    );
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('[data-testid="scenes-pick-scene-b0"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (root.querySelector('[data-testid="scenes-pick-all"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (root.querySelector('[data-testid="scenes-bulk-run"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const calls = discoverService.bulkRequest.mock.calls.map(([ids]) => ids.length);
    expect(calls).toEqual([100, 20]);
    expect(notifications.success).toHaveBeenCalledWith('Requested 120 scenes', expect.any(String));
  });

  it('keeps the picks fixed while a batch is being sent', async () => {
    const pending = new Subject<{
      requested: string[];
      alreadyHad: string[];
      failed: { stashId: string; reason: string }[];
    }>();
    const { fixture, discoverService } = await renderPage(
      {},
      {
        feedResponse: buildFeedResponse([
          buildScene({ id: 'scene-1', title: 'One' }),
          buildScene({ id: 'scene-2', title: 'Two' }),
        ]),
      },
    );
    discoverService.bulkRequest.mockReturnValue(pending);
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('[data-testid="scenes-pick-scene-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (root.querySelector('[data-testid="scenes-bulk-run"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const two = root.querySelector('[data-testid="scenes-pick-scene-2"]') as HTMLButtonElement;
    expect(two.disabled).toBe(true);
    expect(
      (root.querySelector('[data-testid="scenes-pick-clear"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    pending.next({ requested: ['scene-1'], alreadyHad: [], failed: [] });
    pending.complete();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(discoverService.bulkRequest).toHaveBeenCalledTimes(1);
    expect(discoverService.bulkRequest).toHaveBeenCalledWith(['scene-1']);
  });

  it('puts the scenes picked from another catalog on Wanted, one by one', async () => {
    const added: string[] = [];
    TestBed.overrideProvider(CatalogBrowseService, {
      useValue: {
        ensureLoaded: () => undefined,
        currentCatalog: signal('FANSDB'),
        hasChoice: signal(false),
        options: signal([]),
        selected: signal('FANSDB'),
        providerForRequest: () => 'FANSDB',
      },
    });
    TestBed.overrideProvider(CatalogWantsStore, {
      useValue: {
        ensureLoaded: () => Promise.resolve(),
        isWanted: (_provider: string, id: string) => id === 'scene-2',
        isBusy: () => false,
      },
    });
    TestBed.overrideProvider(CatalogWantsApiService, {
      useValue: {
        add: (provider: string, id: string) => {
          added.push(`${provider}:${id}`);
          return of({});
        },
        changes: of(),
      },
    });
    const { fixture, notifications } = await renderPage(
      {},
      {
        feedResponse: buildFeedResponse([
          buildScene({ id: 'scene-1', requestable: false, source: 'FANSDB' }),
          buildScene({ id: 'scene-2', requestable: false, source: 'FANSDB' }),
          buildScene({ id: 'scene-4', requestable: false, source: 'FANSDB' }),
        ]),
      },
    );
    const root = fixture.nativeElement as HTMLElement;
    // Already on Wanted: not offered.
    expect(root.querySelector('[data-testid="scenes-pick-scene-2"]')).toBeNull();
    (root.querySelector('[data-testid="scenes-pick-scene-1"]') as HTMLButtonElement).click();
    (root.querySelector('[data-testid="scenes-pick-scene-4"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const run = root.querySelector('[data-testid="scenes-bulk-run"]') as HTMLButtonElement;
    expect(run.textContent).toContain('Add 2 to Wanted');
    run.click();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(added).toEqual(['FANSDB:scene-1', 'FANSDB:scene-4']);
    expect(notifications.success).toHaveBeenCalledWith(
      'Added 2 scenes to Wanted',
      expect.any(String),
    );
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).toBeNull();
  });

  it('offers ThePornDB only the orders it has, and shows its default as newest first', async () => {
    TestBed.overrideProvider(CatalogBrowseService, {
      useValue: {
        ensureLoaded: () => undefined,
        currentCatalog: signal('THEPORNDB'),
        hasChoice: signal(false),
        options: signal([]),
        selected: signal('THEPORNDB'),
        providerForRequest: () => 'THEPORNDB',
      },
    });
    const { fixture } = await renderPage();
    const page = fixture.componentInstance as unknown as {
      sortChoices: () => Array<{ label: string }>;
      sortValue: () => string;
    };

    expect(page.sortChoices().map((choice) => choice.label)).toEqual([
      'Newest first',
      'Oldest first',
      'Recently added',
      'Recently updated',
      'Longest',
      'Shortest',
    ]);
    // Trending is the page's default; ThePornDB lists it newest first.
    expect(page.sortValue()).toBe('Newest first');
    // And asks for that, so the list is the order the label says.
    const feed = TestBed.inject(DiscoverService).getScenesFeed as unknown as ReturnType<
      typeof vi.fn
    >;
    expect(feed.mock.lastCall?.slice(2, 4)).toEqual(['DATE', 'DESC']);
  });

  it('offers the stash-box catalogs Most popular and the length orders too', async () => {
    const { fixture } = await renderPage();
    const page = fixture.componentInstance as unknown as {
      sortChoices: () => Array<{ label: string }>;
    };

    expect(page.sortChoices().map((choice) => choice.label)).toEqual(
      expect.arrayContaining(['Trending', 'Title A to Z', 'Most popular', 'Longest', 'Shortest']),
    );
  });

  it('opens the category and studio lists on this catalog’s recent picks only', async () => {
    localStorage.setItem(
      'stashboard.recent.catalog-tags.STASHDB',
      JSON.stringify([{ id: 'stashdb-tag', name: 'From StashDB' }]),
    );
    localStorage.setItem(
      'stashboard.recent.catalog-tags.THEPORNDB',
      JSON.stringify([{ id: '1139', name: 'From ThePornDB' }]),
    );
    localStorage.setItem(
      'stashboard.recent.catalog-studios.STASHDB',
      JSON.stringify([{ id: 'stashdb-studio', name: 'StashDB studio' }]),
    );
    TestBed.overrideProvider(CatalogBrowseService, {
      useValue: {
        ensureLoaded: () => undefined,
        currentCatalog: signal('THEPORNDB'),
        hasChoice: signal(false),
        options: signal([]),
        selected: signal('THEPORNDB'),
        providerForRequest: () => 'THEPORNDB',
      },
    });
    try {
      const { fixture } = await renderPage();
      const page = fixture.componentInstance as unknown as {
        categoryChoices: () => Array<{ id: string }>;
        studioChoices: () => Array<{ id: string }>;
      };

      expect(page.categoryChoices().map((choice) => choice.id)).toEqual(['1139']);
      expect(page.studioChoices()).toEqual([]);
    } finally {
      localStorage.clear();
    }
  });

  it('shows the alias a category was found by beside its name', async () => {
    const { fixture, discoverService } = await renderPage();
    discoverService.searchSceneTags.mockReturnValue(
      of([
        { id: 't1', name: 'Creampie Compilation', description: null, aliases: [] },
        { id: 't2', name: '中出し', description: null, aliases: ['Nakadashi', 'Creampie'] },
      ]),
    );
    const page = fixture.componentInstance as unknown as {
      onTagFilterChanged(value: string): void;
      categoryChoices(): Array<{ id: string; label: string }>;
    };

    page.onTagFilterChanged('creampie');
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(page.categoryChoices().map((choice) => choice.label)).toEqual([
      'Creampie Compilation',
      '中出し (Creampie)',
    ]);
  });

  it('shows the closest alias when the catalog matched more loosely', async () => {
    const { fixture, discoverService } = await renderPage();
    discoverService.searchSceneTags.mockReturnValue(
      of([
        {
          id: 't3',
          name: 'パイズリ',
          description: null,
          aliases: ['Paizuri', 'titfuck', 'titjob'],
        },
      ]),
    );
    const page = fixture.componentInstance as unknown as {
      onTagFilterChanged(value: string): void;
      categoryChoices(): Array<{ id: string; label: string }>;
    };

    page.onTagFilterChanged('tits');
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(page.categoryChoices().map((choice) => choice.label)).toEqual(['パイズリ (titfuck)']);
  });

  it('initializes the canonical scenes discovery view with TRENDING sort', async () => {
    const { fixture, discoverService, navigateSpy, runtimeHealthService } = await renderPage();
    const resetButton = fixture.nativeElement.querySelector(
      '[data-testid="scenes-clear-filters"]',
    ) as HTMLButtonElement | null;
    const pageText = fixture.nativeElement.textContent ?? '';

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      expect.any(Array),
      false,
      '',
    );
    expect(navigateSpy).not.toHaveBeenCalled();
    // Nothing to clear yet, so no Clear all.
    expect(resetButton).toBeNull();
    expect(pageText).not.toContain('Already In library');
    expect(pageText).not.toContain('Missing From Library');
    expect(pageText).not.toContain('Favorite Tags');
    expect(runtimeHealthService.ensureStarted).toHaveBeenCalledTimes(1);
  });

  it('renders discovery results through the shared scene card and forwards request actions', async () => {
    const { fixture } = await renderPage();
    const component = fixture.componentInstance as any;
    const cards = fixture.nativeElement.querySelectorAll('app-scene-card');
    const requestButton = fixture.nativeElement.querySelector(
      '.request-cta',
    ) as HTMLButtonElement | null;

    expect(cards).toHaveLength(1);
    expect(component.requestModalOpen()).toBe(false);

    requestButton?.click();

    expect(component.requestModalOpen()).toBe(true);
    expect(component.requestContext()).toEqual({
      id: 'scene-1',
      title: 'Scene Title',
      imageUrl: 'http://cdn.local/image.jpg',
    });
  });

  it('clears active filters back to the default trending discovery state', async () => {
    const { fixture, discoverService, navigateSpy } = await renderPage({
      sort: 'DATE',
      dir: 'ASC',
      fav: 'ALL',
      mode: 'AND',
      tags: 'tag-1,tag-2',
      tagNames: 'Tag One,Tag Two',
      studios: 'studio-1,studio-2',
      studioNames: 'Studio One,Studio Two',
    });
    const resetButton = fixture.nativeElement.querySelector(
      '[data-testid="scenes-clear-filters"]',
    ) as HTMLButtonElement | null;

    expect(resetButton).toBeTruthy();

    resetButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      expect.any(Array),
      false,
      '',
    );
    expect(navigateSpy).toHaveBeenCalledWith([], {
      relativeTo: expect.anything(),
      queryParams: {
        sort: null,
        dir: null,
        fav: null,
        availability: null,
        lifecycle: null,
        stashFavPerformers: null,
        stashFavStudios: null,
        stashFavTags: null,
        mode: null,
        tags: null,
        tagNames: null,
        studios: null,
        studioNames: null,
        exclude: null,
        showHidden: null,
        q: null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
  });

  it('strips legacy library overlay params from the discovery route', async () => {
    const { discoverService, navigateSpy } = await renderPage({
      availability: 'IN_LIBRARY',
      stashFavPerformers: '1',
      stashFavStudios: '1',
      stashFavTags: '1',
    });

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      expect.any(Array),
      false,
      '',
    );
    expect(navigateSpy).toHaveBeenCalledWith([], {
      relativeTo: expect.anything(),
      queryParams: {
        sort: null,
        dir: null,
        fav: null,
        availability: null,
        lifecycle: null,
        stashFavPerformers: null,
        stashFavStudios: null,
        stashFavTags: null,
        mode: null,
        tags: null,
        tagNames: null,
        studios: null,
        studioNames: null,
        exclude: null,
        showHidden: null,
        q: null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  });

  it('sends excluded words from the URL and counts them as an active filter', async () => {
    const { fixture, discoverService } = await renderPage({ exclude: 'trans,transgender' });
    const input = await openExclude(fixture);
    const resetButton = fixture.nativeElement.querySelector(
      '[data-testid="scenes-clear-filters"]',
    ) as HTMLButtonElement | null;

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      ['trans', 'transgender'],
      expect.any(Array),
      false,
      '',
    );
    expect(input.value).toBe('trans, transgender');
    expect(resetButton).not.toBeNull();
  });

  it('sends tag names with the tags and says which ones this catalog lacks', async () => {
    const { fixture, discoverService } = await renderPage(
      { tags: 'stashdb-anal,stashdb-pov', tagNames: 'Anal,POV' },
      { feedResponse: { ...buildFeedResponse(), unknownTags: ['POV'] } },
    );

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      ['stashdb-anal', 'stashdb-pov'],
      'OR',
      undefined,
      [],
      [],
      ['Anal', 'POV'],
      false,
      '',
    );
    expect(
      fixture.nativeElement.querySelector('[data-testid="unknown-tags"]')?.textContent,
    ).toContain('no tag named POV');
  });

  it('applies typed exclude words on Enter and keeps them in the URL', async () => {
    const { fixture, discoverService, navigateSpy } = await renderPage();
    const input = await openExclude(fixture);

    input.value = 'Trans, -transgender  trans';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      ['trans', 'transgender'],
      expect.any(Array),
      false,
      '',
    );
    expect(navigateSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: expect.objectContaining({ exclude: 'trans,transgender' }),
      }),
    );
  });

  it('drops Hide words still waiting when the address brings other ones', async () => {
    const { fixture, discoverService, navigateSpy, queryParamMap$ } = await renderPage();
    const input = await openExclude(fixture);
    vi.useFakeTimers();
    try {
      input.value = 'foo';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      // A saved filter put back before the typing applied.
      queryParamMap$.next(convertToParamMap({ exclude: 'bar' }));
      fixture.detectChanges();
      vi.advanceTimersByTime(1000);
      fixture.detectChanges();

      const excluded = discoverService.getScenesFeed.mock.calls.map(
        (call) => (call as unknown[])[8],
      );
      expect(excluded.at(-1)).toEqual(['bar']);
      expect(excluded).not.toContainEqual(['foo']);
      expect(navigateSpy).not.toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: expect.objectContaining({ exclude: 'foo' }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops Hide words still waiting when a saved filter with the same words is put back', async () => {
    const { fixture, discoverService, navigateSpy } = await renderPage();
    const input = await openExclude(fixture);
    vi.useFakeTimers();
    try {
      input.value = 'foo';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      // The saved filter has no Hide words either: the address doesn't change them.
      TestBed.inject(FilterRestoreService).restored();
      fixture.detectChanges();
      vi.advanceTimersByTime(1000);
      fixture.detectChanges();

      const excluded = discoverService.getScenesFeed.mock.calls.map(
        (call) => (call as unknown[])[8],
      );
      expect(excluded).not.toContainEqual(['foo']);
      expect(navigateSpy).not.toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: expect.objectContaining({ exclude: 'foo' }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('says how many scenes the hidden list left out, and shows them on request', async () => {
    const { fixture, discoverService, navigateSpy } = await renderPage(
      {},
      { feedResponse: buildFeedResponse([buildScene()], { hidden: 4 }) },
    );
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="hidden-count"]')?.textContent).toContain(
      'Hiding 4 scenes',
    );
    (root.querySelector('[data-testid="hidden-count"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      true,
      '',
    );
    expect(navigateSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: expect.objectContaining({ showHidden: '1' }),
      }),
    );
  });

  it('reads showHidden=1 from the URL', async () => {
    const { fixture, discoverService } = await renderPage(
      { showHidden: '1' },
      { feedResponse: buildFeedResponse([buildScene()], { hidden: 0 }) },
    );

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      true,
      '',
    );
    expect(fixture.nativeElement.textContent).toContain('Showing hidden scenes');
  });

  it('searches the text from q=… (Search’s "See all") and can drop it', async () => {
    const { fixture, discoverService, navigateSpy } = await renderPage({ q: 'blue studio' });

    // Newest first: Trending would only list the matches with recent activity.
    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'DATE',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      false,
      'blue studio',
    );
    const chip = fixture.nativeElement.querySelector(
      '[data-testid="scenes-text-query"]',
    ) as HTMLElement;
    expect(chip.textContent).toContain('Matching “blue studio”');
    expect(
      fixture.nativeElement.querySelector('[data-testid="scenes-clear-filters"]'),
    ).not.toBeNull();

    (chip.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      false,
      '',
    );
    expect(navigateSpy).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: expect.objectContaining({ q: null }) }),
    );
    expect(fixture.nativeElement.querySelector('[data-testid="scenes-text-query"]')).toBeNull();
  });

  it('keeps Trending for a search when it was picked', async () => {
    const { discoverService } = await renderPage({ q: 'blue studio', sort: 'TRENDING' });

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      false,
      'blue studio',
    );
  });

  it('keeps Oldest first when the search is cleared', async () => {
    const { fixture, discoverService } = await renderPage({
      q: 'blue studio',
      sort: 'DATE',
      dir: 'ASC',
    });
    const chip = fixture.nativeElement.querySelector(
      '[data-testid="scenes-text-query"]',
    ) as HTMLElement;
    (chip.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      1,
      24,
      'DATE',
      'ASC',
      [],
      'OR',
      undefined,
      [],
      [],
      [],
      false,
      '',
    );
  });

  it('adds up hidden scenes across the pages it loads', async () => {
    const { fixture } = await renderPage(
      { exclude: 'trans' },
      {
        feedResponseForPage: (page) =>
          buildFeedResponse([], { total: 500, page, hasMore: true, hidden: 2 }),
      },
    );

    // Five empty pages load before it pauses.
    expect(fixture.nativeElement.textContent).toContain('Hiding 10 scenes');
  });

  it('keeps fetching past pages emptied by excluded words, then pauses', async () => {
    const { fixture, discoverService } = await renderPage(
      { exclude: 'trans' },
      {
        feedResponseForPage: (page) => buildFeedResponse([], { total: 500, page, hasMore: true }),
      },
    );
    const component = fixture.componentInstance as any;
    component.loadMoreAfterPause();
    fixture.detectChanges();

    // First visit pauses after 5 empty pages; "Keep looking" fetches 5 more.
    expect(discoverService.getScenesFeed).toHaveBeenCalledTimes(10);
    expect(discoverService.getScenesFeed).toHaveBeenLastCalledWith(
      10,
      24,
      'TRENDING',
      'DESC',
      [],
      'OR',
      undefined,
      [],
      ['trans'],
      expect.any(Array),
      false,
      '',
    );
    expect(fixture.nativeElement.textContent).toContain('Keep looking');
  });

  it('links each studio name to its studio page, coming back to this search', async () => {
    const { fixture } = await renderPage({ sort: 'DATE' });
    const studioLink = fixture.nativeElement.querySelector(
      '.studio-badge-link',
    ) as HTMLAnchorElement | null;

    expect(studioLink?.textContent?.trim()).toBe('Studio Name');
    expect(studioLink?.getAttribute('href')).toContain('/studio/studio-1?returnTo=');
  });

  it.each([
    ['a filtered search', { sort: 'DATE' }],
    ['the unfiltered list', {}],
  ])(
    'restores loaded results and scroll position when coming back to %s',
    async (_label, params) => {
      const searchCache = new ScenesSearchCacheService();
      const first = await renderPage(params, {
        searchCache,
        feedResponse: buildFeedResponse(
          [buildScene({ id: 'scene-1' }), buildScene({ id: 'scene-2' })],
          { total: 100, page: 2, hasMore: true },
        ),
      });
      vi.spyOn(window, 'scrollY', 'get').mockReturnValue(1800);
      window.dispatchEvent(new Event('scroll'));
      first.fixture.destroy();
      TestBed.resetTestingModule();

      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
      const { fixture, discoverService, router } = await renderPage(params, { searchCache });
      const component = fixture.componentInstance as any;

      expect(discoverService.getScenesFeed).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelectorAll('app-scene-card')).toHaveLength(2);
      expect(component.page()).toBe(2);
      expect(component.hasMore()).toBe(true);
      expect(scrollTo).not.toHaveBeenCalled();

      // The router's own scroll-to-top comes first; ours follows a frame later.
      (router.events as Subject<RouterEvent>).next(
        new Scroll(new NavigationEnd(1, '/scenes?sort=DATE', '/scenes?sort=DATE'), null, null),
      );
      expect(scrollTo).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(scrollTo).toHaveBeenCalledWith({ top: 1800, behavior: 'instant' });
    },
  );

  it('loads fresh results for a search it has not seen', async () => {
    const searchCache = new ScenesSearchCacheService();
    searchCache.save('sort=TITLE', {
      items: [buildScene({ id: 'cached' })],
      total: 1,
      page: 1,
      hasMore: false,
      scrollY: 0,
    });

    const { discoverService } = await renderPage({ sort: 'DATE' }, { searchCache });

    expect(discoverService.getScenesFeed).toHaveBeenCalledTimes(1);
  });

  it('renders first-use guidance when the catalog feed is empty', async () => {
    const { fixture } = await renderPage(
      {},
      {
        feedResponse: buildFeedResponse([], { total: 0 }),
      },
    );

    const emptyState = fixture.nativeElement.querySelector(
      '[data-testid="scenes-empty-state"]',
    ) as HTMLElement | null;

    expect(emptyState?.textContent).toContain('No scenes from the catalog yet');
    expect(emptyState?.textContent).toContain('check the catalog in Settings → Integrations');
    expect(emptyState?.textContent).toContain('Open indexing');
  });

  it('points users to integration repair when catalog discovery is degraded', async () => {
    const { fixture } = await renderPage(
      {},
      {
        feedResponse: buildFeedResponse([], { total: 0 }),
        setupStatus: buildSetupStatus({
          setupComplete: false,
          required: {
            catalog: false,
          },
        }),
      },
    );

    const alert = fixture.nativeElement.querySelector(
      '[data-testid="scenes-readiness-alert"]',
    ) as HTMLElement | null;
    const repairLink = alert?.querySelector('a[href*="/settings/integrations"]');

    expect(alert?.textContent).toContain('The catalog needs setting up');
    expect(fixture.nativeElement.textContent).toContain('Repair integrations');
    expect(repairLink).toBeTruthy();
  });
});
