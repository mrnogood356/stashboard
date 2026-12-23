import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, Subscription, debounceTime, map, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { DiscoverService } from '../../core/api/discover.service';
import { MoviesService } from '../../core/api/movies.service';
import {
  MovieItem,
  MovieSort,
  MovieWhisparrStatus,
  SubmitMovieRequestResponse,
  movieStateLabel,
} from '../../core/api/movies.types';
import {
  FilterChipComponent,
  FilterPanelDirective,
} from '../../shared/filter-bar/filter-chip.component';
import { FilterOptionsComponent } from '../../shared/filter-bar/filter-options.component';
import { FilterOption } from '../../shared/filter-bar/filter-options.component';
import {
  SortChoice,
  pickedLabel,
  sortChoiceId,
  sortChoiceLabel,
  sortChoiceOptions,
} from '../../shared/filter-bar/filter-values';
import { describeMutationError } from '../../shared/integration-repair/integration-repair.utils';
import { BROWSE_TABS, PageTabsComponent } from '../../shared/page-tabs/page-tabs.component';
import { SceneRequestModalComponent } from '../../shared/scene-request-modal/scene-request-modal.component';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';

const PAGE_SIZE = 24;
/** The most categories the movie list takes at once (the API refuses more). */
const MAX_CATEGORIES = 20;

