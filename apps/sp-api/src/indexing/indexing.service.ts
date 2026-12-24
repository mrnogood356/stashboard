import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import {
  IntegrationType,
  MetadataHydrationState,
  RequestStatus,
  SceneIndex,
  SyncJobStatus,
} from '@prisma/client';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import { SceneStatusDto } from '../scene-status/dto/scene-status.dto';
import { SyncStateService } from './sync-state.service';
import {
  INDEXING_JOB_NAMES,
  INDEXING_LIMITS,
  joinPerformerNames,
  KNOWN_INDEXING_JOB_ORDER,
  SCENE_INDEX_SUMMARY_KEY,
  type IndexingDiagnosticsSnapshot,
  type SceneIndexSummarySnapshot,
  type SyncRunSummary,
} from './indexing.model';
import { IndexingSync } from './indexing-sync';
import {
  lastSyncedAtOf,
  readSyncConfirmations,
  type SyncConfirmations,
} from './library-confirmed.util';
export * from './indexing.model';

/** Library syncs set off by something happening, merged when close together. */
const EVENT_SYNC_REASONS = new Set([
  'library-changed',
  'organizer',
  'automation',
]);
/** At most one of those every this long; the rest wait for a follow-up. */
const LIBRARY_SYNC_GAP_MS = 20_000;
/** How often a held-back library sync tries before the full sync covers it. */
const FOLLOW_UP_SYNC_TRIES = 5;
/**
 * The every-5-minutes full sync is a safety net for changes the 30-second
 * check can't see (mainly a file Stash rescanned on its own). It skips while
 * another library sync finished within this long, so a busy library isn't
 * read in full from Stash several times over. Kept well inside the 20-minute
 * freshness window (SNAPSHOT_FRESHNESS_MAX_AGE_MS) with one tick to spare.
 */
export const LIBRARY_SAFETY_SYNC_MS = 12 * 60_000;

@Injectable()
export class IndexingService extends IndexingSync {
  /** Where Stash's library was at the last change check; null until the first. */
  private libraryChangeMarker: string | null = null;
  /**
   * A change whose held-back sync ran out of tries, synced at the next
   * check: the order it was noted in, or null when nothing is owed. Only a
   * sync that started after it pays it off.
   */
  private libraryChangeOwed: number | null = null;
  /** Orders syncs' starts against owed changes. */
  private librarySyncOrder = 0;
  /** When the last library sync started, and a follow-up one waiting. */
  private lastLibrarySyncAt = 0;
  /** When the last library sync that read Stash began; the safety net skips soon after. */
  private lastLibrarySyncDoneAt = 0;
  private followUpLibrarySync: ReturnType<typeof setTimeout> | null = null;

  constructor(
    prisma: PrismaService,
    integrationsService: IntegrationsService,
    catalogProviderService: CatalogProviderService,
    whisparrAdapter: WhisparrAdapter,
    stashAdapter: StashAdapter,
    stashdbAdapter: StashdbAdapter,
    syncStateService: SyncStateService,
    @Optional() notificationsService?: NotificationsService,
  ) {
    super(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
      notificationsService,
    );
  }

