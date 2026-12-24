import { DebugElement, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { LibraryService } from '../../core/api/library.service';
import { LibrarySceneItem, LibraryScenesFeedResponse } from '../../core/api/library.types';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { RuntimeHealthResponse } from '../../core/api/runtime-health.types';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { SetupStatusResponse } from '../../core/api/setup.types';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SceneCardComponent } from '../../shared/scene-card/scene-card.component';
import { LibraryPageComponent } from './library-page.component';

function buildScene(overrides: Partial<LibrarySceneItem> = {}): LibrarySceneItem {
  return {
    id: '411',
    activeCatalogSceneId: 'stash-411',
    title: 'Fresh Local Scene',
    description: 'Already in the library.',
    imageUrl: '/api/media/stash/scenes/411/screenshot',
    cardImageUrl: '/api/media/stash/scenes/411/screenshot',
    studioId: 'studio-1',
    studio: 'Archive',
    studioImageUrl: '/api/media/stash/studios/studio-1/logo',
    performerNames: ['Performer One', 'Performer Two'],
    releaseDate: '2026-03-24',
    duration: 1800,
    localCreatedAt: '2026-03-23T00:00:00.000Z',
    type: 'SCENE',
    source: 'STASH',
    viewUrl: 'http://stash.local/scenes/411',
    ...overrides,
  };
}

