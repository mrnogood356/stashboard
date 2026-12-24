import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { DiscoverQueryDto } from '../../discover/dto/discover-query.dto';
import type { ThePornDbMovie } from '../../providers/theporndb/theporndb.api';
import type { RequestOptionsDto } from '../../requests/dto/request-options.dto';

export const MOVIE_SORT_VALUES = ['DATE', 'CREATED_AT', 'DURATION'] as const;
export type MovieSort = (typeof MOVIE_SORT_VALUES)[number];

export class MoviesQueryDto extends DiscoverQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  /** A ThePornDB studio (site) UUID: only its movies. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  studioId?: string;

  @IsOptional()
  @IsIn(MOVIE_SORT_VALUES)
  sort?: MovieSort;

  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  direction?: 'ASC' | 'DESC';

  /** ThePornDB category ids ("tagIds=895,1139"): only movies with them. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((entry) =>
        typeof entry === 'string' ? entry.split(',') : [String(entry)],
      )
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  tagIds?: string[];

  /** With several categories: any of them (OR, the default) or all (AND). */
  @IsOptional()
  @IsIn(['AND', 'OR'])
  tagMode?: 'AND' | 'OR';
}

/**
 * Where a movie is in Whisparr: not there, wanted (added, no file yet),
 * or in the library (downloaded).
 */
export type MovieWhisparrState = 'NONE' | 'WANTED' | 'IN_LIBRARY';

/**
 * Whether Whisparr could be asked: OFF when it isn't set up, UNAVAILABLE
 * when it didn't answer. Movies then show no state.
 */
export type MovieWhisparrStatus = 'OK' | 'OFF' | 'UNAVAILABLE';

export interface MovieItemDto extends ThePornDbMovie {
  whisparrState: MovieWhisparrState | null;
  whisparrMovieId: number | null;
}

export interface MovieFeedResponseDto {
  total: number;
  page: number;
  perPage: number;
  hasMore: boolean;
  items: MovieItemDto[];
  whisparr: MovieWhisparrStatus;
}

export interface MovieDetailsDto extends MovieItemDto {
  description: string | null;
  url: string | null;
  backCoverUrl: string | null;
  trailerUrl: string | null;
  tagNames: string[];
  tags: Array<{ id: string; name: string }>;
  whisparr: MovieWhisparrStatus;
}

export interface MovieRequestOptionsDto extends Omit<
  RequestOptionsDto,
  'scene'
> {
  movie: { id: string; title: string; studio: string | null };
}

export interface SubmitMovieRequestResponseDto {
  accepted: boolean;
  alreadyExists: boolean;
  movieId: string;
  whisparrMovieId: number | null;
  /** Where the movie is in Whisparr now: one it already had may be downloaded. */
  whisparrState: Exclude<MovieWhisparrState, 'NONE'>;
}
