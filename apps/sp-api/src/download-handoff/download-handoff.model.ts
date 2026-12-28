import type { DownloadVerdict } from '../organizer/organizer.model';
import type { CatalogProviderKey } from '../providers/catalog/catalog-provider.util';

export const HANDOFF_SETTINGS_KEY = 'GLOBAL';
export const DEFAULT_HANDOFF_CATEGORY = 'stashboard';

export const HANDOFF_STATUSES = [
  /** SABnzbd took it. */
  'sent',
  /** SABnzbd is downloading or unpacking it. */
  'downloading',
  /** Moved into the library; Stash still has to pick it up and link it. */
  'completed',
  /** In the library and linked to its scene. */
  'imported',
  'failed',
  /** Stopped watching it (you said so, or SABnzbd forgot it). */
  'ignored',
] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

/** Still being watched. */
export const OPEN_HANDOFF_STATUSES: HandoffStatus[] = [
  'sent',
  'downloading',
  'completed',
];

export type HandoffImportMode = 'move' | 'copy';

/**
 * Where a followed download came from: sent by Find downloads, or added in
 * SABnzbd by hand under Stashboard's category and picked up once finished.
 */
export const HANDOFF_SOURCES = ['stashboard', 'sabnzbd-manual'] as const;
export type HandoffSource = (typeof HANDOFF_SOURCES)[number];
export const MANUAL_HANDOFF_SOURCE: HandoffSource = 'sabnzbd-manual';

export interface DownloadHandoffSettingsDto {
  enabled: boolean;
  category: string;
  destination: string | null;
  sabPathFrom: string | null;
  sabPathTo: string | null;
  importMode: HandoffImportMode;
  /** Also bring in videos put straight into the category's folder. */
  dropIns: boolean;
  /**
   * Also bring in downloads added to the category in SABnzbd by hand, once
   * SABnzbd has finished them.
   */
  sabManualJobs: boolean;
  /**
   * Only those SABnzbd finished at or after this are brought in; null until
   * the option first runs.
   */
  sabManualSince: string | null;
  /**
   * The category's folder as Stashboard sees it (SABnzbd's setting, through
   * the folder mapping); null when SABnzbd can't be asked or doesn't say.
   */
  dropInFolder: string | null;
  /** The download client (SABnzbd or NZBGet) is added and passed its test. */
  sabnzbdReady: boolean;
  /** The download client's name: "SABnzbd" or "NZBGet". */
  downloadClient: string;
  /** Stash's library folders; the destination has to be inside one. */
  libraryRoots: string[];
}

export interface DownloadHandoffSettingsUpdate {
  enabled?: boolean;
  category?: string;
  destination?: string;
  sabPathFrom?: string;
  sabPathTo?: string;
  importMode?: HandoffImportMode;
  dropIns?: boolean;
  sabManualJobs?: boolean;
}

export const DROP_IN_STATUSES = [
  /** Moved (or copied) into the destination; Stash still has to pick it up. */
  'placed',
  /** In the library, identified as far as it could be. */
  'imported',
  'failed',
] as const;
export type DropInStatus = (typeof DROP_IN_STATUSES)[number];

/**
 * How a file you brought in yourself was matched to its catalog scene:
 * by its video fingerprint, by its name, from Whisparr, already matched in
 * Stash (or by you), on a later look, a likely match waiting for you to
 * check, or not matched yet.
 */
export const MATCHED_BY = [
  'fingerprint',
  'name',
  'whisparr',
  'stash',
  'later',
  'proposed',
  'none',
] as const;
export type MatchedBy = (typeof MATCHED_BY)[number];

export function matchedByOf(value: string | null): MatchedBy | null {
  return value && (MATCHED_BY as readonly string[]).includes(value)
    ? (value as MatchedBy)
    : null;
}