  async bootstrapIndex(reason = 'startup'): Promise<SyncRunSummary | null> {
    return this.syncStateService.runWithLease(
      {
        jobName: INDEXING_JOB_NAMES.BOOTSTRAP,
        leaseMs: INDEXING_LIMITS.BOOTSTRAP_LEASE_MS,
        onSuccess: (result, context) => ({
          processedCount: result.processedCount,
          updatedCount: result.updatedCount,
          durationMs: context.durationMs,
          runReason: reason,
        }),
      },
      async () => {
        await this.ensureSceneIndexSummary();

        if (!(await this.shouldBootstrap())) {
          this.logger.debug(
            `Scene index already exists; skipping the initial build (${reason}).`,
          );
          return {
            processedCount: 0,
            updatedCount: 0,
          };
        }

        this.logger.log(
          `Building the scene index for the first time (${reason}).`,
        );
        const requestRows = await this.syncRequestRows();
        const movieResult = await this.syncWhisparrMovies(
          `${reason}:bootstrap`,
          true,
        );
        const queueResult = await this.syncWhisparrQueue(
          `${reason}:bootstrap`,
          true,
        );
        const libraryResult = await this.syncLibraryProjection(
          `${reason}:bootstrap`,
        );
        const metadataResult = await this.syncMetadataBackfill(
          `${reason}:bootstrap`,
          true,
        );

        return {
          processedCount:
            requestRows.length +
            (movieResult?.processedCount ?? 0) +
            (queueResult?.processedCount ?? 0) +
            (libraryResult?.processedCount ?? 0) +
            (metadataResult?.processedCount ?? 0),
          updatedCount:
            requestRows.length +
            (movieResult?.updatedCount ?? 0) +
            (queueResult?.updatedCount ?? 0) +
            (libraryResult?.updatedCount ?? 0) +
            (metadataResult?.updatedCount ?? 0),
          diagnostics: {
            requestRows: requestRows.length,
            movieProcessed: movieResult?.processedCount ?? 0,
            queueProcessed: queueResult?.processedCount ?? 0,
            libraryProcessed: libraryResult?.processedCount ?? 0,
            metadataProcessed: metadataResult?.processedCount ?? 0,
          },
        };
      },
    );
  }

  async syncWhisparrQueue(
    reason = 'scheduled',
    skipRequestSync = false,
  ): Promise<SyncRunSummary | null> {
    return this.syncStateService.runWithLease(
      {
        jobName: INDEXING_JOB_NAMES.WHISPARR_QUEUE,
        leaseMs: INDEXING_LIMITS.QUEUE_LEASE_MS,
        onSuccess: (result, context) => ({
          processedCount: result.processedCount,
          updatedCount: result.updatedCount,
          durationMs: context.durationMs,
          runReason: reason,
        }),
      },
      async () => this.performWhisparrQueueSync(reason, skipRequestSync),
    );
  }

  async syncWhisparrMovies(
    reason = 'scheduled',
    skipRequestSync = false,
  ): Promise<SyncRunSummary | null> {
    return this.syncStateService.runWithLease(
      {
        jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
        leaseMs: INDEXING_LIMITS.MOVIES_LEASE_MS,
        onSuccess: (result, context) => ({
          processedCount: result.processedCount,
          updatedCount: result.updatedCount,
          durationMs: context.durationMs,
          runReason: reason,
        }),
      },
      async () => this.performWhisparrMovieSync(reason, skipRequestSync),
    );
  }

  async syncStashAvailability(
    reason = 'scheduled',
    stashIds?: string[],
    forceFullPass = false,
  ): Promise<SyncRunSummary | null> {
    const normalizedIds =
      stashIds && stashIds.length > 0 ? this.normalizeStashIds(stashIds) : [];
    if (normalizedIds.length === 0 || forceFullPass) {
      return this.syncLibraryProjection(reason);
    }

    return this.syncStateService.runWithLease(
      {
        jobName: INDEXING_JOB_NAMES.STASH_AVAILABILITY,
        leaseMs: INDEXING_LIMITS.STASH_LEASE_MS,
        onSuccess: (result, context) => ({
          processedCount: result.processedCount,
          updatedCount: result.updatedCount,
          durationMs: context.durationMs,
          runReason: reason,
        }),
      },
      async () => this.performStashAvailabilitySync(reason, normalizedIds),
    );
  }

