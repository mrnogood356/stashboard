import { Injectable, Logger } from '@nestjs/common';
import { mapPath } from '../organizer/map-path';
import { PrismaService } from '../prisma/prisma.service';
import {
  WhisparrAdapter,
  type WhisparrAdapterBaseConfig,
} from '../providers/whisparr/whisparr.adapter';

/** Where Whisparr keeps its full movies, its scenes and its root folders. */
interface WhisparrFolders {
  movieFolders: string[];
  sceneFolders: string[];
  rootFolders: string[];
}

/** How long the movie folders are kept before Whisparr is asked again. */
const KEEP_FOR_MS = 5 * 60 * 1000;

/**
 * The folders Whisparr keeps its full movies in (each movie's own folder,
 * e.g. …/movies/Deep Anal Desires (2026)), as Stash sees them. A file inside
 * one is a movie: scene matching, renames and the hand-over leave it alone,
 * and it's put in a Stash group.
 *
 * Only a movie's own folder counts, never a root folder: a folder Whisparr
 * reports for a movie that is a root folder, holds one, or holds a scene's
 * folder is left out, so scenes are never taken for movies.
 */
@Injectable()
export class MovieFolderService {
  private readonly logger = new Logger(MovieFolderService.name);
  /**
   * The last folders Whisparr gave, as it sees them, for the Whisparr they
   * came from: kept as an outage's fallback even once out of date. Mapped
   * to Stash's paths on each look, so a changed mapping counts at once.
   */
  private known: {
    baseUrl: string;
    at: number;
    generation: number;
    /** Which read it came from (see reads). */
    order: number;
    folders: WhisparrFolders;
  } | null = null;
  private reading: {
    baseUrl: string;
    generation: number;
    order: number;
    result: Promise<WhisparrFolders>;
  } | null = null;
  /** Reads started so far, numbering each in turn. */
  private reads = 0;
  /** Moved on by forget(): an answer asked for before then is out of date. */
  private generation = 0;
  /** Used by tests to move time along. */
  now: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly whisparr: WhisparrAdapter,
  ) {}

  /**
   * The movie folders, as Stash sees them; none when Whisparr isn't set up.
   * `fresh` asks Whisparr now (a new import may be a movie added since).
   * When Whisparr can't be asked, the last folders it gave are used; with
   * none, this throws, so callers stop rather than take movies for scenes.
   */
  async folders(options: { fresh?: boolean } = {}): Promise<string[]> {
    const config = await this.whisparrConfig();
    if (!config) {
      this.known = null;
      return [];
    }
    const whisparr = await this.whisparrFolders(config, options.fresh ?? false);
    const organizer = await this.prisma.organizerSettings.findUnique({
      where: { key: 'GLOBAL' },
    });
    return movieFoldersFrom(whisparr, (path) =>
      mapPath(path, organizer?.whisparrPathTo, organizer?.whisparrPathFrom),
    );
  }

  /** Whisparr is set up, enabled and tested: it's where movies come from. */
  async whisparrReady(): Promise<boolean> {
    return (await this.whisparrConfig()) !== null;
  }

  /**
   * Marks the folders read as out of date, so the next look asks Whisparr
   * (a movie was added). They stay the fallback for when it can't be asked.
   */
  forget(): void {
    this.generation += 1;
  }

  private async whisparrFolders(
    config: WhisparrAdapterBaseConfig,
    fresh: boolean,
  ): Promise<WhisparrFolders> {
    const known = this.known?.baseUrl === config.baseUrl ? this.known : null;
    if (
      known &&
      !fresh &&
      known.generation === this.generation &&
      this.now() - known.at < KEEP_FOR_MS
    ) {
      return known.folders;
    }
    // A fresh look asks Whisparr itself: a read already on its way may have
    // started before a new import.
    if (
      fresh ||
      this.reading?.baseUrl !== config.baseUrl ||
      this.reading.generation !== this.generation
    ) {
      const result = this.read(config).finally(() => {
        if (this.reading?.result === result) {
          this.reading = null;
        }
      });
      this.reading = {
        baseUrl: config.baseUrl,
        generation: this.generation,
        order: ++this.reads,
        result,
      };
    }
    const reading = this.reading;
    try {
      const folders = await reading.result;
      // An answer asked for before forget() is used, but not kept: the next
      // look asks again. Nor is one that started before the answer kept:
      // it would put an older answer back.
      if (
        reading.generation === this.generation &&
        reading.order >= (this.known?.order ?? 0)
      ) {
        this.known = {
          baseUrl: config.baseUrl,
          at: this.now(),
          generation: reading.generation,
          order: reading.order,
          folders,
        };
      }
      return folders;
    } catch (error) {
      // What Whisparr said last, as it is now: another read may have
      // brought an answer in while this one was failing.
      const last = this.known?.baseUrl === config.baseUrl ? this.known : null;
      if (last) {
        this.logger.warn(
          `Couldn't ask Whisparr where its movies are; using what it said last: ${messageOf(error)}`,
        );
        return last.folders;
      }
      throw error;
    }
  }

  private async read(
    config: WhisparrAdapterBaseConfig,
  ): Promise<WhisparrFolders> {
    const [items, roots] = await Promise.all([
      this.whisparr.listItemFolders(config),
      this.whisparr.getRootFolders(config),
    ]);
    return {
      movieFolders: items.movieFolders,
      sceneFolders: items.sceneFolders,
      rootFolders: roots.map((root) => root.path),
    };
  }

  private async whisparrConfig(): Promise<WhisparrAdapterBaseConfig | null> {
    // A failed read throws: callers stop rather than take movies for scenes.
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { type: 'WHISPARR' },
    });
    const baseUrl = integration?.baseUrl?.trim();
    if (
      !integration ||
      !integration.enabled ||
      integration.status !== 'CONFIGURED' ||
      !baseUrl
    ) {
      return null;
    }
    return { baseUrl, apiKey: integration.apiKey };
  }
}

