import type { SceneIndex, SyncState } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { INDEXING_JOB_NAMES } from './indexing.model';

/**
 * When the last finished full library sync began: everything it found in
 * Stash was confirmed as of then. Null until one has read Stash (a run
 * skipped for want of Stash checks nothing).
 *
 * A sync writes only the scenes that changed, so this is what says the rest
 * are still current, without rewriting every row each time (issue #190).
 */
export function libraryConfirmedAtOf(
  state: Pick<
    SyncState,
    'lastSuccessAt' | 'lastDurationMs' | 'lastProcessedCount'
  > | null,
): Date | null {
  if (!state?.lastSuccessAt || !state.lastProcessedCount) {
    return null;
  }
  return new Date(state.lastSuccessAt.getTime() - (state.lastDurationMs ?? 0));
}

export async function readLibraryConfirmedAt(
  prisma: Pick<PrismaService, 'syncState'>,
): Promise<Date | null> {
  const state = await prisma.syncState.findUnique({
    where: { jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION },
    select: {
      lastSuccessAt: true,
      lastDurationMs: true,
      lastProcessedCount: true,
    },
  });
  return libraryConfirmedAtOf(state);
}

/**
 * When Stash last vouched for a scene index row: its own time, or, for a
 * scene in the library, the last full library sync, which confirmed it
 * without writing it.
 */
export function stashCheckedAtOf(
  row: Pick<SceneIndex, 'stashAvailable' | 'stashLastSyncedAt'>,
  libraryConfirmedAt: Date | null,
): Date | null {
  return latest(
    row.stashLastSyncedAt,
    row.stashAvailable === true ? libraryConfirmedAt : null,
  );
}

/** A scene index row's last sync, counting a library sync that confirmed it. */
export function lastSyncedAtOf(
  row: Pick<SceneIndex, 'stashAvailable' | 'lastSyncedAt'>,
  libraryConfirmedAt: Date | null,
): Date | null {
  return latest(
    row.lastSyncedAt,
    row.stashAvailable === true ? libraryConfirmedAt : null,
  );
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
