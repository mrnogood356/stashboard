import { HideOwnedService } from '../../core/preferences/hide-owned.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, Observable, Subject, of, throwError } from 'rxjs';
import { AuthStateStore } from '../../core/api/auth-state.store';
import { DiscoverService } from '../../core/api/discover.service';
import { DownloadHandoffApiService } from '../../core/api/download-handoff.service';
import { SceneExplorerItem, ScenesFeedResponse } from '../../core/api/discover.types';
import { HomeService } from '../../core/api/home.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import {
  DEFAULT_HOME_ROW_DISPLAY,
  HomeRailConfig,
  HomeRailContentResponse,
  HomeRailItem,
  HomeRowDisplay,
} from '../../core/api/home.types';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { RuntimeHealthResponse } from '../../core/api/runtime-health.types';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { SetupStatusResponse } from '../../core/api/setup.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { HomePageComponent } from './home-page.component';

/** The catalogs set up, the first being the main one, as the server would say. */
function setCatalogs(keys: Array<'STASHDB' | 'FANSDB' | 'JAVSTASH' | 'THEPORNDB'>): void {
  (TestBed.inject(CatalogBrowseService) as any).providers.set({
    instance: keys[0],
    available: keys.map((key, index) => ({ key, label: key, browseOnly: index > 0 })),
  });
}

function buildDiscoveryItem(overrides: Partial<SceneExplorerItem> = {}): SceneExplorerItem {
  return {
    id: 'stashdb-scene-1',
    title: 'Discovery Scene',
    description: 'Discovered in StashDB.',
    imageUrl: 'http://cdn.local/discovery.jpg',
    cardImageUrl: 'http://cdn.local/discovery-card.jpg',
    studioId: 'studio-1',
    studio: 'Studio One',
    studioImageUrl: 'http://cdn.local/studio-1.jpg',
    releaseDate: '2026-03-28',
    duration: 1800,
    type: 'SCENE',
    source: 'STASHDB',
    status: { state: 'NOT_REQUESTED' },
    requestable: true,
    ...overrides,
  };
}

function buildDiscoverFeed(
  items: SceneExplorerItem[] = [buildDiscoveryItem()],
): ScenesFeedResponse {
  return {
    total: items.length,
    page: 1,
    perPage: 16,
    hasMore: false,
    items,
  };
}