  async syncLibraryProjection(
    reason = 'scheduled',
  ): Promise<SyncRunSummary | null> {
    // A new scene sets off several asks within seconds (Stash changed, the
    // organizer, automation): one sync shortly after covers them all, rather
    // than reading the whole library from Stash for each.
    if (
      reason === 'interval' &&
      Date.now() - this.lastLibrarySyncDoneAt < LIBRARY_SAFETY_SYNC_MS
    ) {
      return null;
    }
    const since = Date.now() - this.lastLibrarySyncAt;
    if (EVENT_SYNC_REASONS.has(reason) && since < LIBRARY_SYNC_GAP_MS) {
      this.scheduleFollowUpSync(reason, LIBRARY_SYNC_GAP_MS - since, 1);
      return null;
    }
    this.lastLibrarySyncAt = Date.now();
    const started = ++this.librarySyncOrder;
    // The safety gap counts from when this read of Stash began: what it saw
    // is that old by the time it finishes.
    const runStartedAt = Date.now();
    let result: SyncRunSummary | null;
    try {
      result = await this.syncStateService.runWithLease(
        {
          jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
          leaseMs: INDEXING_LIMITS.LIBRARY_LEASE_MS,
          onSuccess: (result, context) => ({
            processedCount: result.processedCount,
            updatedCount: result.updatedCount,
            durationMs: context.durationMs,
            runReason: reason,
          }),
        },
        async (lease) =>
          this.performLibraryProjectionSync(reason, lease.startedAt),
      );
    } catch (error) {
      // A failed sync leaves the library stale: the next safety sync runs.
      this.lastLibrarySyncDoneAt = 0;
      throw error;
    }
    // Only a sync that read Stash counts; one skipped for want of Stash doesn't.
    if (result !== null && !result.skipped) {
      this.lastLibrarySyncDoneAt = runStartedAt;
    }
    // A sync that ran, having started after the change was owed, covers it;
    // one already going then may have read past it.
    if (
      result !== null &&
      this.libraryChangeOwed !== null &&
      started > this.libraryChangeOwed
    ) {
      this.libraryChangeOwed = null;
    }
    return result;
  }

