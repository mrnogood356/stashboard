import { HiddenContentService } from '../../core/api/hidden-content.service';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { DiscoverService } from '../../core/api/discover.service';
import { ReleasesApiService } from '../../core/api/releases.service';
import {
  CatalogWantsApiService,
  type CatalogWantStatus,
} from '../../core/api/catalog-wants.service';
import { DiagnosticsApiService } from '../../core/api/diagnostics.service';
import { SceneTimeline, TimelineApiService } from '../../core/api/timeline.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SceneDetails } from '../../core/api/discover.types';
import { ScenePageComponent } from './scene-page.component';

function buildScene(overrides: Partial<SceneDetails> = {}): SceneDetails {
  return {
    id: 'scene-1',
    title: 'Scene Title',
    description: 'Scene description',
    imageUrl: 'http://cdn.local/image.jpg',
    images: [],
    studioId: 'studio-1',
    studioIsFavorite: false,
    studio: 'Studio',
    studioImageUrl: 'http://cdn.local/studio.jpg',
    studioUrl: 'http://studio.local',
    releaseDate: '2026-03-01',
    duration: 600,
    tags: [],
    performers: [],
    sourceUrls: [],
    source: 'STASHDB',
    status: { state: 'NOT_REQUESTED' },
    stash: null,
    whisparr: null,
    ...overrides,
  };
}