function buildRailItem(overrides: Partial<HomeRailItem> = {}): HomeRailItem {
  return {
    id: 'local-scene-1',
    title: 'Library Scene',
    description: 'Already in the local library.',
    imageUrl: '/api/media/stash/scenes/local-scene-1/screenshot',
    cardImageUrl: '/api/media/stash/scenes/local-scene-1/screenshot',
    studioId: 'studio-2',
    studio: 'Archive',
    studioImageUrl: '/api/media/stash/studios/studio-2/logo',
    releaseDate: '2026-03-27',
    duration: 1500,
    type: 'SCENE',
    source: 'STASH',
    status: { state: 'AVAILABLE' },
    requestable: false,
    viewUrl: 'http://stash.local/scenes/local-scene-1',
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

describe('HomePageComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
  });

  async function renderPage(options?: {
    discoverFeed?: ScenesFeedResponse;
    homeRailItemsById?: Record<string, HomeRailContentResponse>;
    runtimeHealth?: RuntimeHealthResponse;
    setupStatus?: SetupStatusResponse;
    /** Replaces the rail list request (e.g. one that never answers). */
    rails$?: Observable<HomeRailConfig[]>;
    /** Signed-in user; Home is only cached for a known user. */
    username?: string;
    /** Settings → Hidden → "Scenes you already have". */
    hideOwned?: boolean;
    /** Each row's look, by row id. */
    display?: Record<string, Partial<HomeRowDisplay>>;
    /** Rows after the two every test has. */
    extraRails?: HomeRailConfig[];
    /** The main catalog isn't known yet (its request hasn't answered). */
    mainCatalogUnknown?: boolean;
  }) {
    const baseRails: HomeRailConfig[] = [
      {
        id: 'rail-stashdb',
        key: null,
        kind: 'CUSTOM',
        source: 'STASHDB',
        contentType: 'SCENES',
        title: 'Discovery Rail',
        subtitle: 'StashDB discovery',
        enabled: true,
        sortOrder: 0,
        editable: true,
        deletable: true,
        config: {
          sort: 'DATE',
          direction: 'DESC',
          favorites: 'ALL',
          tagIds: ['tag-1'],
          tagNames: ['Tag One'],
          tagMode: 'AND',
          studioIds: ['studio-1'],
          studioNames: ['Studio One'],
          limit: 16,
        },
      },
      {
        id: 'rail-stash',
        key: null,
        kind: 'CUSTOM',
        source: 'STASH',
        contentType: 'SCENES',
        title: 'Library Rail',
        subtitle: 'Local Stash browsing',
        enabled: true,
        sortOrder: 1,
        editable: true,
        deletable: true,
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          titleQuery: 'archive',
          tagIds: ['tag-2'],
          tagNames: ['Tag Two'],
          tagMode: 'OR',
          studioIds: ['studio-2'],
          studioNames: ['Archive'],
          favoritePerformersOnly: true,
          favoriteStudiosOnly: true,
          favoriteTagsOnly: true,
          limit: 16,
        },
      },
      ...(options?.extraRails ?? []),
    ];
    const rails = baseRails.map((rail) =>
      options?.display?.[rail.id]
        ? { ...rail, display: { ...DEFAULT_HOME_ROW_DISPLAY, ...options.display[rail.id] } }
        : rail,
    );

    const homeRailItemsById: Record<string, HomeRailContentResponse> =
      options?.homeRailItemsById ?? {
        'rail-stash': {
          items: [buildRailItem()],
          message: null,
        },
      };

    const discoverService = {
      getScenesFeed: vi.fn().mockReturnValue(of(options?.discoverFeed ?? buildDiscoverFeed())),
      searchSceneTags: vi.fn().mockReturnValue(of([])),
      searchPerformerStudios: vi.fn().mockReturnValue(of([])),
      getSceneRequestOptions: vi.fn().mockReturnValue(of(null)),
      getOwnedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
      submitSceneRequest: vi.fn().mockReturnValue(of(null)),
    };
    const homeService = {
      getAttention: vi
        .fn()
        .mockReturnValue(
          of({ matchesToCheck: null, failed: null, waitingForImport: null, unmatched: null }),
        ),
      getRails: vi.fn().mockReturnValue(options?.rails$ ?? of(rails)),
      getRailItems: vi.fn().mockImplementation((id: string) => of(homeRailItemsById[id])),
      searchStashTags: vi.fn().mockReturnValue(of([])),
      searchStashStudios: vi.fn().mockReturnValue(of([])),
      updateRails: vi.fn(),
      createRail: vi.fn(),
      updateRail: vi.fn(),
      deleteRail: vi.fn(),
    };
    const runtimeHealthService = {
      ensureStarted: vi.fn(),
      status: signal(options?.runtimeHealth ?? HEALTHY_RUNTIME_HEALTH).asReadonly(),
    };
    const setupStatusStore = {
      status: signal(options?.setupStatus ?? buildSetupStatus()),
      sync: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: DiscoverService,
          useValue: discoverService,
        },
        {
          provide: HomeService,
          useValue: homeService,
        },
        {
          provide: RuntimeHealthService,
          useValue: runtimeHealthService,
        },
        {
          // The Processing card hides when nothing is on its way in.
          provide: DownloadHandoffApiService,
          useValue: { processing: vi.fn().mockReturnValue(NEVER) },
        },
        {
          provide: SetupStatusStore,
          useValue: setupStatusStore,
        },
        // Set in every test, so none depends on the hidden settings loading.
        {
          provide: HideOwnedService,
          useValue: { hideOwned: signal(options?.hideOwned ?? false) },
        },
        {
          provide: AppNotificationsService,
          useValue: {
            success: vi.fn(),
            error: vi.fn(),
            info: vi.fn(),
          },
        },
      ],
    }).compileComponents();

    if (options?.username) {
      TestBed.inject(AuthStateStore).sync({
        bootstrapRequired: false,
        authenticated: true,
        username: options.username,
      });
    }

    if (!options?.mainCatalogUnknown) {
      setCatalogs(['STASHDB', 'THEPORNDB']);
    }
    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, discoverService, runtimeHealthService, homeService };
  }

  function railSectionByTitle(
    fixture: ComponentFixture<HomePageComponent>,
    title: string,
  ): HTMLElement {
    const sections = Array.from(
      fixture.nativeElement.querySelectorAll('.rail-section') as NodeListOf<HTMLElement>,
    );
    const section = sections.find(
      (candidate) =>
        candidate.querySelector('h2')?.textContent?.replace(/\s+/g, ' ').trim() === title,
    );

    expect(section).toBeTruthy();
    return section as HTMLElement;
  }

  it('routes STASHDB rails to /scenes and STASH rails to /library', async () => {
    const { fixture, discoverService, runtimeHealthService } = await renderPage();

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      16,
      'DATE',
      'DESC',
      ['tag-1'],
      'AND',
      'ALL',
      ['studio-1'],
      undefined,
      undefined,
      undefined,
      undefined,
      null,
    );

    const discoveryLink = railSectionByTitle(fixture, 'Discovery Rail').querySelector(
      '.see-all-link',
    ) as HTMLAnchorElement | null;
    const libraryLink = railSectionByTitle(fixture, 'Library Rail').querySelector(
      '.see-all-link',
    ) as HTMLAnchorElement | null;

    expect(discoveryLink?.getAttribute('href')).toContain('/scenes');
    expect(discoveryLink?.getAttribute('href')).toContain('fav=ALL');
    expect(discoveryLink?.getAttribute('href')).toContain('tags=tag-1');
    expect(discoveryLink?.getAttribute('href')).toContain('studios=studio-1');

    expect(libraryLink?.getAttribute('href')).toContain('/library');
    expect(libraryLink?.getAttribute('href')).toContain('sort=CREATED_AT');
    expect(libraryLink?.getAttribute('href')).toContain('dir=DESC');
    expect(libraryLink?.getAttribute('href')).toContain('query=archive');
    expect(libraryLink?.getAttribute('href')).toContain('favoritePerformersOnly=1');
    expect(libraryLink?.getAttribute('href')).toContain('favoriteStudiosOnly=1');
    expect(libraryLink?.getAttribute('href')).toContain('favoriteTagsOnly=1');
    expect(libraryLink?.getAttribute('href')).toContain('tags=tag-2');
    expect(libraryLink?.getAttribute('href')).toContain('studios=studio-2');
    expect(runtimeHealthService.ensureStarted).toHaveBeenCalledTimes(1);
  });

  it('loads and links each row in the order picked for it', async () => {
    const stillWaiting: HomeRailConfig = {
      id: 'rail-waiting',
      key: 'STILL_WAITING',
      kind: 'BUILTIN',
      source: 'STASH',
      contentType: 'SCENES',
      title: 'Still Waiting',
      subtitle: null,
      enabled: true,
      sortOrder: 2,
      editable: false,
      deletable: false,
      config: {
        sort: 'CREATED_AT',
        direction: 'DESC',
        titleQuery: null,
        tagIds: [],
        tagNames: [],
        tagMode: null,
        studioIds: [],
        studioNames: [],
        favoritePerformersOnly: false,
        favoriteStudiosOnly: false,
        favoriteTagsOnly: false,
        limit: 16,
      },
    };
    const { fixture, discoverService } = await renderPage({
      extraRails: [stillWaiting],
      homeRailItemsById: {
        'rail-stash': { items: [buildRailItem()], message: null },
        'rail-waiting': { items: [buildRailItem({ id: 'w-1' })], message: null },
      },
      display: {
        'rail-stashdb': { sort: 'RELEASED_OLD' },
        'rail-stash': { sort: 'TITLE' },
        'rail-waiting': { sort: 'ADDED' },
      },
    });

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      16,
      'DATE',
      'ASC',
      ['tag-1'],
      'AND',
      'ALL',
      ['studio-1'],
      undefined,
      undefined,
      undefined,
      undefined,
      null,
    );
    const link = (title: string) =>
      railSectionByTitle(fixture, title).querySelector('.see-all-link')?.getAttribute('href') ?? '';
    expect(link('Discovery Rail')).toContain('sort=DATE');
    expect(link('Discovery Rail')).toContain('dir=ASC');
    expect(link('Library Rail')).toContain('sort=TITLE');
    expect(link('Library Rail')).toContain('dir=ASC');
    expect(link('Still Waiting')).toContain('/acquisition?sort=requested-desc');
  });

  it('asks the catalog a row was made for and opens See all on that catalog', async () => {
    const tpdbRow: HomeRailConfig = {
      id: 'rail-tpdb',
      key: null,
      kind: 'CUSTOM',
      source: 'STASHDB',
      contentType: 'SCENES',
      title: 'ThePornDB Rail',
      subtitle: null,
      enabled: true,
      sortOrder: 2,
      editable: true,
      deletable: true,
      config: {
        catalog: 'THEPORNDB',
        sort: 'DATE',
        direction: 'DESC',
        favorites: null,
        tagIds: [],
        tagNames: [],
        tagMode: 'OR',
        studioIds: [],
        studioNames: [],
        limit: 16,
      },
    };
    const { fixture, discoverService } = await renderPage({ extraRails: [tpdbRow] });

    expect(discoverService.getScenesFeed).toHaveBeenCalledWith(
      1,
      16,
      'DATE',
      'DESC',
      [],
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      'THEPORNDB',
    );
    const href =
      railSectionByTitle(fixture, 'ThePornDB Rail')
        .querySelector('.see-all-link')
        ?.getAttribute('href') ?? '';
    expect(href).toContain('provider=THEPORNDB');
    // A main row opens on the main catalog, not whichever one Browse remembers.
    const mainHref =
      railSectionByTitle(fixture, 'Discovery Rail')
        .querySelector('.see-all-link')
        ?.getAttribute('href') ?? '';
    expect(mainHref).toContain('provider=STASHDB');
  });

  it('opens Details and the studio of a ThePornDB scene on ThePornDB', async () => {
    const { fixture } = await renderPage({
      discoverFeed: buildDiscoverFeed([buildDiscoveryItem({ id: 'tpdb-1', source: 'THEPORNDB' })]),
    });
    const section = railSectionByTitle(fixture, 'Discovery Rail');

    const studioHref = section.querySelector('.studio-badge-link')?.getAttribute('href') ?? '';
    expect(studioHref).toContain('/studio/studio-1');
    expect(studioHref).toContain('provider=THEPORNDB');
    const details = [...fixture.nativeElement.querySelectorAll('.featured-button')].find(
      (link: HTMLElement) => link.textContent?.includes('Details'),
    ) as HTMLElement | undefined;
    expect(details?.getAttribute('href')).toContain('/scene/tpdb-1');
    expect(details?.getAttribute('href')).toContain('provider=THEPORNDB');
  });

  it('drops a row’s old catalog scenes when it is saved on another catalog and fails to load', async () => {
    const { fixture, homeService, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    expect(railSectionByTitle(fixture, 'Discovery Rail').textContent).toContain('Discovery Scene');
    const row = component.railConfigs().find((rail: HomeRailConfig) => rail.id === 'rail-stashdb');
    const saved = { ...row, config: { ...row.config, catalog: 'THEPORNDB' } };
    homeService.updateRail.mockReturnValue(of(saved));
    homeService.getRails.mockReturnValue(
      of(
        component.railConfigs().map((rail: HomeRailConfig) => (rail.id === row.id ? saved : rail)),
      ),
    );
    discoverService.getScenesFeed.mockReturnValue(throwError(() => new Error('down')));

    component.openEditRailForm(row);
    component.updateRailCatalog('THEPORNDB');
    component.saveRailForm();
    fixture.detectChanges();

    const text = railSectionByTitle(fixture, 'Discovery Rail').textContent ?? '';
    expect(text).not.toContain('Discovery Scene');
    expect(text).toContain('Unable to load discovery rail right now.');
  });

  it('drops a row’s scenes when Home finds it was moved to another catalog elsewhere', async () => {
    const { fixture, homeService, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    const rails = component.railConfigs() as HomeRailConfig[];
    // Another browser moved the row to ThePornDB; that catalog fails to load.
    homeService.getRails.mockReturnValue(
      of(
        rails.map((rail) =>
          rail.id === 'rail-stashdb'
            ? ({ ...rail, config: { ...rail.config, catalog: 'THEPORNDB' } } as HomeRailConfig)
            : rail,
        ),
      ),
    );
    discoverService.getScenesFeed.mockReturnValue(throwError(() => new Error('down')));

    component.loadHome();
    fixture.detectChanges();

    const text = railSectionByTitle(fixture, 'Discovery Rail').textContent ?? '';
    expect(text).not.toContain('Discovery Scene');
    expect(text).toContain('Unable to load discovery rail right now.');
  });

  it('does not let a reload still on its way bring back the old catalog’s scenes', async () => {
    const { fixture, homeService, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    const rails = component.railConfigs() as HomeRailConfig[];
    const row = rails.find((rail) => rail.id === 'rail-stashdb')!;
    // A new sort starts a reload of the row on the main catalog...
    const oldReload = new Subject<ScenesFeedResponse>();
    discoverService.getScenesFeed.mockReturnValueOnce(oldReload);
    component.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' } });
    // ...then the row is saved on ThePornDB, which fails to load.
    const saved = { ...row, config: { ...row.config, catalog: 'THEPORNDB' } } as HomeRailConfig;
    homeService.updateRail.mockReturnValue(of(saved));
    const railList = new Subject<HomeRailConfig[]>();
    homeService.getRails.mockReturnValue(railList);
    discoverService.getScenesFeed.mockReturnValue(throwError(() => new Error('down')));
    component.openEditRailForm(row);
    component.updateRailCatalog('THEPORNDB');
    component.saveRailForm();

    // The old reload answers before the new row list does.
    oldReload.next(buildDiscoverFeed([buildDiscoveryItem({ title: 'Old Catalog Scene' })]));
    railList.next(rails.map((rail) => (rail.id === row.id ? saved : rail)));
    fixture.detectChanges();

    const text = railSectionByTitle(fixture, 'Discovery Rail').textContent ?? '';
    expect(text).not.toContain('Old Catalog Scene');
    expect(text).toContain('Unable to load discovery rail right now.');
  });

  it('says why a new row was refused, and asks for a retry otherwise', async () => {
    const { fixture, homeService } = await renderPage();
    const component = fixture.componentInstance as any;

    homeService.createRail.mockReturnValue(
      throwError(() => ({
        status: 400,
        error: { message: 'Home can have up to 500 rows. Delete one first.' },
      })),
    );
    component.openCreateRailForm();
    component.updateRailForm('title', 'One too many');
    component.saveRailForm();
    expect(component.railFormError()).toBe('Home can have up to 500 rows. Delete one first.');

    homeService.createRail.mockReturnValue(throwError(() => ({ status: 503 })));
    component.saveRailForm();
    expect(component.railFormError()).toBe('Couldn’t save this row. Try again in a moment.');
  });

  it('keeps a row as it was when the row list fails to reload after a catalog save', async () => {
    const { fixture, homeService } = await renderPage();
    const component = fixture.componentInstance as any;
    const row = (component.railConfigs() as HomeRailConfig[]).find(
      (rail) => rail.id === 'rail-stashdb',
    )!;
    homeService.updateRail.mockReturnValue(
      of({ ...row, config: { ...row.config, catalog: 'THEPORNDB' } }),
    );
    homeService.getRails.mockReturnValue(throwError(() => new Error('down')));

    component.openEditRailForm(row);
    component.updateRailCatalog('THEPORNDB');
    component.saveRailForm();
    fixture.detectChanges();

    // Its settings weren't reloaded, so its scenes still match them: no endless skeleton.
    expect(railSectionByTitle(fixture, 'Discovery Rail').textContent).toContain('Discovery Scene');
  });

  it('drops a row’s old scenes when an editor answer shows it on another catalog', async () => {
    for (const via of ['onRowsChanged', 'onRowChanged'] as const) {
      TestBed.resetTestingModule();
      const { fixture, discoverService } = await renderPage();
      const component = fixture.componentInstance as any;
      const rails = component.railConfigs() as HomeRailConfig[];
      // The server's answer has the row on ThePornDB (moved in another browser).
      const moved = rails.map((rail) =>
        rail.id === 'rail-stashdb'
          ? ({ ...rail, config: { ...rail.config, catalog: 'THEPORNDB' } } as HomeRailConfig)
          : rail,
      );
      discoverService.getScenesFeed.mockReturnValue(throwError(() => new Error('down')));

      if (via === 'onRowsChanged') {
        component.onRowsChanged(moved);
      } else {
        component.onRowChanged(moved.find((rail) => rail.id === 'rail-stashdb'));
      }
      fixture.detectChanges();

      const text = railSectionByTitle(fixture, 'Discovery Rail').textContent ?? '';
      expect(text, via).not.toContain('Discovery Scene');
      expect(text, via).toContain('Unable to load discovery rail right now.');
      expect(discoverService.getScenesFeed.mock.lastCall?.at(-1), via).toBe('THEPORNDB');
    }
  });

  it('drops catalog search results when a row switches to your library', async () => {
    const { fixture, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    discoverService.searchSceneTags.mockReturnValue(of([{ id: 'catalog-tag', name: 'Anal' }]));

    component.openEditor();
    component.openCreateRailForm();
    component.onRailFormTagFilterChanged('anal');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(component.tagOptions()).toEqual([{ id: 'catalog-tag', name: 'Anal' }]);

    component.updateRailSource('STASH');

    expect(component.tagOptions()).toEqual([]);
  });

  it('keeps an option for a row saved on the main catalog by name', async () => {
    const { fixture } = await renderPage();
    const component = fixture.componentInstance as any;
    const row = (component.railConfigs() as HomeRailConfig[]).find(
      (rail) => rail.id === 'rail-stashdb',
    )!;

    component.openEditRailForm({ ...row, config: { ...row.config, catalog: 'STASHDB' } });

    const values = component.catalogOptions().map((option: { value: string }) => option.value);
    expect(values).toEqual(['MAIN', 'STASHDB', 'THEPORNDB']);
    expect(component.railForm().catalog).toBe('STASHDB');
  });

  it('searches again after switching catalog and straight back', async () => {
    const { fixture, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    discoverService.searchSceneTags.mockReturnValue(of([{ id: 'main-tag', name: 'Anal' }]));
    const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

    component.openEditor();
    component.openCreateRailForm();
    component.onRailFormTagFilterChanged('anal');
    await wait();
    expect(component.tagOptions()).toEqual([{ id: 'main-tag', name: 'Anal' }]);

    // To ThePornDB and back before the search's pause is over.
    component.updateRailCatalog('THEPORNDB');
    component.updateRailCatalog('MAIN');
    await wait();

    expect(component.tagOptions()).toEqual([{ id: 'main-tag', name: 'Anal' }]);
  });

  it('waits to link a main row’s See all until the main catalog is known', async () => {
    const { fixture } = await renderPage({ mainCatalogUnknown: true });
    const link = () => railSectionByTitle(fixture, 'Discovery Rail').querySelector('.see-all-link');
    expect(link()).toBeNull();

    setCatalogs(['STASHDB', 'THEPORNDB']);
    fixture.detectChanges();

    expect(link()?.getAttribute('href')).toContain('provider=STASHDB');
  });

  it('keeps a tag search answer from the old catalog out of the picker', async () => {
    const { fixture, discoverService } = await renderPage();
    const component = fixture.componentInstance as any;
    const mainAnswer = new Subject<{ id: string; name: string }[]>();
    discoverService.searchSceneTags
      .mockReturnValueOnce(mainAnswer)
      .mockReturnValueOnce(of([{ id: 'tpdb-tag', name: 'Anal' }]));
    const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

    component.openEditor();
    component.openCreateRailForm();
    component.onRailFormTagFilterChanged('anal');
    await wait();
    expect(discoverService.searchSceneTags).toHaveBeenCalledWith('anal', null);

    component.updateRailCatalog('THEPORNDB');
    mainAnswer.next([{ id: 'main-tag', name: 'Anal' }]);
    expect(component.tagOptions()).toEqual([]);

    // What was typed is searched again in the new catalog.
    await wait();
    expect(discoverService.searchSceneTags).toHaveBeenLastCalledWith('anal', 'THEPORNDB');
    expect(component.tagOptions()).toEqual([{ id: 'tpdb-tag', name: 'Anal' }]);
  });

  it('shows the newest sort’s scenes when an older load of the row answers last', async () => {
    const { fixture, homeService } = await renderPage();
    const page = fixture.componentInstance as unknown as {
      railConfigs: () => HomeRailConfig[];
      onRowChanged(row: HomeRailConfig): void;
    };
    const byTitle = new Subject<HomeRailContentResponse>();
    const byOldest = new Subject<HomeRailContentResponse>();
    homeService.getRailItems.mockReturnValueOnce(byTitle).mockReturnValueOnce(byOldest);
    const row = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;

    page.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' } });
    page.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'RELEASED_OLD' } });
    byOldest.next({ items: [buildRailItem({ id: 'o', title: 'Oldest First' })], message: null });
    byTitle.next({ items: [buildRailItem({ id: 't', title: 'Title First' })], message: null });
    fixture.detectChanges();

    const text = railSectionByTitle(fixture, 'Library Rail').textContent ?? '';
    expect(text).toContain('Oldest First');
    expect(text).not.toContain('Title First');
  });

  it('shows the row’s error, not its old order, when a new sort fails to load', async () => {
    const { fixture, homeService } = await renderPage();
    const page = fixture.componentInstance as unknown as {
      railConfigs: () => HomeRailConfig[];
      onRowChanged(row: HomeRailConfig): void;
    };
    expect(railSectionByTitle(fixture, 'Library Rail').textContent).toContain('Library Scene');
    homeService.getRailItems.mockReturnValueOnce(throwError(() => new Error('down')));
    const row = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;

    page.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' } });
    fixture.detectChanges();

    const text = railSectionByTitle(fixture, 'Library Rail').textContent ?? '';
    expect(text).not.toContain('Library Scene');
    expect(text).toContain('Unable to load library rail right now.');
  });

  it('does not bring back the old order on the next visit after a new sort fails', async () => {
    const { fixture, homeService } = await renderPage({ username: 'admin' });
    const page = fixture.componentInstance as unknown as {
      railConfigs: () => HomeRailConfig[];
      onRowChanged(row: HomeRailConfig): void;
    };
    expect(railSectionByTitle(fixture, 'Library Rail').textContent).toContain('Library Scene');
    homeService.getRailItems.mockReturnValueOnce(throwError(() => new Error('down')));
    const row = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;
    page.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' } });
    TestBed.resetTestingModule();

    // Back to Home before the rows answer: only the saved copy is on screen.
    const again = await renderPage({ username: 'admin', rails$: new Subject() });

    expect(railSectionByTitle(again.fixture, 'Library Rail').textContent).not.toContain(
      'Library Scene',
    );
  });

  it('stops waiting for a row reload when Home closes or a newer one starts', async () => {
    const { fixture, homeService } = await renderPage();
    const page = fixture.componentInstance as unknown as {
      railConfigs: () => HomeRailConfig[];
      onRowChanged(row: HomeRailConfig): void;
    };
    const first = new Subject<HomeRailContentResponse>();
    const second = new Subject<HomeRailContentResponse>();
    homeService.getRailItems.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const row = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;

    page.onRowChanged({ ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' } });
    const titled = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;
    page.onRowChanged({
      ...titled,
      display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'RELEASED_NEW' },
    });
    expect(first.observed).toBe(false);
    expect(second.observed).toBe(true);

    fixture.destroy();
    expect(second.observed).toBe(false);
  });

  it('does not let a row list asked for before a save put the old sort back', async () => {
    await renderPage({ username: 'admin' });
    TestBed.resetTestingModule();

    // Back to Home: the last visit shows while the row list is on its way.
    const pending = new Subject<HomeRailConfig[]>();
    const { fixture, homeService } = await renderPage({ username: 'admin', rails$: pending });
    const page = fixture.componentInstance as unknown as {
      railConfigs: () => HomeRailConfig[];
      onRowChanged(row: HomeRailConfig): void;
    };
    const row = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;
    const oldList = page.railConfigs();
    const saved = { ...row, display: { ...DEFAULT_HOME_ROW_DISPLAY, sort: 'TITLE' as const } };
    page.onRowChanged(saved);
    homeService.getRails.mockReturnValue(
      of(oldList.map((rail) => (rail.id === saved.id ? saved : rail))),
    );

    pending.next(oldList);
    // The old list must not be applied, even before the fresh one comes in.
    expect(page.railConfigs().find((rail) => rail.id === 'rail-stash')!.display?.sort).toBe(
      'TITLE',
    );
    await Promise.resolve();

    const shown = page.railConfigs().find((rail) => rail.id === 'rail-stash')!;
    expect(shown.display?.sort).toBe('TITLE');
    expect(homeService.getRails).toHaveBeenCalledTimes(2);
  });

  it('renders Home rails through the shared scene card and preserves request routing', async () => {
    const { fixture } = await renderPage();
    const component = fixture.componentInstance as any;
    const cards = fixture.nativeElement.querySelectorAll('app-scene-card');
    const discoverySection = railSectionByTitle(fixture, 'Discovery Rail');
    const librarySection = railSectionByTitle(fixture, 'Library Rail');
    const requestButton = discoverySection.querySelector(
      '.request-cta',
    ) as HTMLButtonElement | null;
    const libraryLink = librarySection.querySelector(
      '.media-link-stretch',
    ) as HTMLAnchorElement | null;

    expect(cards).toHaveLength(2);
    // Library scenes open their own scene page (info + Play), not Stash.
    expect(libraryLink?.getAttribute('href')).toContain('/library/scene/local-scene-1');
    expect(component.requestModalOpen()).toBe(false);

    requestButton?.click();

    expect(component.requestModalOpen()).toBe(true);
    expect(component.requestContext()).toEqual({
      id: 'stashdb-scene-1',
      title: 'Discovery Scene',
      imageUrl: 'http://cdn.local/discovery.jpg',
    });
  });

  it('limits custom rail creation to Catalog and Stash and removes hybrid-only controls', async () => {
    const { fixture } = await renderPage();
    const component = fixture.componentInstance as any;

    component.openEditor();
    component.openCreateRailForm();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.sourceOptions.map((option: { value: string }) => option.value)).toEqual([
      'STASHDB',
      'STASH',
    ]);
    expect(fixture.nativeElement.textContent).not.toContain('Hybrid');
    expect(fixture.nativeElement.querySelector('#home-rail-hybrid-favorites')).toBeNull();
    expect(fixture.nativeElement.querySelector('#home-rail-library-availability')).toBeNull();

    component.updateRailSource('STASH');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#home-rail-hybrid-favorites')).toBeNull();
    expect(fixture.nativeElement.querySelector('#home-rail-library-availability')).toBeNull();
  });

  it('guides first-run users when Home rails have no data yet', async () => {
    const { fixture } = await renderPage({
      discoverFeed: buildDiscoverFeed([]),
      homeRailItemsById: {
        'rail-stash': {
          items: [],
          message: null,
        },
      },
    });

    const text = fixture.nativeElement.textContent ?? '';

    expect(text).toContain('Home is still filling in');
    expect(text).toContain('run Sync now in Settings → Indexing');
    expect(text).toContain('Open Indexing');
    expect(text).toContain('Browse Scenes');
  });

  it('puts back only the Continue Watching scene that failed to save', async () => {
    const firstRemoval = new Subject<unknown>();
    TestBed.overrideProvider(LocalLibraryService, {
      useValue: {
        clearResume: vi.fn().mockReturnValueOnce(firstRemoval).mockReturnValue(of(undefined)),
        setWatched: vi.fn(),
      },
    });
    const { fixture } = await renderPage({
      homeRailItemsById: {
        'rail-stash': {
          items: ['a', 'b', 'c'].map((id) => buildRailItem({ id, title: `Scene ${id}` })),
          message: null,
        },
      },
    });
    const component = fixture.componentInstance as any;

    component.onContinueWatchingAction('rail-stash', 'a', 'remove');
    component.onContinueWatchingAction('rail-stash', 'b', 'remove');
    firstRemoval.error(new Error('Stash is down'));

    expect(component.railItemsById()['rail-stash'].map((item: HomeRailItem) => item.id)).toEqual([
      'a',
      'c',
    ]);
  });

  it('doesn’t put a scene back twice when a refresh already brought it back', async () => {
    const removal = new Subject<unknown>();
    TestBed.overrideProvider(LocalLibraryService, {
      useValue: { clearResume: vi.fn().mockReturnValue(removal), setWatched: vi.fn() },
    });
    const { fixture } = await renderPage({
      homeRailItemsById: {
        'rail-stash': {
          items: ['a', 'b'].map((id) => buildRailItem({ id, title: `Scene ${id}` })),
          message: null,
        },
      },
    });
    const component = fixture.componentInstance as any;

    component.onContinueWatchingAction('rail-stash', 'a', 'remove');
    // Home refreshed while Stash was still saving: the scene is back.
    component.railItemsById.update((items: Record<string, HomeRailItem[]>) => ({
      ...items,
      'rail-stash': ['a', 'b'].map((id) => buildRailItem({ id, title: `Scene ${id}` })),
    }));
    removal.error(new Error('Stash is down'));

    expect(component.railItemsById()['rail-stash'].map((item: HomeRailItem) => item.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('shows a library preview on catalog cards for scenes you already have', async () => {
    const { fixture } = await renderPage({
      discoverFeed: buildDiscoverFeed([
        buildDiscoveryItem({
          status: { state: 'AVAILABLE' },
          requestable: false,
          localSceneId: '42',
        }),
      ]),
    });
    const discoverySection = railSectionByTitle(fixture, 'Discovery Rail');
    const hrefs = Array.from(discoverySection.querySelectorAll('a')).map((link) =>
      link.getAttribute('href'),
    );

    // Still opens the catalog scene, and can play the library copy.
    expect(hrefs.some((href) => href?.includes('/scene/stashdb-scene-1'))).toBe(true);
    expect(hrefs.some((href) => href?.includes('/watch/42'))).toBe(true);
  });

  it('leaves scenes you have out of catalog rows when you hide them, never out of library rows', async () => {
    const { fixture } = await renderPage({
      hideOwned: true,
      discoverFeed: buildDiscoverFeed([
        buildDiscoveryItem({
          id: 'owned-scene',
          title: 'Owned Scene',
          status: { state: 'AVAILABLE' },
          requestable: false,
        }),
        buildDiscoveryItem({ id: 'new-scene', title: 'New Scene' }),
      ]),
    });
    const catalog = railSectionByTitle(fixture, 'Discovery Rail');
    expect(catalog.textContent).toContain('New Scene');
    expect(catalog.textContent).not.toContain('Owned Scene');
    // Library rows are your scenes: all of them stay.
    expect(railSectionByTitle(fixture, 'Library Rail').textContent).toContain('Library Scene');
  });

  it('says every scene is one you have, not that Home is empty, when hiding leaves nothing', async () => {
    const { fixture } = await renderPage({
      hideOwned: true,
      discoverFeed: buildDiscoverFeed([
        buildDiscoveryItem({ status: { state: 'AVAILABLE' }, requestable: false }),
      ]),
      homeRailItemsById: { 'rail-stash': { items: [], message: null } as never },
    });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="home-all-owned"]')?.textContent).toContain(
      'You already have every scene here',
    );
  });

  it('shows Home from the last visit at once, then refreshes it', async () => {
    // First visit saves what it showed.
    await renderPage({ username: 'admin' });
    TestBed.resetTestingModule();

    // Next visit: the server is slow, so the saved Home is shown meanwhile.
    const slowRails = new Subject<HomeRailConfig[]>();
    const { fixture } = await renderPage({ username: 'admin', rails$: slowRails });

    expect(fixture.nativeElement.textContent).toContain('Library Scene');
    expect(fixture.nativeElement.textContent).toContain('Discovery Scene');
  });

  it('drops last visit’s scenes when a row now loads empty with a note', async () => {
    // First visit: the row had a scene, and it was saved.
    await renderPage({ username: 'admin' });
    TestBed.resetTestingModule();

    // Next visit: that scene has come in, so the row is empty with a note.
    const { fixture } = await renderPage({
      username: 'admin',
      homeRailItemsById: {
        'rail-stash': { items: [], message: 'Nothing Whisparr is waiting for comes out soon.' },
      },
    });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Library Scene');
    TestBed.resetTestingModule();

    // And it isn't brought back from the old copy on the visit after.
    const later = await renderPage({ username: 'admin', rails$: new Subject() });
    expect(later.fixture.nativeElement.textContent).not.toContain('Library Scene');
  });

  it('checks for news when you come back to it after a while, not straight away', async () => {
    const { homeService } = await renderPage();
    expect(homeService.getRails).toHaveBeenCalledTimes(1);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');

    // Back after a minute: what's shown is still current.
    clock.mockReturnValue(now + 60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(homeService.getRails).toHaveBeenCalledTimes(1);

    // Back after ten minutes: a scene downloading then may be in the library now.
    clock.mockReturnValue(now + 10 * 60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(homeService.getRails).toHaveBeenCalledTimes(2);
    clock.mockRestore();
  });

  it('checks again five minutes after the last refresh, not on a fixed beat', async () => {
    const { homeService } = await renderPage();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      // Back after six minutes: refreshed then.
      vi.setSystemTime(start + 6 * 60_000);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(homeService.getRails).toHaveBeenCalledTimes(2);

      // Five minutes on from that, it checks again by itself.
      vi.advanceTimersByTime(5 * 60_000);
      expect(homeService.getRails).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps cached Home per user and forgets it on sign-out', async () => {
    await renderPage({ username: 'admin' });
    TestBed.resetTestingModule();

    const otherUser = await renderPage({ username: 'someone-else', rails$: new Subject() });
    expect(otherUser.fixture.nativeElement.textContent).not.toContain('Library Scene');
    TestBed.resetTestingModule();

    await renderPage({ username: 'admin' });
    TestBed.inject(AuthStateStore).sync({
      bootstrapRequired: false,
      authenticated: false,
      username: null,
    });
    TestBed.resetTestingModule();

    const afterSignOut = await renderPage({ username: 'admin', rails$: new Subject() });
    expect(afterSignOut.fixture.nativeElement.textContent).not.toContain('Library Scene');
  });
});
