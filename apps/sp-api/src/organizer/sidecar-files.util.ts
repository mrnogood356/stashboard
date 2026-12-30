import { constants, promises as fs } from 'node:fs';
import * as path from 'node:path';

/**
 * Files a player finds beside a video by its name: subtitles and
 * funscripts. Stash's moveFiles moves only the video (stashapp/stash#7389),
 * so these are moved after it, or they stop working and look like leftovers.
 */
export const SIDECAR_EXTENSIONS = new Set([
  'srt',
  'vtt',
  'ass',
  'ssa',
  'sub',
  'idx',
  'sup',
  'funscript',
]);

const VIDEO_EXTENSIONS = new Set([
  '3g2',
  '3gp',
  'asf',
  'avi',
  'flv',
  'm2ts',
  'm4v',
  'mkv',
  'mov',
  'mp4',
  'mpeg',
  'mpg',
  'mts',
  'ogv',
  'ts',
  'webm',
  'wmv',
]);

/** A tag between the name and the extension (".en", ".forced", ".roll"): short and plain. */
const TAG = /^(?:\.[^./\\]{1,24}){0,3}$/;

function stemOf(name: string): string {
  return name.slice(0, name.length - path.extname(name).length);
}

/**
 * The subtitles and funscripts that belong to this video: its own name, an
 * optional tag or two, and a sidecar extension. One that matches another
 * video in the folder more closely ("Scene.Part2.srt" beside "Scene.mp4"
 * and "Scene.Part2.mp4") is that video's, not this one's.
 */
export async function sidecarsOf(videoPath: string): Promise<string[]> {
  const folder = path.dirname(videoPath);
  const name = path.basename(videoPath);
  const stem = stemOf(name);
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const otherStems = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name !== name &&
        VIDEO_EXTENSIONS.has(path.extname(entry.name).slice(1).toLowerCase()),
    )
    .map((entry) => stemOf(entry.name))
    .filter((other) => other.length > stem.length && other.startsWith(stem));
  return entries
    .filter((entry) => {
      if (!entry.isFile() || entry.name === name) {
        return false;
      }
      const ext = path.extname(entry.name).slice(1).toLowerCase();
      if (!SIDECAR_EXTENSIONS.has(ext) || !entry.name.startsWith(stem)) {
        return false;
      }
      const tag = stemOf(entry.name).slice(stem.length);
      if (!TAG.test(tag)) {
        return false;
      }
      return !otherStems.some((other) => stemOf(entry.name).startsWith(other));
    })
    .map((entry) => path.join(folder, entry.name))
    .sort();
}

/**
 * Moves a video's subtitles and funscripts after the video went from one
 * path to another, keeping each one's tag and extension. One already at the
 * new place is left where it is and reported, never overwritten.
 */
export async function moveSidecars(
  fromVideo: string,
  toVideo: string,
): Promise<{ moved: string[]; failed: string[] }> {
  const moved: string[] = [];
  const failed: string[] = [];
  const fromStem = stemOf(path.basename(fromVideo));
  const toFolder = path.dirname(toVideo);
  const toStem = stemOf(path.basename(toVideo));
  if (path.dirname(fromVideo) === toFolder && fromStem === toStem) {
    return { moved, failed };
  }
  for (const sidecar of await sidecarsOf(fromVideo)) {
    const rest = path.basename(sidecar).slice(fromStem.length);
    const target = path.join(toFolder, toStem + rest);
    try {
      if (await exists(target)) {
        failed.push(`${sidecar}: ${target} is already there`);
        continue;
      }
      await moveFile(sidecar, target);
      moved.push(target);
    } catch (error) {
      failed.push(
        `${sidecar}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { moved, failed };
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.lstat(file);
    return true;
  } catch {
    return false;
  }
}

/** A rename, or a copy and delete when the two are on different disks. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
      throw error;
    }
    await fs.copyFile(from, to, constants.COPYFILE_EXCL);
    await fs.unlink(from);
  }
}
