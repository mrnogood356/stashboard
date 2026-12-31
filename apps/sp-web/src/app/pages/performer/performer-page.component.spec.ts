import { HiddenContentService } from '../../core/api/hidden-content.service';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Observable, Subject, of, throwError } from 'rxjs';
import { DiscoverService } from '../../core/api/discover.service';
import {
  DiscoverItem,
  PerformerDetails,
  SceneFacets,
  StudioDetails,
} from '../../core/api/discover.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { PerformerPageComponent } from './performer-page.component';
import { joinTagNames } from '../../core/catalog/tag-names-param';
import { LocalLibraryService, LocalMatch } from '../../core/api/local-library.service';

function buildPerformer(overrides: Partial<PerformerDetails> = {}): PerformerDetails {
  return {
    id: 'performer-1',
    name: 'Performer One',
    disambiguation: null,
    aliases: [],
    gender: 'FEMALE',
    birthDate: null,
    deathDate: null,
    age: 28,
    ethnicity: null,
    country: 'US',
    eyeColor: null,
    hairColor: null,
    height: null,
    cupSize: null,
    bandSize: null,
    waistSize: null,
    hipSize: null,
    breastType: null,
    careerStartYear: null,
    careerEndYear: null,
    deleted: false,
    mergedIds: [],
    mergedIntoId: null,
    isFavorite: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-03-01',
    imageUrl: 'http://cdn.local/performer.jpg',
    images: [],
    ...overrides,
  };
}

function buildScene(overrides: Partial<DiscoverItem> = {}): DiscoverItem {
  return {
    id: 'scene-1',
    title: 'Performer Scene',
    description: 'Scene description',
    imageUrl: 'http://cdn.local/scene.jpg',
    cardImageUrl: 'http://cdn.local/scene-card.jpg',
    studioId: 'studio-1',
    studio: 'Studio One',
    studioImageUrl: 'http://cdn.local/studio.jpg',
    releaseDate: '2026-03-20',
    duration: 1800,
    type: 'SCENE',
    source: 'STASHDB',
    status: { state: 'NOT_REQUESTED' },
    requestable: true,
    ...overrides,
  };
}

