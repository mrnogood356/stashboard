import { FindMissingApiService, type FindMissing } from '../../core/api/find-missing.service';
import { SuggestionsApiService } from '../../core/api/suggestions.service';
import { CatalogWantsComponent } from './catalog-wants/catalog-wants.component';
import { CatalogWantsApiService, type CatalogWant } from '../../core/api/catalog-wants.service';
import {
  DownloadHandoffApiService,
  Processing,
  ProcessingHandoff,
} from '../../core/api/download-handoff.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { SceneTimeline, TimelineApiService } from '../../core/api/timeline.service';
import { AcquisitionService } from '../../core/api/acquisition.service';
import { OrganizerApiService } from '../../core/api/organizer.service';
import {
  AcquisitionLifecycleFilter,
  AcquisitionSceneItem,
  AcquisitionScenesResponse,
} from '../../core/api/acquisition.types';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { RuntimeHealthResponse } from '../../core/api/runtime-health.types';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { SetupStatusResponse } from '../../core/api/setup.types';
import { AcquisitionPageComponent } from './acquisition-page.component';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';

function buildItem(overrides: Partial<AcquisitionSceneItem> = {}): AcquisitionSceneItem {
  return {
    id: 'scene-1',
    title: 'Scene Title',
    description: 'Scene description',
    imageUrl: 'http://cdn.local/image.jpg',
    cardImageUrl: 'http://cdn.local/card.jpg',
    studioId: 'studio-1',
    studio: 'Studio',
    studioImageUrl: 'http://cdn.local/studio.jpg',
    releaseDate: '2026-03-01',
    duration: 720,
    type: 'SCENE',
    source: 'STASHDB',
    status: { state: 'FAILED' },
    queueStatus: 'failed',
    queueState: 'warning',
    errorMessage: null,
    whisparrViewUrl: 'http://whisparr.local/movie/scene-1',
    ...overrides,
  };
}

