import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  WhisparrAdapter,
  type WhisparrQualityProfileRules,
} from '../providers/whisparr/whisparr.adapter';
import { SceneLifecycle } from '@prisma/client';
import {
  RANK,
  TARGETS,
  type Target,
} from '../smaller-copies/smaller-copies.util';

/** Scenes Find missing searches for, whose profile a warning counts. */
const WANTED: SceneLifecycle[] = [
  SceneLifecycle.REQUESTED,
  SceneLifecycle.FAILED,
];
import {
  resolutionOfHeight,
  type QualityMode,
  type QualityRule,
} from './find-missing.util';

/** Whisparr's profiles change rarely: read again after this long. */
const PROFILES_TTL = 10 * 60_000;
/** Each scene's profile, from all of Whisparr's scenes: kept a little while, as it's a big read. */
const MOVIES_TTL = 5 * 60_000;

/** A quality profile whose cutoff leaves Better copies nothing to upgrade to. */
export interface CutoffProblem {
  id: number;
  name: string;
  /** "none": no cutoff Stashboard can read; "lowest": the cutoff is 480p or lower. */
  reason: 'none' | 'lowest';
  /** Library scenes that follow it. */
  scenes: number;
  /** Wanted scenes that follow it. */
  wanted: number;
  /** Your default profile, which scenes from other catalogs follow. */
  isDefault: boolean;
}

/** How the library stands against each scene's profile cutoff. */
export interface CutoffCheck {
  /** Catalog scenes whose best library copy is below their profile's cutoff and not on the upgrade list yet. */
  below: Array<{ sceneId: string; target: Target }>;
  /** Scenes already on the upgrade list. */
  queued: number;
  /** Library scenes left out: their profile couldn't be read from Whisparr. */
  unresolved: number;
  problems: CutoffProblem[];
}

/**
 * The quality profile a wanted scene is searched with: its own in Whisparr,
 * or for a scene Whisparr doesn't have (one from another catalog) the
 * default profile requests start from, else Whisparr's first.
 */
@Injectable()
export class QualityProfileService {
  private profiles: {
    at: number;
    baseUrl: string;
    value: WhisparrQualityProfileRules[];
  } | null = null;
  private movieProfiles: {
    at: number;
    baseUrl: string;
    value: Map<string, number>;
  } | null = null;
  /** Swapped in tests. */
  now: () => number = Date.now;

  constructor(
    private readonly prisma: PrismaService,
    private readonly whisparr: WhisparrAdapter,
  ) {}

  /**
   * The rule for a scene in this mode; null for "any". Throws when Whisparr
   * or its profiles can't be read, so the search fails and is tried later
   * rather than grabbing what the profile may not allow.
   */
  async ruleFor(
    sceneId: string,
    mode: QualityMode,
  ): Promise<QualityRule | null> {
    if (mode === 'any') {
      return null;
    }
    const config = await this.whisparrConfig();
    if (!config) {
      throw new Error(
        'Whisparr isn’t set up, so the quality profile can’t be read.',
      );
    }
    const own = await this.ownProfileId(sceneId, config);
    const fallback =
      (
        await this.prisma.requestSettings.findUnique({
          where: { key: 'GLOBAL' },
        })
      )?.defaultQualityProfileId ?? null;
    // The scene's own profile, else the default one: either must be found
    // (read again once, in case it's new); only with neither, the first.
    const wanted = own ?? fallback;
    let profiles = await this.profilesOf(config);
    if (wanted !== null && !profiles.some((entry) => entry.id === wanted)) {
      profiles = await this.profilesOf(config, true);
    }
    if (profiles.length === 0) {
      throw new Error('Whisparr has no quality profiles to follow.');
    }
    const profile =
      wanted === null
        ? profiles[0]
        : profiles.find((entry) => entry.id === wanted);
    if (!profile) {
      throw new Error(
        `Whisparr’s quality profile ${wanted} couldn’t be read, so the scene is searched again later.`,
      );
    }
    return {
      mode,
      name: profile.name,
      allowed: [...new Set(profile.allowedHeights.map(resolutionOfHeight))],
      cutoff:
        profile.cutoffHeight === null
          ? null
          : resolutionOfHeight(profile.cutoffHeight),
    };
  }

