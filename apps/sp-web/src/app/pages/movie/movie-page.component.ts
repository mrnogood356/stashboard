import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { MoviesService } from '../../core/api/movies.service';
import {
  MovieDetails,
  SubmitMovieRequestResponse,
  movieStateLabel,
} from '../../core/api/movies.types';
import { describeMutationError } from '../../shared/integration-repair/integration-repair.utils';
import { SceneRequestModalComponent } from '../../shared/scene-request-modal/scene-request-modal.component';
import { SkeletonComponent } from '../../shared/skeleton/skeleton.component';

/** One full movie from ThePornDB (issue #193), and adding it to Whisparr. */
@Component({
  selector: 'app-movie-page',
  imports: [RouterLink, SkeletonComponent, SceneRequestModalComponent],
  templateUrl: './movie-page.component.html',
  styleUrl: './movie-page.component.scss',
})
export class MoviePageComponent implements OnInit {
  private readonly movies = inject(MoviesService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private request: Subscription | null = null;

  protected readonly movie = signal<MovieDetails | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly requestOpen = signal(false);
  /** The trailer couldn't play (gone, or the studio won't let it): it's hidden. */
  protected readonly trailerFailed = signal(false);

  protected readonly stateLabel = computed(() =>
    movieStateLabel(this.movie()?.whisparrState ?? null),
  );
  protected readonly canRequest = computed(() => this.movie()?.whisparrState === 'NONE');
  protected readonly minutes = computed(() => {
    const seconds = this.movie()?.duration;
    return seconds ? Math.round(seconds / 60) : null;
  });

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.load(params.get('movieId') ?? '');
    });
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
  }

  /** A category's name for the Movies address, where names are comma-separated. */
  protected encodeName(name: string): string {
    return encodeURIComponent(name);
  }

  protected retry(): void {
    this.load(this.route.snapshot.paramMap.get('movieId') ?? '');
  }

  /** Where the movie is in Whisparr now: In library when it already had it. */
  protected onRequested(result: SubmitMovieRequestResponse): void {
    this.movie.update((movie) =>
      movie && movie.id === result.movieId
        ? {
            ...movie,
            whisparrState: result.whisparrState,
            whisparrMovieId: result.whisparrMovieId,
          }
        : movie,
    );
  }

  private load(movieId: string): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.trailerFailed.set(false);
    this.request = this.movies.getMovie(movieId).subscribe({
      next: (movie) => {
        this.movie.set(movie);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.movie.set(null);
        this.error.set(describeMutationError(error, 'Couldn’t load this movie from ThePornDB.'));
        this.loading.set(false);
      },
    });
  }
}
