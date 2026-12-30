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
  /** Its other ids in that catalog (ThePornDB's number), which cards may use. */
  otherIds: string[];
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
  otherIds?: string[];
  title?: string | null;
  imageUrl?: string | null;
  studioName?: string | null;
  releaseDate?: string | null;
}

/** The parts of Find missing this needs (it's in the same module). */
export interface FindMissingSwitch {
  getSettings(): Promise<{ enabled: boolean }>;
}

/** The most kept: what a settings backup accepts (CatalogWantsBackupDto). */
export const MAX_WANTS = 5_000;

/**
 * The longest each part of one is kept, as a backup accepts it
 * (CatalogWantBackupItemDto): what's stored always restores, and the most
 * a backup holds fits the restore's body limit (BACKUP_BODY_LIMIT).
 */
export const WANT_LIMITS = {
  sceneId: 64,
  otherIds: 2,
  title: 300,
  imageUrl: 1000,
  studioName: 200,
  releaseDate: 32,
} as const;

/**
 * What an id or image link may hold: printable ASCII, a byte or two each
 * in a backup. Text may hold anything but control characters and lone
 * surrogates, which JSON writes as six bytes each: so no character (as
 * MaxLength counts them) takes more than four.
 */
export const PLAIN_ASCII = /^[\x21-\x7e]*$/;
export const NO_CONTROL_CHARACTERS = /^[^\p{Cc}\p{Cs}]*$/u;

