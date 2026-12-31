import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoverService } from '../../core/api/discover.service';
import { LibraryService } from '../../core/api/library.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { HideOwnedService } from '../../core/preferences/hide-owned.service';
import { SearchPageComponent } from './search-page.component';

describe('SearchPageComponent', () => {
  let discover: Record<string, ReturnType<typeof vi.fn>>;
  let library: Record<string, ReturnType<typeof vi.fn>>;
  let local: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    localStorage.removeItem('stashboard.recentSearches');
    discover = {
      searchScenes: vi.fn().mockReturnValue(throwError(() => new Error('catalog down'))),
      getPerformersFeed: vi.fn().mockReturnValue(
        of({
          total: 1,
          page: 1,
          perPage: 12,
          hasMore: false,
          items: [
            {
              id: 'c1',
              name: 'Ana Catalog',
              gender: null,
              sceneCount: 3,
              isFavorite: false,
              imageUrl: null,
              cardImageUrl: null,
            },
          ],
        }),
      ),
      getStudiosFeed: vi
        .fn()
        .mockReturnValue(of({ total: 0, page: 1, perPage: 12, hasMore: false, items: [] })),
    };
    library = {
      getScenesFeed: vi.fn().mockReturnValue(
        of({
          total: 30,
          page: 1,
          perPage: 12,
          hasMore: true,
          latestSyncAt: null,
          items: [
            {
              id: '5',
              activeCatalogSceneId: null,
              title: 'Pier Scene',
              description: null,
              imageUrl: null,
              cardImageUrl: null,
              studioId: null,
              studio: null,
              studioImageUrl: null,
              performerNames: [],
              releaseDate: null,
              duration: null,
              localCreatedAt: null,
              type: 'SCENE',
              source: 'STASH',
              viewUrl: '',
            },
          ],
        }),
      ),
    };
    local = {
      search: vi.fn().mockReturnValue(
        of({
          performers: [
            { id: 'p1', name: 'Ana Rivers', imageUrl: null, sceneCount: 9, favorite: true },
          ],
          studios: [],
        }),
      ),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function render() {
    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SearchPageComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('searches the library and catalog together, and a failing source does not block the rest', async () => {
    vi.useFakeTimers();
    const { fixture, root } = await render();

    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'ana';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    fixture.detectChanges();

    expect(library['getScenesFeed']).toHaveBeenCalledWith(1, 12, { query: 'ana' });
    expect(discover['searchScenes']).toHaveBeenCalledWith('ana', 1, 12, false);
    expect(root.textContent).toContain('Pier Scene');
    expect(root.textContent).toContain('See all 30');
    expect(root.textContent).toContain('Ana Rivers');
    expect(root.textContent).toContain('Ana Catalog');
    // The catalog's scenes failed: said so, not just left out.
    expect(root.querySelector('[data-testid="search-catalog-failed"]')?.textContent).toContain(
      'couldn’t be searched',
    );
    expect(root.querySelector('a.person')?.getAttribute('href')).toContain('/library/performer/p1');
  });

  it('coming back to a search shows its results at once, without searching again or opening the keyboard', async () => {
    vi.useFakeTimers();
    // Every source answers: only then are the results kept for coming back.
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const first = await render();
    const input = first.root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'pier';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    first.fixture.detectChanges();
    expect(first.root.textContent).toContain('Pier Scene');
    first.fixture.destroy();
    TestBed.resetTestingModule();
    library['getScenesFeed'].mockClear();

    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    await TestBed.inject(Router).navigateByUrl('/?q=pier');
    const fixture = TestBed.createComponent(SearchPageComponent);
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Pier Scene');
    vi.advanceTimersByTime(400);
    expect(library['getScenesFeed']).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(root.querySelector('input[type="search"]'));
    (root as HTMLElement).remove();
  });

  it('shows the scope the link asks for when coming back to the same words', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const first = await render();
    const input = first.root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'pier';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    first.fixture.detectChanges();
    (first.root.querySelector('[data-testid="search-scope-library"]') as HTMLButtonElement).click();
    first.fixture.detectChanges();
    first.fixture.destroy();
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    await TestBed.inject(Router).navigateByUrl('/?q=pier&in=catalog');
    const fixture = TestBed.createComponent(SearchPageComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      root.querySelector('[data-testid="search-scope-catalog"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(root.textContent).not.toContain('Pier Scene');
  });

  it('still explains an empty catalog list when every scene there is one you have', async () => {
    const owned = { ...catalogScene('a'), localSceneId: 'l1', status: { state: 'AVAILABLE' } };
    discover['searchScenes'] = vi.fn(() =>
      of({ total: 1, page: 1, perPage: 12, hasMore: false, hidden: 0, items: [owned] }),
    );
    TestBed.overrideProvider(HideOwnedService, {
      useValue: { filter: () => [], hideOwned: () => true },
    });
    const { root } = await search('ana');
    expect(root.querySelector('[data-testid="search-see-all-catalog"]')).not.toBeNull();
    expect(root.querySelector('app-owned-note')).not.toBeNull();
  });

  it('searches again on coming back when a source failed, and keeps the kind you picked', async () => {
    vi.useFakeTimers();
    // The catalog's scenes fail (the default here): nothing kept for coming back.
    const first = await render();
    const input = first.root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'failed words';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    first.fixture.destroy();
    TestBed.resetTestingModule();
    library['getScenesFeed'].mockClear();
    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    await TestBed.inject(Router).navigateByUrl('/?q=failed%20words');
    const again = TestBed.createComponent(SearchPageComponent);
    again.detectChanges();
    vi.advanceTimersByTime(350);
    expect(library['getScenesFeed']).toHaveBeenCalledWith(1, 12, { query: 'failed words' });
  });

  it('says when the hidden list left catalog scenes out, and shows them on request', async () => {
    vi.useFakeTimers();
    const scene = {
      id: 'cat-1',
      title: 'Catalog Scene',
      description: null,
      imageUrl: null,
      cardImageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      releaseDate: null,
      duration: null,
      type: 'SCENE',
      source: 'STASHDB',
      status: { state: 'NOT_REQUESTED' },
      requestable: true,
      localSceneId: null,
    };
    discover['searchScenes'] = vi.fn(
      (_query: string, _page: number, _perPage: number, showHidden: boolean) =>
        of(
          showHidden
            ? { total: 3, page: 1, perPage: 12, hasMore: false, hidden: 0, items: [scene, scene] }
            : { total: 3, page: 1, perPage: 12, hasMore: false, hidden: 3, items: [] },
        ),
    );
    const { fixture, root } = await render();

    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'ana';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    fixture.detectChanges();

    // Everything from the catalog was hidden: say so instead of hiding the section.
    expect(root.querySelector('[data-testid="search-scenes"]')).not.toBeNull();
    expect(root.textContent).toContain('Hiding 3 scenes');

    (root.querySelector('[data-testid="hidden-count"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(discover['searchScenes']).toHaveBeenLastCalledWith('ana', 1, 12, true);
    expect(root.textContent).toContain('Showing hidden scenes');
    expect(root.textContent).toContain('Catalog Scene');
  });

  it('picks catalog scenes in the results with the box on each card', async () => {
    vi.useFakeTimers();
    const scene = (id: string, requestable: boolean) => ({
      id,
      title: `Scene ${id}`,
      description: null,
      imageUrl: null,
      cardImageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      releaseDate: null,
      duration: null,
      type: 'SCENE',
      source: 'STASHDB',
      status: { state: requestable ? 'NOT_REQUESTED' : 'AVAILABLE' },
      requestable,
      localSceneId: null,
    });
    discover['searchScenes'] = vi.fn(() =>
      of({
        total: 2,
        page: 1,
        perPage: 12,
        hasMore: false,
        hidden: 0,
        items: [scene('cat-1', true), scene('cat-2', false)],
      }),
    );
    const { fixture, root } = await render();
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'ana';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    fixture.detectChanges();

    // One you can request has a box; one you have doesn't.
    expect(root.querySelector('[data-testid="scenes-pick-cat-2"]')).toBeNull();
    (root.querySelector('[data-testid="scenes-pick-cat-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="scenes-bulk-run"]')?.textContent).toContain(
      'Request 1',
    );

    // Hidden by a filter or by My library: the bar goes, so nothing unseen gets requested.
    (root.querySelector('[data-testid="search-filter-performers"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).toBeNull();
    (root.querySelector('[data-testid="search-filter-all"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).not.toBeNull();
    (root.querySelector('[data-testid="search-scope-library"]') as HTMLButtonElement).click();
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="scenes-bulk-bar"]')).toBeNull();
  });

  it('says the catalog failed, not that nothing was found, when nothing came back', async () => {
    library['getScenesFeed'] = vi.fn().mockReturnValue(of({ total: 0, items: [] }));
    local['search'] = vi.fn().mockReturnValue(of({ performers: [], studios: [] }));
    discover['getPerformersFeed'] = vi.fn().mockReturnValue(of({ total: 0, items: [] }));
    const { root } = await search('zzz');

    expect(root.querySelector('[data-testid="search-catalog-failed"]')).not.toBeNull();
    expect(root.textContent).not.toContain('Nothing found');
  });

  it('clears or sets the catalog failure when hidden scenes are reloaded', async () => {
    const empty = { total: 3, page: 1, perPage: 12, hasMore: false, hidden: 3, items: [] };
    discover['searchScenes'] = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('down')))
      .mockReturnValueOnce(of(empty))
      .mockReturnValueOnce(throwError(() => new Error('down again')));
    const { fixture, root } = await search('ana');
    const failed = () => root.querySelector('[data-testid="search-catalog-failed"]');
    const component = fixture.componentInstance as unknown as {
      onShowHiddenChanged(show: boolean): void;
    };
    expect(failed()).not.toBeNull();

    component.onShowHiddenChanged(true);
    fixture.detectChanges();
    expect(failed()).toBeNull();

    component.onShowHiddenChanged(false);
    fixture.detectChanges();
    expect(failed()).not.toBeNull();
  });

  async function search(text: string) {
    vi.useFakeTimers();
    const rendered = await render();
    const input = rendered.root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    rendered.fixture.detectChanges();
    return rendered;
  }

  const catalogScene = (id: string) => ({
    id,
    title: `Catalog ${id}`,
    description: null,
    imageUrl: null,
    cardImageUrl: null,
    studioId: null,
    studio: null,
    studioImageUrl: null,
    releaseDate: null,
    duration: null,
    type: 'SCENE',
    source: 'STASHDB',
    status: { state: 'NOT_REQUESTED' },
    requestable: true,
    localSceneId: null,
  });

  it('links each section that has more results to the full list, with the query', async () => {
    discover['searchScenes'] = vi.fn(() =>
      of({
        total: 1234,
        page: 1,
        perPage: 12,
        hasMore: true,
        hidden: 0,
        items: [catalogScene('a'), catalogScene('b')],
      }),
    );
    discover['getPerformersFeed'] = vi.fn(() =>
      of({
        total: 40,
        page: 1,
        perPage: 12,
        hasMore: true,
        items: [
          {
            id: 'c1',
            name: 'Ana Catalog',
            gender: null,
            sceneCount: 3,
            isFavorite: false,
            imageUrl: null,
            cardImageUrl: null,
          },
        ],
      }),
    );
    discover['getStudiosFeed'] = vi.fn(() =>
      of({
        total: 1,
        page: 1,
        perPage: 12,
        hasMore: false,
        items: [{ id: 'st1', name: 'Ana Studio', imageUrl: null }],
      }),
    );
    const { root } = await search('ana lee');
    const link = (id: string) => root.querySelector<HTMLAnchorElement>(`[data-testid="${id}"]`);

    expect(link('search-see-all-library')?.textContent).toContain('See all 30');
    expect(link('search-see-all-library')?.getAttribute('href')).toBe('/library?query=ana%20lee');

    expect(link('search-see-all-catalog')?.textContent).toContain('See all 1,234');
    expect(link('search-see-all-catalog')?.getAttribute('href')).toBe('/scenes?q=ana%20lee');

    expect(link('search-see-all-performers-catalog')?.textContent).toContain('See all 40');
    expect(link('search-see-all-performers-catalog')?.getAttribute('href')).toBe(
      '/performers?q=ana%20lee',
    );
    // Your library's performers: the Performers page, In my library.
    expect(link('search-see-all-performers-library')?.textContent?.trim()).toBe('See all');
    expect(link('search-see-all-performers-library')?.getAttribute('href')).toBe(
      '/performers?q=ana%20lee&lib=1',
    );
    // Shown even when every match is already here, so there's always a way on.
    expect(link('search-see-all-studios-catalog')?.textContent).toContain('See all 1');

    // Each list says where it's from, next to its link.
    expect(
      link('search-see-all-catalog')?.closest('.block-head')?.querySelector('h3')?.textContent,
    ).toContain('On StashDB');
    expect(
      link('search-see-all-library')?.closest('.block-head')?.querySelector('h3')?.textContent,
    ).toContain('In your library');
  });

  it('keeps hidden scenes showing when the catalog "See all" opens Scenes', async () => {
    discover['searchScenes'] = vi.fn(() =>
      of({ total: 50, page: 1, perPage: 12, hasMore: true, hidden: 2, items: [catalogScene('a')] }),
    );
    const { fixture, root } = await search('ana');
    (root.querySelector('[data-testid="hidden-count"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(root.querySelector('[data-testid="search-see-all-catalog"]')?.getAttribute('href')).toBe(
      '/scenes?q=ana&showHidden=1',
    );
  });

  it('lists your library’s and the catalog’s entries apart, each opening its own page', async () => {
    local['search'] = vi.fn().mockReturnValue(
      of({
        performers: [
          {
            id: 'p1',
            name: 'Ana Catalog',
            imageUrl: null,
            sceneCount: 9,
            favorite: false,
            catalogIds: ['c1'],
          },
        ],
        studios: [],
      }),
    );
    const { root } = await search('Ana Catalog');

    const lists = root.querySelectorAll('[data-testid="search-performers"] .source');
    expect(lists[0].querySelector('h3')?.textContent).toContain('In your library');
    expect(lists[0].querySelector('a.person')?.getAttribute('href')).toContain(
      '/library/performer/p1',
    );
    expect(lists[0].querySelector('a.person')?.textContent).toContain('9 scenes');
    expect(lists[1].querySelector('h3')?.textContent).toContain('On StashDB');
    expect(lists[1].querySelector('a.person')?.getAttribute('href')).toContain('/performer/c1');
    expect(lists[1].querySelector('a.person')?.textContent).toContain(
      '3 scenes · 9 in your library',
    );
    // Named exactly: shown first, larger, saying where it opens.
    const top = root.querySelector('[data-testid="search-top-result"]');
    expect(top?.textContent).toContain('Performer · StashDB');
    expect(top?.textContent).toContain('In library');
  });

  it('looks only in your library or only on the catalog, and offers the other when empty', async () => {
    const { fixture, root } = await search('ana');
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');

    (root.querySelector('[data-testid="search-scope-library"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Ana Rivers');
    expect(root.textContent).not.toContain('Ana Catalog');
    expect(root.querySelector('[data-testid="search-catalog-failed"]')).toBeNull();
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { in: 'library', provider: null } }),
    );

    (root.querySelector('[data-testid="search-scope-catalog"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Ana Catalog');
    expect(root.textContent).not.toContain('Ana Rivers');
    expect(root.textContent).not.toContain('Pier Scene');
  });

  /** The page with JAVStash ready next to StashDB, searched for `text`. */
  async function searchWithCatalogs(text: string) {
    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SearchPageComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/catalog/providers')
      .flush({
        instance: 'STASHDB',
        available: [
          { key: 'STASHDB', label: 'StashDB', browseOnly: false },
          { key: 'JAVSTASH', label: 'JAVStash', browseOnly: true },
        ],
      });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();
    const tab = (id: string) =>
      root.querySelector<HTMLButtonElement>(`[data-testid="search-scope-${id}"]`)!;
    return { fixture, root, tab };
  }

  it('searches another catalog on its own tab, and its scenes open on it', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(
      of({
        items: [{ ...catalogScene('j1'), studioId: 'st1', studio: 'Studio One' }],
        total: 1,
        hidden: 0,
      }),
    );
    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SearchPageComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/catalog/providers')
      .flush({
        instance: 'STASHDB',
        available: [
          { key: 'STASHDB', label: 'StashDB', browseOnly: false },
          { key: 'JAVSTASH', label: 'JAVStash', browseOnly: true },
        ],
      });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'dbif';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();
    const calls = () => discover['searchScenes'].mock.calls.length;
    const before = calls();
    expect(before).toBeGreaterThan(0);

    const tab = root.querySelector<HTMLButtonElement>(
      '[data-testid="search-scope-catalog-javstash"]',
    );
    expect(tab?.textContent).toContain('JAVStash');
    tab!.click();
    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();

    const router = TestBed.inject(Router);
    expect(router.url).toContain('provider=JAVSTASH');
    expect(router.url).toContain('in=catalog');
    // Its searches go to JAVStash, and so do the scenes opened from them.
    expect(TestBed.inject(CatalogBrowseService).providerForRequest()).toBe('JAVSTASH');
    expect(calls()).toBeGreaterThan(before);
    const onJavstash = calls();
    expect(tab!.getAttribute('aria-pressed')).toBe('true');
    expect(
      root.querySelector('[data-testid="search-scope-catalog"]')?.getAttribute('aria-pressed'),
    ).toBe('false');
    expect(root.textContent).toContain('On JAVStash');
    expect(root.textContent).not.toContain('On StashDB');
    // A JAVStash result opens on JAVStash, a new tab included.
    expect(root.querySelector('a.person[href*="/performer/c1"]')?.getAttribute('href')).toContain(
      'provider=JAVSTASH',
    );
    expect(root.querySelector('a[href*="/scene/j1"]')?.getAttribute('href')).toContain(
      'provider=JAVSTASH',
    );
    expect(root.querySelector('a[href*="/studio/st1"]')?.getAttribute('href')).toContain(
      'provider=JAVSTASH',
    );

    (root.querySelector('[data-testid="search-scope-all"]') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();
    expect(router.url).not.toContain('provider=');
    expect(TestBed.inject(CatalogBrowseService).providerForRequest()).toBeNull();
    fixture.detectChanges();
    expect(
      root.querySelector('a.person[href*="/performer/c1"]')?.getAttribute('href'),
    ).not.toContain('provider=');
    expect(root.querySelector('a[href*="/scene/j1"]')?.getAttribute('href')).not.toContain(
      'provider=',
    );
    // Your library's scenes open in your library, never on a catalog.
    const libraryLinks = [...root.querySelectorAll('a[href*="/library"]')];
    expect(libraryLinks.length).toBeGreaterThan(0);
    expect(libraryLinks.map((link) => link.getAttribute('href')).join(' ')).not.toContain(
      'provider=',
    );
    expect(calls()).toBeGreaterThan(onJavstash);
  });

  it('comes back to the first catalog’s results when switched there and back quickly', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const { fixture, root, tab } = await searchWithCatalogs('ana');
    expect(root.textContent).toContain('Ana Catalog');

    tab('catalog-javstash').click();
    tab('catalog').click();
    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();

    expect(root.textContent).not.toContain('Searching…');
    expect(root.textContent).toContain('Ana Catalog');
    expect(root.textContent).toContain('On StashDB');
  });

  it('drops the first catalog’s late answer once another is picked', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const late = new Subject<unknown>();
    const performers = discover['getPerformersFeed'];
    const javstash = {
      total: 1,
      page: 1,
      perPage: 12,
      hasMore: false,
      items: [{ ...performerOf('j1', 'Jav Person') }],
    };
    discover['getPerformersFeed'] = vi.fn().mockReturnValueOnce(late).mockReturnValue(of(javstash));
    const { fixture, root, tab } = await searchWithCatalogs('ana');

    tab('catalog-javstash').click();
    late.next({
      total: 1,
      page: 1,
      perPage: 12,
      hasMore: false,
      items: [performerOf('c1', 'Ana Catalog')],
    });
    late.complete();
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Ana Catalog');

    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();
    expect(root.textContent).toContain('Jav Person');
    expect(root.textContent).not.toContain('Ana Catalog');
    discover['getPerformersFeed'] = performers;
  });

  it('doesn’t keep an unanswered catalog’s empty page for coming back', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const { fixture, tab } = await searchWithCatalogs('anb');
    const pending = new Subject<never>();
    discover['getPerformersFeed'].mockReturnValue(pending);

    tab('catalog-javstash').click();
    // Pressed again before it answers, then left.
    tab('catalog-javstash').click();
    await vi.advanceTimersByTimeAsync(0);
    const url = TestBed.inject(Router).url;
    fixture.destroy();
    TestBed.resetTestingModule();
    discover['getPerformersFeed'].mockClear();

    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    await TestBed.inject(Router).navigateByUrl(url);
    const again = TestBed.createComponent(SearchPageComponent);
    again.detectChanges();
    await vi.advanceTimersByTimeAsync(350);
    // Asked again, not shown as if JAVStash had answered.
    expect(discover['getPerformersFeed']).toHaveBeenCalled();
  });

  it('keeps an answer for the catalog the link names when the catalog list loads meanwhile', async () => {
    vi.useFakeTimers();
    discover['searchScenes'].mockReturnValue(of({ items: [], total: 0, hidden: 0 }));
    const late = new Subject<unknown>();
    const performers = discover['getPerformersFeed'];
    discover['getPerformersFeed'] = vi
      .fn()
      .mockReturnValueOnce(late)
      .mockReturnValue(of({ total: 0, page: 1, perPage: 12, hasMore: false, items: [] }));
    await TestBed.configureTestingModule({
      imports: [SearchPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DiscoverService, useValue: discover },
        { provide: LibraryService, useValue: library },
        { provide: LocalLibraryService, useValue: local },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    await TestBed.inject(Router).navigateByUrl('/?q=zqx&in=catalog&provider=STASHDB');
    const fixture = TestBed.createComponent(SearchPageComponent);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(350);

    // StashDB turns out to be the instance's catalog while it's asked.
    TestBed.inject(HttpTestingController)
      .expectOne('/api/catalog/providers')
      .flush({
        instance: 'STASHDB',
        available: [
          { key: 'STASHDB', label: 'StashDB', browseOnly: false },
          { key: 'JAVSTASH', label: 'JAVStash', browseOnly: true },
        ],
      });
    late.next({
      total: 1,
      page: 1,
      perPage: 12,
      hasMore: false,
      items: [performerOf('z1', 'Zqx One')],
    });
    late.complete();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Searching…');
    expect(root.textContent).toContain('Zqx One');
    discover['getPerformersFeed'] = performers;
  });

  it('says nothing is in your library and offers the catalog’s results', async () => {
    library['getScenesFeed'] = vi
      .fn()
      .mockReturnValue(
        of({ total: 0, page: 1, perPage: 12, hasMore: false, latestSyncAt: null, items: [] }),
      );
    local['search'] = vi.fn().mockReturnValue(of({ performers: [], studios: [] }));
    const { fixture, root } = await search('ana');

    (root.querySelector('[data-testid="search-scope-library"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="search-empty"]')?.textContent).toContain(
      'Nothing in your library for “ana”',
    );
    const offer = root.querySelector<HTMLButtonElement>('[data-testid="search-elsewhere"]');
    expect(offer?.textContent).toContain('1 found on StashDB');
    offer!.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Ana Catalog');
  });

  it('shows only scenes, performers or studios when you pick one', async () => {
    const { fixture, root } = await search('ana');
    const chip = (id: string) =>
      root.querySelector<HTMLButtonElement>(`[data-testid="search-filter-${id}"]`)!;
    expect(chip('performers').textContent).toContain('2');
    expect(chip('studios').disabled).toBe(true);

    chip('performers').click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="search-scenes"]')).toBeNull();
    expect(root.querySelectorAll('[data-testid="search-performer"]').length).toBe(2);
    expect(root.querySelector('.people')?.classList).toContain('expanded');

    chip('scenes').click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="search-performers"]')).toBeNull();
    expect(root.textContent).toContain('Pier Scene');
  });

  it('goes back to All when the kind you picked has nothing for new words', async () => {
    const { fixture, root } = await search('ana');
    root.querySelector<HTMLButtonElement>('[data-testid="search-filter-performers"]')!.click();
    fixture.detectChanges();

    local['search'] = vi.fn().mockReturnValue(of({ performers: [], studios: [] }));
    discover['getPerformersFeed'] = vi.fn().mockReturnValue(of({ total: 0, items: [] }));
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'pier';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    fixture.detectChanges();

    expect(
      root.querySelector('[data-testid="search-filter-all"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(root.textContent).toContain('Pier Scene');
  });

  it('remembers searches you act on and lets you clear them', async () => {
    vi.useFakeTimers();
    const { fixture, root } = await render();
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'pier';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(350);
    root.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(JSON.parse(localStorage.getItem('stashboard.recentSearches') ?? '[]')).toEqual(['pier']);

    (fixture.componentInstance as unknown as { clear(): void }).clear();
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(root.textContent).toContain('Recent');
    expect(root.textContent).toContain('pier');
  });
});

function performerOf(id: string, name: string) {
  return {
    id,
    name,
    gender: null,
    sceneCount: 3,
    isFavorite: false,
    imageUrl: null,
    cardImageUrl: null,
  };
}