/**
 * The movie folders worth trusting, as Stash sees them: each movie's folder
 * that is inside one of Whisparr's root folders (never a root itself) and
 * holds no scene's folder.
 */
export function movieFoldersFrom(
  whisparr: WhisparrFolders,
  toStash: (path: string) => string,
): string[] {
  const roots = whisparr.rootFolders.filter((root) => root.trim());
  const folders = whisparr.movieFolders.filter(
    (folder) =>
      roots.some((root) => isInMovieFolder(folder, root)) &&
      !roots.some((root) => sameOrInside(root, folder)) &&
      !whisparr.sceneFolders.some((scene) => sameOrInside(scene, folder)),
  );
  // Checked again as Stash sees them: a mapping can turn a movie's folder
  // into a root folder, or one that holds a scene's.
  const stashRoots = roots.map(toStash);
  const stashScenes = whisparr.sceneFolders.map(toStash);
  return [
    ...new Set(
      folders
        .map((folder) =>
          // Kept as a folder, without the separator it may end with.
          toStash(folder)
            .trim()
            .replace(/(.)[\\/]+$/, '$1'),
        )
        .filter(
          (folder) =>
            !isWholeDisk(folder) &&
            !stashRoots.some((root) => sameOrInside(root, folder)) &&
            !stashScenes.some((scene) => sameOrInside(scene, folder)),
        ),
    ),
  ];
}

/**
 * True for a folder that holds every file: nothing, "/", a drive ("C:",
 * "C:\\") or a network share ("\\\\nas\\media", "//nas/media"). A mapping
 * can turn a movie's folder into one.
 */
function isWholeDisk(folder: string): boolean {
  const path = folder.trim();
  return (
    /^([A-Za-z]:)?[\\/]*$/.test(path) ||
    /^[\\/]{2}[^\\/]+([\\/]+[^\\/]+)?[\\/]*$/.test(path)
  );
}

/**
 * True when the file is inside the folder (at any depth). Separators are
 * compared loosely, so a Windows path matches either way; letter case
 * counts, as it does for Library → Movies.
 */
export function isInMovieFolder(
  path: string | null | undefined,
  folder: string | null | undefined,
): boolean {
  if (!path || !folder) {
    return false;
  }
  const base = slashes(folder.trim()).replace(/\/+$/, '');
  return slashes(path).startsWith(`${base}/`);
}

/** True when the file is inside any of the movie folders. */
export function isInAnyMovieFolder(
  path: string | null | undefined,
  folders: readonly string[] | null | undefined,
): boolean {
  return !!folders && folders.some((folder) => isInMovieFolder(path, folder));
}

/** True when any of the scene's files is inside a movie folder. */
export function hasMovieFile(
  scene: { files: Array<{ path: string }> },
  folders: readonly string[] | null | undefined,
): boolean {
  return scene.files.some((file) => isInAnyMovieFolder(file.path, folders));
}

/** True when `path` is `folder` or inside it. */
function sameOrInside(path: string, folder: string): boolean {
  const trim = (value: string) => slashes(value.trim()).replace(/\/+$/, '');
  return trim(path) === trim(folder) || isInMovieFolder(path, folder);
}

function slashes(value: string): string {
  return value.replace(/\\/g, '/');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
