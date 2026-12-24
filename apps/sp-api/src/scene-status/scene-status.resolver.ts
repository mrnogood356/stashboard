import { RequestStatus } from '@prisma/client';
import { SceneStatusDto } from './dto/scene-status.dto';

export interface WhisparrMovieLookup {
  movieId: number;
  stashId: string;
  hasFile: boolean;
  /** False when Whisparr has it but won't look for it; unknown counts as monitored. */
  monitored?: boolean | null;
}

export interface WhisparrQueueSnapshotItem {
  movieId: number;
  status: string | null;
  trackedDownloadState: string | null;
  trackedDownloadStatus: string | null;
  errorMessage: string | null;
}

const FAILED_QUEUE_STATUSES = new Set(['failed', 'warning']);
/**
 * Still on its way: a download paused in the download client (by you, or by
 * SABnzbd itself) hasn't failed, so it's no failure notification either.
 */
const DOWNLOADING_QUEUE_STATUSES = new Set(['downloading', 'paused']);
const COMPLETED_QUEUE_STATUS = 'completed';
const QUEUED_QUEUE_STATUS = 'queued';
const IMPORT_PENDING_STATES = new Set(['importpending', 'importing']);
/**
 * Whisparr finished the download but can't import it (a bad match, a sample,
 * nothing to upgrade) or gave up on it. It waits for you, not for Stash.
 */
export const STUCK_DOWNLOAD_STATES = new Set([
  'importblocked',
  'importfailed',
  'failedpending',
  'failed',
]);
const REQUESTED_FALLBACK_STATUSES = new Set<RequestStatus>([
  RequestStatus.REQUESTED,
  RequestStatus.PROCESSING,
  RequestStatus.AVAILABLE,
]);

export function resolveSceneStatus(input: {
  stashId: string;
  movie: WhisparrMovieLookup | null;
  queueItems: WhisparrQueueSnapshotItem[];
  stashAvailable: boolean;
  fallbackRequestStatus: RequestStatus | null;
}): SceneStatusDto {
  const { movie, queueItems, stashAvailable, fallbackRequestStatus } = input;

  if (stashAvailable) {
    return { state: 'AVAILABLE' };
  }

  if (movie) {
    const queueState = resolveQueueLifecycleState(movie.movieId, queueItems);

    if (queueState) {
      return { state: queueState };
    }

    if (movie.hasFile) {
      return { state: 'IMPORT_PENDING' };
    }

    // Whisparr has it but isn't looking for it (a studio's back catalog
    // before its "after" date): not wanted until you request it.
    if (movie.monitored === false) {
      return { state: 'UNMONITORED' };
    }

    return { state: 'REQUESTED' };
  }

  if (fallbackRequestStatus === RequestStatus.FAILED) {
    return { state: 'FAILED' };
  }

  if (
    fallbackRequestStatus !== null &&
    REQUESTED_FALLBACK_STATUSES.has(fallbackRequestStatus)
  ) {
    return { state: 'REQUESTED' };
  }

  return { state: 'NOT_REQUESTED' };
}

function resolveQueueLifecycleState(
  movieId: number,
  queueItems: WhisparrQueueSnapshotItem[],
): SceneStatusDto['state'] | null {
  let hasRequestedState = false;
  let hasDownloadingState = false;
  let hasImportPendingState = false;

  for (const item of queueItems) {
    if (item.movieId !== movieId || item.status === null) {
      continue;
    }

    const normalizedStatus = item.status.trim().toLowerCase();
    const normalizedDownloadState = item.trackedDownloadState
      ?.trim()
      .toLowerCase();

    if (
      FAILED_QUEUE_STATUSES.has(normalizedStatus) ||
      (normalizedDownloadState &&
        STUCK_DOWNLOAD_STATES.has(normalizedDownloadState))
    ) {
      return 'FAILED';
    }

    if (normalizedStatus === COMPLETED_QUEUE_STATUS) {
      hasImportPendingState = true;
      continue;
    }

    if (normalizedStatus === QUEUED_QUEUE_STATUS) {
      hasRequestedState = true;
      continue;
    }

    if (!DOWNLOADING_QUEUE_STATUSES.has(normalizedStatus)) {
      continue;
    }

    // Queue status is the primary operational signal. Download state only
    // refines a healthy "downloading" item into import-related phases.
    if (
      normalizedDownloadState &&
      IMPORT_PENDING_STATES.has(normalizedDownloadState)
    ) {
      hasImportPendingState = true;
      continue;
    }

    hasDownloadingState = true;
  }

  if (hasImportPendingState) {
    return 'IMPORT_PENDING';
  }

  if (hasDownloadingState) {
    return 'DOWNLOADING';
  }

  if (hasRequestedState) {
    return 'REQUESTED';
  }

  return null;
}
