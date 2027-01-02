import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryService } from '../../core/api/library.service';
import { LocalLibraryService, LocalSceneCard } from '../../core/api/local-library.service';
import { LocalCollectionPageComponent } from './local-collection-page.component';
import { HttpErrorResponse } from '@angular/common/http';
import { DiscoverService } from '../../core/api/discover.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { FollowsApiService } from '../../core/api/follows.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

function card(id: string, playCount = 0): LocalSceneCard {
  return {
    id,
    title: `Scene ${id}`,
    imageUrl: null,
    cardImageUrl: null,
    studioId: null,
    studio: null,
    studioImageUrl: null,
    releaseDate: '2025-01-01',
    duration: 600,
    playCount,
    progress: null,
    type: 'SCENE',
    source: 'STASH',
  };
}

const NO_NARROWING = { tagIds: [], studioIds: [] };

/** Opens the Sort chip's list and picks a sort by its name. */
function pickSort(fixture: { detectChanges(): void }, root: HTMLElement, label: string): void {
  root.querySelector<HTMLButtonElement>('[data-testid="collection-sort"]')!.click();
  fixture.detectChanges();
  Array.from(root.querySelectorAll<HTMLButtonElement>('.filter-option'))
    .find((button) => button.textContent?.includes(label))!
    .click();
  fixture.detectChanges();
}

