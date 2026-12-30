import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { CatalogProviderType } from './integrations.types';

export type HandoffStatus =
  'sent' | 'downloading' | 'completed' | 'imported' | 'failed' | 'ignored';

export interface DownloadHandoffSettings {
  enabled: boolean;
  category: string;
  destination: string | null;
  sabPathFrom: string | null;
  sabPathTo: string | null;
  importMode: 'move' | 'copy';
  /** Also bring in videos put straight into the category's folder. */
  dropIns: boolean;
  /** Also bring in downloads added to the category in SABnzbd by hand. */
  sabManualJobs: boolean;
  /** Only those SABnzbd finished since then are brought in; null until it first runs. */
  sabManualSince: string | null;
  /** That folder as Stashboard sees it; null when SABnzbd doesn't say. */
  dropInFolder: string | null;
  /** SABnzbd is added and passed its test. */
  sabnzbdReady: boolean;
  /** The download client's name: "SABnzbd" or "NZBGet". */
  downloadClient?: string;
  /** Stash's library folders; the destination has to be inside one. */
  libraryRoots: string[];
}

export interface DownloadHandoffSettingsUpdate {
  enabled?: boolean;
  category?: string;
  destination?: string;
  sabPathFrom?: string;
  sabPathTo?: string;
  importMode?: 'move' | 'copy';
  dropIns?: boolean;
  sabManualJobs?: boolean;
}

export type DropInStatus = 'placed' | 'imported' | 'failed';

/**
 * How a file you brought in yourself was matched to its catalog scene:
 * fingerprint, name, from Whisparr, already matched in Stash, on a later
 * look, a likely match to check, or not matched yet.
 */
export type MatchedBy =
  'fingerprint' | 'name' | 'whisparr' | 'stash' | 'later' | 'proposed' | 'none';

/** A video put straight into SABnzbd's category folder and brought in. */
export interface DownloadDropIn {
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
  finishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Sent by Find downloads, or added in SABnzbd by hand and picked up. */
export type HandoffSource = 'stashboard' | 'sabnzbd-manual';

export interface DownloadHandoff {
  id: string;
  source: HandoffSource;
  /** The catalog scene it was sent for; null when added in SABnzbd. */
  sceneId: string | null;
  provider: CatalogProviderType | null;
  releaseTitle: string;
  status: HandoffStatus;
  /** Why it failed, or what it's waiting for. */
  error: string | null;
  finalPath: string | null;
  stashSceneId: string | null;
  /** How it was matched once in Stash; null before, or when not known. */
  matchedBy: MatchedBy | null;
  /**
   * Whether it's the scene it was grabbed for, checked before linking:
   * `different` (it's another scene, linked as that one), `held` (likely
   * wrong, linked to nothing), `unconfirmed` or `confirmed`.
   */
  verdict?: DownloadVerdict | null;
  verdictDetail?: string | null;
  actualSceneId?: string | null;
  actualTitle?: string | null;
  reviewedAt?: string | null;
  /** What sent it, when not you: `find-missing`; null otherwise. */
  requestedBy?: string | null;
  /** When it was brought in (or gave up); null while still on its way. */
  finishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DownloadVerdict = 'confirmed' | 'different' | 'unconfirmed' | 'held';

export type DropInWatchState = 'off' | 'watching' | 'problem';

export type DropInWatchReason =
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

/** A file seen in the drop-in folder, waiting until it stops changing. */
export interface DropInSettling {
  path: string;
  name: string;
  size: number | null;
  firstSeenAt: string;
  unchangedSince: string | null;
}

/** Something in the drop-in folder that was left alone, and why. */
export interface DropInSkipped {
  path: string;
  name: string;
  reason: string;
  detail: string;
}

/** What the drop-in watcher is doing, as of its last check. */
export interface DropInWatchStatus {
  state: DropInWatchState;
  reason: DropInWatchReason | null;
  message: string | null;
  hint: string | null;
  category: string;
  folder: string | null;
  sabFolder: string | null;
  checking: boolean;
  lastCheckAt: string | null;
  lastResult: string | null;
  nextCheckAt: string | null;
  settleSeconds: number;
  settling: DropInSettling[];
  skipped: DropInSkipped[];
  lastError: { message: string; at: string } | null;
}

export type HandoffStage =
  'queued' | 'downloading' | 'unpacking' | 'moving' | 'linking' | 'done' | 'failed' | 'ignored';

/** The catalog scene a download was sent for, when Stashboard knows it. */
export interface HandoffScene {
  title: string;
  imageUrl: string | null;
  studio: string | null;
}

/** A catalog scene on a "Check this download" card. */
export interface ReviewScene {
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
 * What a download that may be the wrong scene needs you to see: the scene it
 * was grabbed for, a frame from the file itself, and the scene the catalog
 * says the file is, when it knows.
 */
export interface HandoffReview {
  wanted: ReviewScene | null;
  arrived: {
    /** A frame from the downloaded file. */
    imageUrl: string | null;
    duration: number | null;
    resolution: string | null;
    fileName: string | null;
  };
  actual: ReviewScene | null;
}

export type DownloadReviewAnswer = 'right' | 'wrong' | 'wrong-delete';

export interface ProcessingHandoff extends DownloadHandoff {
  stage: HandoffStage;
  /** Set when the download may be the wrong scene and you haven't looked yet. Older APIs: missing. */
  review?: HandoffReview | null;
  /** Older APIs: missing. */
  scene?: HandoffScene | null;
  progress: number | null;
  timeLeft: string | null;
  detail: string | null;
  canRetry: boolean;
  canIgnore: boolean;
  /** Finished, failed or ignored: can be cleared from the list. Older APIs: missing. */
  canClear?: boolean;
}

export interface ProcessingDropIn extends DownloadDropIn {
  name: string;
  /** Stash's screenshot once it's in the library. Older APIs: missing. */
  imageUrl?: string | null;
  canRetry: boolean;
  /** Brought in or failed: can be cleared from the list. Older APIs: missing. */
  canClear?: boolean;
}

/** Everything moving through the download pipeline, in one place. */
export interface Processing {
  /** What an action did, when there's more to say than that it worked. */
  notice?: string;
  /** Try again on a download that's gone, for a scene not on Wanted: pick another release by hand. */
  pickRelease?: { sceneId: string; provider: CatalogProviderType | null };
  handoff: {
    enabled: boolean;
    sabnzbdReady: boolean;
    /** The download client's name: "SABnzbd" or "NZBGet". */
    downloadClient?: string;
    category: string;
    sabnzbdUnreachable: boolean;
  };
  handoffs: ProcessingHandoff[];
  recentHandoffs: ProcessingHandoff[];
  /** Downloads SABnzbd or NZBGet couldn't download, still listed (shown or not). */
  clientFailed?: number | null;
  dropIns: {
    watch: DropInWatchStatus;
    active: ProcessingDropIn[];
    recent: ProcessingDropIn[];
  };
  activeCount: number;
  problemCount: number;
}

/** A finished Whisparr download it couldn't bring in on its own. */
export interface WhisparrImportItem {
  queueId: number;
  downloadId: string | null;
  title: string;
  movieId: number | null;
  movieTitle: string | null;
  state: string | null;
  status: string | null;
  messages: string[];
  outputPath: string | null;
  added: string | null;
  /** Whisparr knows the scene, so Import can bring it in. */
  canImport: boolean;
  /**
   * Finished in the download client, but Whisparr still shows it
   * downloading (it reads only the client's newest 60 finished downloads).
   */
  hidden?: boolean;
}

export interface WhisparrImports {
  configured: boolean;
  whisparrQueueUrl: string | null;
  items: WhisparrImportItem[];
  unreachable: boolean;
}

/** Finished downloads: SABnzbd's downloads moved into your library. */
@Injectable({ providedIn: 'root' })
export class DownloadHandoffApiService {
  /** Downloads and drop-ins on their way into the library. */
  processing(): Observable<Processing> {
    return this.http.get<Processing>('/api/downloads/processing');
  }

