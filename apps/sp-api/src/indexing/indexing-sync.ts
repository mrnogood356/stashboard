import { libraryChanges } from '../library-changes/library-changes';
import {
  MetadataHydrationState,
  Prisma,
  RequestStatus,
  SceneIndex,
} from '@prisma/client';
import { type StashLocalLibrarySceneItem } from '../providers/stash/stash.adapter';
import { StashdbSceneMetadata } from '../providers/stashdb/stashdb.adapter';
import {
  WhisparrAdapterBaseConfig,
  WhisparrMovieLookupResult,
  WhisparrQueueSnapshotItem,
} from '../providers/whisparr/whisparr.adapter';
import {
  STUCK_DOWNLOAD_STATES,
  WhisparrQueueSnapshotItem as ResolverQueueItem,
} from '../scene-status/scene-status.resolver';
import {
  INDEXING_JOB_NAMES,
  INDEXING_LIMITS,
  joinPerformerNames,
  type SceneIndexPatch,
  type SyncRunSummary,
} from './indexing.model';
import { IndexingCore } from './indexing-core';

/** Library scenes gone from Stash, deleted this many to a statement (well under Postgres's parameter limit). */
const GONE_DELETE_CHUNK = 5000;

/** Requests checked against the scene index this many at a time. */
const REQUEST_CHECK_CHUNK = 500;

/**
 * The sync jobs themselves: Whisparr's movies and queue, Stash availability,
 * the library projection, and StashDB metadata.
 */
export abstract class IndexingSync extends IndexingCore {
  protected async refreshWhisparrMoviesForStashIds(
    stashIds: string[],
    reason: string,
  ): Promise<SyncRunSummary> {
    const config = await this.getWhisparrConfig();
    if (!config) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const now = new Date();
    const patches: SceneIndexPatch[] = [];

    for (
      let i = 0;
      i < normalizedIds.length;
      i += INDEXING_LIMITS.WHISPARR_LOOKUP_BATCH_SIZE
    ) {
      const batch = normalizedIds.slice(
        i,
        i + INDEXING_LIMITS.WHISPARR_LOOKUP_BATCH_SIZE,
      );
      const results = await Promise.all(
        batch.map(async (stashId) => {
          try {
            const movie = await this.whisparrAdapter.findMovieByStashId(
              stashId,
              config,
            );
            return {
              stashId,
              movie,
            };
          } catch (error) {
            this.logger.warn(
              `Targeted Whisparr lookup failed. reason=${reason} stashId=${stashId} error=${this.safeJson(
                this.serializeError(error),
              )}`,
            );
            return {
              stashId,
              movie: null,
            };
          }
        }),
      );

      for (const result of results) {
        if (!result.movie) {
          continue;
        }

        patches.push({
          stashId: result.stashId,
          whisparrMovieId: result.movie.movieId,
          whisparrHasFile: result.movie.hasFile,
          whisparrMonitored: result.movie.monitored ?? null,
          whisparrQueuePosition: result.movie.hasFile ? null : undefined,
          whisparrQueueStatus: result.movie.hasFile ? null : undefined,
          whisparrQueueState: result.movie.hasFile ? null : undefined,
          whisparrErrorMessage: result.movie.hasFile ? null : undefined,
          whisparrLastSyncedAt: now,
          lastSyncedAt: now,
        });
      }
    }

    await this.applySceneIndexPatches(patches);
    this.logger.debug(
      `Targeted Whisparr refresh completed: ${this.safeJson({
        reason,
        requestedIds: normalizedIds.length,
        updated: patches.length,
      })}`,
    );

    return {
      processedCount: normalizedIds.length,
      updatedCount: patches.length,
    };
  }

  /**
   * `answers`, when given, gets what Stash said for each scene it answered
   * for in this refresh (true: Stash has it). One it couldn't is left out.
   */
  protected async refreshStashAvailabilityForStashIds(
    stashIds: string[],
    reason: string,
    options: {
      /** Filled with each scene Stash answered for, and whether it has it. */
      answers?: Map<string, boolean>;
      /**
       * Don't let a "not in Stash" answer replace a "yes" saved since the
       * lookup (by a library sync, say): the newer answer wins.
       */
      keepNewerAvailable?: boolean;
    } = {},
  ): Promise<SyncRunSummary> {
    const { answers, keepNewerAvailable = false } = options;
    const [config, activeCatalogProviderKey] = await Promise.all([
      this.getStashConfig(),
      this.getActiveCatalogProviderKey(),
    ]);
    if (!config || !activeCatalogProviderKey) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const now = new Date();
    let patches: SceneIndexPatch[] = [];
    // A pair is one scene whichever way it was stored, as in the full sync;
    // a scene's own link comes first when it has both.
    const aliasRows = await this.prisma.sceneStashAlias.findMany({
      where: {
        OR: [
          { stashId: { in: normalizedIds } },
          { aliasOf: { in: normalizedIds } },
        ],
      },
    });
    // Every partner of a scene: several scenes can be stored as the same
    // one, and Stash may have only one of them.
    const aliases = new Map<string, string[]>();
    const addPartner = (id: string, partner: string) => {
      const partners = aliases.get(id) ?? [];
      if (!partners.includes(partner)) {
        partners.push(partner);
      }
      aliases.set(id, partners);
    };
    for (const row of aliasRows) {
      addPartner(row.stashId, row.aliasOf);
    }
    for (const row of aliasRows) {
      addPartner(row.aliasOf, row.stashId);
    }

    for (
      let i = 0;
      i < normalizedIds.length;
      i += INDEXING_LIMITS.STASH_LOOKUP_BATCH_SIZE
    ) {
      const batch = normalizedIds.slice(
        i,
        i + INDEXING_LIMITS.STASH_LOOKUP_BATCH_SIZE,
      );
      const results = await Promise.all(
        batch.map(async (stashId) => {
          try {
            const lookup = (id: string) =>
              this.stashAdapter.findScenesByStashId(
                id,
                config,
                { providerKey: activeCatalogProviderKey },
                // An empty reply says nothing about whether Stash has it.
                { requireSceneList: true },
              );
            let matches = await lookup(stashId);
            // Stash has it under the scene this one is the same as.
            for (const alias of aliases.get(stashId) ?? []) {
              if (matches.length > 0) {
                break;
              }
              matches = await lookup(alias);
            }
            return {
              stashId,
              stashAvailable: matches.length > 0,
            };
          } catch (error) {
            this.logger.warn(
              `Targeted Stash availability lookup failed. reason=${reason} stashId=${stashId} error=${this.safeJson(
                this.serializeError(error),
              )}`,
            );
            return null;
          }
        }),
      );

      for (const result of results) {
        if (!result) {
          continue;
        }

        answers?.set(result.stashId, result.stashAvailable);
        patches.push({
          stashId: result.stashId,
          stashAvailable: result.stashAvailable,
          stashLastSyncedAt: now,
          lastSyncedAt: now,
        });
      }
    }

    if (keepNewerAvailable) {
      await this.withSceneIndexWriteBarrier(async () => {
        const nowAvailable = new Set(
          (
            await this.prisma.sceneIndex.findMany({
              where: {
                stashId: {
                  in: patches
                    .filter((patch) => patch.stashAvailable === false)
                    .map((patch) => patch.stashId),
                },
                stashAvailable: true,
              },
              select: { stashId: true },
            })
          ).map((row) => row.stashId),
        );
        for (const stashId of nowAvailable) {
          answers?.delete(stashId);
        }
        patches = patches.filter(
          (patch) =>
            patch.stashAvailable !== false || !nowAvailable.has(patch.stashId),
        );
        await this.applySceneIndexPatchesHoldingBarrier(patches);
      });
    } else {
      await this.applySceneIndexPatches(patches);
    }
    this.logger.debug(
      `Targeted Stash refresh completed: ${this.safeJson({
        reason,
        requestedIds: normalizedIds.length,
        updated: patches.length,
      })}`,
    );

    return {
      processedCount: normalizedIds.length,
      updatedCount: patches.length,
    };
  }

