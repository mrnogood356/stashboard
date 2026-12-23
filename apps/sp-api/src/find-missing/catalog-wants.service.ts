import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { CatalogWant } from '@prisma/client';
import { OPEN_HANDOFF_STATUSES } from '../download-handoff/download-handoff.model';
import { DownloadHandoffService } from '../download-handoff/download-handoff.service';
import { DownloadsService } from '../downloads/downloads.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { runWithRequestedCatalogProvider } from '../providers/catalog/catalog-provider-context';
import {
  CATALOG_PROVIDER_KEYS,
  type CatalogProviderKey,
  getCatalogProviderLabel,
} from '../providers/catalog/catalog-provider.util';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';

/** Where a wanted scene from another catalog is. */
export type CatalogWantState =
  /** Not searched yet, or due a search. */
  | 'searching'
  /** Searched, nothing sure found; searched again later. */
  | 'not-found'
  /** A sure match waits for you in Find missing. */
  | 'found'
  /** Sent to the download client; on its way in. */
  | 'downloading';

export interface CatalogWantDto {
  provider: CatalogProviderKey;
  /** The catalog's own name for it, like “FansDB”. */
  providerLabel: string;
  sceneId: string;
  title: string;
  imageUrl: string | null;
  studio: string | null;
  releaseDate: string | null;
  addedAt: string;
  state: CatalogWantState;
  /** What the last search said, when it said something. */
  detail: string | null;
  /** When it's searched again, after a search found nothing. */
  nextSearchAt: string | null;
}

/** Whether a scene is wanted, and what stops it being added if not. */
export interface CatalogWantStatusDto {
  wanted: boolean;
  /** Why it can't be added right now; null when it can. */
  blockedBy: string | null;
}

/** One wanted scene in a settings backup. */
export interface CatalogWantBackupItem {
  provider: string;
  sceneId: string;
  title?: string | null;
  imageUrl?: string | null;
  studioName?: string | null;
  releaseDate?: string | null;
}

/** The parts of Find missing this needs (it's in the same module). */
export interface FindMissingSwitch {
  getSettings(): Promise<{ enabled: boolean }>;
}

/** Read at most this many at once. */
const WANTS_SHOWN = 500;

/**
 * Scenes wanted from a catalog Whisparr doesn't know (FansDB, ThePornDB,
 * JavStash): Whisparr can't search for them, so Find missing does, through
 * Prowlarr, and Finished downloads brings them in. One is dropped from the
 * list once a Stash scene carries its id.
 */
