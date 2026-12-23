import type { CatalogProviderKey } from '../providers/catalog/catalog-provider.util';
import type { DownloadHandoff } from '@prisma/client';
import {
  type HandoffStatus,
  OPEN_HANDOFF_STATUSES,
} from '../download-handoff/download-handoff.model';

/** A scene as the page shows it: its title, picture and studio. */
export interface FindMissingPictureDto {
  sceneId: string;
  title: string;
  imageUrl: string | null;
  studio: string | null;
  releaseDate: string | null;
  /** The catalog it's from, when not the instance's (wanted from FansDB, say). */
  provider?: CatalogProviderKey;
}

/**
 * Where a wanted scene is in the search: `due` (searched next, in this
 * order), `later` (searched again at `nextSearchAt`), `found` (a match waits
 * for you) or `on-the-way` (a download for it is coming in).
 */
export type FindMissingQueueState = 'due' | 'later' | 'found' | 'on-the-way';

export interface FindMissingQueueDto extends FindMissingPictureDto {
  state: FindMissingQueueState;
  /** Its last search: found | grabbed | none-found | failed | skipped. */
  lastOutcome: string | null;
  lastSearchedAt: string | null;
  lastDetail: string | null;
  nextSearchAt: string | null;
}

/**
 * What became of a download it grabbed:
 * - `on-the-way`: downloading, or waiting to be linked.
 * - `linked`: checked (or you said Right) and linked as the scene.
 * - `wrong-scene`: another scene, by the check or by you.
 * - `held`: may be the wrong scene; not linked until you look.
 * - `unconfirmed`: linked, but the check couldn't confirm it.
 * - `failed` / `ignored`: never came in.
 */
export type FindMissingGrabState =
  | 'on-the-way'
  | 'linked'
  | 'wrong-scene'
  | 'held'
  | 'unconfirmed'
  | 'failed'
  | 'ignored';

export interface FindMissingGrabDto {
  /** The download. */
  id: string;
  /** The scene it was grabbed for. */
  wanted: FindMissingPictureDto | null;
  releaseTitle: string;
  state: FindMissingGrabState;
  /** What the check said, or what went wrong. */
  detail: string | null;
  /** The scene it really is, when it's another one. */
  actual: FindMissingPictureDto | null;
  /** A frame from the file that came in, once it's in Stash. */
  arrivedImageUrl: string | null;
  /** The library scene it came in as. */
  stashSceneId: string | null;
  /** Waiting for you on Downloads. */
  needsCheck: boolean;
  grabbedAt: string;
  finishedAt: string | null;
}

const WRONG_ANSWERS = new Set(['wrong', 'wrong-delete']);

/** What became of one of its downloads, from the download's record. */
export function grabStateOf(
  row: Pick<
    DownloadHandoff,
    'status' | 'verdict' | 'reviewAnswer' | 'reviewedAt'
  >,
): FindMissingGrabState {
  if (OPEN_HANDOFF_STATUSES.includes(row.status as HandoffStatus)) {
    return 'on-the-way';
  }
  if (row.status === 'failed') {
    return 'failed';
  }
  if (row.status === 'ignored') {
    return 'ignored';
  }
  // Your answer wins over the check's.
  if (row.reviewedAt && row.reviewAnswer === 'right') {
    return 'linked';
  }
  if (row.reviewAnswer && WRONG_ANSWERS.has(row.reviewAnswer)) {
    return 'wrong-scene';
  }
  switch (row.verdict) {
    case 'different':
      return 'wrong-scene';
    case 'held':
      return row.reviewedAt ? 'linked' : 'held';
    case 'unconfirmed':
      return row.reviewedAt ? 'linked' : 'unconfirmed';
    default:
      return 'linked';
  }
}

/** Still waiting for you to answer on Downloads. */
export function grabNeedsCheck(
  row: Pick<DownloadHandoff, 'status' | 'verdict' | 'reviewedAt'>,
): boolean {
  return (
    row.status === 'imported' &&
    !row.reviewedAt &&
    (row.verdict === 'different' ||
      row.verdict === 'held' ||
      row.verdict === 'unconfirmed')
  );
}

/** Wanted scenes in the order the page lists them: due (next first), found, later, on the way. */
export function queueOrder(
  a: { state: FindMissingQueueState; order: number },
  b: { state: FindMissingQueueState; order: number },
): number {
  const rank: Record<FindMissingQueueState, number> = {
    due: 0,
    found: 1,
    later: 2,
    'on-the-way': 3,
  };
  return rank[a.state] - rank[b.state] || a.order - b.order;
}

/** The filters under Grabbed. */
export const GRAB_FILTERS = [
  'all',
  'on-the-way',
  'linked',
  'wrong-scene',
  'look',
  'failed',
] as const;
export type FindMissingGrabFilter = (typeof GRAB_FILTERS)[number];

/** Whether a download is listed under a filter, as the page sorts them. */
export function inGrabFilter(
  row: Pick<
    DownloadHandoff,
    'status' | 'verdict' | 'reviewAnswer' | 'reviewedAt'
  >,
  filter: FindMissingGrabFilter,
): boolean {
  const state = grabStateOf(row);
  switch (filter) {
    case 'all':
      return true;
    case 'look':
      return state === 'held' || state === 'unconfirmed' || grabNeedsCheck(row);
    case 'failed':
      return state === 'failed' || state === 'ignored';
    case 'wrong-scene':
      // Only ones still waiting for your answer: answered, it leaves the
      // filter (and its count) and stays under All.
      return state === 'wrong-scene' && grabNeedsCheck(row);
    default:
      return state === filter;
  }
}