  protected async performWhisparrMovieSync(
    reason: string,
    skipRequestSync: boolean,
  ): Promise<SyncRunSummary> {
    if (!skipRequestSync) {
      await this.syncRequestRows();
    }

    const config = await this.getWhisparrConfig();
    if (!config) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const now = new Date();
    const movies = await this.whisparrAdapter.getMovieSnapshot(config);
    const snapshotMovieIds = new Set<number>();
    const patches: SceneIndexPatch[] = [];

    // Find rows linked to a Whisparr movie that is no longer in Whisparr. Filtering
    // in memory avoids sending the whole Whisparr library as one huge NOT IN list,
    // which can exceed Postgres's parameter limit on large libraries.
    const linkedRows = await this.prisma.sceneIndex.findMany({
      where: {
        whisparrMovieId: {
          not: null,
        },
      },
      select: {
        stashId: true,
        whisparrMovieId: true,
        whisparrHasFile: true,
        whisparrMonitored: true,
      },
    });
    const linkedByStashId = new Map(
      linkedRows.map((row) => [row.stashId, row]),
    );

    // Only scenes whose Whisparr link or file changed are written. The rest
    // aren't: the sync's own finish says they were checked (see
    // library-confirmed.util). Writing their checked-at times rewrote every
    // linked row on each sync (issue #190).
    for (const movie of movies) {
      snapshotMovieIds.add(movie.movieId);
      const known = linkedByStashId.get(movie.stashId);
      if (
        known &&
        known.whisparrMovieId === movie.movieId &&
        known.whisparrHasFile === movie.hasFile &&
        (known.whisparrMonitored ?? null) === (movie.monitored ?? null)
      ) {
        continue;
      }
      patches.push({
        stashId: movie.stashId,
        whisparrMovieId: movie.movieId,
        whisparrHasFile: movie.hasFile,
        whisparrMonitored: movie.monitored ?? null,
        whisparrLastSyncedAt: now,
        lastSyncedAt: now,
      });
    }

    const snapshotStashIds = new Set(movies.map((movie) => movie.stashId));
    // An empty Whisparr list is more likely a fault than every scene deleted,
    // so nothing is unlinked or dropped until Whisparr lists scenes again.
    const staleRows =
      movies.length > 0
        ? linkedRows.filter(
            (row) =>
              !snapshotStashIds.has(row.stashId) &&
              (row.whisparrMovieId === null ||
                !snapshotMovieIds.has(row.whisparrMovieId)),
          )
        : [];

    for (const row of staleRows) {
      patches.push({
        stashId: row.stashId,
        whisparrMovieId: null,
        whisparrHasFile: null,
        whisparrMonitored: null,
        whisparrQueuePosition: null,
        whisparrQueueStatus: null,
        whisparrQueueState: null,
        whisparrErrorMessage: null,
        whisparrLastSyncedAt: now,
        lastSyncedAt: now,
      });
    }

    await this.applySceneIndexPatches(patches);
    const droppedRequests =
      movies.length > 0
        ? await this.dropRequestsGoneFromWhisparr(snapshotStashIds, now)
        : 0;
    this.logger.debug(
      `Whisparr movie sync completed: ${this.safeJson({
        reason,
        movies: movies.length,
        staleRows: staleRows.length,
        droppedRequests,
      })}`,
    );

    return {
      processedCount: movies.length + staleRows.length,
      updatedCount: patches.length,
      diagnostics: {
        whisparrMovies: movies.length,
        whisparrMovieIds: snapshotMovieIds.size,
        staleMovieRows: staleRows.length,
        patchCount: patches.length,
      },
    };
  }

