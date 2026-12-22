import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  IntegrationStatus,
  IntegrationType,
  RequestStatus,
} from '@prisma/client';
import { INDEXING_LIMITS } from '../indexing/indexing.model';
import { IndexingService } from '../indexing/indexing.service';
import { stashCheckedAtOf } from '../indexing/library-confirmed.util';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type CatalogProviderKey,
  buildCatalogSceneRef,
} from '../providers/catalog/catalog-provider.util';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import {
  WhisparrAdapter,
  WhisparrMovieLookupResult,
} from '../providers/whisparr/whisparr.adapter';
import { SceneStatusDto } from './dto/scene-status.dto';
import {
  resolveSceneStatus,
  WhisparrQueueSnapshotItem,
} from './scene-status.resolver';

/** How long a catalog scene's fingerprints are kept. */
const CATALOG_PRINTS_TTL_MS = 6 * 60 * 60_000;
const CATALOG_PRINTS_MAX = 5_000;

@Injectable()
export class SceneStatusService {
  private static readonly NOT_REQUESTED: SceneStatusDto = {
    state: 'NOT_REQUESTED',
  };
  private static readonly STASH_BATCH_SIZE = 6;
  private static readonly STASH_AVAILABILITY_CACHE_TTL_MS = 15_000;
  private static readonly STASH_AVAILABILITY_CACHE_MAX_ENTRIES = 4000;
  private static readonly WHISPARR_BATCH_SIZE = 8;

  private readonly logger = new Logger(SceneStatusService.name);
  private readonly stashAvailabilityCache = new Map<
    string,
    { available: boolean; expiresAt: number }
  >();
  private readonly stashAvailabilityLookups = new Map<
    string,
    Promise<boolean>
  >();

  constructor(
    private readonly indexingService: IndexingService,
    private readonly prisma: PrismaService,
    private readonly integrationsService: IntegrationsService,
    private readonly catalogProviderService: CatalogProviderService,
    private readonly stashAdapter: StashAdapter,
    private readonly whisparrAdapter: WhisparrAdapter,
    private readonly stashdbAdapter?: StashdbAdapter,
  ) {}

  /** Catalog scenes' fingerprints, kept a while: a scene's files rarely change. */
  private readonly catalogPrints = new Map<
    string,
    { keys: string[]; at: number }
  >();

