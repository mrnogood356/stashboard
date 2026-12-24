import type { SceneRequestOptions, SubmitSceneRequestPayload } from './discover.types';

/** Where a movie is in Whisparr: not there, wanted, or downloaded. */
export type MovieWhisparrState = 'NONE' | 'WANTED' | 'IN_LIBRARY';

/** Whether Whisparr could be asked; movies show no state when it couldn't. */
export type MovieWhisparrStatus = 'OK' | 'OFF' | 'UNAVAILABLE';

export type MovieSort = 'DATE' | 'CREATED_AT' | 'DURATION';

/** A full movie from ThePornDB (issue #193). */
export interface MovieItem {
  id: string;
  title: string;
  date: string | null;
  studioId: string | null;
  studioName: string | null;
  /** The front of the box, upright. */
  coverUrl: string | null;
  /** A wide picture. */
  imageUrl: string | null;
  /** Seconds. */
  duration: number | null;
  performers: Array<{ id: string; name: string }>;
  whisparrState: MovieWhisparrState | null;
  whisparrMovieId: number | null;
}

export interface MovieFeedResponse {
  total: number;
  page: number;
  perPage: number;
  hasMore: boolean;
  items: MovieItem[];
  whisparr: MovieWhisparrStatus;
}

export interface MovieDetails extends MovieItem {
  description: string | null;
  url: string | null;
  backCoverUrl: string | null;
  trailerUrl: string | null;
  tagNames: string[];
  /** Its categories, with the ids the Movies list filters by. */
  tags?: Array<{ id: string; name: string }>;
  whisparr: MovieWhisparrStatus;
}

export interface MovieFeedQuery {
  page: number;
  perPage: number;
  query?: string | null;
  studioId?: string | null;
  sort?: MovieSort;
  direction?: 'ASC' | 'DESC';
  /** ThePornDB category ids. */
  tagIds?: string[];
  /** With several: any of them (OR) or all of them (AND). */
  tagMode?: 'AND' | 'OR';
}

export type MovieRequestOptions = Omit<SceneRequestOptions, 'scene'> & {
  movie: { id: string; title: string; studio: string | null };
};

export type SubmitMovieRequestPayload = SubmitSceneRequestPayload;

export interface SubmitMovieRequestResponse {
  accepted: boolean;
  alreadyExists: boolean;
  movieId: string;
  whisparrMovieId: number | null;
  /** Where it is in Whisparr now: one Whisparr already had may be downloaded. */
  whisparrState: Exclude<MovieWhisparrState, 'NONE'>;
}

/** What a movie's state says, short. */
export function movieStateLabel(state: MovieWhisparrState | null): string | null {
  switch (state) {
    case 'IN_LIBRARY':
      return 'In library';
    case 'WANTED':
      return 'Wanted';
    default:
      return null;
  }
}