  /**
   * A request is saved only once Whisparr has the scene, so one that Whisparr
   * no longer lists was deleted there. Unless Stash has the scene, its request
   * goes, or it stays on the Queue as requested with nothing left to remove.
   * Requests saved after this check began are left for the next one, since
   * Whisparr's list was read before them.
   */
  private async dropRequestsGoneFromWhisparr(
    whisparrStashIds: Set<string>,
    checkStartedAt: Date,
  ): Promise<number> {
    const requests = await this.prisma.request.findMany({
      where: { updatedAt: { lt: checkStartedAt } },
      select: { stashId: true },
    });
    let candidates = requests
      .map((request) => request.stashId)
      .filter((stashId) => !whisparrStashIds.has(stashId));
    // Whisparr or Stash may have the scene under one it is the same as,
    // directly or through another.
    const sameScene = await this.sameSceneGroups(candidates);
    if (!sameScene) {
      this.logger.warn(
        'Kept every request this time: a chain of scenes marked the same was too long to follow.',
      );
      candidates = [];
    }
    const groupOf = (stashId: string) => sameScene?.get(stashId) ?? [stashId];
    candidates = candidates.filter(
      (stashId) => !groupOf(stashId).some((id) => whisparrStashIds.has(id)),
    );
    // A scene the index already shows in Stash keeps its request, so owned
    // scenes aren't looked up in Stash on every check.
    const inStash = async (ids: string[]) =>
      new Set(
        (
          await this.prisma.sceneIndex.findMany({
            where: { stashId: { in: ids }, stashAvailable: true },
            select: { stashId: true },
          })
        ).map((row) => row.stashId),
      );
    const groupIds = (ids: string[]) => [
      ...new Set(ids.flatMap((stashId) => groupOf(stashId))),
    ];
    const ownedIds = await inStash(groupIds(candidates));
    candidates = candidates.filter(
      (stashId) => !groupOf(stashId).some((id) => ownedIds.has(id)),
    );

    let dropIds: string[] = [];
    if (candidates.length > 0) {
      // The index can be behind Stash (say, a scene that arrived while
      // Stashboard was off), so ask Stash now; a scene it couldn't answer for
      // is left for the next check.
      const answers = new Map<string, boolean>();
      await this.refreshStashAvailabilityForStashIds(
        groupIds(candidates),
        'whisparr-removed',
        // A library sync that finds a scene meanwhile keeps its request.
        { answers, keepNewerAvailable: true },
      );
      // Every scene in the group must be answered "not in Stash" by this
      // lookup: one Stash couldn't answer for isn't known to be missing.
      dropIds = candidates.filter((stashId) =>
        groupOf(stashId).every((id) => answers.get(id) === false),
      );
    }

    // The delete and the index clear happen in one hold of the index write
    // barrier, so a scene requested again meanwhile keeps its new request:
    // either its request is read below, or its index write waits for this.
    // Any scene the index shows as requested with no request behind it is
    // cleared too, so one left over by a failed write is put right next time.
    return this.withSceneIndexWriteBarrier(async () => {
      if (dropIds.length > 0) {
        // A library sync may have found one in Stash since it was asked;
        // its write waits for this barrier, so what's read here is current.
        const nowInStash = await inStash(groupIds(dropIds));
        dropIds = dropIds.filter(
          (stashId) => !groupOf(stashId).some((id) => nowInStash.has(id)),
        );
      }
      if (dropIds.length > 0) {
        await this.prisma.request.deleteMany({
          where: {
            stashId: { in: dropIds },
            updatedAt: { lt: checkStartedAt },
          },
        });
      }
      const cleared = await this.clearOrphanedRequestRowsHoldingBarrier();
      if (cleared > 0) {
        this.logger.log(
          `Cleared ${cleared} request(s) for scenes deleted in Whisparr that Stash doesn't have.`,
        );
      }
      return cleared;
    });
  }

  /**
   * Clears the request from index rows that show one with no request behind
   * it, and returns how many. Run holding the index write barrier, so a scene
   * requested again meanwhile keeps its new request.
   */
  private async clearOrphanedRequestRowsHoldingBarrier(): Promise<number> {
    const [indexed, live] = await Promise.all([
      this.prisma.sceneIndex.findMany({
        where: { requestStatus: { not: null } },
        select: { stashId: true },
      }),
      this.prisma.request.findMany({ select: { stashId: true } }),
    ]);
    const liveIds = new Set(live.map((request) => request.stashId));
    const orphanIds = indexed
      .map((row) => row.stashId)
      .filter((stashId) => !liveIds.has(stashId));
    const now = new Date();
    await this.applySceneIndexPatchesHoldingBarrier(
      orphanIds.map((stashId) => ({
        stashId,
        requestStatus: null,
        requestUpdatedAt: null,
        lastSyncedAt: now,
      })),
    );
    return orphanIds.length;
  }

  /**
   * Each scene with every scene it is the same as, following the links
   * through others (A and B both the same as C are one scene).
   */
  private async sameSceneGroups(
    stashIds: string[],
  ): Promise<Map<string, string[]> | null> {
    const parent = new Map<string, string>();
    const find = (id: string): string => {
      let root = id;
      while (parent.has(root) && parent.get(root) !== root) {
        root = parent.get(root)!;
      }
      parent.set(id, root);
      return root;
    };
    const join = (left: string, right: string) => {
      parent.set(find(left), find(right));
    };

    const seen = new Set(stashIds);
    let frontier = [...seen];
    // Follow the links until no new scene turns up. The step limit only
    // guards against a runaway; if it's hit, the group isn't known in full.
    let step = 0;
    for (; step < 1_000 && frontier.length > 0; step += 1) {
      const links = await this.prisma.sceneStashAlias.findMany({
        where: {
          OR: [{ stashId: { in: frontier } }, { aliasOf: { in: frontier } }],
        },
      });
      const next: string[] = [];
      for (const link of links) {
        join(link.stashId, link.aliasOf);
        for (const id of [link.stashId, link.aliasOf]) {
          if (!seen.has(id)) {
            seen.add(id);
            next.push(id);
          }
        }
      }
      frontier = next;
    }

    if (frontier.length > 0) {
      return null;
    }

    const members = new Map<string, string[]>();
    for (const id of seen) {
      const root = find(id);
      members.set(root, [...(members.get(root) ?? []), id]);
    }
    return new Map(
      stashIds.map((stashId) => [
        stashId,
        members.get(find(stashId)) ?? [stashId],
      ]),
    );
  }

