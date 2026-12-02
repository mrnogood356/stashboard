import type { StashdbMatchScene } from '../providers/stashdb/stashdb.types';
import type { DownloadCheck } from './organizer.model';

/**
 * How far a file's length may be from the scene's and still be it, without
 * a fingerprint to go by: a minute and a half, or a tenth of a long scene
 * (intros, outros and cuts differ from site to site).
 */
export function lengthTolerance(sceneSeconds: number): number {
  return Math.max(90, sceneSeconds * 0.1);
}

/**
 * The verdict on a download, from what the catalog says its fingerprints
 * are (`found`) and the scene it was grabbed for (`wanted`). See
 * DownloadVerdict.
 */
export function judgeDownload(
  fileSeconds: number | null,
  wantedId: string,
  found: StashdbMatchScene[],
  wanted: StashdbMatchScene | null,
  catalogName: string,
): DownloadCheck {
  // A scene merged into another comes back under the one it was merged into.
  if (found.some((scene) => scene.id === wantedId || scene.id === wanted?.id)) {
    return {
      verdict: 'confirmed',
      detail: `${catalogName} knows this file as the scene it was grabbed for.`,
      actual: null,
    };
  }
  if (found.length > 0) {
    // Several scenes can share a fingerprint (a compilation, a re-release):
    // the one closest in length is the likeliest.
    const ranked = [...found].sort(
      (a, b) =>
        lengthGap(fileSeconds, a.duration) - lengthGap(fileSeconds, b.duration),
    );
    const closest = ranked[0];
    // Two just as close, or lengths missing to tell them apart: which one it is
    // can't be told, so neither is linked and it waits for you.
    // A missing length can't be compared either, so it can't settle it.
    if (
      ranked.length > 1 &&
      (!fileSeconds ||
        ranked.some((scene) => !scene.duration) ||
        lengthGap(fileSeconds, ranked[1].duration) ===
          lengthGap(fileSeconds, closest.duration))
    ) {
      const names = ranked
        .slice(0, 3)
        .map((scene) => `“${scene.title ?? scene.id}”`)
        .join(', ');
      return {
        verdict: 'held',
        detail: `${catalogName} knows this file as more than one scene (${names}), none of them the one it was grabbed for, so it wasn’t linked.`,
        actual: null,
      };
    }
    return {
      verdict: 'different',
      detail: `${catalogName} knows this file as “${closest.title ?? closest.id}”, not the scene it was grabbed for.`,
      actual: { sceneId: closest.id, title: closest.title },
    };
  }
  const wantedSeconds = wanted?.duration ?? null;
  if (fileSeconds && wantedSeconds) {
    const gap = Math.abs(fileSeconds - wantedSeconds);
    if (gap > lengthTolerance(wantedSeconds)) {
      return {
        verdict: 'held',
        detail: `${catalogName} doesn’t know this file yet, and it runs ${minutes(fileSeconds)} where the scene runs ${minutes(wantedSeconds)}.`,
        actual: null,
      };
    }
    return {
      verdict: 'unconfirmed',
      detail: `${catalogName} doesn’t know this file yet; its length fits (${minutes(fileSeconds)}, the scene ${minutes(wantedSeconds)}).`,
      actual: null,
    };
  }
  // Neither the fingerprints nor the length say it's the scene: held back.
  return {
    verdict: 'held',
    detail: `${catalogName} doesn’t know this file yet, and its length couldn’t be compared, so it wasn’t linked.`,
    actual: null,
  };
}

function lengthGap(file: number | null, scene: number | null): number {
  return file && scene ? Math.abs(file - scene) : Number.MAX_SAFE_INTEGER;
}

function minutes(seconds: number): string {
  const whole = Math.round(seconds / 60);
  return `${whole} min`;
}
