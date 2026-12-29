import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  WhisparrAdapter,
  type WhisparrQualityProfileRules,
} from '../providers/whisparr/whisparr.adapter';
import {
  resolutionOfHeight,
  type QualityMode,
  type QualityRule,
} from './find-missing.util';

/** Whisparr's profiles change rarely: read again after this long. */
const PROFILES_TTL = 10 * 60_000;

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