  /**
   * Library scenes below their quality profile's cutoff: each scene's own
   * profile in Whisparr, else the default one, else Whisparr's first (as
   * Find missing picks). `best` is each catalog scene's best copy in the
   * library, by rank, across all its files (Better copies reads them).
   * Null when Whisparr isn't set up; throws when it can't be read.
   */
  async cutoffCheck(best: Map<string, number>): Promise<CutoffCheck | null> {
    const config = await this.whisparrConfig();
    if (!config) {
      return null;
    }
    const [initialProfiles, movies, settings, wanted, upgrades] =
      await Promise.all([
        this.profilesOf(config),
        this.movieProfilesOf(config),
        this.prisma.requestSettings.findUnique({ where: { key: 'GLOBAL' } }),
        this.prisma.sceneIndex.findMany({
          where: { computedLifecycle: { in: WANTED } },
          select: { stashId: true },
        }),
        this.prisma.qualityUpgrade.findMany({
          select: { sceneId: true, target: true },
        }),
      ]);
    let profiles = initialProfiles;
    const defaultId = settings?.defaultQualityProfileId ?? null;
    const profileIdOf = (sceneId: string): number | null =>
      movies.get(sceneId) ?? defaultId ?? profiles[0]?.id ?? null;
    // A profile named that isn't among those read: read them again once, in
    // case it's new, as a search does.
    const named = new Set<number>(defaultId === null ? [] : [defaultId]);
    for (const sceneId of [
      ...best.keys(),
      ...wanted.map((row) => row.stashId),
    ]) {
      const id = profileIdOf(sceneId);
      if (id !== null) {
        named.add(id);
      }
    }
    if ([...named].some((id) => !profiles.some((entry) => entry.id === id))) {
      profiles = await this.profilesOf(config, true);
    }
    const byId = new Map(profiles.map((profile) => [profile.id, profile]));
    const fallbackId = defaultId ?? profiles[0]?.id ?? null;
    const queuedAt = new Map(upgrades.map((row) => [row.sceneId, row.target]));
    const inLibrary = new Map<number, number>();
    const inWanted = new Map<number, number>();
    const below: CutoffCheck['below'] = [];
    let unresolved = 0;
    for (const [sceneId, rank] of best) {
      const profile = byId.get(profileIdOf(sceneId) ?? -1);
      if (!profile) {
        // Its profile couldn't be read: said, rather than taken as checked.
        unresolved += 1;
        continue;
      }
      inLibrary.set(profile.id, (inLibrary.get(profile.id) ?? 0) + 1);
      const target = cutoffTarget(profile);
      if (target && rank < RANK[target] && queuedAt.get(sceneId) !== target) {
        below.push({ sceneId, target });
      }
    }
    for (const { stashId } of wanted) {
      const id = profileIdOf(stashId);
      if (id !== null && byId.has(id)) {
        inWanted.set(id, (inWanted.get(id) ?? 0) + 1);
      }
    }
    const problems = profiles.flatMap((profile): CutoffProblem[] => {
      const isDefault = profile.id === fallbackId;
      const scenes = inLibrary.get(profile.id) ?? 0;
      const wantedScenes = inWanted.get(profile.id) ?? 0;
      if (
        cutoffTarget(profile) ||
        (scenes === 0 && wantedScenes === 0 && !isDefault)
      ) {
        return [];
      }
      return [
        {
          id: profile.id,
          name: profile.name,
          reason: profile.cutoffHeight === null ? 'none' : 'lowest',
          scenes,
          wanted: wantedScenes,
          isDefault,
        },
      ];
    });
    return {
      below,
      queued: [...queuedAt.keys()].filter((id) => best.has(id)).length,
      unresolved,
      problems,
    };
  }