  protected async performWhisparrQueueSync(
    reason: string,
    skipRequestSync: boolean,
  ): Promise<SyncRunSummary> {
    if (!skipRequestSync) {
      await this.syncRequestRows();
    }

    const config = await this.getWhisparrConfig();
    if (!config) {
      return {
        processedCount: 0,
        updatedCount: 0,
      };
    }

    const now = new Date();
    const queueItems = await this.whisparrAdapter.getQueueSnapshot(config);
    const groupedByMovieId = this.groupQueueItemsByMovieId(queueItems);
    const movieIds = Array.from(groupedByMovieId.keys());
    const existingRows = movieIds.length
      ? await this.prisma.sceneIndex.findMany({
          where: {
            whisparrMovieId: {
              in: movieIds,
            },
          },
        })
      : [];
    const existingByMovieId = new Map<number, SceneIndex>();

    for (const row of existingRows) {
      if (
        row.whisparrMovieId !== null &&
        !existingByMovieId.has(row.whisparrMovieId)
      ) {
        existingByMovieId.set(row.whisparrMovieId, row);
      }
    }

    const missingMovieIds = movieIds.filter(
      (movieId) => !existingByMovieId.has(movieId),
    );
    const lookedUpMovies = await this.lookupWhisparrMoviesById(
      missingMovieIds,
      config,
    );

    const patches: SceneIndexPatch[] = [];
    const queueItemsByStashId = new Map<string, ResolverQueueItem[]>();
    const seenQueueStashIds = new Set<string>();

    for (const movieId of movieIds) {
      const row = existingByMovieId.get(movieId) ?? null;
      const movie =
        (row
          ? {
              movieId,
              stashId: row.stashId,
              hasFile: row.whisparrHasFile === true,
            }
          : null) ??
        lookedUpMovies.get(movieId) ??
        null;

      if (!movie) {
        this.logger.debug(
          `Skipping Whisparr queue item for movie ${movieId}: no scene id for it.`,
        );
        continue;
      }

      const stashId = movie.stashId;
      const groupedItems = groupedByMovieId.get(movieId) ?? [];
      queueItemsByStashId.set(stashId, groupedItems);
      const queueSummary = this.summarizeQueueItems(groupedItems);
      const queuePosition = seenQueueStashIds.size;

      if (!seenQueueStashIds.has(stashId)) {
        seenQueueStashIds.add(stashId);
      }

      patches.push({
        stashId,
        whisparrMovieId: movie.movieId,
        whisparrHasFile: movie.hasFile,
        whisparrQueuePosition: queuePosition,
        whisparrQueueStatus: queueSummary.status,
        whisparrQueueState: queueSummary.state,
        whisparrErrorMessage: queueSummary.errorMessage,
        whisparrLastSyncedAt: now,
        lastSyncedAt: now,
      });
    }

    const clearedQueueRows = await this.prisma.sceneIndex.findMany({
      where: movieIds.length
        ? {
            OR: [
              {
                whisparrQueueStatus: {
                  not: null,
                },
              },
              {
                whisparrQueuePosition: {
                  not: null,
                },
              },
            ],
            whisparrMovieId: {
              notIn: movieIds,
            },
          }
        : {
            OR: [
              {
                whisparrQueueStatus: {
                  not: null,
                },
              },
              {
                whisparrQueuePosition: {
                  not: null,
                },
              },
            ],
          },
      select: {
        stashId: true,
      },
    });

    for (const row of clearedQueueRows) {
      patches.push({
        stashId: row.stashId,
        whisparrQueuePosition: null,
        whisparrQueueStatus: null,
        whisparrQueueState: null,
        whisparrErrorMessage: null,
        whisparrLastSyncedAt: now,
        lastSyncedAt: now,
      });
    }

    await this.applySceneIndexPatches(patches, queueItemsByStashId);
    this.logger.debug(
      `Whisparr queue sync completed: ${this.safeJson({
        reason,
        queueItems: queueItems.length,
        mappedScenes: queueItemsByStashId.size,
        clearedQueueRows: clearedQueueRows.length,
      })}`,
    );

    return {
      processedCount: queueItems.length + clearedQueueRows.length,
      updatedCount: patches.length,
      diagnostics: {
        queueItems: queueItems.length,
        queueMovieIds: movieIds.length,
        mappedQueueScenes: queueItemsByStashId.size,
        missingQueueMovieLookups: missingMovieIds.length,
        lookedUpQueueMovies: lookedUpMovies.size,
        clearedQueueRows: clearedQueueRows.length,
        patchCount: patches.length,
      },
    };
  }

  protected async performLibraryProjectionSync(
    reason: string,
    /** This run's claim on the library lease (its startedAt), if known. */
    leaseStartedAt: Date | null = null,
  ): Promise<SyncRunSummary> {
    const [config, activeCatalogProviderKey] = await Promise.all([
      this.getStashConfig(),
      this.getActiveCatalogProviderKey(),
    ]);
    if (!config) {
      return {
        processedCount: 0,
        updatedCount: 0,
        skipped: true,
      };
    }

    const syncStartedAt = new Date();
    const availableActiveCatalogSceneIds = new Set<string>();
    // Every scene Stash still has: the rest are gone from the library.
    const seenSceneIds = new Set<string>();
    let page = 1;
    let pages = 0;
    let localSceneCount = 0;
    let projectionWrites = 0;

    while (true) {
      const snapshotPage = await this.stashAdapter.getLocalLibraryScenePage(
        config,
        {
          page,
          perPage: INDEXING_LIMITS.LIBRARY_SYNC_PAGE_SIZE,
        },
        activeCatalogProviderKey,
      );
      pages += 1;
      localSceneCount += snapshotPage.items.length;
      projectionWrites += await this.upsertLibrarySceneProjectionPage(
        snapshotPage.items,
        syncStartedAt,
      );

      for (const item of snapshotPage.items) {
        seenSceneIds.add(item.id);
        // Only scenes with a file count as in the library.
        if (item.activeCatalogSceneId && item.hasFile) {
          availableActiveCatalogSceneIds.add(item.activeCatalogSceneId);
        }
      }

      if (!snapshotPage.hasMore || snapshotPage.items.length === 0) {
        break;
      }

      page += 1;
    }

    const [deletedRows, availabilityWrites] = await Promise.all([
      this.deleteGoneLibraryScenes(seenSceneIds, syncStartedAt, leaseStartedAt),
      this.applyLibraryAvailabilitySnapshot(
        availableActiveCatalogSceneIds,
        syncStartedAt,
      ),
    ]);

    if (deletedRows > 0) {
      libraryChanges.bump();
    }
    this.logger.debug(
      `Library projection sync completed: ${this.safeJson({
        reason,
        activeCatalogProviderKey,
        localSceneCount,
        indexedAvailableIds: availableActiveCatalogSceneIds.size,
        projectionWrites,
        deletedRows,
        availabilityWrites,
      })}`,
    );

    return {
      processedCount: localSceneCount,
      updatedCount: projectionWrites + deletedRows + availabilityWrites,
      diagnostics: {
        libraryPages: pages,
        localSceneCount,
        indexedAvailableIds: availableActiveCatalogSceneIds.size,
        projectionWrites,
        deletedLibraryRows: deletedRows,
        availabilityWrites,
      },
    };
  }

