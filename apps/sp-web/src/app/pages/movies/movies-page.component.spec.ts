import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { DiscoverService } from '../../core/api/discover.service';
import { MoviesService } from '../../core/api/movies.service';
import type { MovieFeedResponse, MovieItem } from '../../core/api/movies.types';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { MoviesPageComponent } from './movies-page.component';

@Component({ template: '' })
class StubPageComponent {}

function movie(id: string, overrides: Partial<MovieItem> = {}): MovieItem {
  return {
    id,
    title: `Movie ${id}`,
    date: '2025-11-06',
    studioId: 'site-1',
    studioName: 'DBM Video',
    coverUrl: `https://example.com/${id}.jpg`,
    imageUrl: null,
    duration: 5400,
    performers: [],
    whisparrState: 'NONE',
    whisparrMovieId: null,
    ...overrides,
  };
}

function feed(items: MovieItem[], overrides: Partial<MovieFeedResponse> = {}): MovieFeedResponse {
  return {
    total: items.length,
    page: 1,
    perPage: 24,
    hasMore: false,
    items,
    whisparr: 'OK',
    ...overrides,
  };
}

describe('MoviesPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(
    getMovies: ReturnType<typeof vi.fn>,
    params: Record<string, string> = {},
    searchSceneTags = vi.fn().mockReturnValue(of([])),
  ) {
    const query = new BehaviorSubject(convertToParamMap(params));
    await TestBed.configureTestingModule({
      imports: [MoviesPageComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: query.asObservable(),
            snapshot: { queryParamMap: convertToParamMap(params) },
          },
        },
        { provide: MoviesService, useValue: { getMovies } },
        { provide: DiscoverService, useValue: { searchSceneTags } },
        {
          provide: CatalogBrowseService,
          useValue: {
            options: signal([{ key: 'THEPORNDB', label: 'ThePornDB', browseOnly: true }]),
            ensureLoaded: vi.fn(),
          },
        },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MoviesPageComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, query };
  }

  it('lists ThePornDB movies with what Whisparr has, and asks by the address', async () => {
    const getMovies = vi
      .fn()
      .mockReturnValue(
        of(
          feed(
            [
              movie('a', { whisparrState: 'IN_LIBRARY', whisparrMovieId: 4 }),
              movie('b', { whisparrState: 'WANTED', whisparrMovieId: 5 }),
              movie('c'),
            ],
            { total: 5477 },
          ),
        ),
      );
    const { root } = await render(getMovies, {
      q: 'geil',
      studio: 'site-1',
      studioName: 'DBM Video',
      sort: 'DATE:ASC',
    });

    expect(getMovies).toHaveBeenCalledWith({
      page: 1,
      perPage: 24,
      query: 'geil',
      studioId: 'site-1',
      sort: 'DATE',
      direction: 'ASC',
      tagIds: [],
      tagMode: 'OR',
    });
    expect(root.querySelector('[data-testid="movies-total"]')?.textContent).toContain('5,477');
    expect(root.querySelector('[data-testid="movies-studio"]')?.textContent).toContain('DBM Video');
    const cards = Array.from(root.querySelectorAll('[data-testid="movie-card"]'));
    expect(
      cards.map((card) => card.querySelector('[data-testid="movie-state"]')?.textContent),
    ).toEqual(['In library', 'Wanted', undefined]);
    // Only a movie Whisparr doesn't have yet can be added.
    expect(cards.map((card) => !!card.querySelector('[data-testid="movie-want"]'))).toEqual([
      false,
      false,
      true,
    ]);
    expect(cards[0].querySelector('a')?.getAttribute('href')).toBe('/movie/a');
  });

  it('keeps adding the movies Whisparr answered for when it stops answering', async () => {
    const getMovies = vi
      .fn()
      .mockReturnValueOnce(of(feed([movie('a')], { hasMore: true, whisparr: 'OK' })))
      .mockReturnValueOnce(
        of(feed([movie('b', { whisparrState: null })], { whisparr: 'UNAVAILABLE' })),
      );
    const { root, fixture } = await render(getMovies);
    (root.querySelector('[data-testid="movies-more"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const cards = Array.from(root.querySelectorAll('[data-testid="movie-card"]'));
    expect(cards.map((card) => !!card.querySelector('[data-testid="movie-want"]'))).toEqual([
      true,
      false,
    ]);
  });

  it('shows more, and offers no adding while Whisparr isn’t answering', async () => {
    const getMovies = vi
      .fn()
      .mockReturnValueOnce(
        of(feed([movie('a', { whisparrState: null })], { hasMore: true, whisparr: 'UNAVAILABLE' })),
      )
      .mockReturnValueOnce(
        of(feed([movie('b', { whisparrState: null })], { whisparr: 'UNAVAILABLE' })),
      );
    const { root, fixture } = await render(getMovies);

    expect(root.querySelector('[data-testid="movies-whisparr-down"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="movie-want"]')).toBeNull();
    (root.querySelector('[data-testid="movies-more"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(getMovies).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    expect(root.querySelectorAll('[data-testid="movie-card"]')).toHaveLength(2);
    expect(root.querySelector('[data-testid="movies-more"]')).toBeNull();
  });

  it('shows where an added movie is in Whisparr, and says why a list didn’t load', async () => {
    const getMovies = vi.fn().mockReturnValue(of(feed([movie('a'), movie('b')])));
    const { root, fixture } = await render(getMovies);
    const component = fixture.componentInstance as any;
    component.onRequested({ movieId: 'a', whisparrState: 'WANTED', whisparrMovieId: 9 });
    // Whisparr already had this one downloaded.
    component.onRequested({ movieId: 'b', whisparrState: 'IN_LIBRARY', whisparrMovieId: 8 });
    fixture.detectChanges();
    expect(
      Array.from(root.querySelectorAll('[data-testid="movie-state"]')).map((el) => el.textContent),
    ).toEqual(['Wanted', 'In library']);
    expect(root.querySelector('[data-testid="movie-want"]')).toBeNull();

    TestBed.resetTestingModule();
    const failing = vi.fn().mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: {
              message: 'Movies come from ThePornDB: set it up in Settings → Integrations first.',
            },
          }),
      ),
    );
    const second = await render(failing);
    expect(second.root.querySelector('[data-testid="movies-error"]')?.textContent).toContain(
      'set it up in Settings',
    );
  });

  it('filters by the categories in the address, all of them when asked', async () => {
    const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
    const { root } = await render(getMovies, {
      tags: '895,1139',
      tagNames: 'All%20Sex,Pegging%2C%20Strap',
      all: '1',
    });

    expect(getMovies).toHaveBeenCalledWith(
      expect.objectContaining({ tagIds: ['895', '1139'], tagMode: 'AND' }),
    );
    expect(root.querySelector('[data-testid="movies-category"]')?.textContent).toContain(
      'All Sex +1',
    );
    expect(
      root.querySelector('[data-testid="movies-match-all"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('finds categories on ThePornDB and puts the picked ones in the address', async () => {
    vi.useFakeTimers();
    try {
      const searchSceneTags = vi
        .fn()
        .mockReturnValue(of([{ id: '895', name: 'All Sex', description: null, aliases: [] }]));
      const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
      const { fixture } = await render(getMovies, {}, searchSceneTags);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const component = fixture.componentInstance as any;

      component.onCategorySearched('all s');
      vi.advanceTimersByTime(300);
      expect(searchSceneTags).toHaveBeenCalledWith('all s', 'THEPORNDB');
      expect(component.categoryChoices()).toEqual([{ id: '895', label: 'All Sex' }]);

      component.onCategoriesPicked(['895']);
      expect(navigate).toHaveBeenLastCalledWith(
        [],
        expect.objectContaining({
          queryParams: { tags: '895', tagNames: 'All%20Sex', all: null },
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps each category’s name in its place, past an empty id in the address', async () => {
    const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
    const { fixture } = await render(getMovies, { tags: '1,,2', tagNames: 'A,B,C' });

    expect((fixture.componentInstance as any).categories()).toEqual([
      { id: '1', name: 'A' },
      { id: '2', name: 'C' },
    ]);
  });

  it('takes at most 20 categories, says so, and drops what an older search found', async () => {
    const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
    const tags = Array.from({ length: 20 }, (_, i) => String(i + 1)).join(',');
    const { fixture, root } = await render(getMovies, { tags });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const component = fixture.componentInstance as any;

    component.categoryFound.set([{ id: '99', name: 'Extra' }]);
    component.onCategoriesPicked([...tags.split(','), '99']);
    fixture.detectChanges();
    const sent = navigate.mock.lastCall?.[1]?.queryParams as Record<string, string>;
    expect(sent['tags'].split(',')).toHaveLength(20);
    expect(sent['tags']).not.toContain('99');
    expect(root.querySelector('[data-testid="movies-category-limit"]')).toBeTruthy();

    component.onCategorySearched('new words');
    expect(component.categoryFound()).toEqual([]);
  });

  it('doesn’t show an answer for words no longer typed', async () => {
    vi.useFakeTimers();
    try {
      const answer = new Subject<Array<{ id: string; name: string }>>();
      const searchSceneTags = vi.fn().mockReturnValue(answer.asObservable());
      const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
      const { fixture } = await render(getMovies, {}, searchSceneTags);
      const component = fixture.componentInstance as any;

      component.onCategorySearched('old');
      vi.advanceTimersByTime(300);
      expect(searchSceneTags).toHaveBeenCalledWith('old', 'THEPORNDB');
      // New words are typed; the old search answers during their pause.
      component.onCategorySearched('new');
      answer.next([{ id: '1', name: 'Old match' }]);

      expect(component.categoryFound()).toEqual([]);

      // Back to the first words before the pause: they're searched again.
      component.onCategorySearched('old');
      vi.advanceTimersByTime(300);
      expect(searchSceneTags).toHaveBeenCalledTimes(2);
      answer.next([{ id: '1', name: 'Old match' }]);
      expect(component.categoryFound()).toEqual([{ id: '1', name: 'Old match' }]);
      expect(component.categorySearching()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the studio and changes the sort in the address', async () => {
    const getMovies = vi.fn().mockReturnValue(of(feed([movie('a')])));
    const { fixture, root } = await render(getMovies, { studio: 'site-1', studioName: 'DBM' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    (root.querySelector('[data-testid="movies-studio"]') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { studio: null, studioName: null } }),
    );
    (fixture.componentInstance as any).onSortPicked(['CREATED_AT:DESC']);
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { sort: 'CREATED_AT:DESC' } }),
    );
  });
});
