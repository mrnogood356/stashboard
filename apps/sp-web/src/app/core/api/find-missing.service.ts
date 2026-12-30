import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { localTimeZone } from './smaller-copies.service';

export interface FindMissingSettings {
  enabled: boolean;
  /** Grab a sure match by itself; off lists it for you to grab. */
  autoGrab: boolean;
  scenesPerHour: number;
  /** Its downloads that may be on their way at once. */
  maxOnTheWay: number;
  activeFromHour: number | null;
  activeToHour: number | null;
  /** Size limits for the release, in GB; null: any. */
  minGb?: number | null;
  maxGb?: number | null;
  timeZone?: string | null;
  /**
   * By the scene's Whisparr quality profile: any release, only the
   * profile's qualities, or any now and upgraded to its cutoff by Better
   * copies. Older servers leave it out.
   */
  quality?: FindMissingQuality;
}

export type FindMissingQuality = 'any' | 'profile' | 'upgrade';

export type FindMissingOutcome = 'found' | 'grabbed' | 'none-found' | 'failed' | 'skipped';

export interface FindMissingScene {
  sceneId: string;
  /** The catalog it's from, when not the instance's (wanted from FansDB, say). */
  provider?: string;
  title: string;
  imageUrl?: string | null;
  studio?: string | null;
  outcome: FindMissingOutcome;
  detail: string | null;
  releaseTitle: string | null;
  releaseSize: number | null;
  searchedAt: string;
  /** When it's searched again; null once it's no longer wanted. */
  nextSearchAt: string | null;
}

export interface FindMissing {
  settings: FindMissingSettings;
  /** Why nothing is searched for right now; null when it's running. */
  blocked: string | null;
  /** After Search now: why nothing was searched, if nothing was. */
  notice?: string | null;
  wanted: number;
  due: number;
  onTheWay: number;
  lastSearchAt: string | null;
  /** Matches waiting for you to grab or skip. */
  found: FindMissingScene[];
  /** The latest searches, newest first. */
  recent: FindMissingScene[];
  /** The scene being searched for right now; null between searches. */
  searching?: FindMissingPicture | null;
  /** Scenes searched at least once. */
  searched?: number;
  /** Wanted scenes, next to be searched first (up to 200 of `wanted`). */
  queue?: FindMissingQueueItem[];
  /** Downloads it grabbed, newest first, and what each turned out to be. */
  grabs?: FindMissingGrab[];
  grabbed?: number;
  /** Of its downloads, how many were another scene. */
  wrongScene?: number;
  /** Bytes its grabs that came in (not another scene) added to the library. */
  spaceAdded?: number;
  /** Older ones exist: Show more reads from after this download. */
  grabsAfter?: string | null;
}

/** The filters under Grabbed. */
export type FindMissingGrabFilter =
  'all' | 'on-the-way' | 'linked' | 'wrong-scene' | 'look' | 'failed';

/** A page of older grabs; `next` is null at the end. */
export interface FindMissingGrabPage {
  grabs: FindMissingGrab[];
  next: string | null;
}

/** A scene as the page shows it. */
export interface FindMissingPicture {
  sceneId: string;
  title: string;
  imageUrl: string | null;
  studio: string | null;
  releaseDate: string | null;
  /** The catalog it's from, when not the instance's (wanted from FansDB, say). */
  provider?: string;
}

/**
 * Where a wanted scene is in the search: `due` (searched next, in this
 * order), `later` (again at `nextSearchAt`), `found` (a match waits for
 * you) or `on-the-way` (a download for it is coming in).
 */
export type FindMissingQueueState = 'due' | 'later' | 'found' | 'on-the-way';

export interface FindMissingQueueItem extends FindMissingPicture {
  state: FindMissingQueueState;
  lastOutcome: FindMissingOutcome | null;
  lastSearchedAt: string | null;
  lastDetail: string | null;
  nextSearchAt: string | null;
}

export type FindMissingGrabState =
  'on-the-way' | 'linked' | 'wrong-scene' | 'held' | 'unconfirmed' | 'failed' | 'ignored';

/** A download it grabbed, and what it turned out to be. */
export interface FindMissingGrab {
  id: string;
  /** The scene it was grabbed for. */
  wanted: FindMissingPicture | null;
  releaseTitle: string;
  state: FindMissingGrabState;
  detail: string | null;
  /** The scene it really is, when it's another one. */
  actual: FindMissingPicture | null;
  /** A frame from the file that came in, once it's in Stash. */
  arrivedImageUrl: string | null;
  stashSceneId: string | null;
  /** Waiting for you on Downloads. */
  needsCheck: boolean;
  grabbedAt: string;
  finishedAt: string | null;
}

