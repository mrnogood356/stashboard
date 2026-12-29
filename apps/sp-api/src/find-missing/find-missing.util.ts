import type { MatchedProwlarrRelease } from '../downloads/downloads.service';
import {
  RANK,
  releaseResolution,
  type Resolution,
} from '../smaller-copies/smaller-copies.util';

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

export const QUALITY_MODES = ['any', 'profile', 'upgrade'] as const;
export type QualityMode = (typeof QUALITY_MODES)[number];

/**
 * A scene's Whisparr quality profile, by picture size: what it allows
 * (null in the list for a release that doesn't say) and where it stops
 * upgrading.
 */
export interface QualityRule {
  mode: Exclude<QualityMode, 'any'>;
  name: string;
  allowed: Array<Resolution | null>;
  cutoff: Resolution | null;
}

/** What a search takes: the size limits, and the quality profile's rule. */
export interface MissingReleaseRules extends MissingSizeLimits {
  quality?: QualityRule | null;
}

/** A picture height from Whisparr (2160, 1080, 720, 480; 0 unknown) as a resolution. */
export function resolutionOfHeight(height: number): Resolution | null {
  if (height >= 2160) {
    return '2160p';
  }
  if (height >= 1080) {
    return '1080p';
  }
  if (height >= 720) {
    return '720p';
  }
  return height > 0 ? '480p' : null;
}

/** Whether the profile allows a release, by the resolution its name says. */
export function qualityAllows(rule: QualityRule, title: string): boolean {
  return rule.allowed.includes(releaseResolution(title));
}

/**
 * A grab below the profile's cutoff, in upgrade mode: the resolution Better
 * copies should then look for. Null when it's at the cutoff already (or
 * there's nothing to reach).
 */
export function upgradeTargetFor(
  rule: QualityRule | null | undefined,
  title: string,
): '2160p' | '1080p' | '720p' | null {
  if (rule?.mode !== 'upgrade' || !rule.cutoff || rule.cutoff === '480p') {
    return null;
  }
  const got = releaseResolution(title);
  return got && RANK[got] >= RANK[rule.cutoff] ? null : rule.cutoff;
}

/** Higher resolution first; one that doesn't say last. */
function byResolution(
  a: Pick<MatchedProwlarrRelease, 'title'>,
  b: Pick<MatchedProwlarrRelease, 'title'>,
): number {
  const rank = (title: string) => {
    const resolution = releaseResolution(title);
    return resolution ? RANK[resolution] : 0;
  };
  return rank(b.title) - rank(a.title);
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
  limits: MissingReleaseRules = {},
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
  const newest = (a: MatchedProwlarrRelease, b: MatchedProwlarrRelease) =>
    (a.ageHours ?? Number.MAX_SAFE_INTEGER) -
      (b.ageHours ?? Number.MAX_SAFE_INTEGER) || (b.size ?? 0) - (a.size ?? 0);
  const rule = limits.quality;
  if (!rule) {
    return [...sure].sort(newest)[0];
  }
  // The profile's qualities, best first (as Whisparr would take them).
  const allowed = sure
    .filter((release) => qualityAllows(rule, release.title))
    .sort((a, b) => byResolution(a, b) || newest(a, b));
  if (rule.mode === 'profile') {
    return allowed[0] ?? null;
  }
  // Upgrade: one at the cutoff if there is; else anything, upgraded later.
  const atCutoff = allowed.find(
    (release) => upgradeTargetFor(rule, release.title) === null,
  );
  const best = [...sure].sort((a, b) => byResolution(a, b) || newest(a, b))[0];
  return atCutoff ?? allowed[0] ?? best;
}