const SORT_CHOICES: SortChoice<MovieSort>[] = [
  { label: 'Newest first', sort: 'DATE', direction: 'DESC' },
  { label: 'Oldest first', sort: 'DATE', direction: 'ASC' },
  { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
  { label: 'Longest', sort: 'DURATION', direction: 'DESC' },
  { label: 'Shortest', sort: 'DURATION', direction: 'ASC' },
];

/**
 * Browse → Movies: full movies from ThePornDB, a catalog of their own next
 * to scenes (issue #193). Some studios only have movies. A movie goes to
 * Whisparr as a movie, with the same choices as a scene.
 */
@Component({
  selector: 'app-movies-page',
  imports: [
    PageTabsComponent,
    SkeletonComponent,
    RouterLink,
    FilterChipComponent,
    FilterPanelDirective,
    FilterOptionsComponent,
    SceneRequestModalComponent,
  ],
  templateUrl: './movies-page.component.html',
  styleUrl: './movies-page.component.scss',
})
export class MoviesPageComponent implements OnInit {
  private readonly movies = inject(MoviesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly discover = inject(DiscoverService);
  private request: Subscription | null = null;
  private readonly categoryTerms = new Subject<string>();

  protected readonly pageTabs = BROWSE_TABS;
  protected readonly stateLabel = movieStateLabel;

  protected readonly items = signal<MovieItem[]>([]);
  protected readonly total = signal(0);
  protected readonly hasMore = signal(false);
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly whisparr = signal<MovieWhisparrStatus>('OK');
  private page = 0;

  protected readonly query = signal('');
  protected readonly studioId = signal<string | null>(null);
  protected readonly studioName = signal<string | null>(null);
  protected readonly sort = signal<MovieSort>('DATE');
  protected readonly direction = signal<'ASC' | 'DESC'>('DESC');
  /** Categories picked ("tags" and "tagNames" in the address), and whether all must match. */
  protected readonly categories = signal<Array<{ id: string; name: string }>>([]);
  protected readonly matchAll = signal(false);
  protected readonly categoryTerm = signal('');
  protected readonly categoryFound = signal<Array<{ id: string; name: string }>>([]);
  protected readonly categorySearching = signal(false);
  /** A pick past the most categories at once was left out. */
  protected readonly categoryLimitHit = signal(false);
  protected readonly maxCategories = MAX_CATEGORIES;
  protected readonly categoryValue = computed(() =>
    pickedLabel(this.categories().map((category) => category.name)),
  );
  /** Typed: what ThePornDB found. Not yet: what's picked. */
  protected readonly categoryChoices = computed<FilterOption[]>(() =>
    (this.categoryTerm().trim() ? this.categoryFound() : this.categories()).map((category) => ({
      id: category.id,
      label: category.name,
    })),
  );
  protected readonly categoryPicked = computed(() => this.categories().map((c) => c.id));

  protected readonly sortChoices = sortChoiceOptions(SORT_CHOICES);
  protected readonly sortValue = computed(() =>
    sortChoiceLabel(SORT_CHOICES, this.sort(), this.direction()),
  );
  protected readonly sortPicked = computed(() => [sortChoiceId(this.sort(), this.direction())]);

  /** The movie whose request sheet is open. */
  protected readonly requesting = signal<MovieItem | null>(null);

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.query.set(params.get('q')?.trim() ?? '');
      this.studioId.set(params.get('studio')?.trim() || null);
      this.studioName.set(params.get('studioName')?.trim() || null);
      const choice = SORT_CHOICES.find(
        (option) => sortChoiceId(option.sort, option.direction) === params.get('sort'),
      );
      this.sort.set(choice?.sort ?? 'DATE');
      this.direction.set(choice?.direction ?? 'DESC');
      this.categories.set(categoriesFrom(params.get('tags'), params.get('tagNames')));
      this.matchAll.set(params.get('all') === '1');
      this.load(true);
    });
    // Categories are ThePornDB's, whatever catalog the rest of the app browses.
    this.categoryTerms
      .pipe(
        // Every pause searches, the same words again included: an answer for
        // words typed in between may have been dropped.
        debounceTime(250),
        switchMap((term) => {
          if (!term.trim()) {
            this.categorySearching.set(false);
            return of([]);
          }
          this.categorySearching.set(true);
          return this.discover.searchSceneTags(term, 'THEPORNDB').pipe(
            catchError(() => of([])),
            map((tags) => ({ term, tags })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((answer) => {
        // An answer for words no longer typed (it came back while the new
        // words waited their pause) isn't shown.
        if (!Array.isArray(answer)) {
          if (answer.term.trim() !== this.categoryTerm().trim()) {
            return;
          }
          this.categoryFound.set(answer.tags.map((tag) => ({ id: tag.id, name: tag.name })));
        } else {
          this.categoryFound.set([]);
        }
        this.categorySearching.set(false);
      });
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
  }

  protected onSortPicked(ids: string[]): void {
    const id = ids[0];
    if (!id || id === sortChoiceId(this.sort(), this.direction())) {
      return;
    }
    this.navigate({ sort: id === sortChoiceId('DATE', 'DESC') ? null : id });
  }

  protected onCategorySearched(term: string): void {
    // What an earlier search found isn't offered for the new words.
    if (term.trim() !== this.categoryTerm().trim()) {
      this.categoryFound.set([]);
    }
    this.categoryTerm.set(term);
    this.categoryTerms.next(term);
  }

  protected onCategoriesPicked(ids: string[]): void {
    const known = new Map(
      [...this.categories(), ...this.categoryFound()].map((category) => [category.id, category]),
    );
    const all = ids.flatMap((id) => {
      const category = known.get(id);
      return category ? [category] : [];
    });
    // Taking some off always works; adding past the most at once doesn't.
    this.categoryLimitHit.set(all.length > MAX_CATEGORIES);
    const picked = all.slice(0, MAX_CATEGORIES);
    this.navigate({
      tags: picked.length ? picked.map((category) => category.id).join(',') : null,
      tagNames: picked.length
        ? picked.map((category) => encodeURIComponent(category.name)).join(',')
        : null,
      all: picked.length > 1 && this.matchAll() ? '1' : null,
    });
  }

  protected toggleMatchAll(): void {
    this.navigate({ all: this.matchAll() ? null : '1' });
  }

  protected clearStudio(): void {
    this.navigate({ studio: null, studioName: null });
  }

  protected loadMore(): void {
    if (!this.loadingMore() && this.hasMore()) {
      this.load(false);
    }
  }

  protected retry(): void {
    this.load(true);
  }

  /**
   * A movie Whisparr was asked about and doesn't have. One loaded while
   * Whisparr wasn't answering has no state, so it can't be added from here;
   * its own page asks again.
   */
  protected canRequest(movie: MovieItem): boolean {
    return movie.whisparrState === 'NONE';
  }

  protected openRequest(movie: MovieItem): void {
    this.requesting.set(movie);
  }

  protected closeRequest(): void {
    this.requesting.set(null);
  }

  /**
   * Added: the card says where it is in Whisparr now, without loading the
   * list again (In library when Whisparr already had it downloaded).
   */
  protected onRequested(result: SubmitMovieRequestResponse): void {
    this.items.update((items) =>
      items.map((item) =>
        item.id === result.movieId
          ? {
              ...item,
              whisparrState: result.whisparrState,
              whisparrMovieId: result.whisparrMovieId,
            }
          : item,
      ),
    );
  }

  protected yearOf(movie: MovieItem): string | null {
    return movie.date?.slice(0, 4) ?? null;
  }

  protected minutesOf(movie: MovieItem): number | null {
    return movie.duration ? Math.round(movie.duration / 60) : null;
  }

  private navigate(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private load(reset: boolean): void {
    this.request?.unsubscribe();
    const page = reset ? 1 : this.page + 1;
    if (reset) {
      this.loading.set(true);
      this.error.set(null);
      this.items.set([]);
    } else {
      this.loadingMore.set(true);
    }
    this.request = this.movies
      .getMovies({
        page,
        perPage: PAGE_SIZE,
        query: this.query(),
        studioId: this.studioId(),
        sort: this.sort(),
        direction: this.direction(),
        tagIds: this.categories().map((category) => category.id),
        tagMode: this.matchAll() ? 'AND' : 'OR',
      })
      .subscribe({
        next: (feed) => {
          this.page = page;
          const seen = new Set(reset ? [] : this.items().map((item) => item.id));
          const fresh = feed.items.filter((item) => !seen.has(item.id));
          this.items.set(reset ? feed.items : [...this.items(), ...fresh]);
          this.total.set(feed.total);
          this.hasMore.set(feed.hasMore && feed.items.length > 0);
          this.whisparr.set(feed.whisparr);
          this.loading.set(false);
          this.loadingMore.set(false);
        },
        error: (error: unknown) => {
          this.error.set(describeMutationError(error, 'Couldn’t load movies from ThePornDB.'));
          this.loading.set(false);
          this.loadingMore.set(false);
        },
      });
  }
}

/** The picked categories from the address: ids, with their names when given. */
function categoriesFrom(
  ids: string | null,
  names: string | null,
): Array<{ id: string; name: string }> {
  const nameList = (names ?? '').split(',').map((name) => {
    try {
      return decodeURIComponent(name).trim();
    } catch {
      return name.trim();
    }
  });
  // Each id with the name in its own place, before empty ones are dropped.
  return (ids ?? '')
    .split(',')
    .map((rawId, index) => {
      const id = rawId.trim();
      return { id, name: nameList[index] || id };
    })
    .filter((category) => category.id.length > 0)
    .slice(0, MAX_CATEGORIES);
}