describe('LocalCollectionPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(
    kind: 'performer' | 'studio',
    query: Record<string, string> = {},
    overrides: { performer?: object; providers?: unknown[] } = {},
  ) {
    const libraryOptions = {
      searchTags: vi.fn().mockReturnValue(
        of([
          { id: 't1', name: 'Outdoor', count: 12 },
          { id: 't2', name: 'POV', count: 5 },
        ]),
      ),
      searchStudios: vi.fn().mockReturnValue(
        of([
          { id: 's1', name: 'Harbor Light', count: 20 },
          { id: 's3', name: 'Low Tide', count: 10 },
        ]),
      ),
    };
    const library = {
      performer: vi.fn().mockReturnValue(
        of({
          id: 'p1',
          name: 'Ana Rivers',
          disambiguation: null,
          gender: 'FEMALE',
          birthdate: null,
          country: 'US',
          details: null,
          favorite: false,
          imageUrl: '/img',
          sceneCount: 30,
          ...overrides.performer,
        }),
      ),
      studio: vi.fn().mockReturnValue(
        of({
          id: 's1',
          name: 'Harbor Light',
          favorite: true,
          imageUrl: null,
          sceneCount: 3,
          parent: null,
          children: [{ id: 's2', name: 'Harbor Nights' }],
        }),
      ),
      performerScenes: vi.fn((_id: string, page: number) =>
        of({
          total: 30,
          page,
          hasMore: page === 1,
          items: page === 1 ? [card('1', 2), card('2')] : [card('3')],
        }),
      ),
      studioScenes: vi
        .fn()
        .mockReturnValue(of({ total: 3, page: 1, hasMore: false, items: [card('7')] })),
      setPerformerFavorite: vi.fn().mockReturnValue(
        of({
          id: 'p1',
          name: 'Ana Rivers',
          gender: 'FEMALE',
          favorite: true,
          imageUrl: null,
          sceneCount: 30,
        }),
      ),
      setStudioFavorite: vi.fn(),
      updatePerformer: vi.fn((_id: string, update: object) =>
        of({
          id: 'p1',
          name: 'Ana Rivers',
          disambiguation: null,
          gender: 'FEMALE',
          birthdate: null,
          country: 'US',
          details: null,
          favorite: false,
          imageUrl: '/img',
          sceneCount: 30,
          aliases: [],
          urls: [],
          viewUrl: 'http://stash.local/performers/p1',
          ...update,
        }),
      ),
      updateStudio: vi.fn(),
      searchPeople: vi.fn().mockReturnValue(of({ performers: [], studios: [] })),
    };
    await TestBed.configureTestingModule({
      imports: [LocalCollectionPageComponent],
      providers: [
        provideRouter([]),
        { provide: LocalLibraryService, useValue: library },
        { provide: LibraryService, useValue: libraryOptions },
        {
          provide: ActivatedRoute,
          useValue: {
            data: new BehaviorSubject({ kind }),
            paramMap: new BehaviorSubject(
              convertToParamMap({ id: kind === 'studio' ? 's1' : 'p1' }),
            ),
            queryParamMap: new BehaviorSubject(convertToParamMap(query)),
            snapshot: { queryParamMap: convertToParamMap(query) },
          },
        },
        ...((overrides.providers ?? []) as never[]),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(LocalCollectionPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, library, libraryOptions };
  }

  it('shows the performer with their scenes and loads more', async () => {
    const { fixture, root, library } = await render('performer');

    expect(root.querySelector('h1')?.textContent).toContain('Ana Rivers');
    const facts = root.querySelector('[data-testid="performer-facts"]')?.textContent ?? '';
    expect(facts).toContain('Female');
    expect(facts).toContain('United States');
    expect(root.textContent).toContain('30 scenes');
    expect(root.querySelectorAll('app-scene-card').length).toBe(2);

    root.querySelector<HTMLButtonElement>('.more button')!.click();
    fixture.detectChanges();
    expect(library.performerScenes).toHaveBeenLastCalledWith('p1', 2, 'DATE', 0, NO_NARROWING);
    expect(root.querySelectorAll('app-scene-card').length).toBe(3);
  });

  it('opens the performer in Stash and shows their other names', async () => {
    const { root } = await render(
      'performer',
      {},
      {
        performer: {
          aliases: ['Annie', 'A. Rivers'],
          viewUrl: 'http://stash.local/performers/p1',
        },
      },
    );

    const link = root.querySelector<HTMLAnchorElement>('[data-testid="collection-open-in-stash"]')!;
    expect(link.href).toBe('http://stash.local/performers/p1');
    expect(link.target).toBe('_blank');
    expect(root.querySelector('[data-testid="collection-aliases"]')?.textContent).toContain(
      'Also known as Annie, A. Rivers',
    );
  });

  it('has no Open in Stash on an older server that doesn’t say where', async () => {
    const { root } = await render('performer');

    expect(root.querySelector('[data-testid="collection-open-in-stash"]')).toBeNull();
    expect(root.querySelector('[data-testid="collection-aliases"]')).toBeNull();
  });

  it('edits the performer and shows what Stash saved', async () => {
    const { fixture, root, library } = await render(
      'performer',
      {},
      {
        performer: { aliases: [], urls: [], viewUrl: 'http://stash.local/performers/p1' },
      },
    );

    root.querySelector<HTMLButtonElement>('[data-testid="collection-edit"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const sheet = document.querySelector('[data-testid="collection-edit-sheet"]') as HTMLElement;
    const name = sheet.querySelector<HTMLInputElement>('[data-testid="collection-edit-name"]')!;
    name.value = 'Ana R.';
    name.dispatchEvent(new Event('input'));
    const aliases = sheet.querySelector<HTMLTextAreaElement>(
      '[data-testid="collection-edit-aliases"]',
    )!;
    aliases.value = 'Annie\n\nAnnie';
    aliases.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="collection-edit-save"]')!.click();
    fixture.detectChanges();

    expect(library.updatePerformer).toHaveBeenCalledWith('p1', {
      name: 'Ana R.',
      aliases: ['Annie'],
    });
    expect(root.querySelector('h1')?.textContent).toContain('Ana R.');
    expect(root.querySelector('[data-testid="collection-aliases"]')?.textContent).toContain(
      'Annie',
    );
    expect(document.querySelector('[data-testid="collection-edit-sheet"]')).toBeNull();
  });

  it('can’t open Edit while a favorite is saving', async () => {
    const pending = new Subject<object>();
    const { fixture, root, library } = await render('performer');
    library.setPerformerFavorite.mockReturnValue(pending as never);

    root.querySelector<HTMLButtonElement>('.action.favorite')!.click();
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('[data-testid="collection-edit"]')!.disabled).toBe(
      true,
    );
  });

  it('doesn’t let a late favorite answer replace the performer you moved on to', async () => {
    const pending = new Subject<object>();
    const { fixture, root, library } = await render('performer');
    library.setPerformerFavorite.mockReturnValue(pending as never);
    root.querySelector<HTMLButtonElement>('.action.favorite')!.click();
    fixture.detectChanges();

    library.performer.mockReturnValue(
      of({
        id: 'p2',
        name: 'Bea Lake',
        disambiguation: null,
        gender: 'FEMALE',
        birthdate: null,
        country: null,
        details: null,
        favorite: false,
        imageUrl: null,
        sceneCount: 4,
      }),
    );
    (TestBed.inject(ActivatedRoute).paramMap as BehaviorSubject<unknown>).next(
      convertToParamMap({ id: 'p2' }),
    );
    fixture.detectChanges();
    pending.next({
      id: 'p1',
      name: 'Ana Rivers',
      gender: 'FEMALE',
      favorite: true,
      sceneCount: 30,
    });
    fixture.detectChanges();

    expect(root.querySelector('h1')?.textContent).toContain('Bea Lake');
    expect(root.querySelector<HTMLButtonElement>('[data-testid="collection-edit"]')!.disabled).toBe(
      false,
    );
  });

  it('doesn’t show a save that comes back after you moved to another performer', async () => {
    const saving = new Subject<object>();
    const { fixture, root, library } = await render('performer');
    library.updatePerformer.mockReturnValue(saving as never);
    root.querySelector<HTMLButtonElement>('[data-testid="collection-edit"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const sheet = document.querySelector('[data-testid="collection-edit-sheet"]') as HTMLElement;
    const name = sheet.querySelector<HTMLInputElement>('[data-testid="collection-edit-name"]')!;
    name.value = 'Ana R.';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="collection-edit-save"]')!.click();

    // On to another performer before Stash answers.
    library.performer.mockReturnValue(
      of({
        id: 'p2',
        name: 'Bea Lake',
        disambiguation: null,
        gender: 'FEMALE',
        birthdate: null,
        country: null,
        details: null,
        favorite: false,
        imageUrl: null,
        sceneCount: 4,
      }),
    );
    (TestBed.inject(ActivatedRoute).paramMap as BehaviorSubject<unknown>).next(
      convertToParamMap({ id: 'p2' }),
    );
    fixture.detectChanges();
    expect(root.querySelector('h1')?.textContent).toContain('Bea Lake');

    saving.next({ id: 'p1', name: 'Ana R.', gender: 'FEMALE', favorite: false, sceneCount: 30 });
    fixture.detectChanges();

    expect(root.querySelector('h1')?.textContent).toContain('Bea Lake');
  });

  it('changes the sort', async () => {
    const { fixture, root, library } = await render('performer');

    pickSort(fixture, root, 'Most played');

    expect(library.performerScenes).toHaveBeenLastCalledWith('p1', 1, 'PLAYS', 0, NO_NARROWING);
  });

  it('favorites the performer in Stash', async () => {
    const { fixture, root, library } = await render('performer');

    root.querySelector<HTMLButtonElement>('.action.favorite')!.click();
    fixture.detectChanges();

    expect(library.setPerformerFavorite).toHaveBeenCalledWith('p1', true);
    expect(root.querySelector('.action.favorite')?.textContent).toContain('Favorite');
  });

  it('shuffle plays an unwatched scene', async () => {
    const { root, library } = await render('performer');
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    root.querySelector<HTMLButtonElement>('.action.primary')!.click();

    expect(library.performerScenes).toHaveBeenLastCalledWith(
      'p1',
      1,
      'RANDOM',
      expect.any(Number),
      NO_NARROWING,
    );
    expect(navigate).toHaveBeenCalledWith(['/watch', '2'], expect.anything());
  });

  it("filters to the performer's own categories and studios, counted", async () => {
    const { fixture, root, library, libraryOptions } = await render('performer');
    expect(libraryOptions.searchTags).toHaveBeenCalledWith('', { performerId: 'p1' });

    root.querySelector<HTMLButtonElement>('[data-testid="collection-category"]')!.click();
    fixture.detectChanges();
    const rows = Array.from(root.querySelectorAll('.filter-option')).map((row) =>
      row.textContent?.replace(/\s+/g, ''),
    );
    expect(rows).toEqual(['Outdoor12', 'POV5']);

    root.querySelector<HTMLButtonElement>('[data-testid="collection-category-option-t1"]')!.click();
    fixture.detectChanges();
    expect(library.performerScenes).toHaveBeenLastCalledWith('p1', 1, 'DATE', 0, {
      tagIds: ['t1'],
      studioIds: [],
    });
    expect(root.querySelector('[data-testid="collection-category"]')?.textContent).toContain(
      'Outdoor',
    );
    // Several at once: the list stays open until Done.
    root.querySelector<HTMLButtonElement>('.filter-foot__done')!.click();
    fixture.detectChanges();

    root.querySelector<HTMLButtonElement>('[data-testid="collection-studio"]')!.click();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="collection-studio-option-s3"]')!.click();
    fixture.detectChanges();
    expect(library.performerScenes).toHaveBeenLastCalledWith('p1', 1, 'DATE', 0, {
      tagIds: ['t1'],
      studioIds: ['s3'],
    });
  });

  it('keeps picked filters in the address, and opens with the ones it has there', async () => {
    const { fixture, root, library } = await render('performer');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    root.querySelector<HTMLButtonElement>('[data-testid="collection-category"]')!.click();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="collection-category-option-t1"]')!.click();
    fixture.detectChanges();
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: { tags: 't1', studios: null },
        replaceUrl: true,
      }),
    );
    expect(library.performerScenes).toHaveBeenCalled();
    TestBed.resetTestingModule();

    // Back to this page: its filters come with it, named once the choices load.
    const again = await render('performer', { tags: 't1' });
    expect(again.library.performerScenes).toHaveBeenCalledWith('p1', 1, 'DATE', 0, {
      tagIds: ['t1'],
      studioIds: [],
    });
    expect(again.root.querySelector('[data-testid="collection-category"]')?.textContent).toContain(
      'Outdoor',
    );
  });

  it('shows a studio with its sub-studios', async () => {
    const { root, library } = await render('studio');

    expect(library.studio).toHaveBeenCalledWith('s1');
    expect(root.querySelector('h1')?.textContent).toContain('Harbor Light');
    expect(root.querySelector('.children a')?.getAttribute('href')).toContain('/library/studio/s2');
    expect(root.querySelectorAll('app-scene-card').length).toBe(1);
  });

  it('drops a "load more" page that arrives after the sort changed', async () => {
    const { fixture, root, library } = await render('performer');
    const morePage = new Subject<unknown>();
    (library.performerScenes as ReturnType<typeof vi.fn>).mockImplementation(
      (_id: string, page: number, sort: string) =>
        page === 2
          ? morePage
          : of({ total: 1, page: 1, hasMore: false, items: [card(`${sort}-1`)] }),
    );

    root.querySelector<HTMLButtonElement>('.more button')!.click();
    pickSort(fixture, root, 'Most played');
    morePage.next({ total: 30, page: 2, hasMore: false, items: [card('old-3')] });
    fixture.detectChanges();

    const titles = Array.from(root.querySelectorAll('app-scene-card')).map(
      (element) => element.textContent ?? '',
    );
    expect(titles).toHaveLength(1);
    expect(titles[0]).toContain('PLAYS-1');
  });

  describe('Your library / All scenes', () => {
    const ready = {
      instance: 'STASHDB',
      available: [{ key: 'STASHDB', label: 'StashDB', browseOnly: false }],
    };

    function withCatalog(getPerformerDetails: ReturnType<typeof vi.fn>) {
      return [
        { provide: DiscoverService, useValue: { getPerformerDetails } },
        {
          provide: CatalogBrowseService,
          useValue: {
            providers$: () => of(ready),
            providerForRequest: () => null,
            ensureLoaded: vi.fn(),
            instanceKey: () => 'STASHDB',
          },
        },
        {
          provide: FollowsApiService,
          useValue: { lookup: () => of({ followable: true, follow: null }) },
        },
        { provide: AppNotificationsService, useValue: { show: vi.fn() } },
      ];
    }

    it('links to all their scenes on the catalog that has them, and offers Follow', async () => {
      const details = vi.fn().mockReturnValue(of({ id: 'sdb-1', provider: 'STASHDB' }));
      const { root } = await render(
        'performer',
        { returnTo: '/library' },
        {
          performer: {
            catalogLinks: [{ id: 'sdb-1', source: 'StashDB', provider: 'STASHDB' }],
          },
          providers: withCatalog(details),
        },
      );

      const all = root.querySelector<HTMLAnchorElement>(
        'a[data-testid="collection-switch-catalog"]',
      );
      expect(all?.textContent).toContain('All on StashDB');
      expect(all?.getAttribute('href')).toBe(
        '/performer/sdb-1?returnTo=%2Flibrary&provider=STASHDB',
      );
      expect(root.querySelector('[aria-current="page"]')?.textContent).toContain(
        'Your library · 30',
      );
      expect(root.querySelector('app-follow-button')).not.toBeNull();
      expect(root.querySelector('[data-testid="collection-note"]')).toBeNull();
    });

    it('offers no Follow for a page on a catalog other than the main one', async () => {
      const details = vi.fn().mockReturnValue(of({ id: 'fdb-1', provider: 'FANSDB' }));
      const { root } = await render(
        'performer',
        {},
        {
          performer: {
            catalogLinks: [{ id: 'fdb-1', source: 'FansDB', provider: 'FANSDB' }],
          },
          providers: withCatalog(details),
        },
      );

      expect(
        root.querySelector('a[data-testid="collection-switch-catalog"]')?.textContent,
      ).toContain('All on FansDB');
      expect(details).toHaveBeenCalledWith('fdb-1', 'FANSDB');
      expect(root.querySelector('app-follow-button')).toBeNull();
    });

    it('says why when they’re only linked to ThePornDB', async () => {
      const details = vi.fn();
      const { root } = await render(
        'performer',
        {},
        {
          performer: {
            catalogLinks: [{ id: 'tpdb-1', source: 'ThePornDB', provider: null }],
          },
          providers: withCatalog(
            details.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 }))),
          ),
        },
      );

      expect(root.querySelector('a[data-testid="collection-switch-catalog"]')).toBeNull();
      expect(
        root
          .querySelector('[data-testid="collection-switch-catalog"]')
          ?.getAttribute('aria-disabled'),
      ).toBe('true');
      expect(root.querySelector('[data-testid="collection-note"]')?.textContent).toContain(
        'Linked to ThePornDB only',
      );
      expect(root.querySelector('app-follow-button')).toBeNull();
    });
  });
});