  /**
   * The sync that covers asks held back meanwhile. It stays owed until one
   * runs: blocked by a sync still going, or failed, it tries again shortly.
   */
  private scheduleFollowUpSync(
    reason: string,
    delayMs: number,
    attempt: number,
  ): void {
    if (this.followUpLibrarySync) {
      return;
    }
    this.followUpLibrarySync = setTimeout(() => {
      this.followUpLibrarySync = null;
      void this.syncLibraryProjection(reason)
        .then((result) => result !== null || !!this.followUpLibrarySync)
        .catch((error: unknown) => {
          this.logger.warn(
            `Library sync failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          return false;
        })
        .then((done) => {
          if (done) {
            return;
          }
          if (attempt < FOLLOW_UP_SYNC_TRIES) {
            this.scheduleFollowUpSync(reason, LIBRARY_SYNC_GAP_MS, attempt + 1);
          } else {
            // Out of tries: the next change check syncs even if Stash
            // hasn't changed again since.
            this.libraryChangeOwed = ++this.librarySyncOrder;
          }
        });
    }, delayMs);
    this.followUpLibrarySync.unref?.();
  }

  /**
   * Runs the library sync early when Stash's library has changed since the
   * last check, so new scenes reach Home within a check rather than waiting
   * for the next full sync. The first check only records where Stash is.
   */
  async syncLibraryProjectionIfChanged(): Promise<SyncRunSummary | null> {
    const config = await this.getStashConfig();
    if (!config) {
      return null;
    }
    let marker: string;
    try {
      marker = await this.stashAdapter.getLibraryChangeMarker(config);
    } catch (error) {
      // The full sync reports Stash being down; this check stays quiet.
      this.logger.debug(
        `Library change check skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
    const previous = this.libraryChangeMarker;
    this.libraryChangeMarker = marker;
    if (
      previous === null ||
      (previous === marker && this.libraryChangeOwed === null)
    ) {
      return null;
    }
    try {
      const result = await this.syncLibraryProjection('library-changed');
      // Null with a follow-up sync waiting: that one covers this change.
      if (result === null && !this.followUpLibrarySync) {
        // Another sync held the lease; check again next time.
        this.libraryChangeMarker = previous;
      }
      return result;
    } catch (error) {
      // Try again on the next check rather than waiting for the full sync.
      this.libraryChangeMarker = previous;
      throw error;
    }
  }

  async syncMetadataBackfill(
    reason = 'scheduled',
    forceBootstrapPass = false,
  ): Promise<SyncRunSummary | null> {
    if (
      !forceBootstrapPass &&
      reason === 'interval' &&
      !(await this.shouldRunScheduledMetadataBackfill())
    ) {
      return null;
    }

    return this.syncStateService.runWithLease(
      {
        jobName: INDEXING_JOB_NAMES.METADATA_BACKFILL,
        leaseMs: INDEXING_LIMITS.METADATA_LEASE_MS,
        onSuccess: (result, context) => ({
          cursor: result.cursor,
          processedCount: result.processedCount,
          updatedCount: result.updatedCount,
          durationMs: context.durationMs,
          runReason: reason,
        }),
      },
      async () => this.performMetadataBackfill(reason, forceBootstrapPass),
    );
  }

  async hydrateMetadataForStashIds(
    stashIds: string[],
    reason = 'on-demand',
  ): Promise<Map<string, SceneIndex>> {
    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return new Map();
    }

    await this.performMetadataHydration(reason, normalizedIds);
    return this.getSceneIndexRows(normalizedIds);
  }

  requestMetadataHydrationForStashIds(
    stashIds: string[],
    reason = 'on-demand',
  ): void {
    const normalizedIds = this.normalizeStashIds(stashIds).filter(
      (stashId) => !this.metadataHydrationInFlight.has(stashId),
    );
    if (normalizedIds.length === 0) {
      return;
    }

    void this.performMetadataHydration(reason, normalizedIds).catch((error) => {
      this.logger.warn(
        `Background metadata hydration failed. reason=${reason} error=${this.safeJson(
          this.serializeError(error),
        )}`,
      );
    });
  }

  async seedRequestedScene(input: {
    stashId: string;
    requestStatus: RequestStatus;
    requestUpdatedAt: Date;
    title: string | null;
    description: string | null;
    imageUrl: string | null;
    studioId: string | null;
    studioName: string | null;
    studioImageUrl: string | null;
    performerNames?: string[];
    releaseDate: string | null;
    duration: number | null;
    whisparrMovieId?: number | null;
    whisparrHasFile?: boolean | null;
    whisparrMonitored?: boolean | null;
  }): Promise<void> {
    const stashId = input.stashId.trim();
    if (!stashId) {
      return;
    }

    const now = new Date();
    await this.applySceneIndexPatches([
      {
        stashId,
        requestStatus: input.requestStatus,
        requestUpdatedAt: input.requestUpdatedAt,
        title: input.title,
        description: input.description,
        imageUrl: input.imageUrl,
        studioId: input.studioId,
        studioName: input.studioName,
        studioImageUrl: input.studioImageUrl,
        performerNames: joinPerformerNames(input.performerNames),
        releaseDate: input.releaseDate,
        duration: input.duration,
        metadataHydrationState: MetadataHydrationState.HYDRATED,
        metadataLastSyncedAt: now,
        metadataRetryAfterAt: null,
        whisparrMovieId: input.whisparrMovieId,
        whisparrHasFile: input.whisparrHasFile,
        whisparrMonitored: input.whisparrMonitored,
        whisparrLastSyncedAt:
          input.whisparrMovieId !== undefined ? now : undefined,
        lastSyncedAt: now,
      },
    ]);
  }

  /**
   * Forgets requests removed from Whisparr: drops the local request rows and
   * clears the Whisparr fields, so the scenes leave Acquisition right away.
   */
  async forgetRequests(stashIds: string[]): Promise<void> {
    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return;
    }

    await this.prisma.request.deleteMany({
      where: { stashId: { in: normalizedIds } },
    });
    const now = new Date();
    await this.applySceneIndexPatches(
      normalizedIds.map((stashId) => ({
        stashId,
        requestStatus: null,
        requestUpdatedAt: null,
        whisparrMovieId: null,
        whisparrHasFile: null,
        whisparrMonitored: null,
        whisparrQueuePosition: null,
        whisparrQueueStatus: null,
        whisparrQueueState: null,
        whisparrErrorMessage: null,
        whisparrLastSyncedAt: now,
        lastSyncedAt: now,
      })),
    );
  }

  async requestImmediateRefresh(
    stashIds: string[],
    reason = 'manual',
  ): Promise<void> {
    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return;
    }

    await this.syncRequestRows(normalizedIds);

    const results = await Promise.allSettled([
      this.refreshWhisparrMoviesForStashIds(
        normalizedIds,
        `${reason}:whisparr-targeted`,
      ),
      this.refreshStashAvailabilityForStashIds(
        normalizedIds,
        `${reason}:stash-targeted`,
      ),
    ]);

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.warn(
          `Priority scene refresh failed. reason=${reason} error=${this.safeJson(
            this.serializeError(result.reason),
          )}`,
        );
      }
    }

    const rows = await this.getSceneIndexRows(normalizedIds);
    const pendingMetadataIds = normalizedIds.filter((stashId) =>
      this.shouldHydrateMetadataNow(rows.get(stashId) ?? null),
    );

    if (pendingMetadataIds.length > 0) {
      this.requestMetadataHydrationForStashIds(
        pendingMetadataIds,
        `${reason}:metadata-targeted`,
      );
    }
  }

