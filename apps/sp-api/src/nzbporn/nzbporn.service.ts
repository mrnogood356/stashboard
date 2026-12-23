import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationStatus, IntegrationType } from '@prisma/client';
import { DownloadHandoffService } from '../download-handoff/download-handoff.service';
import { IntegrationsService } from '../integrations/integrations.service';
import {
  NZBPORN_ALL_CATEGORY,
  NzbpornAdapter,
  type NzbpornAdapterBaseConfig,
  type NzbpornRelease,
} from '../providers/nzbporn/nzbporn.adapter';
import {
  PrdbAdapter,
  type PrdbAdapterBaseConfig,
  type PrdbScene,
} from '../providers/prdb/prdb.adapter';

/** Releases on one page of Browse nzbporn. */
export const NZBPORN_PAGE_SIZE = 50;
/** The furthest page asked for: Newznab offsets past this get slow. */
const MAX_PAGE = 200;
/** How long PRDB's answer for a release is kept (matched or not). */
const PREVIEW_TTL_MS = 24 * 3600_000;
/** Release names and scenes kept from PRDB, each. */
const PREVIEW_CACHE_LIMIT = 10_000;
/** Listed releases remembered, so Send fetches the NZB nzbporn listed. */
const LISTED_LIMIT = 5_000;

/** nzbporn's categories, as Browse nzbporn offers them. */
export const NZBPORN_CATEGORIES = [
  { id: 6000, name: 'Everything' },
  { id: 6040, name: 'x264' },
  { id: 6030, name: 'XviD' },
  { id: 6020, name: 'WMV' },
  { id: 6070, name: 'Packs' },
  { id: 6999, name: 'Other' },
] as const;

export interface NzbpornSceneDto {
  title: string;
  studio: string | null;
  releaseDate: string | null;
  performers: string[];
  images: string[];
}

export interface NzbpornReleaseDto {
  id: string;
  title: string;
  size: number | null;
  postedAt: string | null;
  category: string | null;
  /** The scene PRDB says it is; null when it can't tell, or isn't set up. */
  scene: NzbpornSceneDto | null;
}

export interface NzbpornPageDto {
  releases: NzbpornReleaseDto[];
  page: number;
  /** More after this page. */
  hasMore: boolean;
  /** Why there are no previews, when there are none: PRDB unset or failing. */
  previews: 'on' | 'not-set-up' | 'failed';
  previewsError: string | null;
}

export interface NzbpornStatusDto {
  /** nzbporn is set up and passed its test. */
  nzbporn: boolean;
  /** PRDB is, for previews. */
  prdb: boolean;
  /** The download client Send uses, if one is set up. */
  client: string | null;
  categories: ReadonlyArray<{ id: number; name: string }>;
}

export interface NzbpornSentDto {
  client: string;
  category: string;
  /** Finished downloads brings it into the library once it's done. */
  broughtIn: boolean;
}

interface Cached<T> {
  value: T;
  at: number;
}

/**
 * Browse nzbporn: its newest releases (or a search), each with the scene
 * PRDB says it is, and Send, which hands one's NZB to SABnzbd or NZBGet.
 */
@Injectable()
export class NzbpornService {
  private readonly logger = new Logger(NzbpornService.name);
  /** Release name to its PRDB scene id; null when PRDB couldn't tell. */
  private readonly matched = new Map<string, Cached<string | null>>();
  private readonly scenes = new Map<string, Cached<PrdbScene>>();
  /** Releases lately listed, by id: their NZB links stay on the server. */
  private readonly listed = new Map<string, NzbpornRelease>();

  now = () => Date.now();

  constructor(
    private readonly integrations: IntegrationsService,
    private readonly nzbporn: NzbpornAdapter,
    private readonly prdb: PrdbAdapter,
    private readonly handoff: DownloadHandoffService,
  ) {}

  async status(): Promise<NzbpornStatusDto> {
    const [nzbporn, prdb, client] = await Promise.all([
      this.configOf(IntegrationType.NZBPORN),
      this.configOf(IntegrationType.PRDB),
      this.handoff.sabConfig().catch(() => null),
    ]);
    return {
      nzbporn: nzbporn !== null,
      prdb: prdb !== null,
      client: client ? this.handoff.clientName : null,
      categories: NZBPORN_CATEGORIES,
    };
  }

  /** One page of releases, newest first, with their previews. */
  async browse(options: {
    query?: string;
    category?: number;
    page?: number;
  }): Promise<NzbpornPageDto> {
    const config = await this.requireNzbporn();
    const page = Math.max(0, Math.floor(options.page ?? 0));
    if (page > MAX_PAGE) {
      throw new BadRequestException('That’s further back than nzbporn goes.');
    }
    const category = options.category ?? NZBPORN_ALL_CATEGORY;
    if (!NZBPORN_CATEGORIES.some((entry) => entry.id === category)) {
      throw new BadRequestException('That isn’t one of nzbporn’s categories.');
    }
    const result = await this.nzbporn.list(config, {
      query: options.query?.trim().slice(0, 200) || undefined,
      category,
      offset: page * NZBPORN_PAGE_SIZE,
      limit: NZBPORN_PAGE_SIZE,
    });
    for (const release of result.releases) {
      this.remember(release);
    }
    const previews = await this.previewsFor(result.releases);
    return {
      releases: result.releases.map((release) => ({
        id: release.id,
        title: release.title,
        size: release.size,
        postedAt: release.postedAt,
        category: release.category,
        scene: previews.scenes.get(release.title) ?? null,
      })),
      page,
      hasMore:
        result.total !== null
          ? (page + 1) * NZBPORN_PAGE_SIZE < result.total
          : result.releases.length === NZBPORN_PAGE_SIZE,
      previews: previews.state,
      previewsError: previews.error,
    };
  }

