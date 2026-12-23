import { mapPath } from '../organizer/whisparr-handoff.service';

/** What reading the movie folder needs from Prisma (any client, or a mock). */
interface MovieFolderSource {
  requestSettings: {
    findUnique(args: {
      where: { key: string };
    }): Promise<{ movieRootFolderPath?: string | null } | null>;
  };
  organizerSettings: {
    findUnique(args: { where: { key: string } }): Promise<{
      whisparrPathFrom?: string | null;
      whisparrPathTo?: string | null;
    } | null>;
  };
}

/**
 * The movie folder chosen in Settings → Integrations → Whisparr → Requests,
 * as Stash sees it: Whisparr's path turned into Stash's with the folder
 * mapping in Settings → Automation (as renames and scans do). Null when no
 * movie folder is chosen; throws when the settings can't be read.
 */
export async function readMovieFolder(
  prisma: MovieFolderSource,
): Promise<string | null> {
  // A failed read throws: the callers stop rather than treat movies as
  // scenes because the settings couldn't be read.
  const [requests, organizer] = await Promise.all([
    prisma.requestSettings.findUnique({ where: { key: 'GLOBAL' } }),
    prisma.organizerSettings.findUnique({ where: { key: 'GLOBAL' } }),
  ]);
  const folder = requests?.movieRootFolderPath?.trim();
  if (!folder) {
    return null;
  }
  return (
    mapPath(folder, organizer?.whisparrPathTo, organizer?.whisparrPathFrom)
      // Shown as a folder, without the separator it may end with.
      .replace(/(.)[\\/]+$/, '$1')
  );
}

/**
 * True when the file is inside the movie folder (at any depth). Separators
 * are compared loosely, so a Windows path matches either way; letter case
 * counts, as it does for Library → Movies.
 */
export function isInMovieFolder(
  path: string | null | undefined,
  folder: string | null | undefined,
): boolean {
  if (!path || !folder) {
    return false;
  }
  const slashes = (value: string) => value.replace(/\\/g, '/');
  const base = slashes(folder.trim()).replace(/\/+$/, '');
  return slashes(path).startsWith(`${base}/`);
}

/** True when any of the scene's files is inside the movie folder. */
export function hasMovieFile(
  scene: { files: Array<{ path: string }> },
  folder: string | null | undefined,
): boolean {
  return (
    !!folder && scene.files.some((file) => isInMovieFolder(file.path, folder))
  );
}