function buildFeedResponse(
  items: LibrarySceneItem[] = [buildScene()],
  overrides: Partial<LibraryScenesFeedResponse> = {},
): LibraryScenesFeedResponse {
  return {
    total: items.length,
    page: 1,
    perPage: 24,
    hasMore: false,
    latestSyncAt: '2026-04-02T00:00:00.000Z',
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

function buildRuntimeHealth(
  overrides: Partial<Omit<RuntimeHealthResponse, 'services'>> & {
    services?: Partial<RuntimeHealthResponse['services']>;
  } = {},
): RuntimeHealthResponse {
  return {
    degraded: overrides.degraded ?? HEALTHY_RUNTIME_HEALTH.degraded,
    failureThreshold: overrides.failureThreshold ?? HEALTHY_RUNTIME_HEALTH.failureThreshold,
    services: {
      catalog: overrides.services?.catalog ?? HEALTHY_RUNTIME_HEALTH.services.catalog,
      stash: overrides.services?.stash ?? HEALTHY_RUNTIME_HEALTH.services.stash,
      whisparr: overrides.services?.whisparr ?? HEALTHY_RUNTIME_HEALTH.services.whisparr,
    },
  };
}

describe('LibraryPageComponent', () => {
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
    TestBed.resetTestingModule();
  });

  async function renderPage(options?: {
    initialQueryParams?: Record<string, string>;
    feedResponse?: LibraryScenesFeedResponse;
    runtimeHealth?: RuntimeHealthResponse;
    setupStatus?: SetupStatusResponse;
  }) {
    const queryParamMap = convertToParamMap(options?.initialQueryParams ?? {});
    const queryParamMap$ = new BehaviorSubject(queryParamMap);
    const libraryService = {
      getScenesFeed: vi.fn().mockReturnValue(of(options?.feedResponse ?? buildFeedResponse())),
      searchTags: vi.fn().mockReturnValue(of([])),
      searchStudios: vi.fn().mockReturnValue(of([])),
    };
    const runtimeHealthService = {
      ensureStarted: vi.fn(),
      status: signal(options?.runtimeHealth ?? HEALTHY_RUNTIME_HEALTH).asReadonly(),
    };
    const setupStatusStore = {
      status: signal(options?.setupStatus ?? buildSetupStatus()),
      sync: vi.fn(),
    };
    const localLibrary = {
      bulkScenes: vi.fn().mockReturnValue(of({ action: 'delete', done: ['411'], failed: [] })),
      bulkEditScenes: vi.fn().mockReturnValue(of({ edited: 1 })),
      searchPeople: vi.fn().mockReturnValue(of({ performers: [], studios: [] })),
      searchTags: vi.fn().mockReturnValue(of([])),
    };
    const activatedRoute = {
      queryParamMap: queryParamMap$.asObservable(),
      snapshot: {
        queryParamMap,
      },
    };

    await TestBed.configureTestingModule({
      imports: [LibraryPageComponent],
      providers: [
        provideRouter([]),
        { provide: LocalLibraryService, useValue: localLibrary },
        {
          provide: WatchLaterService,
          useValue: {
            ensureLoaded: () => undefined,
            has: (id: string) => id === 'saved',
            toggle: vi.fn(() => of([])),
          },
        },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
        {
          provide: LibraryService,
          useValue: libraryService,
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
          provide: ActivatedRoute,
          useValue: activatedRoute,
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    Object.defineProperty(router, 'url', {
      configurable: true,
      get: () => '/library',
    });
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(LibraryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, libraryService, navigateSpy, runtimeHealthService, localLibrary };
  }

  it('shows movies from the address, and switches between scenes and movies', async () => {
    const { fixture, libraryService, navigateSpy } = await renderPage({
      initialQueryParams: { kind: 'movies' },
      feedResponse: buildFeedResponse([buildScene()], { movieFolder: '/media/movies' }),
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(libraryService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      expect.objectContaining({ kind: 'MOVIES' }),
    );
    expect(
      root.querySelector('[data-testid="library-kind-movies"]')?.getAttribute('aria-pressed'),
    ).toBe('true');

    (root.querySelector('[data-testid="library-kind-scenes"]') as HTMLButtonElement).click();
    expect(navigateSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { kind: null } }),
    );
  });

  it('shows movies as posters, with no preview clip over them', async () => {
    const { fixture } = await renderPage({
      initialQueryParams: { kind: 'movies' },
      feedResponse: buildFeedResponse(
        [
          buildScene({ id: '41', posterUrl: '/api/media/stash/groups/5/front?v=1700&w=480' }),
          buildScene({ id: '42', title: 'No poster yet' }),
        ],
        { movieFolder: '/data/movies' },
      ),
    });
    const root = fixture.nativeElement as HTMLElement;
    const images = Array.from(root.querySelectorAll<HTMLImageElement>('img.thumbnail')).map((img) =>
      img.getAttribute('src'),
    );

    expect(root.querySelector('.grid')?.classList).toContain('posters');
    // No hover preview on either card: the page turns previews off for movies.
    expect(cardPreviews(fixture)).toEqual([false, false]);
    expect(images).toEqual([
      '/api/media/stash/groups/5/front?v=1700&w=480',
      '/api/media/stash/scenes/411/screenshot',
    ]);
  });

  it('keeps scenes as scene cards', async () => {
    const { fixture } = await renderPage({
      feedResponse: buildFeedResponse([
        buildScene({ posterUrl: '/api/media/stash/groups/5/front?v=1700&w=480' }),
      ]),
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.grid')?.classList).not.toContain('posters');
    expect(cardPreviews(fixture)).toEqual([true]);
    expect(root.querySelector('img.thumbnail')?.getAttribute('src')).toBe(
      '/api/media/stash/scenes/411/screenshot',
    );
  });

  it('says how to get movies when Whisparr has none', async () => {
    const { fixture } = await renderPage({
      initialQueryParams: { kind: 'movies' },
      feedResponse: buildFeedResponse([], { movieFolder: null }),
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="library-no-movie-folder"]')?.textContent).toContain(
      'No movie folders in Whisparr yet',
    );
    expect(root.querySelector('[data-testid="library-empty-state"]')).toBeNull();
    expect(root.querySelector('[data-testid="library-no-whisparr"]')).toBeNull();
  });

  it('says to set up Whisparr when it isn’t, instead of asking for a movie', async () => {
    const { fixture } = await renderPage({
      initialQueryParams: { kind: 'movies' },
      feedResponse: buildFeedResponse([], { movieFolder: null, whisparrReady: false }),
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="library-no-whisparr"]')?.textContent).toContain(
      'Set up Whisparr',
    );
    expect(root.querySelector('[data-testid="library-no-movie-folder"]')).toBeNull();
  });

  it('picks scenes and deletes them only after a second tap', async () => {
    const { fixture, localLibrary } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const click = (label: string) => {
      Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.trim() === label)!
        .click();
      fixture.detectChanges();
    };

    click('Select');
    root.querySelector<HTMLButtonElement>('.pick-overlay')!.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('1 selected');

    click('Delete files');
    expect(localLibrary.bulkScenes).not.toHaveBeenCalled();
    click('Tap again to delete files');

    expect(localLibrary.bulkScenes).toHaveBeenCalledWith('delete', [buildScene().id]);
    expect(root.querySelectorAll('app-scene-card')).toHaveLength(0);
  });

  it('edits the picked scenes together from the selection bar', async () => {
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.trim() === 'Select')!
      .click();
    fixture.detectChanges();
    const edit = root.querySelector<HTMLButtonElement>('[data-testid="bulk-edit"]')!;
    expect(edit.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('.pick-overlay')!.click();
    fixture.detectChanges();
    edit.click();
    fixture.detectChanges();

    const sheet = document.querySelector('[data-testid="bulk-edit-sheet"]');
    expect(sheet?.textContent).toContain('Edit 1 scene');
    const component = fixture.componentInstance as unknown as {
      onBulkEdited(edited: number): void;
      selecting(): boolean;
    };
    component.onBulkEdited(1);
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="bulk-edit-sheet"]')).toBeNull();
    expect(component.selecting()).toBe(false);
    const notifications = TestBed.inject(AppNotificationsService) as unknown as {
      success: ReturnType<typeof vi.fn>;
    };
    expect(notifications.success).toHaveBeenCalledWith(
      'Changed 1 scene',
      'Saved to Stash. The library catches up in a minute.',
    );
  });

  it('shows Library as Grid, List or Compact, and remembers the pick', async () => {
    localStorage.removeItem('stashboard.listView.library');
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const grid = () => root.querySelector('[data-testid="library-grid"]');
    const oneColumn = () =>
      root.querySelector<HTMLButtonElement>('[data-testid="library-one-column"]')!;
    expect(grid()?.getAttribute('data-view')).toBe('grid');
    expect(oneColumn().hidden).toBe(false);

    (root.querySelector('[data-testid="view-list"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(grid()?.getAttribute('data-view')).toBe('list');
    expect(root.querySelector('app-scene-card')?.classList).toContain('scene-card-layout-list');
    expect(localStorage.getItem('stashboard.listView.library')).toBe('list');
    // "One scene a row" is for Grid; List is rows already.
    expect(oneColumn().hidden).toBe(true);
    localStorage.removeItem('stashboard.listView.library');
  });

  it('shows one scene a row on phones when picked, and remembers it on this device', async () => {
    localStorage.removeItem('sp-library-one-column');
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLButtonElement>('[data-testid="library-one-column"]')!;
    expect(root.querySelector('section.grid')?.classList).not.toContain('one-column');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    toggle.click();
    fixture.detectChanges();
    expect(root.querySelector('section.grid')?.classList).toContain('one-column');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('sp-library-one-column')).toBe('1');
    // The name stays put; pressed says which way it is.
    expect(toggle.getAttribute('aria-label')).toBe('One scene a row');

    // Opened again: the choice is still there.
    fixture.destroy();
    TestBed.resetTestingModule();
    const again = await renderPage();
    expect(
      (again.fixture.nativeElement as HTMLElement).querySelector('section.grid')?.classList,
    ).toContain('one-column');
    localStorage.removeItem('sp-library-one-column');
  });

  it('loads the default local-library view from the dedicated library API', async () => {
    const { fixture, libraryService, navigateSpy, runtimeHealthService } = await renderPage();
    const resetButton = fixture.nativeElement.querySelector(
      '[data-testid="library-clear-filters"]',
    ) as HTMLButtonElement | null;

    expect(runtimeHealthService.ensureStarted).toHaveBeenCalledTimes(1);
    expect(libraryService.getScenesFeed).toHaveBeenCalledWith(1, 24, {
      query: undefined,
      sort: 'RELEASE_DATE',
      direction: 'DESC',
      tagIds: [],
      tagMode: 'OR',
      studioIds: [],
      favoritePerformersOnly: false,
      favoriteStudiosOnly: false,
      favoriteTagsOnly: false,
      kind: 'SCENES',
    });
    expect(navigateSpy).not.toHaveBeenCalled();
    // Nothing to clear yet, so no Clear all.
    expect(resetButton).toBeNull();
  });

  it('opens on one resolution from the Stats page, and says so on its chip', async () => {
    const { fixture, libraryService } = await renderPage({
      initialQueryParams: { resolution: '1080p' },
    });

    expect(libraryService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      expect.objectContaining({ resolution: '1080p' }),
    );
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-resolution"]')?.textContent,
    ).toContain('1080p');
    // A filter on: Clear all is offered.
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-clear-filters"]'),
    ).toBeTruthy();
  });

  it('ignores a resolution it doesn’t know', async () => {
    const { libraryService } = await renderPage({ initialQueryParams: { resolution: '8k' } });
    expect(libraryService.getScenesFeed).toHaveBeenCalledWith(
      1,
      24,
      expect.objectContaining({ resolution: undefined }),
    );
  });

  it('clears active local-library filters back to the default indexed library view', async () => {
    const { fixture, libraryService, navigateSpy } = await renderPage({
      initialQueryParams: {
        query: 'archive',
        sort: 'TITLE',
        dir: 'ASC',
        mode: 'AND',
        tags: 'tag-1,tag-2',
        tagNames: 'Tag One,Tag Two',
        studios: 'studio-1,studio-2',
        studioNames: 'Archive,North Block',
      },
    });
    const resetButton = fixture.nativeElement.querySelector(
      '[data-testid="library-clear-filters"]',
    ) as HTMLButtonElement | null;

    expect(resetButton).toBeTruthy();
    // What's filtering is said on the chips.
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-category"]')?.textContent,
    ).toContain('Tag One +1');
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-studio"]')?.textContent,
    ).toContain('Archive +1');

    resetButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(libraryService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, {
      query: undefined,
      sort: 'RELEASE_DATE',
      direction: 'DESC',
      tagIds: [],
      tagMode: 'OR',
      studioIds: [],
      favoritePerformersOnly: false,
      favoriteStudiosOnly: false,
      favoriteTagsOnly: false,
      kind: 'SCENES',
    });
    expect(navigateSpy).toHaveBeenCalledWith([], {
      relativeTo: expect.anything(),
      queryParams: {
        query: null,
        sort: null,
        dir: null,
        favoritePerformersOnly: null,
        favoriteStudiosOnly: null,
        favoriteTagsOnly: null,
        resolution: null,
        mode: null,
        tags: null,
        tagNames: null,
        studios: null,
        studioNames: null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
  });

  it('loads local favorite overlay filters from the library route', async () => {
    const { libraryService } = await renderPage({
      initialQueryParams: {
        favoritePerformersOnly: '1',
        favoriteStudiosOnly: '1',
        favoriteTagsOnly: '1',
      },
    });

    expect(libraryService.getScenesFeed).toHaveBeenCalledWith(1, 24, {
      query: undefined,
      sort: 'RELEASE_DATE',
      direction: 'DESC',
      tagIds: [],
      tagMode: 'OR',
      studioIds: [],
      favoritePerformersOnly: true,
      favoriteStudiosOnly: true,
      favoriteTagsOnly: true,
      kind: 'SCENES',
    });
  });

  it('renders a library-specific degraded alert when stash runtime health is down', async () => {
    const { fixture } = await renderPage({
      runtimeHealth: buildRuntimeHealth({
        degraded: true,
        services: {
          stash: {
            service: 'STASH',
            status: 'DEGRADED',
            degraded: true,
            consecutiveFailures: 4,
            lastHealthyAt: '2026-04-01T23:50:00.000Z',
            lastFailureAt: '2026-04-02T00:01:00.000Z',
            lastErrorMessage: 'Failed to reach Stash.',
            degradedAt: '2026-04-02T00:01:00.000Z',
          },
        },
      }),
    });

    const degradedAlert = fixture.nativeElement.querySelector(
      '[data-testid="library-degraded-state"]',
    ) as HTMLElement | null;

    expect(degradedAlert?.textContent).toContain('Stash isn’t answering');
    expect(degradedAlert?.textContent).toContain('Showing your library as of');
    expect(degradedAlert?.textContent).toContain('new scenes, pictures');
    expect(
      degradedAlert?.querySelector('a[href*="/settings/integrations"]')?.textContent,
    ).toContain('Repair integrations');
    expect(degradedAlert?.querySelector('a[href*="/settings/indexing"]')?.textContent).toContain(
      'Open Indexing',
    );
  });

  it('renders an intentional empty state when the local library has no indexed scenes yet', async () => {
    const { fixture } = await renderPage({
      feedResponse: buildFeedResponse([], { latestSyncAt: null }),
    });

    expect(fixture.nativeElement.textContent).toContain('Your library hasn’t synced yet');
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-empty-state"]')?.textContent,
    ).toContain('Track Imports');
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-empty-state"]')?.textContent,
    ).toContain('Open Indexing');
  });

  it('renders a no-match empty state when filters narrow the library to zero scenes', async () => {
    const { fixture } = await renderPage({
      initialQueryParams: {
        query: 'archive',
      },
      feedResponse: buildFeedResponse([], { latestSyncAt: '2026-04-02T00:00:00.000Z' }),
    });

    expect(fixture.nativeElement.textContent).toContain('Nothing matches the current library view');
    expect(
      fixture.nativeElement.querySelector('[data-testid="library-empty-state"]')?.textContent,
    ).toContain('Clear filters');
  });

  it('uses the compact scenes-style shell while preserving local-library controls', async () => {
    const { fixture } = await renderPage({
      feedResponse: buildFeedResponse([buildScene({ description: null })]),
    });

    expect(fixture.nativeElement.querySelector('.summary-shell')).toBeNull();
    expect(fixture.nativeElement.querySelector('.results-shell')).toBeNull();
    expect(fixture.nativeElement.querySelector('header .state')?.textContent).toContain('1 scene');
    expect(fixture.nativeElement.querySelector('.controls-note')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('.library-search input[type="search"]'),
    ).toBeTruthy();
    // Categories, studios, resolution and sort.
    expect(fixture.nativeElement.querySelectorAll('.filter-bar app-filter-chip')).toHaveLength(4);
    expect(fixture.nativeElement.querySelector('.grid')).toBeTruthy();
  });

  it('renders the shared compact scene card with minimal library-specific actions and badges', async () => {
    const { fixture } = await renderPage({
      feedResponse: buildFeedResponse([
        buildScene({ id: '411', activeCatalogSceneId: 'stash-411' }),
        buildScene({
          id: '412',
          activeCatalogSceneId: null,
          viewUrl: 'http://stash.local/scenes/412',
        }),
      ]),
    });

    expect(fixture.nativeElement.querySelectorAll('app-scene-card')).toHaveLength(2);

    const articles = Array.from(
      fixture.nativeElement.querySelectorAll('article.card'),
    ) as HTMLElement[];

    expect(articles[0]?.querySelector('.media-link-stretch')?.getAttribute('href')).toContain(
      '/library/scene/411',
    );
    expect(articles[0]?.querySelector('.media-link-stretch')?.getAttribute('href')).toContain(
      'returnTo=%2Flibrary',
    );
    expect(articles[0]?.querySelector('.studio-badge-link')?.getAttribute('href')).toContain(
      '/library',
    );
    // Every scene here is yours: no "Local" labels repeated on each card.
    expect(articles[0]?.querySelector('.top-badge')).toBeNull();
    expect(articles[0]?.querySelector('.footer-link')).toBeNull();
    expect(articles[0]?.querySelector('.card-actions')).toBeNull();
    expect(articles[0]?.querySelector('.card-links')).toBeNull();
    expect(articles[0]?.querySelector('.card-stat-pills')).toBeNull();

    expect(articles[1]?.querySelector('.media-link-stretch')?.getAttribute('href')).toContain(
      '/library/scene/412',
    );
    expect(articles[1]?.querySelector('.footer-pill')).toBeNull();
  });
});

/** Whether each scene card on the page may play its hover preview. */
function cardPreviews(fixture: { debugElement: DebugElement }): boolean[] {
  return fixture.debugElement
    .queryAll(By.directive(SceneCardComponent))
    .map((card) => (card.componentInstance as SceneCardComponent).previews);
}