/** A quality profile whose cutoff leaves nothing to upgrade to. */
export interface CutoffProblem {
  id: number;
  name: string;
  /** "none": no cutoff Stashboard can read; "lowest": 480p or lower. */
  reason: 'none' | 'lowest';
  /** Library scenes that follow it. */
  scenes: number;
  /** Wanted scenes that follow it; older servers leave it out. */
  wanted?: number;
  /** The default profile, which scenes from other catalogs follow. */
  isDefault: boolean;
}

/** The library against each scene's Whisparr quality profile cutoff. */
export interface CutoffCheck {
  /** False when Whisparr isn't set up. */
  available: boolean;
  /** Library scenes below their cutoff, not on the upgrade list yet. */
  below: number;
  byTarget: Partial<Record<'2160p' | '1080p' | '720p', number>>;
  /** Library scenes already on the upgrade list. */
  queued: number;
  /** Library scenes left out: their profile couldn't be read from Whisparr. */
  unresolved?: number;
  problems: CutoffProblem[];
  /** After queueing: how many went on the list. */
  added?: number;
  /** Stash's files couldn't be read: the counts are missing, not zero. */
  libraryUnavailable?: boolean;
}

/** A profile cutoff problem, said plainly. */
export function cutoffProblemText(problem: CutoffProblem): string {
  const plural = (count: number) => (count === 1 ? '' : 's');
  const followed = [
    problem.scenes > 0 ? `${problem.scenes} scene${plural(problem.scenes)} in your library` : '',
    (problem.wanted ?? 0) > 0 ? `${problem.wanted} wanted` : '',
  ].filter(Boolean);
  const who = [
    problem.isDefault ? 'your default profile' : '',
    followed.length > 0 ? `followed by ${followed.join(' and ')}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const name = who ? `“${problem.name}” (${who})` : `“${problem.name}”`;
  return problem.reason === 'none'
    ? `${name} has no cutoff Stashboard can read, so its scenes aren’t upgraded. Set its “Upgrade until” quality in Whisparr → Settings → Profiles.`
    : `${name} has its cutoff at 480p, so there’s nothing to upgrade its scenes to. Raise its “Upgrade until” quality in Whisparr → Settings → Profiles.`;
}

/** Find missing: searches Prowlarr for wanted scenes, a few an hour. */
@Injectable({ providedIn: 'root' })
export class FindMissingApiService {
  private readonly http = inject(HttpClient);

  status(): Observable<FindMissing> {
    return this.http.get<FindMissing>('/api/find-missing');
  }

  /** Library scenes below their Whisparr profile's cutoff, and profiles with nothing to reach. */
  cutoff(): Observable<CutoffCheck> {
    return this.http.get<CutoffCheck>('/api/find-missing/cutoff');
  }

  /** Puts every library scene below its cutoff on Better copies' upgrade list. */
  queueCutoff(): Observable<CutoffCheck> {
    return this.http.post<CutoffCheck>('/api/find-missing/cutoff/queue', {});
  }

  save(settings: FindMissingSettings): Observable<FindMissing> {
    // The active hours are in your own time zone, not the server's.
    return this.http.put<FindMissing>('/api/find-missing', {
      ...settings,
      timeZone: localTimeZone(),
    });
  }

  searchNow(): Observable<FindMissing> {
    return this.http.post<FindMissing>('/api/find-missing/search', {});
  }

  /** Searches one wanted scene now: Wanted's Search button. */
  searchScene(sceneId: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/scenes/${encodeURIComponent(sceneId)}/search`,
      {},
    );
  }

  /** Puts every failed download's wanted scene first, to search for another release. */
  searchFailed(): Observable<FindMissing> {
    return this.http.post<FindMissing>('/api/find-missing/failed/search', {});
  }

  /** Searches every scene wanted from one catalog, one after another. */
  searchCatalog(provider: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/catalogs/${encodeURIComponent(provider)}/search`,
      {},
    );
  }

  grab(sceneId: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/scenes/${encodeURIComponent(sceneId)}/grab`,
      {},
    );
  }

  /** Older downloads it grabbed under one filter, after `after`. */
  moreGrabs(filter: FindMissingGrabFilter, after: string): Observable<FindMissingGrabPage> {
    return this.http.get<FindMissingGrabPage>('/api/find-missing/grabs', {
      params: { filter, after },
    });
  }

  skip(sceneId: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/scenes/${encodeURIComponent(sceneId)}/skip`,
      {},
    );
  }
}