  /**
   * Puts every library scene below its profile's cutoff on Better copies'
   * upgrade list, as Find missing's upgrade mode does for what it grabs.
   * Returns how many went on; null when Whisparr isn't set up.
   */
  async queueBelowCutoff(best: Map<string, number>): Promise<number | null> {
    const check = await this.cutoffCheck(best);
    if (!check) {
      return null;
    }
    if (check.below.length === 0) {
      return 0;
    }
    const sceneIds = check.below.map((row) => row.sceneId);
    await this.prisma.$transaction([
      // One on the list for another target takes the profile's cutoff now.
      this.prisma.qualityUpgrade.deleteMany({
        where: { sceneId: { in: sceneIds } },
      }),
      this.prisma.qualityUpgrade.createMany({
        data: check.below.map(({ sceneId, target }) => ({ sceneId, target })),
        skipDuplicates: true,
      }),
    ]);
    return check.below.length;
  }

  /** The profile Whisparr searches the scene with, when it has the scene. */
  private async ownProfileId(
    sceneId: string,
    config: { baseUrl: string; apiKey: string | null },
  ): Promise<number | null> {
    const row = await this.prisma.sceneIndex.findUnique({
      where: { stashId: sceneId },
      select: { whisparrMovieId: true },
    });
    if (!row?.whisparrMovieId) {
      return null;
    }
    const movie = await this.whisparr.findMovieById(row.whisparrMovieId, {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey ?? undefined,
    });
    return movie?.qualityProfileId ?? null;
  }

  /** Each Whisparr scene's quality profile, by its catalog id. */
  private async movieProfilesOf(config: {
    baseUrl: string;
    apiKey: string | null;
  }): Promise<Map<string, number>> {
    const kept = this.movieProfiles;
    if (
      kept &&
      kept.baseUrl === config.baseUrl &&
      this.now() - kept.at < MOVIES_TTL
    ) {
      return kept.value;
    }
    const movies = await this.whisparr.getMovieSnapshot({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey ?? undefined,
    });
    const value = new Map(
      movies.flatMap((movie) =>
        movie.qualityProfileId === undefined
          ? []
          : [[movie.stashId, movie.qualityProfileId] as const],
      ),
    );
    this.movieProfiles = { at: this.now(), baseUrl: config.baseUrl, value };
    return value;
  }

  private async profilesOf(
    config: {
      baseUrl: string;
      apiKey: string | null;
    },
    fresh = false,
  ): Promise<WhisparrQualityProfileRules[]> {
    const kept = this.profiles;
    if (
      !fresh &&
      kept &&
      kept.baseUrl === config.baseUrl &&
      this.now() - kept.at < PROFILES_TTL
    ) {
      return kept.value;
    }
    const value = await this.whisparr.getQualityProfileRules({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey ?? undefined,
    });
    this.profiles = { at: this.now(), baseUrl: config.baseUrl, value };
    return value;
  }

  private async whisparrConfig(): Promise<{
    baseUrl: string;
    apiKey: string | null;
  } | null> {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { type: 'WHISPARR' },
    });
    const baseUrl = integration?.baseUrl?.trim();
    if (
      !integration ||
      !integration.enabled ||
      integration.status !== 'CONFIGURED' ||
      !baseUrl
    ) {
      return null;
    }
    return { baseUrl, apiKey: integration.apiKey };
  }
}

/** What Better copies upgrades to under a profile: its cutoff, when that's 720p or more. */
function cutoffTarget(profile: WhisparrQualityProfileRules): Target | null {
  const cutoff =
    profile.cutoffHeight === null
      ? null
      : resolutionOfHeight(profile.cutoffHeight);
  return (TARGETS as readonly string[]).includes(cutoff ?? '')
    ? (cutoff as Target)
    : null;
}