/** A video put straight into SABnzbd's category folder and brought in. */
export interface DownloadDropInDto {
  id: string;
  sourcePath: string;
  status: DropInStatus;
  /** Why it failed, or what it's waiting for. */
  error: string | null;
  finalPath: string | null;
  stashSceneId: string | null;
  /** How it was matched once in Stash; null before, or when not known. */
  matchedBy: MatchedBy | null;
  /** When it was brought in (or gave up); null while still on its way. */
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Whether the drop-in folder is being watched. */
export type DropInWatchState = 'off' | 'watching' | 'problem';

/** Why the drop-in folder isn't being watched, or can't be. */
export type DropInWatchReason =
  /** Not looked at yet since Stashboard started. */
  | 'starting'
  | 'handoff-off'
  | 'drop-ins-off'
  | 'no-destination'
  | 'sab-not-set-up'
  | 'sab-unreachable'
  | 'category-missing'
  | 'shared-folder'
  | 'no-job-folders'
  | 'relative-folder'
  | 'folder-unknown'
  | 'folder-unreadable'
  | 'sab-lists-unreadable';

/** Why a file in the drop-in folder was left alone. */
export type DropInSkippedReason =
  | 'sab-job'
  | 'sab-working'
  | 'sample'
  | 'not-video'
  | 'hidden'
  | 'link'
  | 'too-deep'
  | 'brought-in'
  | 'failed-before';

/** A file seen in the drop-in folder, waiting until it stops changing. */
export interface DropInSettlingDto {
  path: string;
  name: string;
  /** Bytes when last looked at; null before the first look. */
  size: number | null;
  firstSeenAt: string;
  /** Since when it hasn't changed; null before the first look. */
  unchangedSince: string | null;
}

/** Something in the drop-in folder that was left alone, and why. */
export interface DropInSkippedDto {
  path: string;
  name: string;
  reason: DropInSkippedReason;
  /** The reason in plain words. */
  detail: string;
}

/** What the drop-in watcher is doing, as of its last check. */
export interface DropInWatchStatusDto {
  state: DropInWatchState;
  /** Null while watching. */
  reason: DropInWatchReason | null;
  /** What's wrong (or off) in plain words; null while watching. */
  message: string | null;
  /** What to check to fix it. */
  hint: string | null;
  category: string;
  /** The folder being watched, as Stashboard sees it. */
  folder: string | null;
  /** The same folder as SABnzbd calls it. */
  sabFolder: string | null;
  /** A check is running right now. */
  checking: boolean;
  lastCheckAt: string | null;
  /** What the last check found, in plain words. */
  lastResult: string | null;
  nextCheckAt: string | null;
  /** How long a file has to stay unchanged before it's brought in. */
  settleSeconds: number;
  settling: DropInSettlingDto[];
  skipped: DropInSkippedDto[];
  lastError: { message: string; at: string } | null;
}

/** Where a download sent to SABnzbd is, from queued to in the library. */
export type HandoffStage =
  | 'queued'
  | 'downloading'
  | 'unpacking'
  | 'moving'
  | 'linking'
  | 'done'
  | 'failed'
  | 'ignored';

/** The catalog scene a download was sent for, when Stashboard knows it. */
export interface HandoffSceneDto {
  title: string;
  imageUrl: string | null;
  studio: string | null;
}

/** A catalog scene as a review card shows it. */
export interface ReviewSceneDto {
  id: string;
  title: string | null;
  imageUrl: string | null;
  studio: string | null;
  /** YYYY-MM-DD. */
  date: string | null;
  performers: string[];
  /** Seconds. */
  duration: number | null;
}

/**
 * What a download that may be the wrong scene needs you to see: the scene
 * it was grabbed for, a frame from the file itself, and the scene the
 * catalog says the file is, when it knows.
 */
export interface HandoffReviewDto {
  wanted: ReviewSceneDto | null;
  arrived: {
    /**
     * A frame from the downloaded file, or the picture of the Stash scene it
     * landed on when its own file there can't be told.
     */
    imageUrl: string | null;
    duration: number | null;
    /** e.g. "1080p". */
    resolution: string | null;
    /**
     * Set only when the download's own file was found, so a picture with
     * no file name is the scene's, not a frame of the download.
     */
    fileName: string | null;
  };
  actual: ReviewSceneDto | null;
}

export interface ProcessingHandoffDto extends DownloadHandoffDto {
  stage: HandoffStage;
  /** Set when the download may be the wrong scene and you haven't looked yet. */
  review?: HandoffReviewDto | null;
  /** Title, picture and studio of the scene it's for; null when unknown. */
  scene: HandoffSceneDto | null;
  /** How much SABnzbd has downloaded, 0–100; null when it doesn't say. */
  progress: number | null;
  /** Time left as SABnzbd shows it, e.g. "0:12:30". */
  timeLeft: string | null;
  /** What's happening (or went wrong) in plain words. */
  detail: string | null;
  canRetry: boolean;
  canIgnore: boolean;
  /** Finished, failed or ignored: can be cleared from the list. */
  canClear: boolean;
}

export interface ProcessingDropInDto extends DownloadDropInDto {
  name: string;
  /** Stash's screenshot once it's in the library; null before. */
  imageUrl: string | null;
  canRetry: boolean;
  /** Brought in or failed: can be cleared from the list. */
  canClear: boolean;
}

/** Everything moving through Stashboard's download pipeline, in one place. */
export interface ProcessingDto {
  /** What an action did, when there's more to say than that it worked. */
  notice?: string;
  /**
   * Try again on a download its client threw away, for a scene not on
   * Wanted: pick another release for it by hand.
   */
  pickRelease?: { sceneId: string; provider: string | null };
  handoff: {
    enabled: boolean;
    sabnzbdReady: boolean;
    /** The download client's name: "SABnzbd" or "NZBGet". */
    downloadClient: string;
    category: string;
    /** SABnzbd's queue couldn't be read just now, so progress is missing. */
    sabnzbdUnreachable: boolean;
  };
  /** Sent to SABnzbd and not in the library yet. */
  handoffs: ProcessingHandoffDto[];
  /** Finished, failed or no longer watched, newest first. */
  recentHandoffs: ProcessingHandoffDto[];
  /**
   * Downloads SABnzbd or NZBGet couldn't download, still listed (shown here
   * or not): what Search again for all failed covers. Null when they
   * couldn't be counted.
   */
  clientFailed?: number | null;
  dropIns: {
    watch: DropInWatchStatusDto;
    /** Moved in; Stash still has to pick them up. */
    active: ProcessingDropInDto[];
    /** Brought in or failed, newest first. */
    recent: ProcessingDropInDto[];
  };
  /** Downloads in flight, files settling and drop-ins waiting for Stash. */
  activeCount: number;
  /** Failures in the last day, plus a drop-in watcher that can't watch. */
  problemCount: number;
}

export interface DownloadHandoffDto {
  id: string;
  source: HandoffSource;
  /** The catalog scene it was sent for; null when added in SABnzbd. */
  sceneId: string | null;
  provider: CatalogProviderKey | null;
  releaseTitle: string;
  /** The download client it went to: "SABnzbd" or "NZBGet". */
  client: string;
  status: HandoffStatus;
  /** Why it failed, or what it's waiting for. */
  error: string | null;
  finalPath: string | null;
  stashSceneId: string | null;
  /** How it was matched once in Stash; null before, or when not known. */
  matchedBy: MatchedBy | null;
  /** Whether it's the scene it was grabbed for (see DownloadVerdict); null before it's checked. */
  verdict: DownloadVerdict | null;
  /** The check in plain words. */
  verdictDetail: string | null;
  /** The catalog scene it really is, when `different`. */
  actualSceneId: string | null;
  actualTitle: string | null;
  /** When you said whether it's right. */
  reviewedAt: string | null;
  /** What sent it, when not you: `find-missing`; null otherwise. */
  requestedBy: string | null;
  /** When it was brought in (or gave up); null while still on its way. */
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Your answer on a download that may be the wrong scene (see DownloadHandoffService.review). */
export const DOWNLOAD_REVIEW_ANSWERS = [
  'right',
  'wrong',
  'wrong-delete',
] as const;
export type DownloadReviewAnswer = (typeof DOWNLOAD_REVIEW_ANSWERS)[number];
