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

/**
 * The one StashDB scene that lists the scene's studio page, or null when
 * none or several do.
 */
export function pickStashdbTwinByUrl(
  candidates: readonly StashdbMatchScene[],
): StashdbMatchScene | null {
  const unique = [
    ...new Map(candidates.map((scene) => [scene.id, scene])).values(),
  ];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * The one StashDB scene from the same studio, on the same day, with the same
 * title (ignoring case, spacing and punctuation), or null when there's none,
 * more than one, or the scene lacks any of the three.
 */
export function pickStashdbTwinByStudioDateTitle(
  candidates: readonly StashdbMatchScene[],
  scene: {
    studioName: string | null;
    date: string | null;
    title: string | null;
  },
): StashdbMatchScene | null {
  const studio = comparable(scene.studioName);
  const title = comparable(scene.title);
  const date = scene.date?.slice(0, 10) ?? '';
  if (!studio || !title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }
  const fits = [
    ...new Map(
      candidates
        .filter(
          (candidate) =>
            candidate.date?.slice(0, 10) === date &&
            comparable(candidate.studio?.name) === studio &&
            comparable(candidate.title) === title,
        )
        .map((candidate) => [candidate.id, candidate]),
    ).values(),
  ];
  return fits.length === 1 ? fits[0] : null;
}

/**
 * Letters and digits only, in any script, lowercase and without accents:
 * "Taboo Heat!" and "taboo-heat" match, and "東京 Studio" and "大阪 Studio"
 * don't.
 */
function comparable(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
