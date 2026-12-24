import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { MovieFolderService } from './movie-folder';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { StashdbAdapterBaseConfig } from '../providers/stashdb/stashdb.types';
import type { ThePornDbMovie } from '../providers/theporndb/theporndb.api';
import {
  WhisparrAdapter,
  type WhisparrTpdbMovie,
} from '../providers/whisparr/whisparr.adapter';
import type { SubmitSceneRequestDto } from '../requests/dto/submit-scene-request.dto';
import { RequestsService } from '../requests/requests.service';
import type {
  MovieDetailsDto,
  MovieFeedResponseDto,
  MovieItemDto,
  MovieRequestOptionsDto,
  MoviesQueryDto,
  MovieWhisparrStatus,
  SubmitMovieRequestResponseDto,
} from './dto/movies.dto';

const DEFAULT_PER_PAGE = 24;

type WhisparrConfig = { baseUrl: string; apiKey: string | null };

/**
 * Full movies from ThePornDB, apart from scenes (issue #193), and sending
 * one to Whisparr. whisparr-next keeps movies next to scenes, and adds a
 * ThePornDB movie by its UUID (foreign id `tpdbid:<uuid>`).
 */
@Injectable()
export class MoviesService {
  private readonly logger = new Logger(MoviesService.name);

  constructor(
    private readonly catalogProviderService: CatalogProviderService,
    private readonly stashdbAdapter: StashdbAdapter,
    private readonly whisparrAdapter: WhisparrAdapter,
    private readonly requestsService: RequestsService,
  ) {}

  @Optional()
  @Inject(MovieFolderService)
  private readonly movieFolder?: MovieFolderService;

  @Optional()
  @Inject(ActivityService)
  private readonly activity?: ActivityService;

  async getMovies(query: MoviesQueryDto): Promise<MovieFeedResponseDto> {
    const page = query.page ?? 1;
    const perPage = query.perPage ?? DEFAULT_PER_PAGE;
    const config = await this.thePornDbConfig();
    const studioId = query.studioId?.trim();
    const list = await this.stashdbAdapter.getMovies(config, {
      page,
      perPage,
      text: query.query,
      studioIds: studioId ? [studioId] : [],
      tagIds: query.tagIds ?? [],
      tagMode: query.tagMode ?? 'OR',
      sort: query.sort ?? 'DATE',
      direction: query.direction ?? 'DESC',
    });
    const { status, found } = await this.whisparrMovies(
      list.movies.map((movie) => movie.id),
    );
    return {
      total: list.total,
      page,
      perPage,
      hasMore: page * perPage < list.total,
      items: list.movies.map((movie) => withState(movie, status, found)),
      whisparr: status,
    };
  }

  async getMovie(movieId: string): Promise<MovieDetailsDto> {
    const config = await this.thePornDbConfig();
    const movie = await this.stashdbAdapter.getMovieById(movieId, config);
    const { status, found } = await this.whisparrMovies([movie.id]);
    return { ...movie, ...withState(movie, status, found), whisparr: status };
  }

  async getRequestOptions(movieId: string): Promise<MovieRequestOptionsDto> {
    const whisparrConfig = await this.requestsService.getWhisparrConfig();
    const movie = await this.stashdbAdapter.getMovieById(
      movieId,
      await this.thePornDbConfig(),
    );
    return {
      movie: { id: movie.id, title: movie.title, studio: movie.studioName },
      ...(await this.requestsService.loadWhisparrChoices(
        whisparrConfig,
        'movie',
      )),
    };
  }