  async runManualSync(job?: string): Promise<void> {
    if (!job || job === 'all') {
      await this.bootstrapIndex('manual');
      await this.syncWhisparrMovies('manual');
      await this.syncWhisparrQueue('manual');
      await this.syncLibraryProjection('manual');
      await this.syncMetadataBackfill('manual');
      return;
    }

    switch (job) {
      case 'bootstrap':
        await this.bootstrapIndex('manual');
        return;
      case 'queue':
        await this.syncWhisparrQueue('manual');
        return;
      case 'movies':
        await this.syncWhisparrMovies('manual');
        return;
      case 'stash':
      case 'library':
        await this.syncLibraryProjection('manual');
        return;
      case 'metadata':
        await this.syncMetadataBackfill('manual');
        return;
      default:
        throw new BadRequestException(`Unsupported sync job: ${job}`);
    }
  }

  async getSceneIndexSummary(): Promise<SceneIndexSummarySnapshot> {
    let summary = await this.prisma.sceneIndexSummary.findUnique({
      where: {
        key: SCENE_INDEX_SUMMARY_KEY,
      },
    });
    if (!summary) {
      await this.rebuildSceneIndexSummary();
      summary = await this.prisma.sceneIndexSummary.findUnique({
        where: {
          key: SCENE_INDEX_SUMMARY_KEY,
        },
      });
    }

    return {
      indexedScenes: summary?.indexedScenes ?? 0,
      acquisitionTrackedScenes: summary?.acquisitionTrackedScenes ?? 0,
      requestedCount: summary?.requestedCount ?? 0,
      downloadingCount: summary?.downloadingCount ?? 0,
      importPendingCount: summary?.importPendingCount ?? 0,
      failedCount: summary?.failedCount ?? 0,
      metadataPendingCount: summary?.metadataPendingCount ?? 0,
      metadataRetryableCount: summary?.metadataRetryableCount ?? 0,
      lastIndexWriteAt: summary?.lastIndexWriteAt ?? null,
    };
  }

  async getIndexingDiagnosticsSnapshot(): Promise<IndexingDiagnosticsSnapshot> {
    const summary = await this.getSceneIndexSummary();
    const metadataBacklogCount =
      summary.metadataPendingCount + summary.metadataRetryableCount;
    const metadataHydratedCount = Math.max(
      0,
      summary.indexedScenes - metadataBacklogCount,
    );

    return {
      ...summary,
      metadataHydratedCount,
      metadataBacklogCount,
      metadataHydrationInFlightCount: this.metadataHydrationInFlight.size,
    };
  }

