import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { mapPath } from '../organizer/whisparr-handoff.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import type {
  StashAdapterBaseConfig,
  StashOrganizerScene,
} from '../providers/stash/stash.types';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { ThePornDbMovieDetails } from '../providers/theporndb/theporndb.api';
import {
  WhisparrAdapter,
  type WhisparrFullMovie,
} from '../providers/whisparr/whisparr.adapter';
import { RequestsService } from '../requests/requests.service';
import { isInMovieFolder, readMovieFolder } from './movie-folder';

/** Movies looked at per run, so one run never takes long. */
const PER_RUN = 25;
/** Ungrouped scenes read per page, and pages read at most per run. */
const PAGE_SIZE = 50;
const MAX_PAGES = 20;
/** A movie Whisparr doesn't know (yet) is looked at again after this long. */
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;

export interface MovieGroupsResult {
  /** Movies put in a group this run. */
  grouped: string[];
  /** Why the first one that couldn't be grouped wasn't, in plain words. */
  problem: string | null;
}

/**
 * Puts each movie Whisparr downloaded (a file in the movie folder) in a Stash
 * group made from its ThePornDB details: the cover, studio, date, length and
 * description. A group is how Stash shows a movie. The movie's scene gets
 * the movie's title, date and studio too when it has no title yet.
 */
@Injectable()
export class MovieGroupsService {
  private readonly logger = new Logger(MovieGroupsService.name);
  /** The page of ungrouped scenes the next run starts from. */
  private nextPage = 1;
  /** Scenes that couldn't be grouped, with when to look at them again. */
  private readonly retryAt = new Map<string, number>();
  /** Used by tests to move time along. */
  now: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly stash: StashAdapter,
    private readonly stashdb: StashdbAdapter,
    private readonly whisparr: WhisparrAdapter,
    private readonly catalogProvider: CatalogProviderService,
    private readonly requests: RequestsService,
  ) {}

  @Optional()
  @Inject(ActivityService)
  private readonly activity?: ActivityService;

  /**
   * Groups the movies in the movie folder that aren't in a group yet. Never
   * throws: what went wrong comes back as the problem.
   */
  async groupNewMovies(
    config: StashAdapterBaseConfig,
  ): Promise<MovieGroupsResult> {
    const result: MovieGroupsResult = { grouped: [], problem: null };
    try {
      const folder = await readMovieFolder(this.prisma);
      if (!folder) {
        return result;
      }
      const scenes = await this.candidates(config, folder);
      if (scenes.length === 0) {
        return result;
      }
      // Movies come from ThePornDB: without it there's nothing to fill a
      // group with, and nothing to say on every run. Checked before asking
      // Whisparr for its whole list.
      const catalog = await this.catalogProvider
        .getProvider('THEPORNDB')
        .catch(() => null);
      if (!catalog) {
        this.logger.debug('ThePornDB isn’t set up: movies aren’t grouped.');
        return result;
      }
      const [movies, organizer] = await Promise.all([
        this.requests
          .getWhisparrConfig()
          .then((whisparr) => this.whisparr.listFullMovies(whisparr)),
        this.prisma.organizerSettings.findUnique({ where: { key: 'GLOBAL' } }),
      ]);
      const toStash = (path: string) =>
        mapPath(path, organizer?.whisparrPathTo, organizer?.whisparrPathFrom);
      const details = new Map<string, Promise<ThePornDbMovieDetails>>();
      for (const scene of scenes) {
        const movie = movieFor(scene, folder, movies, toStash);
        if (!movie) {
          this.later(scene.id);
          result.problem ??= `Whisparr has no movie for ${scene.files[0]?.path ?? `Stash scene ${scene.id}`}, so it wasn't put in a group.`;
          continue;
        }
        try {
          if (!details.has(movie.tpdbId)) {
            details.set(
              movie.tpdbId,
              this.stashdb.getMovieById(movie.tpdbId, {
                baseUrl: catalog.baseUrl,
                apiKey: catalog.apiKey,
              }),
            );
          }
          const info = await details.get(movie.tpdbId)!;
          await this.group(config, scene, info);
          this.retryAt.delete(scene.id);
          result.grouped.push(info.title);
        } catch (error) {
          this.later(scene.id);
          result.problem ??= `Couldn't put “${movie.title}” in a group: ${messageOf(error)}`;
        }
      }
    } catch (error) {
      result.problem = `Couldn't put new movies in groups: ${messageOf(error)}`;
    }
    if (result.grouped.length > 0) {
      this.logger.log(
        `Put ${result.grouped.length} ${result.grouped.length === 1 ? 'movie' : 'movies'} in a Stash group: ${result.grouped.join(', ')}.`,
      );
      await this.activity?.record({
        kind: 'match',
        title:
          result.grouped.length === 1
            ? `Made a Stash group for the movie “${result.grouped[0]}”`
            : `Made Stash groups for ${result.grouped.length} movies`,
        detail: result.grouped.join('\n'),
        count: result.grouped.length,
      });
    }
    if (result.problem) {
      this.logger.warn(result.problem);
    }
    return result;
  }

  /**
   * Up to PER_RUN ungrouped scenes in the movie folder that are due a try,
   * paging past ones waiting for a retry so older movies are reached too.
   */
  private async candidates(
    config: StashAdapterBaseConfig,
    folder: string,
  ): Promise<StashOrganizerScene[]> {
    const now = this.now();
    const picked: StashOrganizerScene[] = [];
    const seen = new Set<string>();
    const read = async (page: number): Promise<boolean> => {
      const { total, scenes } = await this.stash.findUngroupedScenesIn(
        config,
        folder,
        page,
        PAGE_SIZE,
      );
      for (const scene of scenes) {
        if (
          !seen.has(scene.id) &&
          scene.files.some((file) => isInMovieFolder(file.path, folder)) &&
          (this.retryAt.get(scene.id) ?? 0) <= now
        ) {
          seen.add(scene.id);
          picked.push(scene);
        }
      }
      return scenes.length === 0 || page * PAGE_SIZE >= total;
    };
    // The newest page every run, so a new download is grouped straight
    // away; then on from where the last run stopped, so a long run of
    // scenes waiting for a retry doesn't hide the ones after it for good.
    let reachedEnd = await read(1);
    let page = Math.max(2, this.nextPage);
    for (
      let pages = 1;
      !reachedEnd && pages < MAX_PAGES && picked.length < PER_RUN;
      pages++, page++
    ) {
      reachedEnd = await read(page);
    }
    this.nextPage = reachedEnd ? 1 : page;
    return picked.slice(0, PER_RUN);
  }

  /** Finds or makes the movie's group, and puts the scene in it. */
  private async group(
    config: StashAdapterBaseConfig,
    scene: StashOrganizerScene,
    info: ThePornDbMovieDetails,
  ): Promise<void> {
    const studioId = info.studioName
      ? await this.stash.findStudioByName(config, info.studioName)
      : null;
    const urls = info.url ? [info.url] : [];
    // A group of the same name is this movie's only when something else
    // agrees too: the same date, or (with no date on either) the same
    // studio. Otherwise it's another movie, which gets its own group.
    const sameName = await this.stash.findGroupsByName(config, info.title);
    const groupId =
      sameName.find((group) => sameMovie(group, info))?.id ??
      (await this.stash.createGroup(config, {
        name: info.title,
        date: info.date,
        duration: info.duration,
        studioId,
        synopsis: info.description,
        urls,
        frontImageUrl: info.coverUrl,
        backImageUrl: info.backCoverUrl,
      }));
    await this.stash.addSceneToGroup(config, scene.id, groupId, {
      title: info.title,
      date: info.date,
      studioId,
      details: info.description,
      urls,
      coverImageUrl: info.coverUrl ?? info.imageUrl,
    });
  }

  private later(sceneId: string): void {
    this.retryAt.set(sceneId, this.now() + RETRY_AFTER_MS);
  }
}