  /** Hands a listed release's NZB to the download client. */
  async send(id: string): Promise<NzbpornSentDto> {
    const config = await this.requireNzbporn();
    const release = this.listed.get(id);
    if (!release) {
      throw new NotFoundException(
        'That release isn’t in the list any more. Reload the page and pick it again.',
      );
    }
    const nzb = await this.nzbporn.fetchNzb(config, release);
    return this.handoff.sendUnlinked({
      nzb,
      releaseTitle: release.title,
      from: 'nzbporn',
    });
  }

  /**
   * Each release's scene from PRDB: from what's kept when it's fresh, else
   * asked in one batch for the rest. A PRDB failure leaves the releases
   * without previews rather than failing the page.
   */
  private async previewsFor(releases: NzbpornRelease[]): Promise<{
    scenes: Map<string, NzbpornSceneDto>;
    state: NzbpornPageDto['previews'];
    error: string | null;
  }> {
    const scenes = new Map<string, NzbpornSceneDto>();
    const config = await this.configOf(IntegrationType.PRDB);
    if (!config) {
      return { scenes, state: 'not-set-up', error: null };
    }
    const now = this.now();
    const fresh = <T>(entry: Cached<T> | undefined) =>
      entry && now - entry.at < PREVIEW_TTL_MS ? entry : undefined;
    try {
      const unknown = [
        ...new Map(
          releases
            .filter((release) => !fresh(this.matched.get(release.title)))
            .map((release) => [release.title, release]),
        ).values(),
      ];
      if (unknown.length > 0) {
        const found = await this.prdb.resolve(config, unknown);
        for (const release of unknown) {
          keep(
            this.matched,
            release.title,
            found.get(release.title) ?? null,
            now,
          );
        }
      }
      const ids = [
        ...new Set(
          releases.flatMap((release) => {
            const id = this.matched.get(release.title)?.value;
            return id && !fresh(this.scenes.get(id)) ? [id] : [];
          }),
        ),
      ];
      if (ids.length > 0) {
        for (const scene of await this.prdb.scenes(config, ids)) {
          keep(this.scenes, scene.id, scene, now);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Couldn't read previews from PRDB: ${message}`);
      return { scenes, state: 'failed', error: message };
    }
    for (const release of releases) {
      const id = this.matched.get(release.title)?.value;
      const scene = id ? this.scenes.get(id)?.value : undefined;
      if (scene) {
        scenes.set(release.title, {
          title: scene.title,
          studio: scene.studio,
          releaseDate: scene.releaseDate,
          performers: scene.performers,
          images: scene.images,
        });
      }
    }
    return { scenes, state: 'on', error: null };
  }

  private remember(release: NzbpornRelease): void {
    this.listed.delete(release.id);
    this.listed.set(release.id, release);
    while (this.listed.size > LISTED_LIMIT) {
      this.listed.delete(this.listed.keys().next().value as string);
    }
  }

  private async requireNzbporn(): Promise<NzbpornAdapterBaseConfig> {
    const config = await this.configOf(IntegrationType.NZBPORN);
    if (!config) {
      throw new ConflictException(
        'Set up nzbporn in Settings → Integrations to browse it.',
      );
    }
    return config;
  }

  /** An integration's address and key, when it's on and passed its test. */
  private async configOf(
    type: 'NZBPORN' | 'PRDB',
  ): Promise<(NzbpornAdapterBaseConfig & PrdbAdapterBaseConfig) | null> {
    // Not saved yet is "not set up"; a database failure isn't.
    const integration = await this.integrations
      .findOne(type)
      .catch((error: unknown) => {
        if (error instanceof NotFoundException) {
          return null;
        }
        throw error;
      });
    const baseUrl = integration?.baseUrl?.trim();
    if (
      !integration ||
      !integration.enabled ||
      integration.status !== IntegrationStatus.CONFIGURED ||
      !baseUrl
    ) {
      return null;
    }
    return { baseUrl, apiKey: integration.apiKey };
  }
}

/** Kept as the newest, and the oldest dropped past the limit. */
function keep<T>(
  cache: Map<string, Cached<T>>,
  key: string,
  value: T,
  at: number,
) {
  cache.delete(key);
  cache.set(key, { value, at });
  while (cache.size > PREVIEW_CACHE_LIMIT) {
    cache.delete(cache.keys().next().value as string);
  }
}