@Injectable()
export class CatalogWantsService {
  private readonly logger = new Logger(CatalogWantsService.name);
  /** Set by FindMissingService, which reads these too (no import cycle). */
  findMissing: FindMissingSwitch | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly downloads: DownloadsService,
    private readonly handoff: DownloadHandoffService,
    private readonly catalog: CatalogProviderService,
    private readonly stashdb: StashdbAdapter,
  ) {}

  /** Whether one is wanted, and whether it could be added now. */
  async status(
    provider: string,
    sceneId: string,
  ): Promise<CatalogWantStatusDto> {
    const key = await this.wantableProvider(provider);
    const id = this.sceneIdOf(sceneId);
    const row = await this.prisma.catalogWant.findUnique({
      where: { provider_sceneId: { provider: key, sceneId: id } },
      select: { id: true },
    });
    return { wanted: row !== null, blockedBy: await this.blockedBy() };
  }

  /** Adds a scene to Wanted; Find missing searches for it from now on. */
  async add(provider: string, sceneId: string): Promise<CatalogWantDto> {
    const key = await this.wantableProvider(provider);
    const id = this.sceneIdOf(sceneId);
    const blocked = await this.blockedBy();
    if (blocked) {
      throw new ConflictException(blocked);
    }
    const { value: scene, provider: used } =
      await runWithRequestedCatalogProvider(key, () =>
        this.catalog.withDetailFallback((config) =>
          this.stashdb.getSceneById(id, config),
        ),
      );
    // Found in another catalog instead: that id isn't this catalog's.
    if (used.providerKey !== key) {
      throw new NotFoundException(
        `${getCatalogProviderLabel(key)} doesn’t have that scene.`,
      );
    }
    const data = {
      title: scene.title?.trim() || null,
      imageUrl: scene.imageUrl ?? null,
      studioName: scene.studioName ?? null,
      releaseDate: scene.releaseDate ?? null,
    };
    const row = await this.prisma.catalogWant.upsert({
      where: { provider_sceneId: { provider: key, sceneId: scene.id } },
      create: { provider: key, sceneId: scene.id, ...data },
      update: data,
    });
    this.logger.log(
      `Added ${getCatalogProviderLabel(key)} scene ${scene.id} (“${data.title ?? scene.id}”) to Wanted; Find missing searches for it.`,
    );
    return (await this.describe([row]))[0];
  }

  /** Takes one off Wanted; nothing on its way is stopped. */
  async remove(provider: string, sceneId: string): Promise<void> {
    const key = await this.wantableProvider(provider);
    await this.prisma.catalogWant.deleteMany({
      where: { provider: key, sceneId: this.sceneIdOf(sceneId) },
    });
  }

  /** Every one still wanted, oldest first; ones now in the library are dropped. */
  async list(): Promise<CatalogWantDto[]> {
    return this.describe(await this.wanted());
  }

  /**
   * The ones still wanted, oldest first, for Find missing to search: those
   * in the library now (a Stash scene carries their id) are dropped first.
   */
  async wanted(): Promise<CatalogWant[]> {
    const rows = await this.prisma.catalogWant.findMany({
      orderBy: { createdAt: 'asc' },
      take: WANTS_SHOWN,
    });
    if (rows.length === 0) {
      return rows;
    }
    const refOf = (row: CatalogWant) => `${row.provider}|${row.sceneId}`;
    const inLibrary = await this.prisma.librarySceneIndex
      .findMany({
        where: { linkedCatalogRefs: { hasSome: rows.map(refOf) } },
        select: { linkedCatalogRefs: true },
      })
      .catch((error: unknown) => {
        // Kept, not dropped, when the library can't be read.
        this.logger.debug(
          `Couldn't read the library for wanted scenes: ${error instanceof Error ? error.message : String(error)}`,
        );
        return [];
      });
    const have = new Set(inLibrary.flatMap((row) => row.linkedCatalogRefs));
    const done = rows.filter((row) => have.has(refOf(row)));
    if (done.length > 0) {
      await this.prisma.catalogWant.deleteMany({
        where: { id: { in: done.map((row) => row.id) } },
      });
      for (const row of done) {
        this.logger.log(
          `${getCatalogProviderLabel(row.provider as CatalogProviderKey)} scene ${row.sceneId} is in the library; off Wanted.`,
        );
      }
    }
    return rows.filter((row) => !have.has(refOf(row)));
  }

  /** For Settings → Backup: every scene wanted from another catalog. */
  async exportForBackup(): Promise<{ catalogWants: CatalogWantBackupItem[] }> {
    const rows = await this.prisma.catalogWant.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return {
      catalogWants: rows.map((row) => ({
        provider: row.provider,
        sceneId: row.sceneId,
        title: row.title,
        imageUrl: row.imageUrl,
        studioName: row.studioName,
        releaseDate: row.releaseDate,
      })),
    };
  }

  /** Makes the list the backup's: adds and updates those in it, removes the rest. */
  async restoreFromBackup(values: {
    catalogWants: CatalogWantBackupItem[];
  }): Promise<void> {
    const known = CATALOG_PROVIDER_KEYS as readonly string[];
    const items = values.catalogWants.filter(
      (item) => known.includes(item.provider) && item.sceneId.trim(),
    );
    for (const item of items) {
      const data = {
        title: item.title ?? null,
        imageUrl: item.imageUrl ?? null,
        studioName: item.studioName ?? null,
        releaseDate: item.releaseDate ?? null,
      };
      await this.prisma.catalogWant.upsert({
        where: {
          provider_sceneId: { provider: item.provider, sceneId: item.sceneId },
        },
        create: { provider: item.provider, sceneId: item.sceneId, ...data },
        update: data,
      });
    }
    await this.prisma.catalogWant.deleteMany({
      where: {
        NOT: {
          OR: items.map((item) => ({
            provider: item.provider,
            sceneId: item.sceneId,
          })),
        },
      },
    });
  }

  /** The catalog a wanted scene is from, when it's one of these; else null. */
  async providerOf(sceneId: string): Promise<CatalogProviderKey | null> {
    const row = await this.prisma.catalogWant.findFirst({
      where: { sceneId },
      select: { provider: true },
    });
    return row ? (row.provider as CatalogProviderKey) : null;
  }

  /** What has to be set up first, in plain words; null when nothing. */
  async blockedBy(): Promise<string | null> {
    const [prowlarr, finished, findMissing] = await Promise.all([
      this.downloads
        .getStatus()
        .then((status) => status.prowlarr.configured)
        .catch(() => false),
      this.handoff.isActive(),
      this.findMissing
        ? this.findMissing
            .getSettings()
            .then((settings) => settings.enabled)
            .catch(() => false)
        : Promise.resolve(false),
    ]);
    if (!prowlarr) {
      return 'Set up Prowlarr in Settings → Integrations first: Stashboard searches it for these.';
    }
    if (!finished) {
      return 'Turn on Finished downloads (with SABnzbd or NZBGet) first: it brings each download in and checks it’s the scene.';
    }
    if (!findMissing) {
      return 'Turn on Find missing in Tools first: it’s what searches for these.';
    }
    return null;
  }

  private async describe(rows: CatalogWant[]): Promise<CatalogWantDto[]> {
    if (rows.length === 0) {
      return [];
    }
    const ids = rows.map((row) => row.sceneId);
    const [attempts, open] = await Promise.all([
      this.prisma.findMissingAttempt.findMany({
        where: { sceneId: { in: ids } },
        select: {
          sceneId: true,
          outcome: true,
          detail: true,
          retryAfter: true,
        },
      }),
      this.prisma.downloadHandoff.findMany({
        where: { sceneId: { in: ids }, status: { in: OPEN_HANDOFF_STATUSES } },
        select: { sceneId: true },
      }),
    ]);
    const attemptOf = new Map(attempts.map((row) => [row.sceneId, row]));
    const downloading = new Set(open.map((row) => row.sceneId));
    return rows.map((row) => {
      const provider = row.provider as CatalogProviderKey;
      const attempt = attemptOf.get(row.sceneId);
      const state: CatalogWantState = downloading.has(row.sceneId)
        ? 'downloading'
        : attempt?.outcome === 'found'
          ? 'found'
          : attempt?.outcome === 'none-found' ||
              attempt?.outcome === 'skipped' ||
              attempt?.outcome === 'failed'
            ? 'not-found'
            : 'searching';
      return {
        provider,
        providerLabel: getCatalogProviderLabel(provider),
        sceneId: row.sceneId,
        title: row.title ?? `Scene ${row.sceneId}`,
        imageUrl: row.imageUrl,
        studio: row.studioName,
        releaseDate: row.releaseDate,
        addedAt: row.createdAt.toISOString(),
        state,
        detail: state === 'not-found' ? (attempt?.detail ?? null) : null,
        nextSearchAt:
          state === 'not-found' && attempt
            ? attempt.retryAfter.toISOString()
            : null,
      };
    });
  }

  /** A catalog these can be wanted from: a known one, not the instance's own. */
  private async wantableProvider(value: string): Promise<CatalogProviderKey> {
    const key = value.trim().toUpperCase();
    if (!(CATALOG_PROVIDER_KEYS as readonly string[]).includes(key)) {
      throw new BadRequestException(`“${value}” isn’t a catalog.`);
    }
    const instance = (await this.catalog.getInstanceCatalogProvider())
      .providerKey;
    if (key === instance) {
      throw new BadRequestException(
        `${getCatalogProviderLabel(instance)} scenes go to Whisparr: add them to Wanted from the scene’s page.`,
      );
    }
    return key as CatalogProviderKey;
  }

  private sceneIdOf(value: string): string {
    const id = value.trim();
    if (!id) {
      throw new BadRequestException('Scene id is required.');
    }
    return id;
  }
}
