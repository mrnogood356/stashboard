import { constants, promises as fs } from 'node:fs';
import * as path from 'node:path';
import { VIDEO } from '../automation/folder-watch.util';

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

/** A tag between the name and the extension (".en", ".forced", ".roll"): short and plain. */
const TAG = /^(?:\.[^./\\]{1,24}){0,3}$/;

/** A video Stash scans: the folder watcher's types, and 3G2 as well. */
function isVideo(name: string): boolean {
  return VIDEO.test(name) || /\.3g2$/i.test(name);
}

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
      (entry) => entry.isFile() && entry.name !== name && isVideo(entry.name),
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
      // Another video's own name, or its name and a tag of its own.
      const own = stemOf(entry.name);
      return !otherStems.some(
        (other) => own.startsWith(other) && TAG.test(own.slice(other.length)),
      );
    })
    .map((entry) => path.join(folder, entry.name))
    .sort();
}

/**
 * Moves the subtitles and funscripts found beside a video (with
 * sidecarsOf, before the video moved) to sit beside it at its new path,
 * keeping each one's tag and extension. Found before the move, so the moved
 * video itself is never taken for another one ("Scene.mp4" renamed to
 * "Scene.en.mp4" keeps "Scene.en.srt" as "Scene.en.en.srt"). One already at
 * the new place is left where it is and reported, never overwritten.
 */
export async function moveSidecars(
  sidecars: string[],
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
  for (const sidecar of sidecars) {
    const rest = path.basename(sidecar).slice(fromStem.length);
    const target = path.join(toFolder, toStem + rest);
    try {
      await moveFile(sidecar, target);
      moved.push(target);
    } catch (error) {
      failed.push(
        (error as NodeJS.ErrnoException).code === 'EEXIST'
          ? `${sidecar}: ${target} is already there`
          : `${sidecar}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { moved, failed };
}

/**
 * Puts the file at its new name without ever replacing one there: a hard
 * link fails if the name is taken (a rename would overwrite it, even one
 * another move made a moment ago). Across disks, or where links aren't
 * allowed, an exclusive copy instead. The old name goes once the new is in.
 */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fs.link(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'ENOENT') {
      throw error;
    }
    await fs.copyFile(from, to, constants.COPYFILE_EXCL);
  }
  await fs.unlink(from);
}