  /**
   * The same lookup as a targeted refresh, so a scene Stash has under the
   * scene it's the same as stays available here too.
   */
  protected async performStashAvailabilitySync(
    reason: string,
    stashIds: string[],
  ): Promise<SyncRunSummary> {
    return this.refreshStashAvailabilityForStashIds(stashIds, reason);
  }

  protected async performMetadataBackfill(
    reason: string,
    forceBootstrapPass: boolean,
  ): Promise<SyncRunSummary> {
    const cursorState = await this.prisma.syncState.findUnique({
      where: {
        jobName: INDEXING_JOB_NAMES.METADATA_BACKFILL,
      },
      select: {
        cursor: true,
      },
    });

    const targetRows = await this.getMetadataBackfillTargets(
      cursorState?.cursor ?? null,
      forceBootstrapPass,
    );
    if (targetRows.length === 0) {
      return {
        processedCount: 0,
        updatedCount: 0,
        cursor: null,
        diagnostics: {
          metadataTargets: 0,
          forceBootstrapPass,
          cursorPresent: cursorState?.cursor ? true : false,
        },
      };
    }

    await this.performMetadataHydration(
      reason,
      targetRows.map((row) => row.stashId),
    );

    return {
      processedCount: targetRows.length,
      updatedCount: targetRows.length,
      cursor: targetRows[targetRows.length - 1]?.stashId ?? null,
      diagnostics: {
        metadataTargets: targetRows.length,
        forceBootstrapPass,
        cursorPresent: cursorState?.cursor ? true : false,
      },
    };
  }

  protected async performMetadataHydration(
    reason: string,
    stashIds: string[],
  ): Promise<void> {
    const config = await this.getActiveCatalogConfig();
    if (!config) {
      return;
    }

    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return;
    }

    const claimedIds = normalizedIds.filter((stashId) => {
      if (this.metadataHydrationInFlight.has(stashId)) {
        return false;
      }

      this.metadataHydrationInFlight.add(stashId);
      return true;
    });
    if (claimedIds.length === 0) {
      return;
    }

