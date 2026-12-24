import type { SceneIndex, SyncState } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { INDEXING_JOB_NAMES } from './indexing.model';

/*
 * A full sync writes only the scenes that changed. The rest it confirms
 * without writing them: its own finish, in SyncState, says when. That spares
 * rewriting every row, and all its indexes, on each sync (issue #190).
 */

/** When each full sync that last finished began; null until one has run. */
export interface SyncConfirmations {
  /** The library sync: every scene it found in Stash was there then. */
  library: Date | null;
  /** Whisparr's movie sync: every scene linked to a movie was checked then. */
  whisparr: Date | null;
  /** The full request sync: every scene with a request was checked then. */
  requests?: Date | null;
}

type SyncRun = Pick<
  SyncState,
  'lastSuccessAt' | 'lastDurationMs' | 'lastProcessedCount'
>;

/**
 * When a sync's last finished run began. A run that checked nothing (one
 * skipped for want of Stash or Whisparr, or given an empty list) confirms
 * nothing.
 */
export function confirmedAtOf(state: SyncRun | null | undefined): Date | null {
  if (!state?.lastSuccessAt || !state.lastProcessedCount) {
    return null;
  }
  return new Date(state.lastSuccessAt.getTime() - (state.lastDurationMs ?? 0));
}

const RUN_FIELDS = {
  jobName: true,
  lastSuccessAt: true,
  lastDurationMs: true,
  lastProcessedCount: true,
} as const;

export async function readLibraryConfirmedAt(
  prisma: Pick<PrismaService, 'syncState'>,
): Promise<Date | null> {
  return confirmedAtOf(
    await prisma.syncState.findUnique({
      where: { jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION },
      select: RUN_FIELDS,
    }),
  );
}

export async function readSyncConfirmations(
  prisma: Pick<PrismaService, 'syncState'>,
): Promise<SyncConfirmations> {
  const states = await prisma.syncState.findMany({
    where: {
      jobName: {
        in: [
          INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
          INDEXING_JOB_NAMES.WHISPARR_MOVIES,
          INDEXING_JOB_NAMES.REQUEST_ROWS,
        ],
      },
    },
    select: RUN_FIELDS,
  });
  const byJob = new Map(states.map((state) => [state.jobName, state]));
  return {
    library: confirmedAtOf(byJob.get(INDEXING_JOB_NAMES.LIBRARY_PROJECTION)),
    whisparr: confirmedAtOf(byJob.get(INDEXING_JOB_NAMES.WHISPARR_MOVIES)),
    requests: confirmedAtOf(byJob.get(INDEXING_JOB_NAMES.REQUEST_ROWS)),
  };
}

/** No sync has confirmed anything: rows keep their own times. */
export const NO_CONFIRMATIONS: SyncConfirmations = {
  library: null,
  whisparr: null,
  requests: null,
};

/**
 * For showing only (diagnostics): the sync times, or none when they can't be
 * read, so the row is still shown with its own times.
 */
export function readSyncConfirmationsForDisplay(
  prisma: Pick<PrismaService, 'syncState'>,
): Promise<SyncConfirmations> {
  return readSyncConfirmations(prisma).catch(() => NO_CONFIRMATIONS);
}

/** When Stash last vouched for a row: its own time, or the library sync's. */
export function stashCheckedAtOf(
  row: Pick<SceneIndex, 'stashAvailable' | 'stashLastSyncedAt'>,
  confirmations: SyncConfirmations,
): Date | null {
  return latest(
    row.stashLastSyncedAt,
    row.stashAvailable === true ? confirmations.library : null,
  );
}

/** When Whisparr last vouched for a row: its own time, or the movie sync's. */
export function whisparrCheckedAtOf(
  row: Pick<SceneIndex, 'whisparrMovieId' | 'whisparrLastSyncedAt'>,
  confirmations: SyncConfirmations,
): Date | null {
  return latest(
    row.whisparrLastSyncedAt,
    row.whisparrMovieId !== null ? confirmations.whisparr : null,
  );
}

/** A row's last sync, counting the syncs that confirmed it without writing. */
export function lastSyncedAtOf(
  row: Pick<
    SceneIndex,
    'stashAvailable' | 'whisparrMovieId' | 'requestStatus' | 'lastSyncedAt'
  >,
  confirmations: SyncConfirmations,
): Date | null {
  return latest(
    latest(
      latest(
        row.lastSyncedAt,
        row.stashAvailable === true ? confirmations.library : null,
      ),
      row.whisparrMovieId !== null ? confirmations.whisparr : null,
    ),
    row.requestStatus != null ? (confirmations.requests ?? null) : null,
  );
}

/** A row with its checked times as the syncs left them, for showing. */
export function withConfirmedTimes<
  T extends Pick<
    SceneIndex,
    | 'stashAvailable'
    | 'stashLastSyncedAt'
    | 'whisparrMovieId'
    | 'whisparrLastSyncedAt'
    | 'requestStatus'
    | 'lastSyncedAt'
  >,
>(row: T, confirmations: SyncConfirmations): T {
  return {
    ...row,
    stashLastSyncedAt: stashCheckedAtOf(row, confirmations),
    whisparrLastSyncedAt: whisparrCheckedAtOf(row, confirmations),
    lastSyncedAt: lastSyncedAtOf(row, confirmations),
  };
}

function latest(a: Date | null, b: Date | null): Date | null {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return a.getTime() >= b.getTime() ? a : b;
}
