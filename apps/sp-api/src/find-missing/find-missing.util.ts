import type { MatchedProwlarrRelease } from '../downloads/downloads.service';

const DAY = 24 * 60 * 60_000;

/**
 * How long to wait before searching again after `misses` searches in a row
 * found nothing: a day, three days, a week, then a month. New releases
 * usually turn up soon after a scene comes out, or much later.
 */
export function waitAfterMisses(misses: number): number {
  if (misses <= 1) {
    return DAY;
  }
  if (misses === 2) {
    return 3 * DAY;
  }
  if (misses === 3) {
    return 7 * DAY;
  }
  return 30 * DAY;
}

/**
 * The release to take for a wanted scene, or null. Only a strong match (its
 * name names the scene) on usenet, so it goes through Finished downloads,
 * which checks the file is the scene before it's linked. Ones that failed
 * or turned out to be another scene before, or that you skipped, are left
 * out. Of the rest: the most recent post, then the largest.
 */
export function pickMissingRelease(
  releases: MatchedProwlarrRelease[],
  leaveOut: (release: MatchedProwlarrRelease) => boolean,
): MatchedProwlarrRelease | null {
  const sure = releases.filter(
    (release) =>
      release.match?.strength === 'strong' &&
      release.protocol === 'usenet' &&
      !release.failedBefore &&
      !leaveOut(release),
  );
  if (sure.length === 0) {
    return null;
  }
  return [...sure].sort(
    (a, b) =>
      (a.ageHours ?? Number.MAX_SAFE_INTEGER) -
        (b.ageHours ?? Number.MAX_SAFE_INTEGER) ||
      (b.size ?? 0) - (a.size ?? 0),
  )[0];
}
