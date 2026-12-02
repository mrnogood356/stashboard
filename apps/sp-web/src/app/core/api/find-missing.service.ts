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
  timeZone?: string | null;
}

export type FindMissingOutcome = 'found' | 'grabbed' | 'none-found' | 'failed' | 'skipped';

export interface FindMissingScene {
  sceneId: string;
  title: string;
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
}

/** Find missing: searches Prowlarr for wanted scenes, a few an hour. */
@Injectable({ providedIn: 'root' })
export class FindMissingApiService {
  private readonly http = inject(HttpClient);

  status(): Observable<FindMissing> {
    return this.http.get<FindMissing>('/api/find-missing');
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

  grab(sceneId: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/scenes/${encodeURIComponent(sceneId)}/grab`,
      {},
    );
  }

  skip(sceneId: string): Observable<FindMissing> {
    return this.http.post<FindMissing>(
      `/api/find-missing/scenes/${encodeURIComponent(sceneId)}/skip`,
      {},
    );
  }
}
