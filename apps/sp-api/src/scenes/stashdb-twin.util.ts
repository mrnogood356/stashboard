import { type StashdbMatchScene } from '../providers/stashdb/stashdb.types';

/** How many of a scene's best-known fingerprints are looked up on StashDB. */
export const STASHDB_TWIN_FINGERPRINTS = 10;

const STASHDB_SCENE_URL =
  /^https?:\/\/(?:www\.)?stashdb\.org\/scenes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?(?:[?#].*)?$/i;

/**
 * The StashDB scene id a catalog scene links to, if it links to one. Links
 * to two different StashDB scenes say nothing for sure, so they count as none.
 */
export function stashdbSceneIdFromUrls(
  urls: ReadonlyArray<{ url: string }>,
): string | null {
  const ids = new Set<string>();
  for (const entry of urls) {
    const match = STASHDB_SCENE_URL.exec(entry.url.trim());
    if (match) {
      ids.add(match[1].toLowerCase());
    }
  }
  return ids.size === 1 ? [...ids][0] : null;
}

/**
 * The StashDB scene that shares fingerprints with a scene from another
 * catalog, or null when there's none or more than one could be it. With
 * several, only those close in length to the scene count (within 2%, at
 * least 5 seconds); a guess is never made.
 */
export function pickStashdbTwin(
  candidates: readonly StashdbMatchScene[],
  duration: number | null | undefined,
): StashdbMatchScene | null {
  const unique = [
    ...new Map(candidates.map((scene) => [scene.id, scene])).values(),
  ];
  if (unique.length <= 1) {
    return unique[0] ?? null;
  }
  if (!duration || duration <= 0) {
    return null;
  }
  const tolerance = Math.max(5, duration * 0.02);
  const close = unique.filter(
    (scene) =>
      typeof scene.duration === 'number' &&
      Math.abs(scene.duration - duration) <= tolerance,
  );
  return close.length === 1 ? close[0] : null;
}