/**
 * The Whisparr movie a scene's file belongs to: its file exactly, or failing
 * that the movie whose folder holds it (Whisparr can be a refresh behind on
 * the file's name).
 */
export function movieFor(
  scene: StashOrganizerScene,
  folder: string,
  movies: WhisparrFullMovie[],
  toStash: (path: string) => string,
): WhisparrFullMovie | null {
  const files = scene.files
    .map((file) => file.path)
    .filter((path) => isInMovieFolder(path, folder))
    .map(slashes);
  const byFile = movies.find(
    (movie) =>
      movie.filePath && files.includes(slashes(toStash(movie.filePath))),
  );
  if (byFile) {
    return byFile;
  }
  return (
    movies.find(
      (movie) =>
        movie.path &&
        files.some((path) => isInMovieFolder(path, toStash(movie.path!))),
    ) ?? null
  );
}

/** Whether a group of the movie's name is this movie (see group()). */
export function sameMovie(
  group: { date: string | null; studio: string | null },
  info: { date: string | null; studioName: string | null },
): boolean {
  if (group.date || info.date) {
    return group.date === info.date;
  }
  return (
    !!group.studio &&
    !!info.studioName &&
    group.studio.toLowerCase() === info.studioName.toLowerCase()
  );
}

function slashes(path: string): string {
  return path.replace(/\\/g, '/');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
