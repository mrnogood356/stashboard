import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  MovieDetails,
  MovieFeedQuery,
  MovieFeedResponse,
  MovieRequestOptions,
  SubmitMovieRequestPayload,
  SubmitMovieRequestResponse,
} from './movies.types';

/** Full movies from ThePornDB, and sending one to Whisparr (issue #193). */
@Injectable({ providedIn: 'root' })
export class MoviesService {
  private readonly http = inject(HttpClient);

  getMovies(query: MovieFeedQuery): Observable<MovieFeedResponse> {
    let params = new HttpParams()
      .set('page', String(query.page))
      .set('perPage', String(query.perPage));
    if (query.query?.trim()) {
      params = params.set('query', query.query.trim());
    }
    if (query.studioId?.trim()) {
      params = params.set('studioId', query.studioId.trim());
    }
    if (query.sort) {
      params = params.set('sort', query.sort);
    }
    if (query.direction) {
      params = params.set('direction', query.direction);
    }
    if (query.tagIds?.length) {
      params = params.set('tagIds', query.tagIds.join(','));
      if (query.tagIds.length > 1 && query.tagMode) {
        params = params.set('tagMode', query.tagMode);
      }
    }
    return this.http.get<MovieFeedResponse>('/api/movies', { params });
  }

  getMovie(movieId: string): Observable<MovieDetails> {
    return this.http.get<MovieDetails>(`/api/movies/${encodeURIComponent(movieId)}`);
  }

  getRequestOptions(movieId: string): Observable<MovieRequestOptions> {
    return this.http.get<MovieRequestOptions>(`/api/movies/${encodeURIComponent(movieId)}/options`);
  }

  submitRequest(
    movieId: string,
    payload: SubmitMovieRequestPayload,
  ): Observable<SubmitMovieRequestResponse> {
    return this.http.post<SubmitMovieRequestResponse>(
      `/api/movies/${encodeURIComponent(movieId)}/request`,
      payload,
    );
  }
}