/** One's catalog details, cut to what a backup accepts. */
export function wantDetails(scene: {
  sceneId: string;
  otherIds?: string[] | null;
  title?: string | null;
  imageUrl?: string | null;
  studioName?: string | null;
  releaseDate?: string | null;
}) {
  const cut = (value: string | null | undefined, max: number) => {
    const text = (value ?? '').replace(/[\p{Cc}\p{Cs}]+/gu, ' ').trim();
    // Counted as MaxLength does, and never cut through a character.
    return text ? Array.from(text).slice(0, max).join('') : null;
  };
  const imageUrl = scene.imageUrl?.trim() || null;
  return {
    otherIds: [
      ...new Set(
        (scene.otherIds ?? [])
          .map((other) => other.trim())
          .filter(
            (other) =>
              other &&
              other !== scene.sceneId &&
              other.length <= WANT_LIMITS.sceneId &&
              PLAIN_ASCII.test(other),
          ),
      ),
    ].slice(0, WANT_LIMITS.otherIds),
    title: cut(scene.title, WANT_LIMITS.title),
    // Cut short it wouldn't load: left out instead.
    imageUrl:
      imageUrl &&
      imageUrl.length <= WANT_LIMITS.imageUrl &&
      PLAIN_ASCII.test(imageUrl)
        ? imageUrl
        : null,
    studioName: cut(scene.studioName, WANT_LIMITS.studioName),
    releaseDate: cut(scene.releaseDate, WANT_LIMITS.releaseDate),
  };
}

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

  /** The adds waiting their turn, one after another. */
  private adding: Promise<unknown> = Promise.resolve();

  /** Runs one add's check and write after any before it has finished. */
  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const run = this.adding.then(work, work);
    this.adding = run.catch(() => undefined);
    return run;
  }

  /** Whether one is wanted, and whether it could be added now. */
  async status(
    provider: string,
    sceneId: string,
  ): Promise<CatalogWantStatusDto> {
    const key = await this.wantableProvider(provider);
    const id = this.sceneIdOf(sceneId);
    // By its own id or another it goes by (ThePornDB's number).
    const row = await this.prisma.catalogWant.findFirst({
      where: { provider: key, ...byAnyId(id) },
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
    if (scene.id.length > WANT_LIMITS.sceneId || !PLAIN_ASCII.test(scene.id)) {
      throw new BadRequestException('That scene id can’t be kept.');
    }
    const data = wantDetails({ ...scene, sceneId: scene.id });
    // One add at a time from the count to the write: two at once can't
    // both slip past the limit.
    const row = await this.oneAtATime(async () => {
      const already = await this.prisma.catalogWant.findUnique({
        where: { provider_sceneId: { provider: key, sceneId: scene.id } },
        select: { id: true },
      });
      // One id, one catalog: Find missing knows a scene by its id alone.
      const elsewhere = await this.prisma.catalogWant.findFirst({
        where: { sceneId: scene.id, provider: { not: key } },
        select: { provider: true },
      });
      if (elsewhere) {
        throw new ConflictException(
          `A ${getCatalogProviderLabel(elsewhere.provider as CatalogProviderKey)} scene with that id is on Wanted already.`,
        );
      }
      // Kept within what a backup can hold, so every backup restores.
      if (!already && (await this.prisma.catalogWant.count()) >= MAX_WANTS) {
        throw new ConflictException(
          `Wanted holds up to ${MAX_WANTS.toLocaleString('en-US')} scenes from other catalogs. Remove some first.`,
        );
      }
      return this.prisma.catalogWant.upsert({
        where: { provider_sceneId: { provider: key, sceneId: scene.id } },
        create: { provider: key, sceneId: scene.id, ...data },
        update: data,
      });
    });
    this.logger.log(
      `Added ${getCatalogProviderLabel(key)} scene ${scene.id} (“${data.title ?? scene.id}”) to Wanted; Find missing searches for it.`,
    );
    return (await this.describe([row]))[0];
  }

  /** Takes one off Wanted; nothing on its way is stopped. */
  async remove(provider: string, sceneId: string): Promise<void> {
    // Any catalog's: one stays removable whatever the instance's catalog is now.
    const key = knownProvider(provider);
    // By its own id or another it goes by (ThePornDB's number).
    await this.prisma.catalogWant.deleteMany({
      where: { provider: key, ...byAnyId(this.sceneIdOf(sceneId)) },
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
    // Every one: Find missing searches them all, not just the oldest.
    const rows = await this.prisma.catalogWant.findMany({
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) {
      return rows;
    }
    // Its ids as Stash links them: ThePornDB's number counts as the scene.
    const refsOf = (row: CatalogWant) =>
      [row.sceneId, ...(row.otherIds ?? [])].map(
        (id) => `${row.provider}|${id}`,
      );
    const inLibrary = await this.prisma.librarySceneIndex
      .findMany({
        where: { linkedCatalogRefs: { hasSome: rows.flatMap(refsOf) } },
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
    const isIn = (row: CatalogWant) => refsOf(row).some((ref) => have.has(ref));
    const done = rows.filter(isIn);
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
    return rows.filter((row) => !isIn(row));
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
        otherIds: row.otherIds ?? [],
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
    // The instance's own catalog's go to Whisparr, as Add refuses them.
    // Not known: nothing is changed, rather than let its scenes past.
    let instance: string;
    try {
      instance = (await this.catalog.getInstanceCatalogProvider()).providerKey;
    } catch {
      throw new ConflictException(
        'Choose this instance’s catalog first: its own scenes go to Whisparr, so they’re left out of Wanted.',
      );
    }
    // Once each by id: Find missing knows a scene by its id alone, so the
    // same id from a second catalog is left out.
    const seen = new Map<string, string>();
    const items: CatalogWantBackupItem[] = [];
    for (const item of values.catalogWants) {
      const sceneId = item.sceneId.trim();
      if (!known.includes(item.provider) || !sceneId) {
        continue;
      }
      const first = seen.get(sceneId);
      if (first !== undefined) {
        if (first !== item.provider) {
          this.logger.warn(
            `Left out ${getCatalogProviderLabel(item.provider as CatalogProviderKey)} scene ${sceneId} from the backup: a ${getCatalogProviderLabel(first as CatalogProviderKey)} scene has that id.`,
          );
        }
        continue;
      }
      if (item.provider === instance) {
        this.logger.warn(
          `Left out ${getCatalogProviderLabel(item.provider as CatalogProviderKey)} scene ${sceneId} from the backup: its scenes go to Whisparr here.`,
        );
        continue;
      }
      seen.set(sceneId, item.provider);
      items.push({ ...item, sceneId });
    }
    // One transaction, the old ones out before the backup's go in: the list
    // never passes the limit, and a failed restore leaves it as it was. Run
    // like an add, so neither sees the other half done.
    await this.oneAtATime(() =>
      this.prisma.$transaction([
        this.prisma.catalogWant.deleteMany({
          where: {
            NOT: {
              OR: items.map((item) => ({
                provider: item.provider,
                sceneId: item.sceneId,
              })),
            },
          },
        }),
        ...items.map((item) => {
          const data = wantDetails(item);
          return this.prisma.catalogWant.upsert({
            where: {
              provider_sceneId: {
                provider: item.provider,
                sceneId: item.sceneId,
              },
            },
            create: { provider: item.provider, sceneId: item.sceneId, ...data },
            update: data,
          });
        }),
      ]),
    );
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
        otherIds: row.otherIds ?? [],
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
    const key = knownProvider(value);
    const instance = (await this.catalog.getInstanceCatalogProvider())
      .providerKey;
    if (key === instance) {
      throw new BadRequestException(
        `${getCatalogProviderLabel(instance)} scenes go to Whisparr: add them to Wanted from the scene’s page.`,
      );
    }
    return key;
  }

  private sceneIdOf(value: string): string {
    const id = value.trim();
    if (!id) {
      throw new BadRequestException('Scene id is required.');
    }
    return id;
  }
}

/** One of the catalogs Stashboard knows, by its key; else a 400. */
function knownProvider(value: string): CatalogProviderKey {
  const key = value.trim().toUpperCase();
  if (!(CATALOG_PROVIDER_KEYS as readonly string[]).includes(key)) {
    throw new BadRequestException(`“${value}” isn’t a catalog.`);
  }
  return key as CatalogProviderKey;
}

/** A want by its own id or one of the others it goes by. */
function byAnyId(id: string) {
  return { OR: [{ sceneId: id }, { otherIds: { has: id } }] };
}
