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
import {
  MovieFolderService,
  isInAnyMovieFolder,
  isInMovieFolder,
} from './movie-folder';

/** Movies grouped at most per run, so one run never takes long. */
const PER_RUN = 25;
/** Ungrouped scenes read per page. */
const PAGE_SIZE = 100;
/** A movie that couldn't be grouped is tried again after this long. */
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
  /** The group found or made for a scene that couldn't yet be put in it. */
  private readonly madeFor = new Map<string, string>();
  /** When each scene that couldn't be grouped was last tried. */
  private readonly triedAt = new Map<string, number>();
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
    private readonly movieFolder: MovieFolderService,
  ) {}

  @Optional()
  @Inject(ActivityService)
  private readonly activity?: ActivityService;

  /**
   * Groups the movies in Whisparr's movie folders that aren't in a group yet. Never
   * throws: what went wrong comes back as the problem.
   */
  async groupNewMovies(
    config: StashAdapterBaseConfig,
  ): Promise<MovieGroupsResult> {
    const result: MovieGroupsResult = { grouped: [], problem: null };
    try {
      // Movies come from ThePornDB: without it there's nothing to fill a
      // group with, and nothing to say on every run. Checked before reading
      // Stash's scenes or asking Whisparr for its whole list.
      const catalog = await this.catalogProvider
        .getProvider('THEPORNDB')
        .catch(() => null);
      if (!catalog) {
        this.logger.debug('ThePornDB isn’t set up: movies aren’t grouped.');
        return result;
      }
      const folders = await this.movieFolder.folders();
      if (folders.length === 0) {
        return result;
      }
      const scenes = await this.ungroupedIn(config, folders);
      if (scenes.length === 0) {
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
      // Only files Whisparr has a movie for are tried: one it doesn't know
      // (put there by hand, say) is left alone and takes no one's turn. A
      // movie that couldn't be grouped waits a while, so it doesn't either.
      const now = this.now();
      const due = scenes
        .flatMap((scene) => {
          const movie = movieFor(scene, folders, movies, toStash);
          return movie ? [{ scene, movie }] : [];
        })
        .filter(
          ({ scene }) =>
            (this.retryAt.get(keyOf(config, scene.id)) ?? 0) <= now,
        )
        // Never tried first, then the ones tried longest ago: movies that
        // keep failing take their turn after the rest, not before.
        .sort(
          (left, right) =>
            (this.triedAt.get(keyOf(config, left.scene.id)) ?? 0) -
            (this.triedAt.get(keyOf(config, right.scene.id)) ?? 0),
        )
        .slice(0, PER_RUN);
      const details = new Map<string, Promise<ThePornDbMovieDetails>>();
      for (const { scene, movie } of due) {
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
          this.retryAt.delete(keyOf(config, scene.id));
          this.triedAt.delete(keyOf(config, scene.id));
          this.madeFor.delete(keyOf(config, scene.id));
          result.grouped.push(info.title);
        } catch (error) {
          this.later(keyOf(config, scene.id));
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

  /** Every scene in a movie folder that isn't in a group yet. */
  private async ungroupedIn(
    config: StashAdapterBaseConfig,
    folders: string[],
  ): Promise<StashOrganizerScene[]> {
    const found = new Map<string, StashOrganizerScene>();
    // Asked by the folders the movies are in (…/movies), not movie by
    // movie: one read for a whole collection kept together.
    for (const parent of new Set(folders.map(parentFolder))) {
      // Every page: read 100 at a time.
      for (let page = 1; ; page++) {
        const { total, scenes } = await this.stash.findUngroupedScenesIn(
          config,
          parent,
          page,
          PAGE_SIZE,
        );
        // Stash's path filter is a loose match, and the parent can hold
        // more than movies: only a file in a movie's own folder counts.
        for (const scene of scenes) {
          if (
            scene.files.some((file) => isInAnyMovieFolder(file.path, folders))
          ) {
            found.set(scene.id, scene);
          }
        }
        if (scenes.length === 0 || page * PAGE_SIZE >= total) {
          break;
        }
      }
    }
    return [...found.values()];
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
    const urls = [info.pageUrl, info.url].filter((url): url is string => !!url);
    // A group is this movie's only when it links to the movie's own page
    // on ThePornDB (put there when the group was made): a title, date or
    // studio can be shared by another movie.
    // A group made for this scene on an earlier try that couldn't put the
    // scene in it is used again, not made a second time.
    const groupId =
      this.madeFor.get(keyOf(config, scene.id)) ??
      (info.pageUrl
        ? await this.stash.findGroupByUrl(config, info.pageUrl)
        : null) ??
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
    this.madeFor.set(keyOf(config, scene.id), groupId);
    await this.stash.addSceneToGroup(config, scene.id, groupId, {
      title: info.title,
      date: info.date,
      studioId,
      details: info.description,
      urls,
      coverImageUrl: info.coverUrl ?? info.imageUrl,
    });
  }

  /** key: the scene on its Stash server (see keyOf). */
  private later(key: string): void {
    this.triedAt.set(key, this.now());
    this.retryAt.set(key, this.now() + RETRY_AFTER_MS);
  }
}

/**
 * The Whisparr movie a scene's file belongs to: its file exactly, or failing
 * that the movie whose folder holds it (Whisparr can be a refresh behind on
 * the file's name).
 */
export function movieFor(
  scene: StashOrganizerScene,
  folders: readonly string[],
  movies: WhisparrFullMovie[],
  toStash: (path: string) => string,
): WhisparrFullMovie | null {
  const files = scene.files
    .map((file) => file.path)
    .filter((path) => isInAnyMovieFolder(path, folders))
    .map(slashes);
  const byFile = movies.find(
    (movie) =>
      movie.filePath && files.includes(slashes(toStash(movie.filePath))),
  );
  if (byFile) {
    return byFile;
  }
  // Only a movie whose folder is one of the movie folders: one Whisparr
  // reports at a root folder would otherwise take every file in it.
  const trusted = new Set(folders.map(withoutTrailingSlash));
  return (
    movies.find((movie) => {
      const folder = movie.path ? toStash(movie.path) : null;
      return (
        !!folder &&
        trusted.has(withoutTrailingSlash(folder)) &&
        files.some((path) => isInMovieFolder(path, folder))
      );
    }) ?? null
  );
}

/**
 * The folder a folder is in ("/a/movies/X" → "/a/movies"), in the path's
 * own separators: it goes to Stash's path filter, and a Windows Stash keeps
 * its paths with backslashes, which a forward-slash path never matches.
 */
function parentFolder(folder: string): string {
  const trimmed = folder.replace(/(.)[\\/]+$/, '$1');
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return index > 0 ? trimmed.slice(0, index) : trimmed;
}

function withoutTrailingSlash(folder: string): string {
  return slashes(folder).replace(/(.)\/+$/, '$1');
}

/**
 * A scene's key in the retry state: its id on its own Stash server, since
 * the same id on another server is another scene.
 */
function keyOf(config: StashAdapterBaseConfig, sceneId: string): string {
  return `${config.baseUrl}|${sceneId}`;
}

function slashes(path: string): string {
  return path.replace(/\\/g, '/');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