function buildResponse(
  items: AcquisitionSceneItem[],
  overrides: Partial<AcquisitionScenesResponse> = {},
): AcquisitionScenesResponse {
  return {
    total: items.length,
    page: 1,
    perPage: 24,
    hasMore: false,
    countsByLifecycle: {
      REQUESTED: items.filter((item) => item.status.state === 'REQUESTED').length,
      DOWNLOADING: items.filter((item) => item.status.state === 'DOWNLOADING').length,
      IMPORT_PENDING: items.filter((item) => item.status.state === 'IMPORT_PENDING').length,
      FAILED: items.filter((item) => item.status.state === 'FAILED').length,
    },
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

function buildWhisparrDegradedRuntimeHealth(): RuntimeHealthResponse {
  return buildRuntimeHealth({
    degraded: true,
    services: {
      whisparr: {
        service: 'WHISPARR',
        status: 'DEGRADED',
        degraded: true,
        consecutiveFailures: 4,
        lastHealthyAt: '2026-04-01T23:50:00.000Z',
        lastFailureAt: '2026-04-02T00:01:00.000Z',
        lastErrorMessage: 'Failed to reach Whisparr provider endpoint.',
        degradedAt: '2026-04-02T00:01:00.000Z',
      },
    },
  });
}

/** Which catalog this is; these tests have no server to ask. */
const catalogBrowseStub = {
  ensureLoaded: () => undefined,
  currentCatalog: signal<'STASHDB' | null>('STASHDB'),
};

describe('AcquisitionPageComponent', () => {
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
    responses?: Partial<Record<AcquisitionLifecycleFilter, AcquisitionScenesResponse>>;
    runtimeHealth?: RuntimeHealthResponse;
    setupStatus?: SetupStatusResponse;
    queryParams?: Record<string, string>;
    handoffs?: ProcessingHandoff[];
    recentHandoffs?: ProcessingHandoff[];
    catalogWants?: CatalogWant[];
    catalogWantsError?: boolean;
  }) {
    const catalogWantsApi = {
      list: vi.fn(() =>
        options?.catalogWantsError
          ? throwError(() => ({ error: { message: 'Database busy' } }))
          : of(options?.catalogWants ?? []),
      ),
      remove: vi.fn(() => of(undefined)),
    };
    const findMissingApi = {
      searchScene: vi.fn(() => of({ notice: null } as unknown as FindMissing)),
      searchCatalog: vi.fn(() =>
        of({ notice: 'Searching 2 scenes, one after another.' } as unknown as FindMissing),
      ),
    };
    const downloadsApi = {
      processing: vi.fn(() =>
        of({
          handoff: {
            enabled: true,
            sabnzbdReady: true,
            category: 'stashboard',
            sabnzbdUnreachable: false,
          },
          handoffs: options?.handoffs ?? [],
          recentHandoffs: options?.recentHandoffs ?? [],
          dropIns: { watch: {}, active: [], recent: [] },
          activeCount: 0,
          problemCount: 0,
        } as unknown as Processing),
      ),
    };
    const allResponse =
      options?.responses?.ANY ??
      buildResponse([
        buildItem({
          id: 'scene-failed',
          title: 'Failed Scene',
          status: { state: 'FAILED' },
          errorMessage: 'The download is stalled with no connections',
          whisparrViewUrl: 'http://whisparr.local/movie/failed',
        }),
        buildItem({
          id: 'scene-downloading',
          title: 'Downloading Scene',
          status: { state: 'DOWNLOADING' },
          queueStatus: 'downloading',
          queueState: null,
          errorMessage: null,
          whisparrViewUrl: 'http://whisparr.local/movie/downloading',
        }),
        buildItem({
          id: 'scene-requested',
          title: 'Requested Scene',
          status: { state: 'REQUESTED' },
          queueStatus: 'queued',
          queueState: null,
          errorMessage: null,
          whisparrViewUrl: 'http://whisparr.local/movie/requested',
        }),
      ]);
    const responses: Record<AcquisitionLifecycleFilter, AcquisitionScenesResponse> = {
      ANY: allResponse,
      FAILED:
        options?.responses?.FAILED ??
        buildResponse(allResponse.items.filter((item) => item.status.state === 'FAILED')),
      DOWNLOADING:
        options?.responses?.DOWNLOADING ??
        buildResponse(allResponse.items.filter((item) => item.status.state === 'DOWNLOADING')),
      IMPORT_PENDING:
        options?.responses?.IMPORT_PENDING ??
        buildResponse(allResponse.items.filter((item) => item.status.state === 'IMPORT_PENDING')),
      REQUESTED:
        options?.responses?.REQUESTED ??
        buildResponse(allResponse.items.filter((item) => item.status.state === 'REQUESTED')),
      UNMONITORED: options?.responses?.UNMONITORED ?? buildResponse([]),
      AVAILABLE: options?.responses?.AVAILABLE ?? buildResponse([]),
    };

    const acquisitionService = {
      getScenesFeed: vi.fn((page: number, perPage: number, lifecycle = 'ANY') =>
        of(responses[lifecycle as AcquisitionLifecycleFilter] ?? responses.ANY),
      ),
      bulk: vi.fn(() => of({ action: 'search', done: 2, failed: [] })),
    };
    const organizerService = {
      checkWaiting: vi.fn(() =>
        of({
          checked: 2,
          fixed: 1,
          left: [
            {
              stashId: 'scene-waiting',
              title: 'Waiting Scene',
              path: '/data/a/a.mp4',
              linkedTo: 'other-scene',
              reason: 'Stash links this file to a different StashDB scene.',
            },
          ],
        }),
      ),
      markSameScene: vi.fn(() => of({ checked: 1, fixed: 1, left: [] })),
      linkToWaitingScene: vi.fn(() => of({ checked: 1, fixed: 1, left: [] })),
    };
    const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const timelineApi = {
      scenes: vi.fn((ids: string[]) =>
        of(
          ids.map((id): SceneTimeline => ({
            stashId: id,
            route: 'whisparr',
            now: id === 'scene-failed' ? 'Download failed' : 'Searching for a release',
            unknown: [],
            checkedAt: '2026-10-21T12:00:00.000Z',
            steps: [
              {
                step: 'downloading',
                label: 'Downloading',
                at: null,
                status: id === 'scene-failed' ? 'failed' : 'current',
                detail: null,
                progress: null,
                action: null,
              },
            ],
          })),
        ),
      ),
      scene: vi.fn((id: string) =>
        of({
          stashId: id,
          route: 'whisparr',
          now: 'Download failed',
          unknown: [],
          checkedAt: '2026-10-21T12:00:00.000Z',
          steps: [
            {
              step: 'downloading',
              label: 'Downloading',
              at: null,
              status: 'failed',
              detail: 'Whisparr says: Unpacking failed',
              progress: null,
              action: { kind: 'pick-release', label: 'Pick another release' },
            },
          ],
        } satisfies SceneTimeline),
      ),
    };
    const runtimeHealthState = signal(options?.runtimeHealth ?? HEALTHY_RUNTIME_HEALTH);
    const runtimeHealthService = {
      ensureStarted: vi.fn(),
      requestRefresh: vi.fn(),
      status: runtimeHealthState.asReadonly(),
    };
    const setupStatusStore = {
      status: signal(options?.setupStatus ?? buildSetupStatus()),
      sync: vi.fn(),
    };
    const activatedRoute = {
      queryParamMap: of(convertToParamMap(options?.queryParams ?? {})),
      snapshot: {
        queryParamMap: convertToParamMap(options?.queryParams ?? {}),
      },
    };

    await TestBed.configureTestingModule({
      imports: [AcquisitionPageComponent],
      providers: [
        provideRouter([]),
        { provide: AppNotificationsService, useValue: notifications },
        {
          provide: SuggestionsApiService,
          useValue: { list: () => of({ items: [], message: null }), dismiss: () => of(undefined) },
        },
        { provide: TimelineApiService, useValue: timelineApi },
        { provide: DownloadHandoffApiService, useValue: downloadsApi },
        { provide: CatalogWantsApiService, useValue: catalogWantsApi },
        { provide: FindMissingApiService, useValue: findMissingApi },
        { provide: CatalogBrowseService, useValue: catalogBrowseStub },
        {
          provide: AcquisitionService,
          useValue: acquisitionService,
        },
        {
          provide: OrganizerApiService,
          useValue: organizerService,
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
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(AcquisitionPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      downloadsApi,
      router,
      acquisitionService,
      organizerService,
      runtimeHealthService,
      setRuntimeHealth: (next: RuntimeHealthResponse) => runtimeHealthState.set(next),
      notifications,
      timelineApi,
      catalogWantsApi,
      findMissingApi,
    };
  }

  /** The side panel moves itself to the end of the page while it's open. */
  function panel(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid="wanted-panel"]');
  }

  /** Taps a card's Details, which opens its side panel. */
  async function openPanel(
    fixture: { detectChanges(): void; whenStable(): Promise<unknown> },
    id: string,
  ): Promise<HTMLElement> {
    (document.querySelector(`[data-testid="details-${id}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return panel() as HTMLElement;
  }

  function stageStates(root: HTMLElement, id: string): string[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>(`[data-testid="stage-track-${id}"] .stage`),
    ).map((stage) => `${stage.textContent?.trim()}:${stage.dataset['state']}`);
  }

  it('is its own page, titled Wanted, with buttons to Downloads and Find missing', async () => {
    const { fixture } = await renderPage({ responses: { ANY: buildResponse([]) } });
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Wanted');
    expect(root.querySelector('.page-tab')).toBeNull();
    expect(root.querySelector('[data-testid="wanted-downloads-link"]')?.getAttribute('href')).toBe(
      '/processing',
    );
    // Find missing, which fills in what Whisparr can't find, is part of Wanted.
    expect(
      root.querySelector('[data-testid="wanted-find-missing-link"]')?.getAttribute('href'),
    ).toBe('/wanted/find-missing');
  });

  it('shows where each request is, with the download’s progress', async () => {
    const items = [
      buildItem({ id: 'scene-failed', status: { state: 'FAILED' }, queueState: 'warning' }),
      buildItem({
        id: 'scene-downloading',
        status: { state: 'DOWNLOADING' },
        queueState: null,
        download: { progress: 45, timeLeft: '00:06:10' },
      }),
      buildItem({ id: 'scene-blocked', status: { state: 'FAILED' }, queueState: 'importBlocked' }),
    ];
    const { fixture } = await renderPage({ responses: { ANY: buildResponse(items) } });
    const root = fixture.nativeElement as HTMLElement;

    expect(stageStates(root, 'scene-downloading')).toEqual([
      'Wanted:done',
      'Downloading:current',
      'Waiting for Stash:todo',
      'In library:todo',
    ]);
    // A failed download stops at Downloading; a blocked import at Waiting for Stash.
    expect(stageStates(root, 'scene-failed')[1]).toBe('Downloading:failed');
    expect(stageStates(root, 'scene-blocked')[2]).toBe('Waiting for Stash:failed');

    const download = root.querySelector('[data-testid="download-scene-downloading"]');
    expect(download?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
      '45',
    );
    expect(download?.textContent).toContain('45% · 6 min left');
    expect(root.querySelector('[data-testid="download-scene-failed"]')).toBeNull();
  });

  it('says a download is done once SABnzbd has it, before Whisparr catches up', async () => {
    const items = [
      buildItem({
        id: 'scene-done',
        status: { state: 'DOWNLOADING' },
        queueState: null,
        download: { progress: 100, timeLeft: null, after: 'downloaded' },
      }),
      buildItem({
        id: 'scene-unpacking',
        status: { state: 'DOWNLOADING' },
        queueState: null,
        download: { progress: 100, timeLeft: null, after: 'unpacking' },
      }),
    ];
    const { fixture } = await renderPage({ responses: { ANY: buildResponse(items) } });
    const root = fixture.nativeElement as HTMLElement;

    const done = root.querySelector('[data-testid="download-scene-done"]');
    expect(done?.textContent).toContain('Downloaded · Whisparr brings it in next');
    expect(done?.textContent).not.toContain('100%');
    expect(root.querySelector('[data-testid="download-scene-unpacking"]')?.textContent).toContain(
      'Downloaded · unpacking',
    );
  });

  it('lists requests that reached the library under Added, with a link to Stash', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const added = buildItem({
      id: 'scene-added',
      status: { state: 'AVAILABLE' },
      queueState: null,
      addedAt: yesterday.toISOString(),
      stashViewUrl: 'http://stash.local/scenes/9',
    });
    const { fixture, acquisitionService } = await renderPage({
      responses: { AVAILABLE: buildResponse([added]) },
    });
    const root = fixture.nativeElement as HTMLElement;

    (root.querySelector('[data-testid="lifecycle-tab-AVAILABLE"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'AVAILABLE', {
      q: '',
      sort: 'status',
    });
    expect(stageStates(root, 'scene-added').every((stage) => stage.endsWith(':done'))).toBe(true);
    expect(root.textContent).toContain('Added yesterday');
    expect(
      root.querySelector('[data-testid="open-in-stash-scene-added"]')?.getAttribute('href'),
    ).toBe('http://stash.local/scenes/9');
    expect(root.querySelector('[data-testid="pick-release-scene-added"]')).toBeNull();
  });

  it('refreshes by itself while something is downloading, and not otherwise', async () => {
    const downloading = buildItem({
      id: 'scene-downloading',
      status: { state: 'DOWNLOADING' },
      queueState: null,
      download: { progress: 10, timeLeft: null },
    });
    const { fixture, component, acquisitionService } = await renderPage({
      responses: { ANY: buildResponse([downloading]) },
    });
    const live = component as unknown as { liveRefresh(): void };
    acquisitionService.getScenesFeed.mockImplementation(() =>
      of(buildResponse([{ ...downloading, download: { progress: 80, timeLeft: null } }])),
    );

    live.liveRefresh();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'ANY', {
      q: '',
      sort: 'status',
    });
    expect(
      fixture.nativeElement
        .querySelector('[data-testid="download-scene-downloading"] [role="progressbar"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe('80');

    // Once nothing is downloading, it stops asking.
    acquisitionService.getScenesFeed.mockClear();
    acquisitionService.getScenesFeed.mockImplementation(() =>
      of(buildResponse([{ ...downloading, status: { state: 'IMPORT_PENDING' } }])),
    );
    live.liveRefresh();
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);
  });

  it('drops a refresh that answers after more cards loaded, and never runs two at once', async () => {
    const downloading = (id: string) =>
      buildItem({ id, status: { state: 'DOWNLOADING' }, queueState: null });
    const pageOne = Array.from({ length: 24 }, (_, i) => downloading(`p1-${i}`));
    const { fixture, component, acquisitionService } = await renderPage({
      responses: { ANY: buildResponse(pageOne, { total: 30, hasMore: true }) },
    });
    const page = component as unknown as {
      liveRefresh(): void;
      retryLoadMore(): void;
      items(): unknown[];
    };

    const slowRefresh = new Subject<ReturnType<typeof buildResponse>>();
    acquisitionService.getScenesFeed.mockImplementationOnce(() => slowRefresh);
    page.liveRefresh();
    page.liveRefresh(); // still waiting: no second request
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);

    // Page 2 loads while the refresh is still out.
    acquisitionService.getScenesFeed.mockImplementationOnce(() =>
      of(
        buildResponse(
          Array.from({ length: 6 }, (_, i) => downloading(`p2-${i}`)),
          { page: 2, total: 30 },
        ),
      ),
    );
    page.retryLoadMore();
    expect(page.items()).toHaveLength(30);

    slowRefresh.next(buildResponse(pageOne, { total: 30, hasMore: true }));
    slowRefresh.complete();
    fixture.detectChanges();
    expect(page.items()).toHaveLength(30);
  });

  function handoff(overrides: Partial<ProcessingHandoff> = {}): ProcessingHandoff {
    return {
      id: 'h1',
      source: 'stashboard',
      sceneId: 'scene-h1',
      provider: 'STASHDB',
      releaseTitle: 'Golden.Hour.1080p',
      status: 'downloading',
      error: null,
      finalPath: null,
      stashSceneId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stage: 'downloading',
      scene: { title: 'Golden Hour', imageUrl: null, studio: 'Northside' },
      progress: 40,
      timeLeft: '0:12:30',
      detail: null,
      canRetry: false,
      canIgnore: true,
      ...overrides,
    } as ProcessingHandoff;
  }

  it('shows downloads you started, with where they are and SABnzbd’s progress', async () => {
    const { fixture } = await renderPage({
      handoffs: [handoff()],
      recentHandoffs: [
        handoff({
          id: 'h2',
          stage: 'failed',
          status: 'failed',
          detail: 'Unpacking failed',
          progress: null,
        }),
        // Failed long ago: no longer shown.
        handoff({ id: 'h3', stage: 'failed', status: 'failed', updatedAt: '2020-01-01T00:00:00Z' }),
      ],
    });
    const root = fixture.nativeElement as HTMLElement;

    const section = root.querySelector('[data-testid="handoff-section"]');
    expect(section?.textContent).toContain('Downloading now');
    const card = root.querySelector('[data-testid="handoff-h1"]');
    expect(card?.textContent).toContain('Golden Hour');
    // The scene's title, not the download's name (that's on Downloads).
    expect(card?.textContent).not.toContain('Golden.Hour.1080p');
    expect(stageStates(root, 'h1')[1]).toBe('Downloading:current');
    expect(card?.textContent).toContain('40% · 12 min left');
    expect(stageStates(root, 'h2')[1]).toBe('Downloading:failed');
    expect(root.querySelector('[data-testid="handoff-h2"]')?.textContent).toContain(
      'Retry in Downloads',
    );
    expect(root.querySelector('[data-testid="handoff-h3"]')).toBeNull();
  });

  it('keeps a queued card current while its hidden download moves on', async () => {
    const queued = buildItem({
      id: 'scene-queued',
      status: { state: 'REQUESTED' },
      queueState: null,
    });
    const { fixture, component, acquisitionService } = await renderPage({
      responses: { ANY: buildResponse([queued]) },
      handoffs: [handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'downloading' })],
    });
    const root = fixture.nativeElement as HTMLElement;

    // Whisparr doesn't know yet; the card shows where the download is.
    expect(stageStates(root, 'scene-queued')[1]).toBe('Downloading:current');
    expect(
      root
        .querySelector('[data-testid="download-scene-queued"] [role="progressbar"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe('40');
    expect(root.querySelector('[data-testid="handoff-h-q"]')).toBeNull();

    acquisitionService.getScenesFeed.mockClear();
    (component as unknown as { liveRefresh(): void }).liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);
  });

  it('fetches the cards once more after a card’s hidden download finishes', async () => {
    const queued = buildItem({
      id: 'scene-queued',
      status: { state: 'REQUESTED' },
      queueState: null,
    });
    const { component, acquisitionService, downloadsApi } = await renderPage({
      responses: { ANY: buildResponse([queued]) },
      handoffs: [handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'linking' })],
    });
    const live = component as unknown as { liveRefresh(): void };

    // The download finishes: the handoff leaves the active list.
    downloadsApi.processing.mockReturnValue(
      of({
        handoff: {
          enabled: true,
          sabnzbdReady: true,
          category: 'stashboard',
          sabnzbdUnreachable: false,
        },
        handoffs: [],
        recentHandoffs: [],
        dropIns: { watch: {}, active: [], recent: [] },
        activeCount: 0,
        problemCount: 0,
      } as unknown as Processing),
    );
    acquisitionService.getScenesFeed.mockClear();
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);

    // Once only: nothing is moving any more.
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);
  });

  it('fetches the cards again when a download finishes while a fetch is on its way', async () => {
    const queued = buildItem({
      id: 'scene-queued',
      status: { state: 'REQUESTED' },
      queueState: null,
    });
    const { component, acquisitionService, downloadsApi } = await renderPage({
      responses: { ANY: buildResponse([queued]) },
      handoffs: [handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'linking' })],
    });
    const live = component as unknown as { liveRefresh(): void };
    const done = {
      handoff: {
        enabled: true,
        sabnzbdReady: true,
        category: 'stashboard',
        sabnzbdUnreachable: false,
      },
      handoffs: [],
      recentHandoffs: [],
      dropIns: { watch: {}, active: [], recent: [] },
      activeCount: 0,
      problemCount: 0,
    } as unknown as Processing;
    const processing = new Subject<Processing>();
    downloadsApi.processing.mockReturnValue(processing);
    const feedReply = new Subject<AcquisitionScenesResponse>();
    acquisitionService.getScenesFeed.mockClear();
    acquisitionService.getScenesFeed.mockReturnValueOnce(feedReply);

    // The cards are fetched while the download is still moving…
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);
    // …it finishes before they arrive, and they hold the earlier step.
    processing.next(done);
    feedReply.next(buildResponse([queued]));
    feedReply.complete();

    downloadsApi.processing.mockReturnValue(of(done));
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);
  });

  it('tries the cards again when the refresh after a finished download fails', async () => {
    const queued = buildItem({
      id: 'scene-queued',
      status: { state: 'REQUESTED' },
      queueState: null,
    });
    const { component, acquisitionService, downloadsApi } = await renderPage({
      responses: { ANY: buildResponse([queued]) },
      handoffs: [handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'linking' })],
    });
    const live = component as unknown as { liveRefresh(): void };
    downloadsApi.processing.mockReturnValue(
      of({
        handoff: {
          enabled: true,
          sabnzbdReady: true,
          category: 'stashboard',
          sabnzbdUnreachable: false,
        },
        handoffs: [],
        recentHandoffs: [],
        dropIns: { watch: {}, active: [], recent: [] },
        activeCount: 0,
        problemCount: 0,
      } as unknown as Processing),
    );
    const feed = acquisitionService.getScenesFeed.getMockImplementation();
    acquisitionService.getScenesFeed.mockClear();
    acquisitionService.getScenesFeed.mockReturnValueOnce(throwError(() => new Error('offline')));
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);

    if (feed) acquisitionService.getScenesFeed.mockImplementation(feed);
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);
    live.liveRefresh();
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);
  });

  it('doesn’t list a download again when its scene already has a card below', async () => {
    const { fixture } = await renderPage({
      handoffs: [handoff(), handoff({ id: 'h-dup', sceneId: 'scene-downloading' })],
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="handoff-h1"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="handoff-h-dup"]')).toBeNull();
    expect(root.querySelector('[data-testid="handoff-section"]')?.textContent).toContain(
      '1 download',
    );
  });

  it('leaves downloads you started off the other tabs and searches, but their cards still show them', async () => {
    const queued = buildItem({
      id: 'scene-queued',
      status: { state: 'REQUESTED' },
      queueState: null,
    });
    const { fixture } = await renderPage({
      responses: { REQUESTED: buildResponse([queued]) },
      handoffs: [handoff(), handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'downloading' })],
      queryParams: { lifecycle: 'REQUESTED' },
    });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="handoff-section"]')).toBeNull();
    expect(stageStates(root, 'scene-queued')[1]).toBe('Downloading:current');
  });

  it('says where each card is now from one batched request, and opens the whole story on tap', async () => {
    const { fixture, timelineApi } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;

    expect(timelineApi.scenes).toHaveBeenCalledTimes(1);
    expect(timelineApi.scenes).toHaveBeenCalledWith([
      'scene-failed',
      'scene-downloading',
      'scene-requested',
    ]);
    const line = root.querySelector<HTMLElement>('[data-testid="where-now-scene-failed"]')!;
    expect(line.textContent).toContain('Where it is now');
    expect(line.textContent).toContain('Download failed');
    expect(line.getAttribute('data-tone')).toBe('failed');
    expect(document.querySelector('app-scene-timeline')).toBeNull();

    // The whole story is in the scene's panel.
    const sheet = await openPanel(fixture, 'scene-failed');

    expect(timelineApi.scene).toHaveBeenCalledWith('scene-failed');
    expect(sheet.querySelector('app-scene-timeline')?.textContent).toContain(
      'Whisparr says: Unpacking failed',
    );
  });

  it('still shows the cards when the timelines can’t be had', async () => {
    TestBed.overrideProvider(TimelineApiService, {
      useValue: { scenes: () => throwError(() => new Error('offline')), scene: vi.fn() },
    });
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelectorAll('.acquisition-card').length).toBe(3);
    expect(root.querySelector('.where-now')).toBeNull();
  });

  it('picks waiting scenes and searches again for all of them', async () => {
    const { fixture, acquisitionService, notifications } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const click = (label: string) => {
      Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.trim().startsWith(label))!
        .click();
      fixture.detectChanges();
    };

    click('Select');
    click('Select all');
    click('Search again');

    expect(acquisitionService.bulk).toHaveBeenCalledWith(
      'search',
      expect.arrayContaining([expect.any(String)]),
    );
    expect(notifications.success).toHaveBeenCalled();
    expect(root.querySelector('app-selection-bar')).toBeNull();
  });

  it('renders lifecycle tabs, prioritizes failed sections, and exposes scene plus Whisparr actions', async () => {
    const { fixture, acquisitionService, runtimeHealthService } = await renderPage();
    const text = fixture.nativeElement.textContent;
    const failedTab = fixture.nativeElement.querySelector(
      '[data-testid="lifecycle-tab-FAILED"]',
    ) as HTMLElement | null;
    const lifecycleHeadings = Array.from(
      fixture.nativeElement.querySelectorAll('.lifecycle-section h3') as NodeListOf<HTMLElement>,
    ).map((element) => element.textContent?.trim());

    expect(runtimeHealthService.ensureStarted).toHaveBeenCalledTimes(1);
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledWith(1, 24, 'ANY', {
      q: '',
      sort: 'status',
    });
    expect(failedTab?.textContent).toContain('1');
    expect(lifecycleHeadings).toEqual(['Failed', 'Downloading', 'Wanted']);
    // In plain words, with Whisparr's own words beneath.
    // In plain words on the card; Whisparr's own words and the links in its panel.
    expect(text).toContain(
      'The download stalled: nobody was sending the file. Pick another release.',
    );
    expect(text).not.toContain('Whisparr said:');
    const sheet = await openPanel(fixture, 'scene-failed');
    expect(sheet.textContent).toContain(
      'Whisparr said: The download is stalled with no connections',
    );
    expect(sheet.querySelector('[data-testid="panel-whisparr-link"]')?.getAttribute('href')).toBe(
      'http://whisparr.local/movie/failed',
    );
    expect(sheet.querySelector('[data-testid="panel-scene-link"]')?.getAttribute('href')).toContain(
      '/scene/scene-failed',
    );
  });

  it('says a download Whisparr can’t import has failed, not that the file is coming', async () => {
    const { fixture } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({
            id: 'scene-blocked',
            title: 'Blocked Scene',
            status: { state: 'FAILED' },
            queueStatus: 'completed',
            queueState: 'importBlocked',
            errorMessage: null,
          }),
        ]),
      },
    });
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Whisparr downloaded it but couldn’t import it.');
    expect(text).not.toContain('Whisparr marked this item as completed');
  });

  it('checks waiting scenes by itself and says on each card why it waits', async () => {
    const waiting = buildItem({
      id: 'scene-waiting',
      title: 'Waiting Scene',
      status: { state: 'IMPORT_PENDING' },
      queueStatus: null,
      queueState: null,
    });
    const { fixture, organizerService } = await renderPage({
      responses: { ANY: buildResponse([waiting]) },
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // Once, on its own: no button press, and no loop after the reload.
    expect(organizerService.checkWaiting).toHaveBeenCalledTimes(1);
    const panel = fixture.nativeElement.querySelector('[data-testid="waiting-check"]');
    expect(panel?.textContent).toContain('1 is no longer waiting');
    const card = fixture.nativeElement.querySelector('[data-state="IMPORT_PENDING"]');
    expect(card?.textContent).toContain('different StashDB scene');
    // The fixes are in its panel.
    const sheet = await openPanel(fixture, 'scene-waiting');
    expect(sheet.textContent).toContain('/data/a/a.mp4');
    // Or it's another scene: match it to this one, or pick another match.
    expect(sheet.querySelector('[data-testid="card-link-here-scene-waiting"]')).not.toBeNull();
    const pick = Array.from<HTMLAnchorElement>(sheet.querySelectorAll('a')).find((link) =>
      link.textContent?.includes('Pick a different match'),
    );
    expect(pick?.getAttribute('href')).toBe('/tools/match?q=a&scope=all');

    (
      sheet.querySelector('[data-testid="card-same-scene-scene-waiting"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(organizerService.markSameScene).toHaveBeenCalledWith('scene-waiting');
    expect(fixture.nativeElement.textContent).toContain('Nothing is left waiting.');
  });

  it('shows in the panel why a waiting scene’s fix didn’t work, and only for that scene', async () => {
    const waiting = (id: string) =>
      buildItem({
        id,
        title: `Scene ${id}`,
        status: { state: 'IMPORT_PENDING' },
        queueStatus: null,
        queueState: null,
      });
    const { fixture, component, organizerService } = await renderPage({
      responses: { ANY: buildResponse([waiting('scene-waiting'), waiting('scene-other')]) },
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    organizerService.markSameScene.mockReturnValue(
      throwError(() => ({ error: { message: 'Stash didn’t answer.' } })),
    );
    const error = () => panel()?.querySelector('[data-testid="panel-waiting-error"]');

    const sheet = await openPanel(fixture, 'scene-waiting');
    (
      sheet.querySelector('[data-testid="card-same-scene-scene-waiting"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(error()?.getAttribute('role')).toBe('alert');
    expect(error()?.textContent?.trim()).toBe('Stash didn’t answer.');

    // Another scene's panel doesn't show it.
    await openPanel(fixture, 'scene-other');
    expect(panel()?.textContent).toContain('Scene scene-other');
    expect(error()).toBeNull();

    // A check that failed has no reason to show, so its error shows instead.
    organizerService.checkWaiting.mockReturnValue(throwError(() => new Error('down')));
    (component as unknown as { checkWaiting(): void }).checkWaiting();
    fixture.detectChanges();
    expect(error()?.textContent?.trim()).toBe('Couldn’t check these scenes. Try again.');
  });

  it('shows a failed fix beside a waiting scene that has no card, and clears an old check error once a fix works', async () => {
    const { fixture, component, organizerService } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({
            id: 'scene-waiting',
            status: { state: 'IMPORT_PENDING' },
            queueStatus: null,
            queueState: null,
          }),
        ]),
      },
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const live = component as unknown as { checkWaiting(): void };

    // A waiting scene the check found that isn't among the cards.
    organizerService.checkWaiting.mockReturnValue(
      of({
        checked: 2,
        fixed: 0,
        left: [
          {
            stashId: 'scene-hidden',
            title: 'Hidden Scene',
            path: '/data/h/h.mp4',
            linkedTo: 'other-scene',
            reason: 'Stash links this file to a different StashDB scene.',
          },
        ],
      }),
    );
    live.checkWaiting();
    fixture.detectChanges();
    organizerService.markSameScene.mockReturnValueOnce(
      throwError(() => ({ error: { message: 'Stash didn’t answer.' } })),
    );
    (root.querySelector('[data-testid="same-scene-scene-hidden"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(
      root.querySelector('[data-testid="waiting-row-error-scene-hidden"]')?.textContent?.trim(),
    ).toBe('Stash didn’t answer.');

    // A check fails, then a fix works: its fresh check replaces the old error.
    organizerService.checkWaiting.mockReturnValue(throwError(() => new Error('down')));
    live.checkWaiting();
    fixture.detectChanges();
    expect(root.textContent).toContain('Couldn’t check these scenes. Try again.');
    organizerService.markSameScene.mockReturnValue(of({ checked: 1, fixed: 1, left: [] }));
    (component as unknown as { markSameScene(id: string): void }).markSameScene('scene-waiting');
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Couldn’t check these scenes. Try again.');
  });

  it('reloads the feed when a lifecycle tab is selected', async () => {
    const { fixture, acquisitionService } = await renderPage();
    const failedTab = fixture.nativeElement.querySelector(
      '[data-testid="lifecycle-tab-FAILED"]',
    ) as HTMLButtonElement | null;

    expect(failedTab).toBeTruthy();

    failedTab?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'FAILED', {
      q: '',
      sort: 'status',
    });
    expect(fixture.nativeElement.textContent).toContain('Failed Scene');
    expect(fixture.nativeElement.textContent).not.toContain('Downloading Scene');
    expect(
      fixture.nativeElement.querySelector('[data-testid="lifecycle-section-FAILED"]'),
    ).toBeTruthy();
  });

  it('renders acquisition-specific degraded messaging and a strong empty state', async () => {
    const emptyResponse = buildResponse([]);
    const { fixture } = await renderPage({
      responses: {
        ANY: emptyResponse,
      },
      runtimeHealth: buildWhisparrDegradedRuntimeHealth(),
    });

    const degradedState = fixture.nativeElement.querySelector(
      '[data-testid="acquisition-degraded-state"]',
    ) as HTMLElement | null;
    const emptyState = fixture.nativeElement.querySelector(
      '[data-testid="acquisition-empty-state"]',
    ) as HTMLElement | null;

    expect(degradedState?.textContent).toContain('Whisparr needs attention');
    expect(degradedState?.textContent).toContain(
      'Download progress and failures may be out of date',
    );
    expect(degradedState?.querySelector('a[href*="/settings/integrations"]')).toBeTruthy();
    expect(emptyState?.textContent).toContain('No requests yet');
    expect(emptyState?.textContent).toContain('run Sync now');
    expect(emptyState?.textContent).toContain('Open Scenes');
    expect(emptyState?.textContent).toContain('Open Indexing');
    expect(emptyState?.textContent).toContain('Open Library');
  });

  it('shows the acquisition degraded alert when shared runtime health reports a new Whisparr outage', async () => {
    const { fixture, setRuntimeHealth } = await renderPage();

    expect(
      fixture.nativeElement.querySelector('[data-testid="acquisition-degraded-state"]'),
    ).toBeNull();

    setRuntimeHealth(buildWhisparrDegradedRuntimeHealth());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const degradedState = fixture.nativeElement.querySelector(
      '[data-testid="acquisition-degraded-state"]',
    ) as HTMLElement | null;

    expect(degradedState?.textContent).toContain('Whisparr needs attention');
    expect(degradedState?.textContent).toContain(
      'Download progress and failures may be out of date',
    );
  });

  it('clears the acquisition degraded alert when shared runtime health reports recovery', async () => {
    const { fixture, setRuntimeHealth } = await renderPage({
      runtimeHealth: buildWhisparrDegradedRuntimeHealth(),
    });

    expect(
      fixture.nativeElement.querySelector('[data-testid="acquisition-degraded-state"]'),
    ).toBeTruthy();

    setRuntimeHealth(buildRuntimeHealth());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="acquisition-degraded-state"]'),
    ).toBeNull();
  });

  it('keeps setup degradation ahead of refreshed runtime outage messaging', async () => {
    const { fixture, setRuntimeHealth } = await renderPage({
      setupStatus: buildSetupStatus({
        setupComplete: false,
        required: {
          stash: true,
          catalog: true,
          whisparr: false,
        },
      }),
    });

    setRuntimeHealth(
      buildRuntimeHealth({
        degraded: true,
        services: {
          stash: {
            service: 'STASH',
            status: 'DEGRADED',
            degraded: true,
            consecutiveFailures: 2,
            lastHealthyAt: '2026-04-02T00:00:00.000Z',
            lastFailureAt: '2026-04-02T00:01:00.000Z',
            lastErrorMessage: 'Failed to reach Stash provider endpoint.',
            degradedAt: '2026-04-02T00:01:00.000Z',
          },
        },
      }),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const degradedState = fixture.nativeElement.querySelector(
      '[data-testid="acquisition-degraded-state"]',
    ) as HTMLElement | null;

    expect(degradedState?.textContent).toContain('Needs setting up');
    expect(degradedState?.textContent).toContain('Whisparr needs setting up');
    expect(degradedState?.textContent).not.toContain('Stash isn’t answering');
  });

  it('renders a filter-specific empty state when a focused lifecycle has no items', async () => {
    const { fixture, acquisitionService } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({
            id: 'scene-downloading',
            title: 'Downloading Scene',
            status: { state: 'DOWNLOADING' },
            queueStatus: 'downloading',
            queueState: null,
            errorMessage: null,
            whisparrViewUrl: 'http://whisparr.local/movie/downloading',
          }),
        ]),
        FAILED: buildResponse([]),
      },
    });

    const failedTab = fixture.nativeElement.querySelector(
      '[data-testid="lifecycle-tab-FAILED"]',
    ) as HTMLButtonElement | null;

    failedTab?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'FAILED', {
      q: '',
      sort: 'status',
    });
    expect(fixture.nativeElement.textContent).toContain('No failed scenes right now');
    expect(fixture.nativeElement.textContent).toContain('Show all tracked');
  });

  it('lists sections in the same order as the API and the Home rail', async () => {
    const { fixture } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({ id: 'f', title: 'F', status: { state: 'FAILED' } }),
          buildItem({ id: 'd', title: 'D', status: { state: 'DOWNLOADING' } }),
          buildItem({ id: 'i', title: 'I', status: { state: 'IMPORT_PENDING' } }),
          buildItem({ id: 'r', title: 'R', status: { state: 'REQUESTED' } }),
        ]),
      },
    });

    const headings = Array.from(
      fixture.nativeElement.querySelectorAll('.lifecycle-section h3') as NodeListOf<HTMLElement>,
    ).map((element) => element.textContent?.trim());
    expect(headings).toEqual(['Failed', 'Downloading', 'Waiting for Stash', 'Wanted']);
  });

  it('lists scenes wanted from other catalogs, linked to their catalog, and removes one', async () => {
    const { fixture, catalogWantsApi } = await renderPage({
      catalogWants: [
        {
          provider: 'FANSDB',
          providerLabel: 'FansDB',
          sceneId: 'f1',
          title: 'Fans Scene',
          imageUrl: null,
          studio: 'Fan Studio',
          releaseDate: null,
          addedAt: '2026-12-23T00:00:00.000Z',
          state: 'downloading',
          detail: null,
          nextSearchAt: null,
        },
        {
          provider: 'THEPORNDB',
          providerLabel: 'ThePornDB',
          sceneId: 't1',
          title: 'Porn DB Scene',
          imageUrl: null,
          studio: null,
          releaseDate: null,
          addedAt: '2026-12-23T00:00:00.000Z',
          state: 'searching',
          detail: null,
          nextSearchAt: null,
        },
      ],
    });
    const root = fixture.nativeElement as HTMLElement;
    const rows = [...root.querySelectorAll('[data-testid="catalog-want-row"]')];

    expect(rows.map((row) => row.querySelector('.title')?.textContent?.trim())).toEqual([
      'Fans Scene',
      'Porn DB Scene',
    ]);
    expect(rows[0].querySelector('.title')?.getAttribute('href')).toBe('/scene/f1?provider=FANSDB');
    // Grouped by catalog, each under its name.
    expect(root.querySelector('[data-testid="catalog-group-FANSDB"] h4')?.textContent).toContain(
      'FansDB',
    );
    expect(root.querySelector('[data-testid="catalog-group-THEPORNDB"]')?.contains(rows[1])).toBe(
      true,
    );
    expect(rows[0].textContent).toContain('Downloading');
    expect(rows[1].textContent).toContain('Waiting to be searched');

    (rows[1].querySelector('.remove') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(catalogWantsApi.remove).toHaveBeenCalledWith('THEPORNDB', 't1');
    expect(root.querySelectorAll('[data-testid="catalog-want-row"]')).toHaveLength(1);
  });

  it('searches one scene, or a whole catalog, right from its group', async () => {
    const want = (
      provider: string,
      label: string,
      sceneId: string,
      state: CatalogWant['state'],
    ): CatalogWant => ({
      provider: provider as CatalogWant['provider'],
      providerLabel: label,
      sceneId,
      title: `Scene ${sceneId}`,
      imageUrl: null,
      studio: null,
      releaseDate: null,
      addedAt: '2026-12-23T00:00:00.000Z',
      state,
      detail: null,
      nextSearchAt: null,
    });
    const { fixture, findMissingApi, catalogWantsApi, notifications } = await renderPage({
      catalogWants: [
        want('FANSDB', 'FansDB', 'f1', 'searching'),
        want('FANSDB', 'FansDB', 'f2', 'downloading'),
        want('THEPORNDB', 'ThePornDB', 't1', 'not-found'),
      ],
    });
    const root = fixture.nativeElement as HTMLElement;
    expect(
      [...root.querySelectorAll('[data-testid^="catalog-group-"] h4')].map((h) =>
        h.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual(['FansDB 2', 'ThePornDB 1']);
    // Nothing to search for one already downloading.
    expect(root.querySelector('[data-testid="search-want-f2"]')).toBeNull();
    // The same dot and label as everywhere else.
    const wantBadge = (id: string) =>
      root.querySelector(`[data-testid="want-status-${id}"] .badge`)?.textContent?.trim();
    expect(wantBadge('f2')).toBe('Downloading');
    expect(wantBadge('t1')).toBe('Wanted');

    catalogWantsApi.list.mockClear();
    (root.querySelector('[data-testid="search-want-t1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(findMissingApi.searchScene).toHaveBeenCalledWith('t1');
    expect(notifications.success).toHaveBeenCalledWith('Searched', 'Scene t1');
    // Read again, to show what the search found.
    expect(catalogWantsApi.list).toHaveBeenCalled();

    (root.querySelector('[data-testid="search-catalog-FANSDB"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(findMissingApi.searchCatalog).toHaveBeenCalledWith('FANSDB');
    expect(notifications.info).toHaveBeenCalledWith(
      'FansDB',
      'Searching 2 scenes, one after another.',
    );

    // A search that failed says so, rather than "Searched".
    notifications.success.mockClear();
    findMissingApi.searchScene.mockReturnValueOnce(
      throwError(() => ({ error: { message: 'The search didn’t work: Prowlarr is down.' } })),
    );
    (root.querySelector('[data-testid="search-want-t1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(notifications.error).toHaveBeenCalledWith(
      'Couldn’t search',
      'The search didn’t work: Prowlarr is down.',
    );
    expect(notifications.success).not.toHaveBeenCalled();
  });

  it('won’t bring back a removed scene from a list read before the removal', async () => {
    const want = (sceneId: string, title: string): CatalogWant => ({
      provider: 'FANSDB',
      providerLabel: 'FansDB',
      sceneId,
      title,
      imageUrl: null,
      studio: null,
      releaseDate: null,
      addedAt: '2026-12-23T00:00:00.000Z',
      state: 'searching',
      detail: null,
      nextSearchAt: null,
    });
    const { fixture, catalogWantsApi } = await renderPage({
      catalogWants: [want('a', 'Beach Day'), want('b', 'Pool Party')],
    });
    const root = fixture.nativeElement as HTMLElement;
    const titles = () =>
      [...root.querySelectorAll('[data-testid="catalog-want-row"] .title')].map((node) =>
        node.textContent?.trim(),
      );
    const list = fixture.debugElement.query(By.directive(CatalogWantsComponent))
      .componentInstance as CatalogWantsComponent;

    // A live refresh starts, then the removal finishes before its answer.
    const answer = new Subject<CatalogWant[]>();
    catalogWantsApi.list.mockReturnValueOnce(answer).mockReturnValue(of([want('a', 'Beach Day')]));
    list.refresh();
    (
      root
        .querySelectorAll('[data-testid="catalog-want-row"]')[1]
        .querySelector('.remove') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    answer.next([want('a', 'Beach Day'), want('b', 'Pool Party')]);
    answer.complete();
    fixture.detectChanges();

    expect(titles()).toEqual(['Beach Day']);
  });

  it('keeps a scene whose removal failed, read again while it was being removed', async () => {
    const want = (sceneId: string, title: string): CatalogWant => ({
      provider: 'FANSDB',
      providerLabel: 'FansDB',
      sceneId,
      title,
      imageUrl: null,
      studio: null,
      releaseDate: null,
      addedAt: '2026-12-23T00:00:00.000Z',
      state: 'searching',
      detail: null,
      nextSearchAt: null,
    });
    const both = [want('a', 'Beach Day'), want('b', 'Pool Party')];
    const { fixture, catalogWantsApi } = await renderPage({ catalogWants: both });
    const root = fixture.nativeElement as HTMLElement;
    const list = fixture.debugElement.query(By.directive(CatalogWantsComponent))
      .componentInstance as CatalogWantsComponent;
    const removing = new Subject<undefined>();
    catalogWantsApi.remove.mockReturnValue(removing);
    (
      root
        .querySelectorAll('[data-testid="catalog-want-row"]')[1]
        .querySelector('.remove') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    // Read again while it's being removed, then the removal fails.
    list.refresh();
    removing.error({ error: { message: 'Database busy' } });
    fixture.detectChanges();

    const rows = root.querySelectorAll('[data-testid="catalog-want-row"]');
    expect(rows).toHaveLength(2);
    expect((rows[1].querySelector('.remove') as HTMLButtonElement).disabled).toBe(false);
  });

  it('says when the other-catalog list can’t be read, and tries again', async () => {
    const { fixture, catalogWantsApi } = await renderPage({ catalogWantsError: true });
    const root = fixture.nativeElement as HTMLElement;
    const box = root.querySelector('[data-testid="catalog-wants-error"]');
    expect(box?.textContent).toContain('Database busy');

    catalogWantsApi.list.mockReturnValue(of([]));
    (box?.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(catalogWantsApi.list).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-testid="catalog-wants-error"]')).toBeNull();
  });

  it('filters the other-catalog list like the page, and says when it’s searched next', async () => {
    const want = (sceneId: string, title: string, state: CatalogWant['state']): CatalogWant => ({
      provider: 'FANSDB',
      providerLabel: 'FansDB',
      sceneId,
      title,
      imageUrl: null,
      studio: null,
      releaseDate: null,
      addedAt: '2026-12-23T00:00:00.000Z',
      state,
      detail: null,
      nextSearchAt: state === 'not-found' ? '2026-12-30T00:00:00.000Z' : null,
    });
    const { fixture } = await renderPage({
      catalogWants: [want('a', 'Beach Day', 'not-found'), want('b', 'Pool Party', 'downloading')],
    });
    const root = fixture.nativeElement as HTMLElement;
    const titles = () =>
      [...root.querySelectorAll('[data-testid="catalog-want-row"] .title')].map((node) =>
        node.textContent?.trim(),
      );
    expect(root.textContent).toContain('next search');
    expect(root.textContent).not.toContain('searched again');

    const list = fixture.debugElement.query(By.directive(CatalogWantsComponent))
      .componentInstance as CatalogWantsComponent;
    list.search = 'pool';
    fixture.detectChanges();
    expect(titles()).toEqual(['Pool Party']);

    list.search = '';
    list.lifecycleFilter = 'REQUESTED';
    fixture.detectChanges();
    expect(titles()).toEqual(['Beach Day']);

    // A tab these can't be on shows none of them.
    list.lifecycleFilter = 'FAILED';
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="catalog-wants"]')).toBeNull();
  });

  it('shows no other-catalog list when there are none', async () => {
    const { fixture } = await renderPage();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="catalog-wants"]'),
    ).toBeNull();
  });

  it('searches after a pause and keeps the search in the address', async () => {
    vi.useFakeTimers();
    try {
      const { fixture, router, acquisitionService } = await renderPage();
      const input = fixture.nativeElement.querySelector(
        '[data-testid="acquisition-search"]',
      ) as HTMLInputElement;

      input.value = 'blue';
      input.dispatchEvent(new Event('input'));
      input.value = 'blue studio';
      input.dispatchEvent(new Event('input'));
      expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(300);
      fixture.detectChanges();

      expect(acquisitionService.getScenesFeed).toHaveBeenCalledTimes(2);
      expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'ANY', {
        q: 'blue studio',
        sort: 'status',
      });
      expect(router.navigate).toHaveBeenLastCalledWith(
        [],
        expect.objectContaining({
          queryParams: { lifecycle: null, q: 'blue studio', sort: null },
          replaceUrl: true,
        }),
      );
      // The search box stays put while the list reloads.
      expect(fixture.nativeElement.querySelector('[data-testid="acquisition-search"]')).toBe(input);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a clear-search empty state when nothing matches', async () => {
    const { fixture, acquisitionService } = await renderPage({
      queryParams: { q: 'nothing' },
      responses: { ANY: buildResponse([]) },
    });

    expect(acquisitionService.getScenesFeed).toHaveBeenCalledWith(1, 24, 'ANY', {
      q: 'nothing',
      sort: 'status',
    });
    expect(
      (
        fixture.nativeElement.querySelector(
          '[data-testid="acquisition-search"]',
        ) as HTMLInputElement
      ).value,
    ).toBe('nothing');
    expect(fixture.nativeElement.textContent).toContain('Nothing matches “nothing”');

    const clear = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.includes('Clear search'));
    clear?.click();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'ANY', {
      q: '',
      sort: 'status',
    });
  });

  it('sorts by date as one list instead of grouping by stage', async () => {
    const { fixture, router, acquisitionService } = await renderPage();
    // The filter bar's Sort, as on every other list (never a native <select>).
    expect(fixture.nativeElement.querySelector('select')).toBeNull();
    (
      fixture.nativeElement.querySelector('[data-testid="acquisition-sort"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector(
        '[data-testid="acquisition-sort-option-requested-desc"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'ANY', {
      q: '',
      sort: 'requested-desc',
    });
    expect(router.navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: { lifecycle: null, q: null, sort: 'requested-desc' },
      }),
    );
    const sections = fixture.nativeElement.querySelectorAll('.lifecycle-section');
    expect(sections).toHaveLength(1);
    expect(sections[0]?.querySelector('h3')?.textContent).toContain('All tracked');
    // The sort menu already says how it's sorted.
    expect(sections[0]?.textContent).not.toContain('Sorted by');
  });

  it('lists unmonitored scenes under their own tab, and says why instead of the steps', async () => {
    const unmonitored = buildItem({
      id: 'scene-unmonitored',
      title: 'Set Aside',
      status: { state: 'UNMONITORED' },
      queueStatus: null,
      queueState: null,
    });
    const { fixture, acquisitionService } = await renderPage({
      responses: {
        UNMONITORED: buildResponse([unmonitored], {
          countsByLifecycle: {
            REQUESTED: 0,
            DOWNLOADING: 0,
            IMPORT_PENDING: 0,
            FAILED: 0,
            UNMONITORED: 1,
          },
        }),
      },
    });
    const root = fixture.nativeElement as HTMLElement;
    const tab = () => root.querySelector('[data-testid="lifecycle-tab-UNMONITORED"]');
    expect(tab()?.textContent).toContain('Unmonitored');

    (tab() as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(acquisitionService.getScenesFeed).toHaveBeenLastCalledWith(1, 24, 'UNMONITORED', {
      q: '',
      sort: 'status',
    });
    expect(tab()?.getAttribute('aria-pressed')).toBe('true');
    expect(tab()?.textContent).toContain('1');
    expect(root.textContent).toContain('Set Aside');
    expect(
      root.querySelector('[data-testid="unmonitored-scene-unmonitored"]')?.textContent,
    ).toContain('Not monitored in Whisparr');
    expect(root.querySelector('[data-testid="stage-track-scene-unmonitored"]')).toBeNull();
    expect(root.querySelector('[data-testid="pick-release-scene-unmonitored"]')).toBeNull();
  });

  it('opens a scene’s panel from its picture, title or Details, and searches or removes from there', async () => {
    const { fixture, acquisitionService, notifications } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    for (const opener of ['open-art-scene-failed', 'open-title-scene-failed']) {
      (root.querySelector(`[data-testid="${opener}"]`) as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(panel()?.textContent).toContain('Failed Scene');
      (panel()?.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(panel()).toBeNull();
    }

    const sheet = await openPanel(fixture, 'scene-failed');
    (sheet.querySelector('[data-testid="panel-search"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(acquisitionService.bulk).toHaveBeenCalledWith('search', ['scene-failed']);
    expect(notifications.success).toHaveBeenCalledWith('Searching again', 'Failed Scene');

    // Removing asks first.
    acquisitionService.bulk.mockClear();
    const remove = () =>
      panel()?.querySelector('[data-testid="panel-remove"]') as HTMLButtonElement;
    remove().click();
    fixture.detectChanges();
    expect(acquisitionService.bulk).not.toHaveBeenCalled();
    expect(remove().textContent).toContain('Tap again to remove');
    acquisitionService.bulk.mockReturnValueOnce(of({ action: 'remove', done: 1, failed: [] }));
    remove().click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(acquisitionService.bulk).toHaveBeenCalledWith('remove', ['scene-failed']);
    expect(panel()).toBeNull();
  });

  it('picks a card instead of opening its panel while selecting', async () => {
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    (
      Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Select',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    (root.querySelector('[data-testid="open-title-scene-requested"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(panel()).toBeNull();
    expect(root.querySelector('.acquisition-card.picked')).not.toBeNull();
  });

  it('shows Wanted as Cards or Compact rows, and remembers the pick', async () => {
    localStorage.removeItem('stashboard.wanted.compact');
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const list = () =>
      root.querySelector('[data-testid="lifecycle-section-FAILED"] .acquisition-list');
    expect(list()?.classList).not.toContain('is-compact');
    expect(root.querySelector('[data-testid="view-cards"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );

    (root.querySelector('[data-testid="view-compact"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(list()?.classList).toContain('is-compact');
    expect(localStorage.getItem('stashboard.wanted.compact')).toBe('1');
    // The same dot and label as Browse, Library and Downloads.
    const badge = (id: string) => root.querySelector(`[data-testid="card-status-${id}"] .badge`);
    expect(badge('scene-failed')?.textContent?.trim()).toBe('Failed');
    expect(badge('scene-failed')?.classList).toContain('failed');
    expect(badge('scene-requested')?.textContent?.trim()).toBe('Wanted');
    localStorage.removeItem('stashboard.wanted.compact');
  });

  it('says in Compact where a download ahead of Whisparr is, and keeps downloads as cards', async () => {
    localStorage.setItem('stashboard.wanted.compact', '1');
    const { fixture } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({ id: 'scene-linking', status: { state: 'REQUESTED' }, queueState: null }),
          buildItem({ id: 'scene-queued', status: { state: 'REQUESTED' }, queueState: null }),
        ]),
      },
      handoffs: [
        handoff({ id: 'h-l', sceneId: 'scene-linking', stage: 'linking' }),
        handoff({ id: 'h-q', sceneId: 'scene-queued', stage: 'queued' }),
        handoff({ id: 'h-free', sceneId: 'scene-elsewhere', stage: 'failed', status: 'failed' }),
      ],
    });
    const root = fixture.nativeElement as HTMLElement;
    const status = (id: string) =>
      root.querySelector(`[data-testid="card-status-${id}"] .badge`)?.textContent?.trim();
    const detail = (id: string) =>
      root.querySelector(`[data-testid="compact-detail-${id}"]`)?.textContent?.trim();

    // In the library already: waiting for Stash, not "Downloading".
    expect(status('scene-linking')).toBe('Waiting for Stash');
    expect(detail('scene-linking')).toBeUndefined();
    // Sent but not started: downloading, queued.
    expect(status('scene-queued')).toBe('Downloading');
    expect(detail('scene-queued')).toBe('Queued');
    // Downloads have no panel to open, so they keep their progress and buttons.
    expect(
      root.querySelector('[data-testid="handoff-section"] .acquisition-list')?.classList,
    ).not.toContain('is-compact');
    localStorage.removeItem('stashboard.wanted.compact');
  });

  it('says Downloaded or Unpacking in Compact once SABnzbd is done with it', async () => {
    localStorage.setItem('stashboard.wanted.compact', '1');
    const { fixture } = await renderPage({
      responses: {
        ANY: buildResponse([
          buildItem({
            id: 'scene-done',
            status: { state: 'DOWNLOADING' },
            queueState: null,
            download: { progress: 100, timeLeft: null, after: 'downloaded' },
          }),
          buildItem({
            id: 'scene-unpacking',
            status: { state: 'DOWNLOADING' },
            queueState: null,
            download: { progress: 100, timeLeft: null, after: 'unpacking' },
          }),
        ]),
      },
    });
    const root = fixture.nativeElement as HTMLElement;
    const detail = (id: string) =>
      root.querySelector(`[data-testid="compact-detail-${id}"]`)?.textContent?.trim();
    expect(detail('scene-done')).toBe('Downloaded');
    expect(detail('scene-unpacking')).toBe('Unpacking');
    localStorage.removeItem('stashboard.wanted.compact');
  });

  it('reads the sort from the address', async () => {
    const { fixture, acquisitionService } = await renderPage({
      queryParams: { sort: 'released-asc', lifecycle: 'FAILED' },
    });

    expect(acquisitionService.getScenesFeed).toHaveBeenCalledWith(1, 24, 'FAILED', {
      q: '',
      sort: 'released-asc',
    });
    await fixture.whenStable();
    fixture.detectChanges();
    const sort = fixture.nativeElement.querySelector('[data-testid="acquisition-sort"]');
    expect(sort?.textContent).toContain('Oldest release');
  });
});
