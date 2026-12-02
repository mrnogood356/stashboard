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

/** Size limits for the release it takes, in GB per hour of the scene. */
export interface MissingSizeLimits {
  minGbPerHour: number | null;
  maxGbPerHour: number | null;
}

/** GB per hour of a release for a scene this long; null when either isn't known. */
export function gbPerHour(
  bytes: number | null | undefined,
  seconds: number | null | undefined,
): number | null {
  if (!bytes || !seconds || bytes <= 0 || seconds <= 0) {
    return null;
  }
  return bytes / 1024 ** 3 / (seconds / 3600);
}

/** Whether a release's size is within the limits, for a scene this long. */
export function withinSize(
  release: Pick<MatchedProwlarrRelease, 'size'>,
  seconds: number | null | undefined,
  limits: MissingSizeLimits,
): boolean {
  // Not set (or from before the limits existed): any.
  const min = limits.minGbPerHour ?? null;
  const max = limits.maxGbPerHour ?? null;
  if (min === null && max === null) {
    return true;
  }
  // A size that can't be checked isn't taken: a wrong guess is a wasted grab.
  const density = gbPerHour(release.size, seconds);
  if (density === null) {
    return false;
  }
  return (min === null || density >= min) && (max === null || density <= max);
}

/**
 * The release to take for a wanted scene, or null. Only a strong match (its
 * name names the scene) on usenet, so it goes through Finished downloads,
 * which checks the file is the scene before it's linked, and within your
 * size limits for the scene's length. Ones that failed or turned out to be
 * another scene before, or that you skipped, are left out. Of the rest: the
 * most recent post, then the largest.
 */
export function pickMissingRelease(
  releases: MatchedProwlarrRelease[],
  leaveOut: (release: MatchedProwlarrRelease) => boolean,
  seconds: number | null = null,
  limits: MissingSizeLimits = { minGbPerHour: null, maxGbPerHour: null },
): MatchedProwlarrRelease | null {
  const sure = releases.filter(
    (release) =>
      release.match?.strength === 'strong' &&
      release.protocol === 'usenet' &&
      !release.failedBefore &&
      !leaveOut(release) &&
      withinSize(release, seconds, limits),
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
