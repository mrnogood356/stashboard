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
    };
  }

  /** The side panel moves itself to the end of the page while it's open. */
  function panel(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid="wanted-panel"]');
  }

  /** Taps a card, which opens its side panel. */
  async function openCard(
    fixture: { detectChanges(): void; whenStable(): Promise<unknown> },
    id: string,
  ) {
    (document.querySelector(`[data-testid="open-${id}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** The steps in a scene's side panel, opened for it first. */
  async function stageStates(
    fixture: { detectChanges(): void; whenStable(): Promise<unknown> },
    id: string,
  ): Promise<string[]> {
    await openCard(fixture, id);
    return Array.from(
      document.querySelectorAll<HTMLElement>(`[data-testid="stage-track-${id}"] .stage`),
    ).map((stage) => `${stage.textContent?.trim()}:${stage.dataset['state']}`);
  }

  function line(root: HTMLElement, id: string): string | undefined {
    return root.querySelector(`[data-testid="line-${id}"]`)?.textContent?.trim();
  }

  function bar(root: HTMLElement, id: string): string | null | undefined {
    return root.querySelector(`[data-testid="download-${id}"]`)?.getAttribute('aria-valuenow');
  }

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

    // The card: its progress on the picture, and in words.
    expect(bar(root, 'scene-downloading')).toBe('45');
    expect(line(root, 'scene-downloading')).toBe('45% · 6 min left');
    expect(root.querySelector('[data-testid="pill-scene-downloading"]')?.textContent).toContain(
      'Downloading 45%',
    );
    expect(root.querySelector('[data-testid="download-scene-failed"]')).toBeNull();

    // Its panel: the steps.
    expect(await stageStates(fixture, 'scene-downloading')).toEqual([
      'Wanted:done',
      'Downloading:current',
      'Waiting for Stash:todo',
      'In library:todo',
    ]);
    // A failed download stops at Downloading; a blocked import at Waiting for Stash.
    expect((await stageStates(fixture, 'scene-failed'))[1]).toBe('Downloading:failed');
    expect((await stageStates(fixture, 'scene-blocked'))[2]).toBe('Waiting for Stash:failed');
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

    expect(line(root, 'scene-done')).toBe('Downloaded · Whisparr brings it in next');
    expect(root.querySelector('[data-testid="pill-scene-done"]')?.textContent).not.toContain(
      '100%',
    );
    expect(line(root, 'scene-unpacking')).toBe('Downloaded · unpacking');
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
    expect(root.textContent).toContain('Added yesterday');
    expect(
      root.querySelector('[data-testid="open-in-stash-scene-added"]')?.getAttribute('href'),
    ).toBe('http://stash.local/scenes/9');
    expect(root.querySelector('[data-testid="pick-release-scene-added"]')).toBeNull();
    const stages = await stageStates(fixture, 'scene-added');
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.every((stage) => stage.endsWith(':done'))).toBe(true);
    expect(panel()?.querySelector('[data-testid="panel-pick-release"]')).toBeNull();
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
    expect(bar(fixture.nativeElement, 'scene-downloading')).toBe('80');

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

    // In the list with the rest, ahead of the scene cards.
    const card = root.querySelector('[data-testid="handoff-h1"]');
    expect(card?.parentElement?.firstElementChild).toBe(card);
    expect(card?.textContent).toContain('Golden Hour');
    // The scene's title, not the download's name (that's on Downloads).
    expect(card?.textContent).not.toContain('Golden.Hour.1080p');
    expect(card?.textContent).toContain('Downloading');
    expect(card?.textContent).toContain('40% · 12 min left');
    expect(bar(root, 'h1')).toBe('40');
    const failed = root.querySelector('[data-testid="handoff-h2"]');
    expect(failed?.getAttribute('data-state')).toBe('FAILED');
    expect(failed?.textContent).toContain('Unpacking failed');
    expect(root.querySelector('[data-testid="retry-h2"]')?.getAttribute('aria-label')).toBe(
      'Retry Golden Hour in Downloads',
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
    expect(bar(root, 'scene-queued')).toBe('40');
    expect(root.querySelector('[data-testid="pill-scene-queued"]')?.textContent).toContain(
      'Downloading 40%',
    );
    expect(root.querySelector('[data-testid="handoff-h-q"]')).toBeNull();
    expect((await stageStates(fixture, 'scene-queued'))[1]).toBe('Downloading:current');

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
    expect(root.querySelectorAll('[data-testid^="handoff-"]')).toHaveLength(1);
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
    expect(root.querySelector('[data-testid^="handoff-"]')).toBeNull();
    expect(bar(root, 'scene-queued')).toBe('40');
    expect((await stageStates(fixture, 'scene-queued'))[1]).toBe('Downloading:current');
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
    // A request waiting for a release says where it is from its timeline.
    expect(line(root, 'scene-requested')).toBe('Searching for a release');
    expect(document.querySelector('app-scene-timeline')).toBeNull();

    await openCard(fixture, 'scene-failed');

    expect(timelineApi.scene).toHaveBeenCalledWith('scene-failed');
    expect(panel()?.querySelector('app-scene-timeline')?.textContent).toContain(
      'Whisparr says: Unpacking failed',
    );
  });

  it('still shows the cards when the timelines can’t be had', async () => {
    TestBed.overrideProvider(TimelineApiService, {
      useValue: { scenes: () => throwError(() => new Error('offline')), scene: vi.fn() },
    });
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelectorAll('[data-testid^="wanted-card-"]').length).toBe(3);
    expect(line(root, 'scene-requested')).toBeUndefined();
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

  it('renders the status chips, the cards in the API’s order, and a panel with scene plus Whisparr actions', async () => {
    const { fixture, acquisitionService, runtimeHealthService } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const failedChip = root.querySelector('[data-testid="lifecycle-tab-FAILED"]');
    const titles = Array.from(root.querySelectorAll('[data-testid^="wanted-card-"] h3')).map(
      (element) => element.textContent?.trim(),
    );

    expect(runtimeHealthService.ensureStarted).toHaveBeenCalledTimes(1);
    expect(acquisitionService.getScenesFeed).toHaveBeenCalledWith(1, 24, 'ANY', {
      q: '',
      sort: 'status',
    });
    expect(failedChip?.textContent).toContain('1');
    expect(
      Array.from(root.querySelectorAll('[data-testid^="lifecycle-tab-"]')).map(
        (chip) => chip.querySelector('span')?.textContent,
      ),
    ).toEqual([
      'All',
      'Requested',
      'Downloading',
      'Waiting for Stash',
      'Failed',
      'Unmonitored',
      'Available',
    ]);
    expect(titles).toEqual(['Failed Scene', 'Downloading Scene', 'Requested Scene']);
    // The card says why in a few words.
    expect(line(root, 'scene-failed')).toBe('The download stalled: nobody was sending the file.');

    await openCard(fixture, 'scene-failed');
    const sheet = panel()!;
    // In plain words, with Whisparr's own words beneath.
    expect(sheet.textContent).toContain(
      'The download stalled: nobody was sending the file. Pick another release.',
    );
    expect(sheet.textContent).toContain(
      'Whisparr said: The download is stalled with no connections',
    );
    expect(
      sheet.querySelector('a[href="http://whisparr.local/movie/failed"]')?.textContent,
    ).toContain('Open in Whisparr');
    expect(sheet.querySelector('[data-testid="panel-scene-link"]')?.getAttribute('href')).toContain(
      '/scene/scene-failed',
    );
    expect(root.querySelector('[data-testid="wanted-card-scene-failed"]')?.classList).toContain(
      'is-open',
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
    expect(line(fixture.nativeElement, 'scene-blocked')).toBe(
      'Downloaded, but Whisparr couldn’t import it',
    );
    await openCard(fixture, 'scene-blocked');
    const text = panel()?.textContent ?? '';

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
    const summary = fixture.nativeElement.querySelector('[data-testid="waiting-check"]');
    expect(summary?.textContent).toContain('1 is no longer waiting');
    const card = fixture.nativeElement.querySelector('[data-state="IMPORT_PENDING"]');
    expect(card?.textContent).toContain('different StashDB scene');

    await openCard(fixture, 'scene-waiting');
    const sheet = panel()!;
    expect(sheet.textContent).toContain('different StashDB scene');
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
    expect(failedTab?.getAttribute('aria-pressed')).toBe('true');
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

  it('lists the cards in the same order as the API and the Home rail', async () => {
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

    const states = Array.from(
      fixture.nativeElement.querySelectorAll(
        '[data-testid^="wanted-card-"]',
      ) as NodeListOf<HTMLElement>,
    ).map((element) => element.dataset['state']);
    expect(states).toEqual(['FAILED', 'DOWNLOADING', 'IMPORT_PENDING', 'REQUESTED']);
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
    expect(rows[0].textContent).toContain('FansDB');
    expect(rows[0].textContent).toContain('Downloading');
    expect(rows[1].textContent).toContain('Waiting to be searched');

    (rows[1].querySelector('.remove') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(catalogWantsApi.remove).toHaveBeenCalledWith('THEPORNDB', 't1');
    expect(root.querySelectorAll('[data-testid="catalog-want-row"]')).toHaveLength(1);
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
    // One list either way; the sort menu already says how it's sorted.
    expect(fixture.nativeElement.querySelectorAll('[data-testid="wanted-list"]')).toHaveLength(1);
    expect(fixture.nativeElement.textContent).not.toContain('Sorted by');
  });

  it('lists unmonitored scenes on their own chip, says why, and shows no steps for them', async () => {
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
      queryParams: { lifecycle: 'UNMONITORED' },
    });
    const root = fixture.nativeElement as HTMLElement;

    expect(acquisitionService.getScenesFeed).toHaveBeenCalledWith(1, 24, 'UNMONITORED', {
      q: '',
      sort: 'status',
    });
    const chip = root.querySelector('[data-testid="lifecycle-tab-UNMONITORED"]');
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
    expect(chip?.textContent).toContain('1');
    expect(line(root, 'scene-unmonitored')).toBe('Not monitored in Whisparr');
    expect(root.querySelector('[data-testid="pill-scene-unmonitored"]')?.textContent).toContain(
      'Unmonitored',
    );
    // Nothing to download or retry from the card.
    expect(root.querySelector('[data-testid="pick-release-scene-unmonitored"]')).toBeNull();

    await openCard(fixture, 'scene-unmonitored');
    const sheet = panel()!;
    expect(sheet.querySelector('[data-testid="panel-unmonitored"]')?.textContent).toContain(
      'isn’t monitoring it',
    );
    expect(sheet.querySelector('[data-testid="stage-track-scene-unmonitored"]')).toBeNull();
    expect(sheet.querySelector('app-scene-timeline')).toBeNull();
    expect(sheet.querySelector('[data-testid="panel-search"]')).toBeNull();
  });

  it('shows the list as Grid, List or Compact, and remembers the pick', async () => {
    localStorage.removeItem('stashboard.listView.wanted');
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    const list = () => root.querySelector('[data-testid="wanted-list"]');
    expect(list()?.getAttribute('data-view')).toBe('grid');

    (root.querySelector('[data-testid="view-compact"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(list()?.getAttribute('data-view')).toBe('compact');
    expect(root.querySelector('[data-testid="view-compact"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(localStorage.getItem('stashboard.listView.wanted')).toBe('compact');
    localStorage.removeItem('stashboard.listView.wanted');
  });

  it('searches again from the panel, and removes only on a second tap', async () => {
    const { fixture, acquisitionService, notifications } = await renderPage();
    await openCard(fixture, 'scene-failed');
    const button = (id: string) =>
      panel()!.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement;

    button('panel-search').click();
    fixture.detectChanges();
    expect(acquisitionService.bulk).toHaveBeenCalledWith('search', ['scene-failed']);
    expect(notifications.success).toHaveBeenCalledWith('Searching again', 'Failed Scene');

    acquisitionService.bulk.mockClear();
    button('panel-remove').click();
    fixture.detectChanges();
    expect(acquisitionService.bulk).not.toHaveBeenCalled();
    expect(button('panel-remove').textContent).toContain('Tap again to remove');

    acquisitionService.bulk.mockReturnValueOnce(of({ action: 'remove', done: 1, failed: [] }));
    button('panel-remove').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(acquisitionService.bulk).toHaveBeenCalledWith('remove', ['scene-failed']);
    expect(panel()).toBeNull();
  });

  it('picks cards while selecting instead of opening them', async () => {
    const { fixture } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;
    (
      Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Select',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    await openCard(fixture, 'scene-requested');

    expect(panel()).toBeNull();
    expect(root.querySelector('[data-testid="wanted-card-scene-requested"]')?.classList).toContain(
      'is-picked',
    );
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