  /** Looks at the drop-in folder now. */
  checkDropIns(): Observable<Processing> {
    return this.http.post<Processing>('/api/downloads/processing/drop-ins/check', {});
  }

  retryHandoff(id: string): Observable<Processing> {
    return this.http.post<Processing>(
      `/api/downloads/processing/handoffs/${encodeURIComponent(id)}/retry`,
      {},
    );
  }

  /** Your answer on a download that may be the wrong scene. */
  reviewHandoff(id: string, answer: DownloadReviewAnswer): Observable<Processing> {
    return this.http.post<Processing>(
      `/api/downloads/processing/handoffs/${encodeURIComponent(id)}/review`,
      { answer },
    );
  }

  /** Takes one finished or failed download off the list; it stays recorded. */
  clearHandoff(id: string): Observable<Processing> {
    return this.http.post<Processing>(
      `/api/downloads/processing/handoffs/${encodeURIComponent(id)}/clear`,
      {},
    );
  }

  clearDropIn(id: string): Observable<Processing> {
    return this.http.post<Processing>(
      `/api/downloads/processing/drop-ins/${encodeURIComponent(id)}/clear`,
      {},
    );
  }

  /** Clears every finished and failed download and drop-in from the list. */
  clearHistory(): Observable<Processing> {
    return this.http.post<Processing>('/api/downloads/processing/clear-history', {});
  }

  /** Whisparr downloads waiting on you (import blocked or by hand). */
  whisparrImports(): Observable<WhisparrImports> {
    return this.http.get<WhisparrImports>('/api/acquisition/whisparr-imports');
  }

  importFromWhisparr(
    queueId: number,
  ): Observable<WhisparrImports & { importState?: 'done' | 'importing' }> {
    return this.http.post<WhisparrImports & { importState?: 'done' | 'importing' }>(
      `/api/acquisition/whisparr-imports/${queueId}/import`,
      {},
    );
  }

  removeFromWhisparr(queueId: number, removeFromClient: boolean): Observable<WhisparrImports> {
    return this.http.delete<WhisparrImports>(`/api/acquisition/whisparr-imports/${queueId}`, {
      params: { removeFromClient: String(removeFromClient) },
    });
  }

  retryDropIn(id: string): Observable<Processing> {
    return this.http.post<Processing>(
      `/api/downloads/processing/drop-ins/${encodeURIComponent(id)}/retry`,
      {},
    );
  }

  private readonly http = inject(HttpClient);

  settings(): Observable<DownloadHandoffSettings> {
    return this.http.get<DownloadHandoffSettings>('/api/downloads/handoff');
  }

  update(update: DownloadHandoffSettingsUpdate): Observable<DownloadHandoffSettings> {
    return this.http.put<DownloadHandoffSettings>('/api/downloads/handoff', update);
  }

  recent(): Observable<DownloadHandoff[]> {
    return this.http.get<DownloadHandoff[]>('/api/downloads/handoff/recent');
  }

  dropIns(): Observable<DownloadDropIn[]> {
    return this.http.get<DownloadDropIn[]>('/api/downloads/handoff/drop-ins');
  }

  ignore(id: string): Observable<DownloadHandoff> {
    return this.http.post<DownloadHandoff>(
      `/api/downloads/handoff/${encodeURIComponent(id)}/ignore`,
      {},
    );
  }
}