  async getSyncStatus() {
    const [jobs, summary] = await Promise.all([
      this.prisma.syncState.findMany({
        orderBy: {
          jobName: 'asc',
        },
      }),
      this.getSceneIndexSummary(),
    ]);
    const jobByName = new Map(jobs.map((job) => [job.jobName, job]));
    const knownJobNameSet = new Set<string>(KNOWN_INDEXING_JOB_ORDER);
    const metadataBacklogScenes =
      summary.metadataPendingCount + summary.metadataRetryableCount;
    const orderedJobs = [
      ...KNOWN_INDEXING_JOB_ORDER.map(
        (jobName) =>
          jobByName.get(jobName) ?? {
            jobName,
            status: SyncJobStatus.IDLE,
            startedAt: null,
            finishedAt: null,
            leaseUntil: null,
            cursor: null,
            lastError: null,
            lastSuccessAt: null,
            lastDurationMs: null,
            lastProcessedCount: null,
            lastUpdatedCount: null,
            lastRunReason: null,
          },
      ),
      ...jobs.filter((job) => !knownJobNameSet.has(job.jobName)),
    ];

    return {
      totals: {
        indexedScenes: summary.indexedScenes,
        acquisitionTrackedScenes: summary.acquisitionTrackedScenes,
        metadataBacklogScenes,
        metadataHydration: {
          pending: summary.metadataPendingCount,
          retryable: summary.metadataRetryableCount,
        },
      },
      freshness: {
        indexStatusMaxAgeMs: INDEXING_LIMITS.INDEX_STATUS_MAX_AGE_MS,
        requestRowsFresh: this.isSuccessfulSyncFresh(
          jobByName.get(INDEXING_JOB_NAMES.REQUEST_ROWS) ?? null,
          INDEXING_LIMITS.REQUEST_ROWS_FRESHNESS_MAX_AGE_MS,
        ),
        whisparrMoviesFresh: this.isSuccessfulSyncFresh(
          jobByName.get(INDEXING_JOB_NAMES.WHISPARR_MOVIES) ?? null,
          INDEXING_LIMITS.SNAPSHOT_FRESHNESS_MAX_AGE_MS,
        ),
        stashAvailabilityFresh: this.isSuccessfulSyncFresh(
          jobByName.get(INDEXING_JOB_NAMES.LIBRARY_PROJECTION) ?? null,
          INDEXING_LIMITS.SNAPSHOT_FRESHNESS_MAX_AGE_MS,
        ),
        canResolveUnknownScenesAsNotRequested:
          await this.canResolveUnknownScenesAsNotRequested(),
        lastIndexWriteAt: summary.lastIndexWriteAt?.toISOString() ?? null,
        acquisitionCountsSource: 'scene-index-summary',
      },
      jobs: orderedJobs.map((job) => ({
        jobName: job.jobName,
        status: job.status,
        startedAt: job.startedAt?.toISOString() ?? null,
        finishedAt: job.finishedAt?.toISOString() ?? null,
        leaseUntil: job.leaseUntil?.toISOString() ?? null,
        cursor: job.cursor,
        lastError: job.lastError,
        lastSuccessAt: job.lastSuccessAt?.toISOString() ?? null,
        lastDurationMs: job.lastDurationMs ?? null,
        processedCount: job.lastProcessedCount ?? null,
        updatedCount: job.lastUpdatedCount ?? null,
        lastRunReason: job.lastRunReason ?? null,
      })),
    };
  }

