import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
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
import {
  SortChoice,
  sortChoiceId,
  sortChoiceLabel,
  sortChoiceOptions,
} from '../../shared/filter-bar/filter-values';
import { describeMutationError } from '../../shared/integration-repair/integration-repair.utils';
import { BROWSE_TABS, PageTabsComponent } from '../../shared/page-tabs/page-tabs.component';
import { SceneRequestModalComponent } from '../../shared/scene-request-modal/scene-request-modal.component';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';

const PAGE_SIZE = 24;

const SORT_CHOICES: SortChoice<MovieSort>[] = [
  { label: 'Newest first', sort: 'DATE', direction: 'DESC' },
  { label: 'Oldest first', sort: 'DATE', direction: 'ASC' },
  { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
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
  private request: Subscription | null = null;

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
      this.load(true);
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