  async submitRequest(
    movieId: string,
    dto: SubmitSceneRequestDto,
  ): Promise<SubmitMovieRequestResponseDto> {
    const whisparrConfig = await this.requestsService.getWhisparrConfig();
    const movie = await this.stashdbAdapter.getMovieById(
      movieId,
      await this.thePornDbConfig(),
    );
    const tpdbId = movie.id.toLowerCase();

    const existing = (
      await this.whisparrAdapter.findTpdbMovies([tpdbId], whisparrConfig)
    ).get(tpdbId);
    if (existing) {
      // Whisparr has it but may not be looking for it: asking for it here
      // is asking Whisparr to look, as the request says.
      const started: string[] = [];
      if (!existing.hasFile) {
        if (dto.monitored && !existing.monitored) {
          await this.whisparrAdapter.monitorMovies(whisparrConfig, [
            existing.movieId,
          ]);
          started.push('now monitored');
        }
        if (dto.searchForMovie && (dto.monitored || existing.monitored)) {
          await this.whisparrAdapter.searchMovies(whisparrConfig, [
            existing.movieId,
          ]);
          started.push('searching');
        }
      }
      this.logger.log(
        `Requested movie “${movie.title}” (${tpdbId}); already in Whisparr (movie ${existing.movieId}${started.length > 0 ? `, ${started.join(', ')}` : ''}).`,
      );
      if (started.length > 0) {
        await this.activity?.record({
          kind: 'request',
          title: `Requested movie “${movie.title}” (already in Whisparr)`,
          detail:
            started.length === 2
              ? 'Whisparr monitors it now, and is searching for it.'
              : started[0] === 'now monitored'
                ? 'Whisparr monitors it now.'
                : 'Whisparr is searching for it.',
        });
      }
      return {
        accepted: true,
        alreadyExists: true,
        movieId: movie.id,
        whisparrMovieId: existing.movieId,
        whisparrState: existing.hasFile ? 'IN_LIBRARY' : 'WANTED',
      };
    }

    this.requestsService.checkRequestChoices(
      dto,
      await this.requestsService.loadWhisparrChoices(whisparrConfig),
    );

    const created = await this.whisparrAdapter.createMovie(
      {
        title: movie.title,
        studio: movie.studioName ?? '',
        foreignId: `tpdbid:${tpdbId}`,
        tpdbId,
        itemType: 'movie',
        monitored: dto.monitored,
        rootFolderPath: dto.rootFolderPath,
        addOptions: { searchForMovie: dto.searchForMovie },
        qualityProfileId: dto.qualityProfileId,
        tags: dto.tags,
      },
      whisparrConfig,
    );
    // Its folder is a movie's from now on: the next look asks Whisparr.
    this.movieFolder?.forget();
    this.logger.log(
      `Requested movie “${movie.title}” in Whisparr (movie ${created.movieId ?? 'unknown'}, ThePornDB ${tpdbId}${dto.searchForMovie ? ', searching' : ''}).`,
    );
    await this.activity?.record({
      kind: 'request',
      title: `Requested movie “${movie.title}” in Whisparr`,
      detail: dto.searchForMovie ? 'Whisparr is searching for it.' : null,
    });
    return {
      accepted: true,
      alreadyExists: false,
      movieId: movie.id,
      whisparrMovieId: created.movieId ?? null,
      whisparrState: 'WANTED',
    };
  }

  /** ThePornDB, set up in Settings, whatever catalog is being browsed. */
  private async thePornDbConfig(): Promise<StashdbAdapterBaseConfig> {
    try {
      const provider =
        await this.catalogProviderService.getProvider('THEPORNDB');
      return { baseUrl: provider.baseUrl, apiKey: provider.apiKey };
    } catch {
      throw new ConflictException(
        'Movies come from ThePornDB: set it up in Settings → Integrations first.',
      );
    }
  }

  /**
   * Which of these movies Whisparr has. Never fails: without Whisparr, the
   * movies just show no state.
   */
  private async whisparrMovies(ids: string[]): Promise<{
    status: MovieWhisparrStatus;
    found: Map<string, WhisparrTpdbMovie>;
  }> {
    let config: WhisparrConfig;
    try {
      config = await this.requestsService.getWhisparrConfig();
    } catch {
      return { status: 'OFF', found: new Map() };
    }
    try {
      return {
        status: 'OK',
        found: await this.whisparrAdapter.findTpdbMovies(ids, config),
      };
    } catch (error) {
      this.logger.warn(
        `Couldn't ask Whisparr which movies it has: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { status: 'UNAVAILABLE', found: new Map() };
    }
  }
}

function withState(
  movie: ThePornDbMovie,
  status: MovieWhisparrStatus,
  found: Map<string, WhisparrTpdbMovie>,
): MovieItemDto {
  const whisparr = found.get(movie.id.toLowerCase());
  return {
    ...movie,
    whisparrState:
      status !== 'OK'
        ? null
        : !whisparr
          ? 'NONE'
          : whisparr.hasFile
            ? 'IN_LIBRARY'
            : 'WANTED',
    whisparrMovieId: whisparr?.movieId ?? null,
  };
}
