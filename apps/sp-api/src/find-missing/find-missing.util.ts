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

/** Size limits for the release it takes, in GB of the file. */
export interface MissingSizeLimits {
  minGb?: number | null;
  maxGb?: number | null;
}

/** A size in GB; null when not known. */
export function gbOf(bytes: number | null | undefined): number | null {
  return bytes && bytes > 0 ? bytes / 1024 ** 3 : null;
}

/** Whether a release's size is within the limits. */
export function withinSize(
  release: Pick<MatchedProwlarrRelease, 'size'>,
  limits: MissingSizeLimits,
): boolean {
  // Not set (or from before the limits existed): any.
  const min = limits.minGb ?? null;
  const max = limits.maxGb ?? null;
  if (min === null && max === null) {
    return true;
  }
  // A size that can't be checked isn't taken: a wrong guess is a wasted grab.
  const gb = gbOf(release.size);
  if (gb === null) {
    return false;
  }
  return (min === null || gb >= min) && (max === null || gb <= max);
}

/**
 * A pack or site rip: many scenes in one ("MegaPACK", "SiteRip", "Part 1
 * of 2"). Never the one scene, so never taken.
 */
export function isPack(title: string): boolean {
  const words = title.toLowerCase().split(/[^a-z0-9]+/);
  return (
    words.some(
      (word, index) =>
        word === 'pack' ||
        word === 'packs' ||
        // "MegaPACK", "MegaFuckPack"; not "backpack" or "sixpack".
        /^mega[a-z]*pack$/.test(word) ||
        word === 'siterip' ||
        // "Site-Rip", "Site.Rip".
        (word === 'site' && words[index + 1] === 'rip') ||
        word === 'collection',
    ) || /\bpart\W+\d+\W+of\W+\d+\b/i.test(title)
  );
}

/**
 * The release to take for a wanted scene, or null. Only a strong match (its
 * name names the scene) on usenet, so it goes through Finished downloads,
 * which checks the file is the scene before it's linked, and within your
 * size limits, and not a pack. Ones that failed or turned out to be
 * another scene before, or that you skipped, are left out. Of the rest: the
 * most recent post, then the largest.
 */
export function pickMissingRelease(
  releases: MatchedProwlarrRelease[],
  leaveOut: (release: MatchedProwlarrRelease) => boolean,
  limits: MissingSizeLimits = {},
): MatchedProwlarrRelease | null {
  const sure = releases.filter(
    (release) =>
      release.match?.strength === 'strong' &&
      release.protocol === 'usenet' &&
      !release.failedBefore &&
      !isPack(release.title) &&
      !leaveOut(release) &&
      withinSize(release, limits),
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