describe('ScenePageComponent', () => {
  async function renderScene(
    scene: SceneDetails,
    prowlarrConfigured = false,
    query: Record<string, string> = {},
    wantStatus: CatalogWantStatus = { wanted: false, blockedBy: null },
  ) {
    const catalogWants = {
      status: vi.fn().mockReturnValue(of(wantStatus)),
      add: vi.fn().mockReturnValue(of({})),
      remove: vi.fn().mockReturnValue(of(undefined)),
    };
    const discoverService = {
      getSceneDetails: vi.fn().mockReturnValue(of(scene)),
    };
    const releasesApi = {
      prowlarrStatus: vi.fn().mockReturnValue(of({ prowlarr: { configured: prowlarrConfigured } })),
      searchProwlarr: vi.fn().mockReturnValue(of({ releases: [] })),
      prowlarrIndexers: vi.fn().mockReturnValue(of([])),
      ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
      search: vi.fn().mockReturnValue(of({ movieId: 1, releases: [] })),
    };
    const diagnosticsApi = {
      catalogScene: vi.fn().mockReturnValue(of(null)),
      localScene: vi.fn(),
    };
    const timelineApi = {
      scene: vi.fn().mockReturnValue(
        of({
          stashId: scene.id,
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
    const activatedRoute = {
      paramMap: of(convertToParamMap({ stashId: scene.id })),
      queryParamMap: of(convertToParamMap(query)),
      snapshot: {
        paramMap: convertToParamMap({ stashId: scene.id }),
        queryParamMap: convertToParamMap(query),
      },
    };

    await TestBed.configureTestingModule({
      imports: [ScenePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: HiddenContentService,
          useValue: {
            ensureLoaded: vi.fn(),
            isHidden: vi.fn(() => false),
            hide: vi.fn(),
            unhide: vi.fn(),
          },
        },
        {
          provide: DiscoverService,
          useValue: discoverService,
        },
        { provide: ReleasesApiService, useValue: releasesApi },
        { provide: CatalogWantsApiService, useValue: catalogWants },
        { provide: DiagnosticsApiService, useValue: diagnosticsApi },
        { provide: TimelineApiService, useValue: timelineApi },
        {
          provide: AppNotificationsService,
          useValue: {
            success: vi.fn(),
            error: vi.fn(),
            info: vi.fn(),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: activatedRoute,
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ScenePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, discoverService, releasesApi, diagnosticsApi, timelineApi, catalogWants };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows failed guidance, keeps the Whisparr link, and hides the request button for failed scenes', async () => {
    const scene = buildScene({
      status: { state: 'FAILED' },
      whisparr: {
        exists: true,
        viewUrl: 'http://whisparr.local/movie/scene-1',
      },
    });

    const { fixture, discoverService } = await renderScene(scene);
    const text = fixture.nativeElement.textContent;

    expect(discoverService.getSceneDetails).toHaveBeenCalledWith('scene-1');
    expect(text).toContain('Resolve or retry this download in Whisparr.');
    expect(text).not.toContain('Retry in Whisparr');
    expect(fixture.nativeElement.querySelector('.request-button')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('a[href="http://whisparr.local/movie/scene-1"]')
        ?.textContent,
    ).toContain('View in Whisparr');
  });

  it('puts the date and length on one line, and names gender plainly', async () => {
    const { fixture } = await renderScene(
      buildScene({
        releaseDate: '2026-06-15',
        duration: 2460,
        performers: [
          {
            id: 'p1',
            name: 'Ana Lee',
            gender: 'TRANSGENDER_FEMALE',
            isFavorite: false,
            imageUrl: null,
            cardImageUrl: null,
          },
        ],
      }),
    );
    const root = fixture.nativeElement as HTMLElement;
    const meta = root.querySelector('[data-testid="scene-meta"]')?.textContent ?? '';
    expect(meta).toContain('2026');
    expect(meta).toContain('· 41 min');
    expect(root.textContent).toContain('Transgender female');
    expect(root.textContent).not.toContain('TRANSGENDER_FEMALE');
  });

  it('shows tags once, with the rest a tap away', async () => {
    const tags = Array.from({ length: 11 }, (_, i) => ({
      id: `t${i}`,
      name: `Tag ${i}`,
      description: null,
    }));
    const { fixture } = await renderScene(buildScene({ tags }));
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.hero-tags .tag-link')).toHaveLength(8);
    expect(root.textContent).not.toContain('All tags');

    (root.querySelector('[data-testid="scene-tags-more"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.hero-tags .tag-link')).toHaveLength(11);
  });

  it('shows where a requested scene is on the four steps, and nothing for an unrequested one', async () => {
    const requested = await renderScene(buildScene({ status: { state: 'DOWNLOADING' } }));
    const stages = Array.from(
      (requested.fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        '[data-testid="scene-stage-track"] .stage',
      ),
    ).map((stage) => stage.dataset['state']);
    expect(stages).toEqual(['done', 'current', 'todo', 'todo']);
    TestBed.resetTestingModule();

    const fresh = await renderScene(buildScene());
    expect(fresh.fixture.nativeElement.querySelector('[data-testid="scene-progress"]')).toBeNull();
  });

  it('says why an unmonitored scene isn’t looked for, without the steps', async () => {
    const { fixture } = await renderScene(buildScene({ status: { state: 'UNMONITORED' } }));
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="scene-progress"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="scene-stage-track"]')).toBeNull();
    expect(root.querySelector('[data-testid="scene-lifecycle-summary"]')?.textContent).toContain(
      'not monitored, so nothing looks for it',
    );
  });

  it('has a collapsed “Status details” panel for the catalog scene', async () => {
    const { fixture, diagnosticsApi } = await renderScene(buildScene());
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLButtonElement>('app-scene-evidence .evidence-toggle');

    expect(toggle?.textContent).toContain('Status details');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(diagnosticsApi.catalogScene).not.toHaveBeenCalled();

    toggle!.click();
    expect(diagnosticsApi.catalogScene).toHaveBeenCalledWith('scene-1');
  });

  it('tells a requested scene’s timeline, linked to the raw facts', async () => {
    const scene = buildScene({
      status: { state: 'FAILED' },
      whisparr: { exists: true, viewUrl: 'http://whisparr.local/movie/scene-1' },
    });
    const { fixture, timelineApi, diagnosticsApi } = await renderScene(scene);
    const root = fixture.nativeElement as HTMLElement;

    expect(timelineApi.scene).toHaveBeenCalledWith('scene-1');
    expect(root.querySelector('app-scene-timeline')?.textContent).toContain(
      'Whisparr says: Unpacking failed',
    );

    // "Details" opens "Status details".
    root.querySelector<HTMLButtonElement>('app-scene-timeline .timeline-link')!.click();
    fixture.detectChanges();
    expect(diagnosticsApi.catalogScene).toHaveBeenCalledWith('scene-1');
    expect(
      root.querySelector('app-scene-evidence .evidence-toggle')?.getAttribute('aria-expanded'),
    ).toBe('true');

    // "Pick another release" opens the release picker.
    root.querySelector<HTMLButtonElement>('[data-testid="timeline-action-pick-release"]')!.click();
    fixture.detectChanges();
    // An open sheet sits at the end of the page.
    expect(document.querySelector('[data-testid="release-picker"][role="dialog"]')).not.toBeNull();
  });

  it('has no timeline for a scene that was never requested', async () => {
    const { fixture, timelineApi } = await renderScene(buildScene());

    expect(fixture.nativeElement.querySelector('app-scene-timeline')).toBeNull();
    expect(timelineApi.scene).not.toHaveBeenCalled();
  });

  it('keeps the normal request CTA for NOT_REQUESTED scenes', async () => {
    const { fixture } = await renderScene(buildScene());

    expect(fixture.nativeElement.textContent).toContain('Add to Wanted');
  });

  it('opens the studio on the catalog from its name and its logo', async () => {
    const { fixture } = await renderScene(buildScene());
    const root = fixture.nativeElement as HTMLElement;

    const name = root.querySelector<HTMLAnchorElement>('[data-testid="scene-studio-link"]');
    expect(name?.textContent?.trim()).toBe('Studio');
    // The scene's catalog goes along, so a FansDB scene opens its FansDB studio.
    expect(name?.getAttribute('href')).toBe('/studio/studio-1?provider=STASHDB');
    expect(root.querySelector('a.studio-logo-overlay')?.getAttribute('href')).toBe(
      '/studio/studio-1?provider=STASHDB',
    );
    // The scene on the studio's own site is still a tap away.
    expect(root.querySelector('[data-testid="scene-studio-site"]')?.getAttribute('href')).toBe(
      'http://studio.local',
    );
  });

  it('offers Play in the built-in player when the scene is in Stash', async () => {
    const scene = buildScene({
      status: { state: 'AVAILABLE' },
      stash: {
        exists: true,
        hasMultipleCopies: false,
        copies: [
          {
            id: '77',
            viewUrl: 'http://stash.local/scenes/77',
            width: 1920,
            height: 1080,
            label: '1080p',
          },
        ],
      },
    });

    // Asked for by name: a scene you have opens as your library's otherwise.
    const { fixture } = await renderScene(scene, false, { view: 'catalog' });
    const play = fixture.nativeElement.querySelector(
      '.scene-play-button',
    ) as HTMLAnchorElement | null;

    expect(play?.textContent).toContain('Play');
    expect(play?.getAttribute('href')).toContain('/watch/77');
    expect(fixture.nativeElement.querySelector('.request-button')).toBeNull();
  });

  it('opens a scene you have once as your library’s scene page, keeping where Back goes', async () => {
    const scene = buildScene({
      status: { state: 'AVAILABLE' },
      stash: {
        exists: true,
        hasMultipleCopies: false,
        copies: [
          {
            id: '77',
            viewUrl: 'http://stash.local/scenes/77',
            width: 1920,
            height: 1080,
            label: '1080p',
          },
        ],
      },
    });
    const navigate = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    await renderScene(scene, false, { returnTo: '/scenes?sort=TITLE' });
    expect(navigate).toHaveBeenCalledWith(['/library/scene', '77'], {
      replaceUrl: true,
      queryParams: { returnTo: '/scenes?sort=TITLE' },
    });
    navigate.mockRestore();
  });

  it('does not offer Play for scenes that are not in Stash', async () => {
    const { fixture } = await renderScene(buildScene());
    expect(fixture.nativeElement.querySelector('.scene-play-button')).toBeNull();
  });

  it('offers Find downloads for a FansDB scene when Prowlarr is set up', async () => {
    const scene = buildScene({ source: 'FANSDB', requestable: false });
    const { fixture, releasesApi } = await renderScene(scene, true);
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.request-button')).toBeNull();
    expect(root.querySelector('.prowlarr-hint')).toBeNull();
    const button = root.querySelector('.find-downloads-button') as HTMLButtonElement;
    expect(button.textContent).toContain('Find downloads');

    button.click();
    fixture.detectChanges();

    expect(releasesApi.searchProwlarr).toHaveBeenCalledWith('scene-1', 'FANSDB', '', []);
    expect(root.textContent).toContain('Find downloads');
  });

  it('adds a FansDB scene with no StashDB twin to Stashboard’s own Wanted, and takes it off again', async () => {
    const scene = buildScene({ source: 'FANSDB', requestable: false });
    const { fixture, catalogWants } = await renderScene(scene, true);
    const root = fixture.nativeElement as HTMLElement;

    expect(catalogWants.status).toHaveBeenCalledWith('FANSDB', 'scene-1');
    const button = root.querySelector('[data-testid="catalog-want"]') as HTMLButtonElement;
    expect(button.textContent).toContain('Add to Wanted');

    button.click();
    fixture.detectChanges();
    expect(catalogWants.add).toHaveBeenCalledWith('FANSDB', 'scene-1');
    expect(button.textContent).toContain('Remove from Wanted');
    expect(root.querySelector('[data-testid="catalog-want-note"]')?.textContent).toContain(
      'Find missing searches Prowlarr for it',
    );

    button.click();
    fixture.detectChanges();
    expect(catalogWants.remove).toHaveBeenCalledWith('FANSDB', 'scene-1');
    expect(button.textContent).toContain('Add to Wanted');
  });

  it('keeps an add’s answer over a Wanted check read before it', async () => {
    const scene = buildScene({ source: 'FANSDB', requestable: false });
    const { fixture, catalogWants } = await renderScene(scene, true);
    const root = fixture.nativeElement as HTMLElement;
    const adding = new Subject<unknown>();
    catalogWants.add.mockReturnValue(adding);
    (root.querySelector('[data-testid="catalog-want"]') as HTMLButtonElement).click();

    // The scene is read again meanwhile: its check goes out before the add lands.
    const checking = new Subject<CatalogWantStatus>();
    catalogWants.status.mockReturnValue(checking);
    (
      fixture.componentInstance as unknown as { loadCatalogWant(scene: SceneDetails): void }
    ).loadCatalogWant(scene);
    adding.next({});
    adding.complete();
    checking.next({ wanted: false, blockedBy: null });
    fixture.detectChanges();

    expect(root.querySelector('[data-testid="catalog-want"]')?.textContent).toContain(
      'Remove from Wanted',
    );
  });

  it('says what to set up before a ThePornDB scene can be added to Wanted', async () => {
    const scene = buildScene({ source: 'THEPORNDB', requestable: false });
    const { fixture } = await renderScene(
      scene,
      true,
      {},
      {
        wanted: false,
        blockedBy: 'Turn on Find missing in Tools first: it’s what searches for these.',
      },
    );
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="catalog-want"]')).toBeNull();
    expect(root.querySelector('[data-testid="catalog-want-note"]')?.textContent).toContain(
      'Turn on Find missing in Tools first',
    );
    // Find downloads is still there for a one-off search.
    expect(root.querySelector('.find-downloads-button')).not.toBeNull();
  });

  it('sends a scene with a StashDB twin there, not to Stashboard’s Wanted', async () => {
    const scene = buildScene({
      source: 'FANSDB',
      requestable: false,
      stashdbSceneId: '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b',
    });
    const { fixture, catalogWants } = await renderScene(scene, true);
    expect(catalogWants.status).not.toHaveBeenCalled();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="catalog-want"]'),
    ).toBeNull();
  });

  it('links a JAVStash scene to the same scene on StashDB, to add it to Wanted', async () => {
    const twin = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
    const scene = buildScene({ source: 'JAVSTASH', requestable: false, stashdbSceneId: twin });
    const { fixture } = await renderScene(scene, true);
    const link = (fixture.nativeElement as HTMLElement).querySelector('.stashdb-twin a');
    expect(link?.getAttribute('href')).toBe(`/scene/${twin}?provider=STASHDB`);
  });

  it('has no StashDB link when the same scene isn’t known there', async () => {
    const { fixture } = await renderScene(
      buildScene({ source: 'JAVSTASH', requestable: false }),
      true,
    );
    expect((fixture.nativeElement as HTMLElement).querySelector('.stashdb-twin')).toBeNull();
  });

  it('points to Settings when Prowlarr isn’t set up', async () => {
    const scene = buildScene({ source: 'FANSDB', requestable: false });
    const { fixture } = await renderScene(scene, false);
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.find-downloads-button')).toBeNull();
    const hint = root.querySelector('.prowlarr-hint');
    expect(hint?.textContent).toContain('Whisparr can’t request this scene.');
    expect(hint?.querySelector('a')?.getAttribute('href')).toBe('/settings/integrations');
  });

  it('leaves Find downloads off for scenes Whisparr can request or that are in the library', async () => {
    const requestable = await renderScene(buildScene(), true);
    expect(requestable.fixture.nativeElement.querySelector('.find-downloads-button')).toBeNull();
    expect(requestable.fixture.nativeElement.querySelector('.prowlarr-hint')).toBeNull();
    TestBed.resetTestingModule();

    const inLibrary = await renderScene(
      buildScene({ source: 'FANSDB', requestable: false, status: { state: 'AVAILABLE' } }),
      true,
    );
    expect(inLibrary.fixture.nativeElement.querySelector('.find-downloads-button')).toBeNull();
  });

  it('shows the scene opened last, and doesn’t reload for a query change alone', async () => {
    const answers: Record<string, Subject<SceneDetails>> = {
      'scene-1': new Subject(),
      'scene-2': new Subject(),
    };
    const discoverService = {
      getSceneDetails: vi.fn((id: string) => answers[id]),
    };
    const params = new BehaviorSubject(convertToParamMap({ stashId: 'scene-1' }));
    const query = new BehaviorSubject(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [ScenePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: HiddenContentService,
          useValue: {
            ensureLoaded: vi.fn(),
            isHidden: vi.fn(() => false),
            hide: vi.fn(),
            unhide: vi.fn(),
          },
        },
        { provide: DiscoverService, useValue: discoverService },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: query,
            snapshot: { paramMap: convertToParamMap({ stashId: 'scene-1' }) },
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ScenePageComponent);
    fixture.detectChanges();

    params.next(convertToParamMap({ stashId: 'scene-2' }));
    answers['scene-2'].next(buildScene({ id: 'scene-2', title: 'Second Scene' }));
    answers['scene-2'].complete();
    answers['scene-1'].next(buildScene({ id: 'scene-1', title: 'First Scene' }));
    answers['scene-1'].complete();
    query.next(convertToParamMap({ returnTo: '/home' }));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Second Scene');
    expect(text).not.toContain('First Scene');
    expect(discoverService.getSceneDetails).toHaveBeenCalledTimes(2);
  });
});