describe('PerformerPageComponent', () => {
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
    scene: DiscoverItem = buildScene(),
    performer: PerformerDetails = buildPerformer(),
    details?: (id: string) => Observable<PerformerDetails>,
    facets?: () => Observable<SceneFacets>,
    extra: {
      items?: DiscoverItem[];
      libraryMatch?: LocalMatch | null;
      query?: Record<string, string>;
      studioDetails?: (id: string) => Observable<StudioDetails>;
    } = {},
  ) {
    const paramMap$ = new BehaviorSubject(convertToParamMap({ performerId: 'performer-1' }));
    const queryParamMap$ = new BehaviorSubject(convertToParamMap(extra.query ?? {}));
    const discoverService = {
      getPerformerFacets: vi.fn(
        facets ?? (() => of<SceneFacets>({ total: 0, scanned: 0, tags: [], studios: [] })),
      ),
      getPerformerDetails: details ? vi.fn(details) : vi.fn().mockReturnValue(of(performer)),
      getPerformerScenesFeed: vi.fn().mockReturnValue(
        of({
          total: 1,
          page: 1,
          perPage: 24,
          hasMore: false,
          hidden: 2,
          items: extra.items ?? [scene],
        }),
      ),
      searchPerformerStudios: vi.fn().mockReturnValue(of([])),
      searchSceneTags: vi.fn().mockReturnValue(of([])),
      getStudioDetails: vi.fn(extra.studioDetails ?? (() => throwError(() => new Error('no')))),
    };

    await TestBed.configureTestingModule({
      imports: [PerformerPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: HiddenContentService,
          useValue: {
            ensureLoaded: vi.fn(),
            isHidden: vi.fn(() => false),
            settings: () => null,
            hide: vi.fn(),
            unhide: vi.fn(),
          },
        },
        {
          provide: DiscoverService,
          useValue: discoverService,
        },
        {
          provide: LocalLibraryService,
          useValue: { byCatalogId: vi.fn(() => of(extra.libraryMatch ?? null)) },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            queryParamMap: queryParamMap$.asObservable(),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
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

    const fixture = TestBed.createComponent(PerformerPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, discoverService, paramMap$, queryParamMap$ };
  }

  async function renderPageWithRouter(
    facets: () => Observable<SceneFacets>,
    query: Record<string, string>,
  ) {
    const navigate = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    const view = await renderPage(buildScene(), buildPerformer(), undefined, facets, { query });
    return { ...view, router: { navigate } };
  }

  it('shows one photo at a time, with arrows and a swipe to the others', async () => {
    const images = ['a', 'b', 'c'].map((id) => ({ id, url: `http://cdn.local/${id}.jpg` }));
    const { fixture } = await renderPage(buildScene(), buildPerformer({ images } as never));
    const root = fixture.nativeElement as HTMLElement;
    const photo = () =>
      root.querySelector<HTMLImageElement>('[data-testid="performer-photo"] img')!.src;
    const count = () => root.querySelector('[data-testid="photo-count"]')!.textContent?.trim();

    expect(root.querySelectorAll('[data-testid="performer-photo"] img')).toHaveLength(1);
    expect(photo()).toContain('/a.jpg');
    expect(count()).toBe('1 / 3');

    (root.querySelector('[data-testid="photo-next"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(photo()).toContain('/b.jpg');
    (root.querySelector('[data-testid="photo-prev"]') as HTMLButtonElement).click();
    (root.querySelector('[data-testid="photo-prev"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    // Back from the first wraps round to the last.
    expect(photo()).toContain('/c.jpg');
    expect(count()).toBe('3 / 3');

    const swipe = (fromX: number, toX: number) => {
      const target = root.querySelector('[data-testid="performer-photo"]')!;
      for (const [type, x] of [
        ['pointerdown', fromX],
        ['pointerup', toX],
      ] as const) {
        const event = new Event(type) as PointerEvent;
        Object.defineProperties(event, {
          pointerType: { value: 'touch' },
          clientX: { value: x },
          clientY: { value: 100 },
        });
        target.dispatchEvent(event);
      }
      fixture.detectChanges();
    };
    swipe(200, 100);
    expect(photo()).toContain('/a.jpg');
    // A small move is a tap, not a swipe.
    swipe(200, 190);
    expect(photo()).toContain('/a.jpg');
  });

  it('carries on in the catalog the performer is in, when the link didn’t say', async () => {
    const navigate = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    const { fixture, discoverService } = await renderPage(buildScene(), {
      ...buildPerformer(),
      provider: 'FANSDB',
      fromOtherCatalog: true,
    });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        queryParams: { provider: 'FANSDB' },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      }),
    );
    // The scenes and their filters are asked again, now of FansDB.
    expect(discoverService.getPerformerScenesFeed).toHaveBeenCalledTimes(2);
    expect(discoverService.getPerformerFacets).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain(buildPerformer().name);
    navigate.mockRestore();
  });

  it('keeps the categories of the catalog it switched to when the first answer is late', async () => {
    const navigate = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    const facetAnswers: Subject<SceneFacets>[] = [];
    const { fixture } = await renderPage(
      buildScene(),
      { ...buildPerformer(), provider: 'FANSDB', fromOtherCatalog: true },
      undefined,
      () => {
        const answer = new Subject<SceneFacets>();
        facetAnswers.push(answer);
        return answer;
      },
    );
    await fixture.whenStable();
    expect(facetAnswers).toHaveLength(2);
    const page = fixture.componentInstance as unknown as {
      facets: () => SceneFacets | null;
      facetsLoading: () => boolean;
    };
    // The first catalog's answer, arriving late, is no longer listened to.
    facetAnswers[0].next({ total: 1, scanned: 1, tags: [], studios: [] });
    facetAnswers[0].complete();
    expect(page.facets()).toBeNull();
    expect(page.facetsLoading()).toBe(true);
    facetAnswers[1].next({ total: 2, scanned: 2, tags: [], studios: [] });
    facetAnswers[1].complete();
    expect(page.facets()?.total).toBe(2);
    expect(page.facetsLoading()).toBe(false);
    navigate.mockRestore();
  });

  it('ignores a late answer for the performer it has moved on from', async () => {
    const navigate = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    const answers = new Map<string, Subject<PerformerDetails>>();
    const { fixture, paramMap$ } = await renderPage(buildScene(), buildPerformer(), (id) => {
      const answer = new Subject<PerformerDetails>();
      answers.set(id, answer);
      return answer;
    });
    // On to performer 2 before performer 1's details arrive.
    paramMap$.next(convertToParamMap({ performerId: 'performer-2' }));
    fixture.detectChanges();
    // Performer 2 is still on its way: cancelling 1 doesn't end the loading.
    expect(
      (
        fixture.componentInstance as unknown as { loadingPerformer: () => boolean }
      ).loadingPerformer(),
    ).toBe(true);
    answers.get('performer-1')?.next({
      ...buildPerformer(),
      name: 'Old Performer',
      provider: 'FANSDB',
      fromOtherCatalog: true,
    });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).not.toContain('Old Performer');
    navigate.mockRestore();
  });

  it('does nothing more once closed while the catalog switch finishes', async () => {
    let finishSwitch: (done: boolean) => void = () => {};
    const navigate = vi
      .spyOn(Router.prototype, 'navigate')
      .mockReturnValue(new Promise<boolean>((resolve) => (finishSwitch = resolve)));
    const { fixture, discoverService } = await renderPage(buildScene(), {
      ...buildPerformer(),
      provider: 'FANSDB',
      fromOtherCatalog: true,
    });
    expect(navigate).toHaveBeenCalled();
    const scenesAsked = discoverService.getPerformerScenesFeed.mock.calls.length;
    const facetsAsked = discoverService.getPerformerFacets.mock.calls.length;

    fixture.destroy();
    finishSwitch(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(discoverService.getPerformerScenesFeed).toHaveBeenCalledTimes(scenesAsked);
    expect(discoverService.getPerformerFacets).toHaveBeenCalledTimes(facetsAsked);
    navigate.mockRestore();
  });

  it('stays in the catalog it asked when the performer is there', async () => {
    const navigate = vi.spyOn(Router.prototype, 'navigate');
    const { discoverService } = await renderPage();

    expect(navigate).not.toHaveBeenCalled();
    expect(discoverService.getPerformerScenesFeed).toHaveBeenCalledTimes(1);
    navigate.mockRestore();
  });

  it('shows no arrows for a performer with a single photo', async () => {
    const { fixture } = await renderPage(
      buildScene(),
      buildPerformer({ images: [{ id: 'a', url: 'http://cdn.local/a.jpg' }] } as never),
    );
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="photo-next"]')).toBeNull();
    expect(root.querySelector('[data-testid="photo-count"]')).toBeNull();
  });

  it('renders performer scenes with the shared scene card and keeps request handling on the page', async () => {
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
      title: 'Performer Scene',
      imageUrl: 'http://cdn.local/scene.jpg',
    });
  });

  it('offers no Request button for a scene from a browse-only provider', async () => {
    const { fixture } = await renderPage(buildScene({ requestable: false }));

    expect(fixture.nativeElement.querySelectorAll('app-scene-card')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('.request-cta')).toBeNull();
  });

  it("lists the performer's own categories with counts, ready to pick", async () => {
    const { fixture, discoverService } = await renderPage();
    discoverService.getPerformerFacets.mockReturnValue(
      of({
        total: 40,
        scanned: 40,
        tags: [
          { id: 't1', name: 'Outdoor', count: 30 },
          { id: 't2', name: 'POV', count: 12 },
        ],
        studios: [],
      }),
    );
    // Facets load with the performer: load it again with the counted ones.
    (fixture.componentInstance as any).loadFacets('performer-1');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    (root.querySelector('[data-testid="performer-category"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(
      Array.from(root.querySelectorAll('.filter-option')).map((row) =>
        row.textContent?.replace(/\s+/g, ''),
      ),
    ).toEqual(['Outdoor30', 'POV12']);

    (
      root.querySelector('[data-testid="performer-category-option-t2"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(discoverService.getPerformerScenesFeed).toHaveBeenLastCalledWith(
      'performer-1',
      1,
      24,
      expect.objectContaining({ tagIds: ['t2'] }),
    );
    expect(root.querySelector('[data-testid="performer-category"]')?.textContent).toContain('POV');
  });

  it('says how many scenes the hidden list left out, and shows them on request', async () => {
    const { fixture, discoverService } = await renderPage();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).toContain('Hiding 2 scenes');
    expect(discoverService.getPerformerScenesFeed.mock.calls[0][3]).toEqual(
      expect.objectContaining({ showHidden: false }),
    );

    (root.querySelector('[data-testid="hidden-count"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(discoverService.getPerformerScenesFeed).toHaveBeenLastCalledWith(
      'performer-1',
      1,
      24,
      expect.objectContaining({ showHidden: true }),
    );
  });

  it('switches to the performer’s page in your library, and names the catalog', async () => {
    const { fixture } = await renderPage(
      buildScene(),
      buildPerformer({ provider: 'STASHDB' } as never),
      undefined,
      undefined,
      { libraryMatch: { id: '42', name: 'Performer One', sceneCount: 7 } },
    );
    const root = fixture.nativeElement as HTMLElement;

    const mine = root.querySelector<HTMLAnchorElement>(
      'a[data-testid="collection-switch-library"]',
    );
    expect(mine?.textContent).toContain('Your library · 7');
    expect(mine?.getAttribute('href')).toBe('/library/performer/42');
    expect(root.querySelector('[aria-current="page"]')?.textContent).toContain('All on StashDB');
  });

  it('only names the catalog when the performer isn’t in your library', async () => {
    const { fixture } = await renderPage(
      buildScene(),
      buildPerformer({ provider: 'FANSDB' } as never),
    );
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="collection-switch"]')).toBeNull();
    expect(root.querySelector('[data-testid="collection-source"]')?.textContent).toContain(
      'Scenes from FansDB',
    );
  });

  it('shows only the scenes you don’t have with Not in your library', async () => {
    const { fixture } = await renderPage(buildScene(), buildPerformer(), undefined, undefined, {
      items: [
        buildScene({ id: 'have', title: 'One you have', status: { state: 'AVAILABLE' } }),
        buildScene({ id: 'want', title: 'One you don’t' }),
      ],
    });
    const root = fixture.nativeElement as HTMLElement;
    const titles = () =>
      Array.from(root.querySelectorAll('app-scene-card')).map((card) => card.textContent ?? '');
    expect(titles()).toHaveLength(2);

    const toggle = root.querySelector<HTMLButtonElement>('[data-testid="performer-missing-only"]')!;
    toggle.click();
    fixture.detectChanges();

    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toHaveLength(1);
    expect(titles()[0]).toContain('One you don’t');
  });

  it('opens on one studio’s scenes from that studio’s list, named in the Studio chip', async () => {
    const { fixture, discoverService } = await renderPage(
      buildScene(),
      buildPerformer(),
      undefined,
      () =>
        of<SceneFacets>({
          total: 4,
          scanned: 4,
          tags: [],
          studios: [{ id: 'studio-1', name: 'Studio One', count: 4 }],
        }),
      { query: { studios: 'studio-1' } },
    );
    const root = fixture.nativeElement as HTMLElement;

    expect(discoverService.getPerformerScenesFeed).toHaveBeenLastCalledWith(
      'performer-1',
      1,
      24,
      expect.objectContaining({ studioIds: ['studio-1'] }),
    );
    expect(root.querySelector('[data-testid="performer-studio"]')?.textContent).toContain(
      'Studio One',
    );
    expect(root.querySelector('[data-testid="performer-studio"]')?.textContent).not.toContain(
      'studio-1',
    );
  });

  it('names a studio the facets miss, so its chip doesn’t show the id', async () => {
    const { fixture, discoverService } = await renderPage(
      buildScene(),
      buildPerformer(),
      undefined,
      undefined,
      {
        query: { studios: 'studio-old' },
        studioDetails: (id) => of({ id, name: 'Old Studio' } as StudioDetails),
      },
    );
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();

    expect(discoverService.getStudioDetails.mock.calls[0][0]).toBe('studio-old');
    expect(root.querySelector('[data-testid="performer-studio"]')?.textContent).toContain(
      'Old Studio',
    );
  });

  it('shows a picked category by its name after a reload, not its id', async () => {
    // The address keeps the names with the ids.
    const { fixture } = await renderPage(buildScene(), buildPerformer(), undefined, undefined, {
      query: { tags: 'tag-1', tagNames: joinTagNames(['Outdoor']) },
    });
    const chip = () =>
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="performer-category"]')
        ?.textContent;
    expect(chip()).toContain('Outdoor');
    expect(chip()).not.toContain('tag-1');
  });

  it('names a category from an older address once the performer’s categories load', async () => {
    const facets$ = new Subject<SceneFacets>();
    const { fixture } = await renderPageWithRouter(() => facets$, { tags: 'tag-1' });
    const chip = () =>
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="performer-category"]')
        ?.textContent;
    // No name yet: the old address only carries the id.
    expect(chip()).toContain('tag-1');

    facets$.next({
      total: 3,
      scanned: 3,
      tags: [{ id: 'tag-1', name: 'Outdoor', count: 3 }],
      studios: [],
    });
    facets$.complete();
    fixture.detectChanges();

    expect(chip()).toContain('Outdoor');
    expect(chip()).not.toContain('tag-1');
  });

  it('picks the performer’s scenes with the box on each card, and requests them', async () => {
    const { fixture } = await renderPage(buildScene(), buildPerformer(), undefined, undefined, {
      items: [buildScene({ id: 'p-1', title: 'One' }), buildScene({ id: 'p-2', title: 'Two' })],
    });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).toBeNull();
    (root.querySelector('[data-testid="scenes-pick-p-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="scenes-bulk-run"]')?.textContent).toContain(
      'Request 1',
    );
  });

  it('names a studio picked after the facets failed to load', async () => {
    const { fixture, discoverService, queryParamMap$ } = await renderPage(
      buildScene(),
      buildPerformer(),
      undefined,
      () => throwError(() => new Error('facets down')),
      { studioDetails: (id) => of({ id, name: 'Old Studio' } as StudioDetails) },
    );
    expect(discoverService.getStudioDetails).not.toHaveBeenCalled();

    queryParamMap$.next(convertToParamMap({ studios: 'studio-old' }));
    fixture.detectChanges();

    expect(discoverService.getStudioDetails.mock.calls[0][0]).toBe('studio-old');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="performer-studio"]')
        ?.textContent,
    ).toContain('Old Studio');
  });

  it('keeps a looked-up studio name when Back brings a cleared studio back', async () => {
    const { fixture, discoverService, queryParamMap$ } = await renderPage(
      buildScene(),
      buildPerformer({ provider: 'FANSDB' }),
      undefined,
      undefined,
      {
        query: { studios: 'studio-old' },
        studioDetails: (id) => of({ id, name: 'Old Studio' } as StudioDetails),
      },
    );
    const chip = () =>
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="performer-studio"]')
        ?.textContent ?? '';
    fixture.detectChanges();
    expect(chip()).toContain('Old Studio');
    // The page's current catalog, as the facets use: none named here.
    expect(discoverService.getStudioDetails).toHaveBeenCalledWith('studio-old');

    queryParamMap$.next(convertToParamMap({}));
    fixture.detectChanges();
    queryParamMap$.next(convertToParamMap({ studios: 'studio-old' }));
    fixture.detectChanges();

    expect(chip()).toContain('Old Studio');
    expect(discoverService.getStudioDetails).toHaveBeenCalledTimes(1);
  });

  it('asks for a studio name again when the first lookup failed', async () => {
    let calls = 0;
    const { fixture, discoverService, queryParamMap$ } = await renderPage(
      buildScene(),
      buildPerformer(),
      undefined,
      undefined,
      {
        query: { studios: 'studio-old' },
        studioDetails: (id) =>
          ++calls === 1
            ? throwError(() => new Error('busy'))
            : of({ id, name: 'Old Studio' } as StudioDetails),
      },
    );
    const chip = () =>
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="performer-studio"]')
        ?.textContent ?? '';
    fixture.detectChanges();
    expect(chip()).toContain('studio-old');

    queryParamMap$.next(convertToParamMap({}));
    fixture.detectChanges();
    queryParamMap$.next(convertToParamMap({ studios: 'studio-old' }));
    fixture.detectChanges();

    expect(discoverService.getStudioDetails).toHaveBeenCalledTimes(2);
    expect(chip()).toContain('Old Studio');
  });
});