    try {
      const patches: SceneIndexPatch[] = [];

      for (
        let i = 0;
        i < claimedIds.length;
        i += INDEXING_LIMITS.METADATA_QUERY_BATCH_SIZE
      ) {
        const batch = claimedIds.slice(
          i,
          i + INDEXING_LIMITS.METADATA_QUERY_BATCH_SIZE,
        );
        const now = new Date();
        let batchMetadata: StashdbSceneMetadata[];
        try {
          batchMetadata = await this.stashdbAdapter.getSceneMetadataByIds(
            batch,
            config,
          );
        } catch (error) {
          this.logger.warn(
            `Metadata hydration batch failed. reason=${reason} stashIds=${this.safeJson(
              batch,
            )} error=${this.safeJson(this.serializeError(error))}`,
          );
          const retryAfterAt = new Date(
            now.getTime() + INDEXING_LIMITS.METADATA_RETRY_BACKOFF_MS,
          );
          for (const stashId of batch) {
            patches.push({
              stashId,
              metadataHydrationState: MetadataHydrationState.FAILED_RETRYABLE,
              metadataRetryAfterAt: retryAfterAt,
            });
          }
          continue;
        }

        for (const scene of batchMetadata) {
          patches.push(this.buildMetadataPatchFromScene(scene, now));
        }

        const hydratedIds = new Set(batchMetadata.map((scene) => scene.id));
        for (const stashId of batch) {
          if (!hydratedIds.has(stashId)) {
            patches.push({
              stashId,
              metadataHydrationState: MetadataHydrationState.HYDRATED,
              metadataLastSyncedAt: now,
              metadataRetryAfterAt: null,
              lastSyncedAt: now,
            });
          }
        }
      }

      await this.applySceneIndexPatches(patches);
    } finally {
      for (const stashId of claimedIds) {
        this.metadataHydrationInFlight.delete(stashId);
      }
    }
  }

  protected async syncRequestRows(stashIds?: string[]): Promise<string[]> {
    const normalizedIds =
      stashIds && stashIds.length > 0 ? this.normalizeStashIds(stashIds) : null;
    const isFullSync = normalizedIds === null;
    // A full run vouches for the rows it leaves alone from when it read the
    // requests (the request-rows confirmation), so its time is kept.
    const startedAt = Date.now();
    const requestRows = await this.prisma.request.findMany({
      where: normalizedIds
        ? {
            stashId: {
              in: normalizedIds,
            },
          }
        : undefined,
      select: {
        stashId: true,
        status: true,
        updatedAt: true,
      },
    });

    // Only requests the index doesn't already have as they are: a full sync
    // runs every 30 seconds, and rewriting every row each time was most of
    // the database's writes when idle. The rows left alone count as checked
    // by this run (the request-rows confirmation).
    const changedRows = await this.requestRowsNotIndexed(requestRows);
    const now = new Date();
    if (changedRows.length > 0) {
      await this.applySceneIndexPatches(
        changedRows.map((requestRow) => ({
          stashId: requestRow.stashId,
          requestStatus: requestRow.status,
          requestUpdatedAt: requestRow.updatedAt,
          lastSyncedAt: now,
        })),
      );
    }

    if (isFullSync) {
      // A row still showing a request that's gone would otherwise count as
      // checked by this run.
      const orphaned = await this.withSceneIndexWriteBarrier(() =>
        this.clearOrphanedRequestRowsHoldingBarrier(),
      );
      // One clock reading for both, so finish minus duration is the start.
      const finishedAt = new Date();
      await this.syncStateService.recordSuccess(
        INDEXING_JOB_NAMES.REQUEST_ROWS,
        {
          processedCount: requestRows.length,
          updatedCount: changedRows.length + orphaned,
          durationMs: finishedAt.getTime() - startedAt,
          finishedAt,
          runReason: 'request-sync',
        },
      );
    }

    return requestRows.map((requestRow) => requestRow.stashId);
  }

  /** The requests whose status or time the scene index doesn't hold yet. */
  private async requestRowsNotIndexed<
    T extends { stashId: string; status: RequestStatus; updatedAt: Date },
  >(requestRows: T[]): Promise<T[]> {
    if (requestRows.length === 0) {
      return [];
    }
    const indexed = new Map<
      string,
      { requestStatus: RequestStatus | null; requestUpdatedAt: Date | null }
    >();
    for (let i = 0; i < requestRows.length; i += REQUEST_CHECK_CHUNK) {
      const batch = requestRows.slice(i, i + REQUEST_CHECK_CHUNK);
      const rows = await this.prisma.sceneIndex.findMany({
        where: { stashId: { in: batch.map((row) => row.stashId) } },
        select: { stashId: true, requestStatus: true, requestUpdatedAt: true },
      });
      for (const row of rows) {
        indexed.set(row.stashId, row);
      }
    }
    return requestRows.filter((requestRow) => {
      const row = indexed.get(requestRow.stashId);
      return (
        !row ||
        row.requestStatus !== requestRow.status ||
        row.requestUpdatedAt?.getTime() !== requestRow.updatedAt.getTime()
      );
    });
  }

  protected async lookupWhisparrMoviesById(
    movieIds: number[],
    config: WhisparrAdapterBaseConfig,
  ): Promise<Map<number, WhisparrMovieLookupResult>> {
    const foundMovies = new Map<number, WhisparrMovieLookupResult>();

    for (
      let i = 0;
      i < movieIds.length;
      i += INDEXING_LIMITS.WHISPARR_LOOKUP_BATCH_SIZE
    ) {
      const batch = movieIds.slice(
        i,
        i + INDEXING_LIMITS.WHISPARR_LOOKUP_BATCH_SIZE,
      );
      const results = await Promise.all(
        batch.map(async (movieId) => {
          try {
            const movie = await this.whisparrAdapter.findMovieById(
              movieId,
              config,
            );
            return movie;
          } catch (error) {
            this.logger.warn(
              `Failed Whisparr movie-by-id lookup for movieId=${movieId}. error=${this.safeJson(
                this.serializeError(error),
              )}`,
            );
            return null;
          }
        }),
      );

      for (const movie of results) {
        if (!movie) {
          continue;
        }

        foundMovies.set(movie.movieId, movie);
      }
    }

    return foundMovies;
  }

  protected groupQueueItemsByMovieId(
    queueItems: WhisparrQueueSnapshotItem[],
  ): Map<number, ResolverQueueItem[]> {
    const grouped = new Map<number, ResolverQueueItem[]>();

    for (const item of queueItems) {
      const existing = grouped.get(item.movieId) ?? [];
      existing.push(item);
      grouped.set(item.movieId, existing);
    }

    return grouped;
  }

  protected summarizeQueueItems(items: ResolverQueueItem[]): {
    status: string | null;
    state: string | null;
    errorMessage: string | null;
  } {
    if (items.length === 0) {
      return {
        status: null,
        state: null,
        errorMessage: null,
      };
    }

    const ranked = [...items].sort(
      (left, right) => this.rankQueueItem(left) - this.rankQueueItem(right),
    );
    const selected = ranked[0] ?? null;

    if (!selected) {
      return {
        status: null,
        state: null,
        errorMessage: null,
      };
    }

    return {
      status: selected.status,
      state: selected.trackedDownloadState,
      errorMessage: selected.errorMessage,
    };
  }

  protected rankQueueItem(item: ResolverQueueItem): number {
    const normalizedStatus = item.status?.trim().toLowerCase() ?? '';
    const normalizedState =
      item.trackedDownloadState?.trim().toLowerCase() ?? '';

    if (
      normalizedStatus === 'failed' ||
      normalizedStatus === 'warning' ||
      STUCK_DOWNLOAD_STATES.has(normalizedState)
    ) {
      return 0;
    }

    if (
      normalizedStatus === 'completed' ||
      normalizedState === 'importpending' ||
      normalizedState === 'importing'
    ) {
      return 1;
    }

    // Paused in the download client: still on its way, not failed, but
    // ahead of downloading so Requests still says it's paused.
    if (normalizedStatus === 'paused') {
      return 2;
    }

    if (normalizedStatus === 'downloading') {
      return 3;
    }

    if (normalizedStatus === 'queued') {
      return 4;
    }

    return 5;
  }

  protected async upsertLibrarySceneProjectionPage(
    items: StashLocalLibrarySceneItem[],
    syncedAt: Date,
  ): Promise<number> {
    if (items.length === 0) {
      return 0;
    }

    const fieldsOf = (item: StashLocalLibrarySceneItem) => ({
      linkedStashId: item.activeCatalogSceneId,
      linkedCatalogRefs: item.linkedCatalogRefs,
      fingerprints: item.fingerprints,
      title: item.title,
      description: item.description,
      imageUrl: item.imageUrl,
      studioId: item.studioId,
      studioName: item.studio,
      studioImageUrl: item.studioImageUrl,
      performerIds: item.performerIds,
      performerNames: item.performerNames,
      tagIds: item.tagIds,
      tagNames: item.tagNames,
      releaseDate: item.releaseDate,
      productionDate: item.productionDate,
      duration: wholeNumber(item.duration),
      width: wholeNumber(item.width),
      height: wholeNumber(item.height),
      filePath: item.filePath ?? null,
      // Undefined when Stash wasn't asked (before groups): left as it is.
      posterGroupId: item.posterGroupId,
      posterUrl: item.posterUrl,
      viewUrl: item.viewUrl,
      localCreatedAt: item.createdAt,
      localUpdatedAt: item.updatedAt,
      hasFavoritePerformer: item.hasFavoritePerformer,
      favoriteStudio: item.favoriteStudio,
      hasFavoriteTag: item.hasFavoriteTag,
    });
    type Fields = ReturnType<typeof fieldsOf>;
    const keys = Object.keys(fieldsOf(items[0])) as Array<keyof Fields>;
    const UNASKED_FIELDS = new Set<keyof Fields>([
      'posterGroupId',
      'posterUrl',
    ]);

    // Only scenes that changed are written. The rest are left alone: the
    // sync deletes the scenes it didn't see by id, so they need no mark that
    // they're still there. (Marking them rewrote every row, and all its
    // indexes, on each sync: issue #190.)
    const existing = await this.prisma.librarySceneIndex.findMany({
      where: { stashSceneId: { in: items.map((item) => item.id) } },
      select: {
        stashSceneId: true,
        ...Object.fromEntries(keys.map((key) => [key, true])),
      },
    });
    const byId = new Map(
      existing.map((row) => [
        row.stashSceneId,
        row as unknown as Partial<Fields>,
      ]),
    );
    const changed = items.filter((item) => {
      const row = byId.get(item.id);
      const fields = fieldsOf(item);
      return !(
        row &&
        keys.every(
          (key) =>
            // A poster Stash wasn't asked for stays as stored, so it's no change.
            (fields[key] === undefined && UNASKED_FIELDS.has(key)) ||
            sameValue(row[key], fields[key]),
        )
      );
    });

    if (changed.length === 0) {
      return 0;
    }
    // Scenes added or changed: Home's kept library rows are built again.
    libraryChanges.bump();

    // One batch per page: the writes go together, without an interactive
    // transaction holding a connection open across awaits (one that broke
    // mid-page kept its connection, and once they were all taken every
    // request waited).
    await this.prisma.$transaction(
      changed.map((item) =>
        this.prisma.librarySceneIndex.upsert({
          where: {
            stashSceneId: item.id,
          },
          create: {
            stashSceneId: item.id,
            ...fieldsOf(item),
            lastSyncedAt: syncedAt,
          },
          update: {
            ...fieldsOf(item),
            lastSyncedAt: syncedAt,
          },
        }),
      ),
    );

    return changed.length;
  }

  /**
   * Deletes the library scenes a full sync didn't see in Stash, by id. One
   * written since the sync began (by a single-scene refresh, say) stays.
   */
  protected async deleteGoneLibraryScenes(
    seenSceneIds: Set<string>,
    syncStartedAt: Date,
    /**
     * This run's claim on the lease. The lease row must still carry it: a
     * sync that took over (even before this one set syncStartedAt, while it
     * read its settings) leaves a different one.
     */
    leaseStartedAt: Date | null = null,
  ): Promise<number> {
    const rows = await this.prisma.librarySceneIndex.findMany({
      where: { lastSyncedAt: { lt: syncStartedAt } },
      select: { stashSceneId: true },
    });
    const gone = rows
      .map((row) => row.stashSceneId)
      .filter((id) => !seenSceneIds.has(id));
    let deleted = 0;
    for (let i = 0; i < gone.length; i += GONE_DELETE_CHUNK) {
      const chunk = gone.slice(i, i + GONE_DELETE_CHUNK);
      const count = await this.prisma.$transaction(async (tx) => {
        // A sync that outran its lease may have been overtaken by a newer
        // one, which saw scenes this one didn't and, finding them unchanged,
        // didn't write them. Only the sync holding the lease deletes. The
        // job's row stays locked until the delete is done, so no sync can
        // claim the lease between the check and the delete.
        const [lease] = await tx.$queryRaw<Array<{ startedAt: Date | null }>>(
          Prisma.sql`SELECT "startedAt" FROM "SyncState" WHERE "jobName" = ${INDEXING_JOB_NAMES.LIBRARY_PROJECTION} FOR UPDATE`,
        );
        if (
          !this.stillHoldsLibraryLease(lease, syncStartedAt, leaseStartedAt)
        ) {
          return null;
        }
        const result = await tx.librarySceneIndex.deleteMany({
          where: {
            stashSceneId: { in: chunk },
            lastSyncedAt: { lt: syncStartedAt },
          },
        });
        return result.count;
      }, this.indexWriteTransactionOptions());
      if (count === null) {
        break;
      }
      if (count > 0) {
        // Committed: Home's kept library rows go now, even if a later chunk
        // fails before the sync's own bump.
        libraryChanges.bump();
      }
      deleted += count;
    }
    return deleted;
  }

  private stillHoldsLibraryLease(
    lease: { startedAt: Date | null } | undefined,
    syncStartedAt: Date,
    leaseStartedAt: Date | null,
  ): boolean {
    const current = lease?.startedAt?.getTime() ?? null;
    if (leaseStartedAt) {
      // The lease row names this run's claim, or another sync has it.
      return current === leaseStartedAt.getTime();
    }
    // Claim unknown (called outside a lease): none newer than this run.
    return current === null || current <= syncStartedAt.getTime();
  }

  protected async applyLibraryAvailabilitySnapshot(
    linkedStashIds: Set<string>,
    syncedAt: Date,
  ): Promise<number> {
    const availableStashIds = await this.withAliases(linkedStashIds);
    const patches: SceneIndexPatch[] = [];

    const previouslyAvailableRows = await this.prisma.sceneIndex.findMany({
      where: {
        stashAvailable: true,
      },
      select: {
        stashId: true,
      },
    });
    const wasAvailable = new Set(
      previouslyAvailableRows.map((row) => row.stashId),
    );

    // Only what changed gets a patch: newly in the library, or gone from it.
    for (const stashId of availableStashIds) {
      if (wasAvailable.has(stashId)) {
        continue;
      }
      patches.push({
        stashId,
        stashAvailable: true,
        stashLastSyncedAt: syncedAt,
        lastSyncedAt: syncedAt,
      });
    }

    for (const row of previouslyAvailableRows) {
      if (availableStashIds.has(row.stashId)) {
        continue;
      }

      patches.push({
        stashId: row.stashId,
        stashAvailable: false,
        stashLastSyncedAt: syncedAt,
        lastSyncedAt: syncedAt,
      });
    }

    // Scenes still in the library aren't written: the sync's own finish
    // says they were confirmed (see library-confirmed.util). Writing each
    // one's checked-at times rewrote every such row on each sync (issue #190).
    await this.applySceneIndexPatches(patches);
    return this.mergePatchesByStashId(patches).length;
  }

  protected async getMetadataBackfillTargets(
    cursor: string | null,
    forceBootstrapPass: boolean,
  ): Promise<Array<{ stashId: string }>> {
    const where = this.buildMetadataBackfillWhere(forceBootstrapPass);

    const directQuery = await this.prisma.sceneIndex.findMany({
      where: cursor
        ? {
            AND: [
              where,
              {
                stashId: {
                  gt: cursor,
                },
              },
            ],
          }
        : where,
      select: {
        stashId: true,
      },
      orderBy: {
        stashId: 'asc',
      },
      take: INDEXING_LIMITS.METADATA_BATCH_SIZE,
    });

    if (directQuery.length > 0 || !cursor) {
      return directQuery;
    }

    return this.prisma.sceneIndex.findMany({
      where,
      select: {
        stashId: true,
      },
      orderBy: {
        stashId: 'asc',
      },
      take: INDEXING_LIMITS.METADATA_BATCH_SIZE,
    });
  }

  protected async shouldRunScheduledMetadataBackfill(): Promise<boolean> {
    const now = Date.now();
    if (
      this.nextMetadataBackfillCheckAt !== null &&
      now < this.nextMetadataBackfillCheckAt
    ) {
      return false;
    }

    const [
      pendingMetadataCount,
      retryableMetadataCount,
      staleMetadataCount,
      syncState,
    ] = await Promise.all([
      this.prisma.sceneIndex.count({
        where: {
          metadataHydrationState: MetadataHydrationState.PENDING,
        },
      }),
      this.prisma.sceneIndex.count({
        where: this.buildMissingMetadataBacklogWhere(),
      }),
      this.prisma.sceneIndex.count({
        where: this.buildStaleHydratedMetadataWhere(),
      }),
      this.prisma.syncState.findUnique({
        where: {
          jobName: INDEXING_JOB_NAMES.METADATA_BACKFILL,
        },
        select: {
          lastSuccessAt: true,
        },
      }),
    ]);

    const targetIntervalMs =
      pendingMetadataCount > 0
        ? INDEXING_LIMITS.METADATA_ACCELERATED_INTERVAL_MS
        : retryableMetadataCount > 0
          ? INDEXING_LIMITS.METADATA_RETRY_BACKOFF_MS
          : staleMetadataCount > 0
            ? INDEXING_LIMITS.METADATA_STEADY_INTERVAL_MS
            : INDEXING_LIMITS.METADATA_STEADY_INTERVAL_MS;
    const lastSuccessAt = syncState?.lastSuccessAt ?? null;

    if (!lastSuccessAt) {
      this.nextMetadataBackfillCheckAt = null;
      return true;
    }

    const nextRunAt = lastSuccessAt.getTime() + targetIntervalMs;
    const shouldRun = now >= nextRunAt;
    this.nextMetadataBackfillCheckAt = shouldRun
      ? null
      : Math.min(
          nextRunAt,
          now + INDEXING_LIMITS.METADATA_SCHEDULED_CHECK_CACHE_MS,
        );

    return shouldRun;
  }

  protected buildMissingMetadataBacklogWhere(): Prisma.SceneIndexWhereInput {
    return {
      metadataHydrationState: MetadataHydrationState.FAILED_RETRYABLE,
    };
  }

  protected buildMetadataBackfillWhere(
    forceBootstrapPass: boolean,
  ): Prisma.SceneIndexWhereInput {
    if (forceBootstrapPass) {
      return {
        metadataHydrationState: {
          in: [
            MetadataHydrationState.PENDING,
            MetadataHydrationState.FAILED_RETRYABLE,
          ],
        },
      };
    }

    return {
      OR: [
        {
          metadataHydrationState: MetadataHydrationState.PENDING,
        },
        this.buildRetryableMetadataWhere(),
        this.buildStaleHydratedMetadataWhere(),
      ],
    };
  }

  protected buildRetryableMetadataWhere(): Prisma.SceneIndexWhereInput {
    return {
      metadataHydrationState: MetadataHydrationState.FAILED_RETRYABLE,
      OR: [
        {
          metadataRetryAfterAt: null,
        },
        {
          metadataRetryAfterAt: {
            lte: new Date(),
          },
        },
      ],
    };
  }

  protected buildStaleHydratedMetadataWhere(): Prisma.SceneIndexWhereInput {
    return {
      metadataHydrationState: MetadataHydrationState.HYDRATED,
      metadataLastSyncedAt: {
        lte: new Date(Date.now() - INDEXING_LIMITS.METADATA_REFRESH_MAX_AGE_MS),
      },
    };
  }

  protected buildMetadataPatchFromScene(
    scene: StashdbSceneMetadata,
    now: Date,
  ): SceneIndexPatch {
    return {
      stashId: scene.id,
      title: scene.title,
      description: scene.details,
      imageUrl: scene.imageUrl,
      studioId: scene.studioId,
      studioName: scene.studioName,
      studioImageUrl: scene.studioImageUrl,
      performerNames: joinPerformerNames(scene.performerNames),
      releaseDate: scene.releaseDate,
      duration: scene.duration,
      metadataHydrationState: MetadataHydrationState.HYDRATED,
      metadataLastSyncedAt: now,
      metadataRetryAfterAt: null,
      lastSyncedAt: now,
    };
  }
}

/**
 * Stored as whole numbers: Stash's 1820.48 seconds is 1820 here, so it's
 * written that way and compares the same next time.
 */
function wholeNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value)
    : null;
}

/** Whether a stored value and a fresh one are the same (dates and lists by content). */
function sameValue(stored: unknown, fresh: unknown): boolean {
  const plain = (value: unknown): unknown =>
    value instanceof Date ? value.toISOString() : (value ?? null);
  const a = plain(stored);
  const b = plain(fresh);
  if (a === b) {
    return true;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    // A date Stash sends as text, against the stored one.
    const left = Date.parse(a);
    const right = Date.parse(b);
    if (
      /^\d{4}-\d{2}-\d{2}T/.test(a) &&
      /^\d{4}-\d{2}-\d{2}T/.test(b) &&
      !Number.isNaN(left) &&
      left === right
    ) {
      return true;
    }
  }
  return stableJson(a) === stableJson(b);
}

/**
 * JSON with object keys in one order: the database hands stored JSON back
 * with its keys reordered, which isn't a change.
 */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