  async resolveForScene(stashId: string): Promise<SceneStatusDto> {
    const normalized = stashId.trim();
    if (!normalized) {
      this.logger.debug('resolveForScene received empty stashId.');
      return SceneStatusService.NOT_REQUESTED;
    }
    if ((await this.secondaryLocalSceneIds([normalized])).has(normalized)) {
      return { state: 'AVAILABLE' };
    }

    const indexedRows = await this.indexingService.getFreshSceneIndexRows([
      normalized,
    ]);
    const indexedRow = indexedRows.get(normalized);
    if (indexedRow) {
      const status = this.indexingService.toSceneStatus(indexedRow);
      return status.state === 'FAILED'
        ? { ...status, queueState: indexedRow.whisparrQueueState }
        : status;
    }

    if (await this.indexingService.canResolveUnknownScenesAsNotRequested()) {
      return SceneStatusService.NOT_REQUESTED;
    }

    const [
      fallbackRequestStatus,
      stashConfig,
      whisparrConfig,
      activeCatalogProviderKey,
    ] = await Promise.all([
      this.resolveFallbackStatusForScene(normalized),
      this.getStashConfig(),
      this.getWhisparrConfig(),
      this.getActiveCatalogProviderKey(),
    ]);
    const stashAvailability = await this.resolveStashAvailabilityForScenes(
      [normalized],
      stashConfig,
      activeCatalogProviderKey,
    );
    const stashAvailable = stashAvailability.get(normalized) === true;
    this.logger.debug(
      `resolveForScene fallback status: ${this.safeJson({
        stashId: normalized,
        fallbackRequestStatus,
        stashAvailable,
      })}`,
    );

    if (stashAvailable) {
      return { state: 'AVAILABLE' };
    }

    if (!whisparrConfig) {
      this.logger.debug(
        `Whisparr config unavailable; using fallback for stashId=${normalized}.`,
      );
      return resolveSceneStatus({
        stashId: normalized,
        movie: null,
        queueItems: [],
        stashAvailable,
        fallbackRequestStatus,
      });
    }

    try {
      const [movie, queueItems] = await Promise.all([
        this.whisparrAdapter.findMovieByStashId(normalized, whisparrConfig),
        this.whisparrAdapter.getQueueSnapshot(whisparrConfig),
      ]);

      const resolved = resolveSceneStatus({
        stashId: normalized,
        movie,
        queueItems,
        stashAvailable,
        fallbackRequestStatus,
      });

      this.logger.debug(
        `resolveForScene Whisparr-derived result: ${this.safeJson({
          stashId: normalized,
          movie,
          queueCount: queueItems.length,
          queueSample: queueItems.slice(0, 5),
          resolved,
        })}`,
      );

      return resolved;
    } catch (error) {
      this.logger.warn(
        `resolveForScene Whisparr resolution failed; using fallback for stashId=${normalized}. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
      return resolveSceneStatus({
        stashId: normalized,
        movie: null,
        queueItems: [],
        stashAvailable,
        fallbackRequestStatus,
      });
    }
  }

  /**
   * Whether Stash has the scene, for deciding to request it on its own:
   * true or false when known (a fresh index row, the other catalog, or
   * Stash asked just now), null when it can't be told (Stash didn't answer).
   * Without Stash set up there's no library to have it.
   */
  async stashHasScene(stashId: string): Promise<boolean | null> {
    const normalized = stashId.trim();
    if (!normalized) {
      return false;
    }
    if ((await this.secondaryLocalSceneIds([normalized])).has(normalized)) {
      return true;
    }
    // Only what Stash itself said lately: other syncs touch the row too.
    // The sync times first, then the row they vouch for (see
    // getFreshSceneIndexRows).
    const confirmations = await this.indexingService.syncConfirmations();
    const rows = await this.indexingService.getFreshSceneIndexRows(
      [normalized],
      confirmations,
    );
    const row = rows.get(normalized);
    const seenAt = row
      ? (stashCheckedAtOf(row, confirmations)?.getTime() ?? 0)
      : 0;
    if (
      row &&
      typeof row.stashAvailable === 'boolean' &&
      Date.now() - seenAt <= INDEXING_LIMITS.INDEX_STATUS_MAX_AGE_MS
    ) {
      return row.stashAvailable;
    }
    let stashConfig: { baseUrl: string; apiKey: string | null } | null;
    let provider: CatalogProviderKey | null;
    try {
      [stashConfig, provider] = await Promise.all([
        this.readStashConfig(),
        this.catalogProviderService.readInstanceCatalogProviderKey(),
      ]);
    } catch (error) {
      // Couldn't read the settings: that says nothing about the library.
      this.logger.debug(
        `stashHasScene couldn't read the Stash settings. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
      return null;
    }
    if (!stashConfig || !provider) {
      return false;
    }
    try {
      // Stash may have it under a scene you said is the same one.
      const pairs = await this.prisma.sceneStashAlias.findMany({
        where: { OR: [{ stashId: normalized }, { aliasOf: normalized }] },
      });
      const ids = [
        normalized,
        ...pairs.map((pair) =>
          pair.stashId === normalized ? pair.aliasOf : pair.stashId,
        ),
      ];
      for (const id of new Set(ids)) {
        if (await this.lookupStashAvailability(id, stashConfig, provider)) {
          return true;
        }
      }
      return false;
    } catch (error) {
      this.logger.debug(
        `stashHasScene couldn't ask Stash about stashId=${normalized}. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
      return null;
    }
  }

  async resolveForScenes(
    stashIds: string[],
  ): Promise<Map<string, SceneStatusDto>> {
    return this.withSecondaryLinks(
      await this.resolveForScenesInternal(stashIds),
    );
  }

  /**
   * The index knows each library scene by the main catalog's id only. When
   * this request browses another catalog (FansDB next to StashDB), scenes
   * Stash links to that catalog are in the library too: mark them so.
   */
  private async withSecondaryLinks(
    statuses: Map<string, SceneStatusDto>,
  ): Promise<Map<string, SceneStatusDto>> {
    const local = await this.secondaryLocalSceneIds([...statuses.keys()]);
    for (const id of local.keys()) {
      statuses.set(id, { state: 'AVAILABLE' });
    }
    return statuses;
  }

  /**
   * The library scene with the same file as each of these scenes on the
   * catalog this request browses: a matching oshash, md5 or phash.
   */
  private async byFingerprint(ids: string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (!this.stashdbAdapter || ids.length === 0) {
      return found;
    }
    const prints = await this.catalogFingerprints(ids);
    const owner = new Map<string, string>();
    for (const [id, keys] of prints) {
      for (const key of keys) {
        owner.set(key, id);
      }
    }
    if (owner.size === 0) {
      return found;
    }
    const rows = await this.prisma.librarySceneIndex.findMany({
      where: { fingerprints: { hasSome: [...owner.keys()] } },
      select: { stashSceneId: true, fingerprints: true },
      orderBy: { stashSceneId: 'asc' },
    });
    for (const row of rows) {
      for (const key of row.fingerprints) {
        const id = owner.get(key);
        if (id && !found.has(id)) {
          found.set(id, row.stashSceneId);
        }
      }
    }
    return found;
  }

  private async catalogFingerprints(
    ids: string[],
  ): Promise<Map<string, string[]>> {
    const now = Date.now();
    const result = new Map<string, string[]>();
    const missing: string[] = [];
    for (const id of ids) {
      const cached = this.catalogPrints.get(id);
      if (cached && now - cached.at < CATALOG_PRINTS_TTL_MS) {
        result.set(id, cached.keys);
      } else {
        missing.push(id);
      }
    }
    if (missing.length > 0 && this.stashdbAdapter) {
      const config =
        await this.catalogProviderService.getConfiguredCatalogProvider();
      const fetched = await this.stashdbAdapter.getFingerprintKeysByIds(
        config,
        missing,
      );
      for (const id of missing) {
        const keys = fetched.get(id) ?? [];
        result.set(id, keys);
        this.catalogPrints.set(id, { keys, at: now });
      }
      // Keep the cache bounded: drop the oldest entries.
      while (this.catalogPrints.size > CATALOG_PRINTS_MAX) {
        const oldest = this.catalogPrints.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        this.catalogPrints.delete(oldest);
      }
    }
    return result;
  }

  /** The library scene Stash links to each of these secondary-catalog scenes. Never throws. */
  private async secondaryLocalSceneIds(
    ids: string[],
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    try {
      const provider =
        await this.catalogProviderService.getSecondaryBrowseProviderKey();
      if (!provider || ids.length === 0) {
        return found;
      }
      const refs = new Map<string, string>();
      for (const id of ids) {
        const ref = buildCatalogSceneRef(provider, id);
        if (ref) {
          refs.set(ref, id);
        }
      }
      const rows = await this.prisma.librarySceneIndex.findMany({
        where: { linkedCatalogRefs: { hasSome: [...refs.keys()] } },
        select: { stashSceneId: true, linkedCatalogRefs: true },
        orderBy: { stashSceneId: 'asc' },
      });
      for (const row of rows) {
        for (const ref of row.linkedCatalogRefs) {
          const id = refs.get(ref);
          if (id && !found.has(id)) {
            found.set(id, row.stashSceneId);
          }
        }
      }
      // Not linked there in Stash: the same file (by fingerprint) counts too.
      const rest = ids.filter((id) => !found.has(id));
      for (const [id, localId] of await this.byFingerprint(rest)) {
        found.set(id, localId);
      }
    } catch (error) {
      this.logger.warn(
        `Looking up scenes linked to the browsed catalog failed. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
    }
    return found;
  }

  /**
   * The local Stash scene for each catalog scene that is in the library, from
   * the indexed library (one query, plus one for merged StashDB scenes). Scenes
   * not in the index are left out. Never throws: a failed lookup just means no
   * local ids.
   */
  async resolveLocalSceneIds(stashIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(stashIds.map((id) => id.trim()).filter(Boolean))];
    const localIds = new Map<string, string>();
    if (ids.length === 0) {
      return localIds;
    }

    try {
      // Whisparr may know a scene by an id StashDB merged into another one.
      const aliases = await this.prisma.sceneStashAlias.findMany({
        where: { stashId: { in: ids } },
        select: { stashId: true, aliasOf: true },
      });
      const aliasOf = new Map(
        aliases.map((alias) => [alias.stashId, alias.aliasOf]),
      );
      const linkedIds = [...new Set([...ids, ...aliasOf.values()])];
      const rows = await this.prisma.librarySceneIndex.findMany({
        where: { linkedStashId: { in: linkedIds } },
        select: { stashSceneId: true, linkedStashId: true },
        orderBy: { stashSceneId: 'asc' },
      });
      const localByLinkedId = new Map<string, string>();
      for (const row of rows) {
        if (row.linkedStashId && !localByLinkedId.has(row.linkedStashId)) {
          localByLinkedId.set(row.linkedStashId, row.stashSceneId);
        }
      }

      for (const id of ids) {
        const alias = aliasOf.get(id);
        const localId =
          localByLinkedId.get(id) ??
          (alias ? localByLinkedId.get(alias) : undefined);
        if (localId) {
          localIds.set(id, localId);
        }
      }
    } catch (error) {
      this.logger.warn(
        `resolveLocalSceneIds failed. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
    }

    const missing = ids.filter((id) => !localIds.has(id));
    for (const [id, localId] of await this.secondaryLocalSceneIds(missing)) {
      localIds.set(id, localId);
    }
    return localIds;
  }

  async resolveForScenesWithEvidence(
    stashIds: string[],
    evidence: {
      queueItems?: WhisparrQueueSnapshotItem[];
      movieByStashId?: Map<string, WhisparrMovieLookupResult>;
    },
  ): Promise<Map<string, SceneStatusDto>> {
    return this.withSecondaryLinks(
      await this.resolveForScenesInternal(stashIds, evidence),
    );
  }

  private async resolveForScenesInternal(
    stashIds: string[],
    evidence?: {
      queueItems?: WhisparrQueueSnapshotItem[];
      movieByStashId?: Map<string, WhisparrMovieLookupResult>;
    },
  ): Promise<Map<string, SceneStatusDto>> {
    const normalizedIds = Array.from(
      new Set(
        stashIds
          .map((stashId) => stashId.trim())
          .filter((stashId) => stashId.length > 0),
      ),
    );

    if (normalizedIds.length === 0) {
      this.logger.debug('resolveForScenes received no valid stashIds.');
      return new Map();
    }

    const indexedRows =
      await this.indexingService.getFreshSceneIndexRows(normalizedIds);
    if (indexedRows.size === normalizedIds.length) {
      return this.mergeResolvedStatuses(normalizedIds, indexedRows, new Map());
    }

    const unresolvedIds = normalizedIds.filter(
      (stashId) => !indexedRows.has(stashId),
    );
    if (unresolvedIds.length === 0) {
      return this.mergeResolvedStatuses(normalizedIds, indexedRows, new Map());
    }

    if (await this.indexingService.canResolveUnknownScenesAsNotRequested()) {
      return this.mergeResolvedStatuses(
        normalizedIds,
        indexedRows,
        new Map(
          unresolvedIds.map((stashId) => [
            stashId,
            SceneStatusService.NOT_REQUESTED,
          ]),
        ),
      );
    }

    const [
      fallbackStatuses,
      stashConfig,
      whisparrConfig,
      activeCatalogProviderKey,
    ] = await Promise.all([
      this.resolveFallbackStatusesForScenes(unresolvedIds),
      this.getStashConfig(),
      this.getWhisparrConfig(),
      this.getActiveCatalogProviderKey(),
    ]);
    const stashAvailability = await this.resolveStashAvailabilityForScenes(
      unresolvedIds,
      stashConfig,
      activeCatalogProviderKey,
    );
    const resolvedStatuses = this.resolveFallbackSceneStatuses(
      unresolvedIds,
      fallbackStatuses,
      stashAvailability,
    );
    this.logger.debug(
      `resolveForScenes fallback map prepared: ${this.safeJson({
        inputCount: stashIds.length,
        normalizedCount: normalizedIds.length,
        unresolvedIds,
        fallbackStatuses: Array.from(fallbackStatuses.entries()),
        stashAvailability: Array.from(stashAvailability.entries()),
        indexedRows: Array.from(indexedRows.keys()),
      })}`,
    );

    if (!whisparrConfig) {
      this.logger.debug(
        'Whisparr config unavailable for batch resolution; returning fallback map.',
      );
      return this.mergeResolvedStatuses(
        normalizedIds,
        indexedRows,
        resolvedStatuses,
      );
    }

    const unresolvedRemoteIds = unresolvedIds.filter(
      (stashId) => stashAvailability.get(stashId) !== true,
    );
    if (unresolvedRemoteIds.length === 0) {
      return this.mergeResolvedStatuses(
        normalizedIds,
        indexedRows,
        resolvedStatuses,
      );
    }

    let queueItems = evidence?.queueItems;
    if (!queueItems) {
      try {
        queueItems =
          await this.whisparrAdapter.getQueueSnapshot(whisparrConfig);
        this.logger.debug(
          `resolveForScenes queue snapshot loaded once: ${this.safeJson({
            queueCount: queueItems.length,
            queueSample: queueItems.slice(0, 5),
          })}`,
        );
      } catch (error) {
        this.logger.warn(
          `resolveForScenes failed to fetch Whisparr queue snapshot; returning fallback map. error=${this.safeJson(
            this.serializeError(error),
          )}`,
        );
        return this.mergeResolvedStatuses(
          normalizedIds,
          indexedRows,
          resolvedStatuses,
        );
      }
    }

    const movieByStashId =
      evidence?.movieByStashId ??
      (await this.lookupWhisparrMoviesForScenes(
        unresolvedRemoteIds,
        whisparrConfig,
      ));
    const resolvedQueueItems = queueItems ?? [];

    for (const stashId of unresolvedRemoteIds) {
      resolvedStatuses.set(
        stashId,
        resolveSceneStatus({
          stashId,
          movie: movieByStashId.get(stashId) ?? null,
          queueItems: resolvedQueueItems,
          stashAvailable: false,
          fallbackRequestStatus: fallbackStatuses.get(stashId) ?? null,
        }),
      );
    }

    this.logger.debug(
      `resolveForScenes final resolved map: ${this.safeJson(
        Array.from(resolvedStatuses.entries()),
      )}`,
    );

    return this.mergeResolvedStatuses(
      normalizedIds,
      indexedRows,
      resolvedStatuses,
    );
  }

  private mergeResolvedStatuses(
    orderedIds: string[],
    indexedRows: Map<string, { computedLifecycle: SceneStatusDto['state'] }>,
    resolvedStatuses: Map<string, SceneStatusDto>,
  ): Map<string, SceneStatusDto> {
    const merged = new Map<string, SceneStatusDto>();

    for (const stashId of orderedIds) {
      const indexedRow = indexedRows.get(stashId);
      if (indexedRow) {
        merged.set(stashId, this.indexingService.toSceneStatus(indexedRow));
        continue;
      }

      const resolved = resolvedStatuses.get(stashId);
      if (resolved) {
        merged.set(stashId, resolved);
      }
    }

    return merged;
  }

  private async lookupWhisparrMoviesForScenes(
    stashIds: string[],
    whisparrConfig: { baseUrl: string; apiKey: string | null },
  ): Promise<Map<string, WhisparrMovieLookupResult>> {
    const movieByStashId = new Map<string, WhisparrMovieLookupResult>();

    for (
      let i = 0;
      i < stashIds.length;
      i += SceneStatusService.WHISPARR_BATCH_SIZE
    ) {
      const batch = stashIds.slice(
        i,
        i + SceneStatusService.WHISPARR_BATCH_SIZE,
      );

      const batchLookups = await Promise.all(
        batch.map(async (stashIdInBatch) => {
          try {
            const movie = await this.whisparrAdapter.findMovieByStashId(
              stashIdInBatch,
              whisparrConfig,
            );
            return {
              stashId: stashIdInBatch,
              movie,
              failed: false,
            };
          } catch (error) {
            this.logger.debug(
              `resolveForScenes movie lookup failed for stashId=${stashIdInBatch}. error=${this.safeJson(
                this.serializeError(error),
              )}`,
            );
            return {
              stashId: stashIdInBatch,
              movie: null,
              failed: true,
            };
          }
        }),
      );

      this.logger.debug(
        `resolveForScenes batch lookup results: ${this.safeJson({
          batch,
          batchLookups,
        })}`,
      );

      for (const result of batchLookups) {
        if (result.failed || !result.movie) {
          continue;
        }

        movieByStashId.set(result.stashId, result.movie);
      }
    }

    return movieByStashId;
  }

  private async resolveFallbackStatusForScene(
    stashId: string,
  ): Promise<RequestStatus | null> {
    const request = await this.prisma.request.findUnique({
      where: { stashId },
      select: { status: true },
    });

    if (!request) {
      this.logger.debug(
        `No fallback Request row found for stashId=${stashId}; returning NOT_REQUESTED.`,
      );
      return null;
    }

    this.logger.debug(
      `Fallback Request mapping for scene: ${this.safeJson({
        stashId,
        fallbackRequestStatus: request.status,
      })}`,
    );

    return request.status;
  }

  private async resolveFallbackStatusesForScenes(
    normalizedIds: string[],
  ): Promise<Map<string, RequestStatus | null>> {
    const requests = await this.prisma.request.findMany({
      where: {
        stashId: {
          in: normalizedIds,
        },
      },
      select: {
        stashId: true,
        status: true,
      },
    });

    const statusById = new Map<string, RequestStatus | null>();

    for (const request of requests) {
      statusById.set(request.stashId, request.status);
    }

    for (const stashId of normalizedIds) {
      if (!statusById.has(stashId)) {
        statusById.set(stashId, null);
      }
    }

    this.logger.debug(
      `Fallback Request mapping for batch: ${this.safeJson({
        inputCount: normalizedIds.length,
        foundRequestRows: requests.length,
        statuses: Array.from(statusById.entries()),
      })}`,
    );

    return statusById;
  }

  private resolveFallbackSceneStatuses(
    normalizedIds: string[],
    fallbackStatuses: Map<string, RequestStatus | null>,
    stashAvailability: Map<string, boolean>,
  ): Map<string, SceneStatusDto> {
    const statusById = new Map<string, SceneStatusDto>();

    for (const stashId of normalizedIds) {
      statusById.set(
        stashId,
        resolveSceneStatus({
          stashId,
          movie: null,
          queueItems: [],
          stashAvailable: stashAvailability.get(stashId) === true,
          fallbackRequestStatus: fallbackStatuses.get(stashId) ?? null,
        }),
      );
    }

    return statusById;
  }

  private async resolveStashAvailabilityForScenes(
    normalizedIds: string[],
    stashConfig: { baseUrl: string; apiKey: string | null } | null,
    activeCatalogProviderKey: CatalogProviderKey | null,
  ): Promise<Map<string, boolean>> {
    if (!stashConfig || !activeCatalogProviderKey) {
      return new Map();
    }

    const stashAvailability = new Map<string, boolean>();
    this.pruneStashAvailabilityCache();

    for (
      let i = 0;
      i < normalizedIds.length;
      i += SceneStatusService.STASH_BATCH_SIZE
    ) {
      const batch = normalizedIds.slice(
        i,
        i + SceneStatusService.STASH_BATCH_SIZE,
      );
      const results = await Promise.all(
        batch.map(async (stashId) => {
          try {
            const available = await this.lookupStashAvailability(
              stashId,
              stashConfig,
              activeCatalogProviderKey,
            );
            return {
              stashId,
              available,
              failed: false,
            };
          } catch (error) {
            this.logger.debug(
              `resolveForScenes stash lookup failed for stashId=${stashId}. error=${this.safeJson(
                this.serializeError(error),
              )}`,
            );
            return {
              stashId,
              available: false,
              failed: true,
            };
          }
        }),
      );

      for (const result of results) {
        if (result.failed) {
          continue;
        }

        stashAvailability.set(result.stashId, result.available);
      }
    }

    return stashAvailability;
  }

  private async lookupStashAvailability(
    stashId: string,
    stashConfig: { baseUrl: string; apiKey: string | null },
    activeCatalogProviderKey: CatalogProviderKey,
  ): Promise<boolean> {
    const cacheKey = this.buildStashAvailabilityCacheKey(
      stashId,
      stashConfig,
      activeCatalogProviderKey,
    );
    const cached = this.readStashAvailabilityCache(cacheKey);
    if (cached !== null) {
      return cached;
    }

    const inFlight = this.stashAvailabilityLookups.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const lookup = this.stashAdapter
      .findScenesByStashId(stashId, stashConfig, {
        providerKey: activeCatalogProviderKey,
      })
      .then((copies) => {
        const available = copies.length > 0;
        this.writeStashAvailabilityCache(cacheKey, available);
        return available;
      })
      .finally(() => {
        this.stashAvailabilityLookups.delete(cacheKey);
      });

    this.stashAvailabilityLookups.set(cacheKey, lookup);
    return lookup;
  }

  private buildStashAvailabilityCacheKey(
    stashId: string,
    stashConfig: { baseUrl: string; apiKey: string | null },
    activeCatalogProviderKey: CatalogProviderKey,
  ): string {
    return `${stashConfig.baseUrl.trim()}|${stashConfig.apiKey?.trim() ?? ''}|${activeCatalogProviderKey}|${stashId}`;
  }

  private readStashAvailabilityCache(cacheKey: string): boolean | null {
    const cached = this.stashAvailabilityCache.get(cacheKey);
    if (!cached) {
      return null;
    }

    if (cached.expiresAt <= Date.now()) {
      this.stashAvailabilityCache.delete(cacheKey);
      return null;
    }

    return cached.available;
  }

  private writeStashAvailabilityCache(
    cacheKey: string,
    available: boolean,
  ): void {
    this.stashAvailabilityCache.set(cacheKey, {
      available,
      expiresAt:
        Date.now() + SceneStatusService.STASH_AVAILABILITY_CACHE_TTL_MS,
    });
    this.pruneStashAvailabilityCache();
  }

  private pruneStashAvailabilityCache(now = Date.now()): void {
    for (const [cacheKey, entry] of this.stashAvailabilityCache.entries()) {
      if (entry.expiresAt <= now) {
        this.stashAvailabilityCache.delete(cacheKey);
      }
    }

    const overflow =
      this.stashAvailabilityCache.size -
      SceneStatusService.STASH_AVAILABILITY_CACHE_MAX_ENTRIES;
    if (overflow <= 0) {
      return;
    }

    let removed = 0;
    for (const cacheKey of this.stashAvailabilityCache.keys()) {
      this.stashAvailabilityCache.delete(cacheKey);
      removed += 1;
      if (removed >= overflow) {
        break;
      }
    }
  }

  private async getWhisparrConfig(): Promise<{
    baseUrl: string;
    apiKey: string | null;
  } | null> {
    try {
      const integration = await this.integrationsService.findOne(
        IntegrationType.WHISPARR,
      );

      if (!integration.enabled) {
        this.logger.debug('Whisparr integration found but disabled.');
        return null;
      }

      if (integration.status !== IntegrationStatus.CONFIGURED) {
        this.logger.debug(
          `Whisparr integration status is not CONFIGURED: ${integration.status}`,
        );
        return null;
      }

      const baseUrl = integration.baseUrl?.trim();
      if (!baseUrl) {
        this.logger.debug('Whisparr integration has no baseUrl.');
        return null;
      }

      const config = {
        baseUrl,
        apiKey: integration.apiKey,
      };

      this.logger.debug(
        `Whisparr config resolved: ${this.safeJson({
          baseUrl: config.baseUrl,
          hasApiKey: Boolean(config.apiKey?.trim()),
        })}`,
      );

      return config;
    } catch (error) {
      this.logger.debug(
        `Failed to resolve Whisparr integration config. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
      return null;
    }
  }

  private async getStashConfig(): Promise<{
    baseUrl: string;
    apiKey: string | null;
  } | null> {
    try {
      return await this.readStashConfig();
    } catch (error) {
      this.logger.debug(
        `Failed to resolve Stash integration config. error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
      return null;
    }
  }

  /**
   * Stash's settings, or null when Stash isn't set up (none saved, off, or
   * incomplete). Throws when they couldn't be read at all.
   */
  private async readStashConfig(): Promise<{
    baseUrl: string;
    apiKey: string | null;
  } | null> {
    const integration = await this.integrationsService
      .findOne(IntegrationType.STASH)
      .catch((error: unknown) => {
        if (error instanceof NotFoundException) {
          return null;
        }
        throw error;
      });
    if (!integration?.enabled) {
      return null;
    }
    if (integration.status !== IntegrationStatus.CONFIGURED) {
      this.logger.debug(
        `Stash integration status is not CONFIGURED: ${integration.status}`,
      );
      return null;
    }
    const baseUrl = integration.baseUrl?.trim();
    return baseUrl ? { baseUrl, apiKey: integration.apiKey } : null;
  }

  private async getActiveCatalogProviderKey(): Promise<CatalogProviderKey | null> {
    const catalogProvider =
      await this.catalogProviderService.getConfiguredCatalogProviderOrNull();
    return catalogProvider?.providerKey ?? null;
  }

  private safeJson(value: unknown): string {
    try {
      const serialized = JSON.stringify(value, null, 2);
      if (!serialized) {
        return 'null';
      }
      return serialized.length > 4000
        ? `${serialized.slice(0, 4000)}...(truncated)`
        : serialized;
    } catch {
      return '[unserializable]';
    }
  }

  private serializeError(error: unknown): Record<string, unknown> {
    if (error instanceof Error) {
      return {
        name: error.name,
        message: error.message,
        stack: error.stack,
      };
    }

    return {
      type: typeof error,
      value: error,
    };
  }
}