  async getSceneIndexRows(
    stashIds: string[],
  ): Promise<Map<string, SceneIndex>> {
    const normalizedIds = this.normalizeStashIds(stashIds);
    if (normalizedIds.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.sceneIndex.findMany({
      where: {
        stashId: {
          in: normalizedIds,
        },
      },
    });

    return new Map(rows.map((row) => [row.stashId, row]));
  }

  /**
   * The rows whose status is recent enough to trust. The sync times are read
   * before the rows, never alongside: a sync that changed a row and finished
   * in between would otherwise vouch for the row as it was before.
   */
  async getFreshSceneIndexRows(
    stashIds: string[],
    confirmations?: SyncConfirmations,
  ): Promise<Map<string, SceneIndex>> {
    const confirmedAt = confirmations ?? (await this.syncConfirmations());
    const rows = await this.getSceneIndexRows(stashIds);
    const usableRows = new Map<string, SceneIndex>();

    for (const [stashId, row] of rows.entries()) {
      if (this.isIndexedStatusUsable(row, confirmedAt)) {
        usableRows.set(stashId, row);
      }
    }

    return usableRows;
  }

  toSceneStatus(row: Pick<SceneIndex, 'computedLifecycle'>): SceneStatusDto {
    return {
      state: row.computedLifecycle,
    };
  }

  /**
   * When the last full library and Whisparr syncs began; the scenes they
   * found count as checked then, though they weren't written.
   */
  syncConfirmations(): Promise<SyncConfirmations> {
    return readSyncConfirmations(this.prisma);
  }

  isIndexedStatusUsable(
    row: SceneIndex,
    confirmations: SyncConfirmations = { library: null, whisparr: null },
  ): boolean {
    const syncedAt = lastSyncedAtOf(row, confirmations);
    if (!syncedAt) {
      return false;
    }

    return (
      Date.now() - syncedAt.getTime() <= INDEXING_LIMITS.INDEX_STATUS_MAX_AGE_MS
    );
  }

  async canResolveUnknownScenesAsNotRequested(): Promise<boolean> {
    const [hasWhisparr, hasStash, states] = await Promise.all([
      this.isIntegrationConfigured(IntegrationType.WHISPARR),
      this.isIntegrationConfigured(IntegrationType.STASH),
      this.prisma.syncState.findMany({
        where: {
          jobName: {
            in: [
              INDEXING_JOB_NAMES.REQUEST_ROWS,
              INDEXING_JOB_NAMES.WHISPARR_MOVIES,
              INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
            ],
          },
        },
      }),
    ]);

    const stateByJobName = new Map(
      states.map((state) => [state.jobName, state]),
    );

    return (
      this.isSuccessfulSyncFresh(
        stateByJobName.get(INDEXING_JOB_NAMES.REQUEST_ROWS) ?? null,
        INDEXING_LIMITS.REQUEST_ROWS_FRESHNESS_MAX_AGE_MS,
      ) &&
      (!hasWhisparr ||
        this.isSuccessfulSyncFresh(
          stateByJobName.get(INDEXING_JOB_NAMES.WHISPARR_MOVIES) ?? null,
          INDEXING_LIMITS.SNAPSHOT_FRESHNESS_MAX_AGE_MS,
        )) &&
      (!hasStash ||
        this.isSuccessfulSyncFresh(
          stateByJobName.get(INDEXING_JOB_NAMES.LIBRARY_PROJECTION) ?? null,
          INDEXING_LIMITS.SNAPSHOT_FRESHNESS_MAX_AGE_MS,
        ))
    );
  }

  private async shouldBootstrap(): Promise<boolean> {
    const [indexedCount, unsyncedCount, requestCount] = await Promise.all([
      this.prisma.sceneIndex.count(),
      this.prisma.sceneIndex.count({
        where: {
          lastSyncedAt: null,
        },
      }),
      this.prisma.request.count(),
    ]);

    if (requestCount > indexedCount) {
      return true;
    }

    if (unsyncedCount > 0) {
      return true;
    }

    if (indexedCount > 0) {
      return false;
    }

    const hasWhisparr = await this.isIntegrationConfigured(
      IntegrationType.WHISPARR,
    );
    const hasStash = await this.isIntegrationConfigured(IntegrationType.STASH);

    return requestCount > 0 || hasWhisparr || hasStash;
  }
}
