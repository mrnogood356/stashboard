import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { DiscoverService } from './discover.service';
import { OwnedCopies } from './discover.types';
import { CatalogProviderType } from './integrations.types';

/**
 * How well a release's name fits the scene: `strong` has two or more of
 * studio, date, a performer and the title; `partial` one; `weak` none, or
 * another date.
 */
export interface ReleaseMatch {
  strength: 'strong' | 'partial' | 'weak';
  matched: string[];
}

export interface WhisparrRelease {
  guid: string;
  indexerId: number;
  indexer: string | null;
  title: string;
  size: number | null;
  quality: string | null;
  resolution: number | null;
  protocol: 'torrent' | 'usenet' | null;
  seeders: number | null;
  leechers: number | null;
  ageHours: number | null;
  customFormatScore: number | null;
  rejected: boolean;
  rejections: string[];
  languages: string[];
  infoUrl: string | null;
  downloadAllowed: boolean;
  /** Null when Stashboard knows too little about the scene to tell. */
  match?: ReleaseMatch | null;
  /** Prowlarr's only: why SABnzbd couldn't download it before. */
  failedBefore?: string;
}

/** A release Prowlarr's indexers found, as the API sends it. */
export interface ProwlarrRelease {
  guid: string;
  indexerId: number;
  indexer: string | null;
  title: string;
  size: number | null;
  protocol: 'torrent' | 'usenet' | null;
  seeders: number | null;
  leechers: number | null;
  ageHours: number | null;
  publishDate: string | null;
  infoUrl: string | null;
  match: ReleaseMatch | null;
  /** Why the download client couldn't download it before; it would fail again. */
  failedBefore?: string;
}

/** An indexer turned on in Prowlarr, for searching only some. */
export interface ProwlarrIndexer {
  id: number;
  name: string;
  protocol: 'torrent' | 'usenet' | null;
}

/**
 * Where a Find downloads grab went: Prowlarr's client, or Stashboard's own
 * download client (Finished downloads; "sabnzbd" for SABnzbd or NZBGet).
 */
export interface ProwlarrGrabResult {
  accepted: true;
  sentTo?: 'prowlarr' | 'sabnzbd';
  /** The download client that took it: "SABnzbd" or "NZBGet". */
  client?: string;
}

export interface ReleaseSearchResult {
  releases: WhisparrRelease[];
  /** Why the search may have come back empty. */
  notice?: string;
  /** When the indexers Whisparr paused are back (ISO), shown in your own time. */
  pausedUntil?: string;
  /** What was searched for (Prowlarr). */
  queries?: string[];
}

@Injectable({ providedIn: 'root' })
export class ReleasesApiService {
  private readonly http = inject(HttpClient);
  private readonly discover = inject(DiscoverService);

  /** Copies of the scene you likely already have, checked before a download. */
  ownedCopies(sceneId: string, provider: CatalogProviderType | null): Observable<OwnedCopies> {
    return this.discover.getOwnedCopies(sceneId, provider);
  }

  search(stashId: string): Observable<ReleaseSearchResult & { movieId: number }> {
    return this.http.get<ReleaseSearchResult & { movieId: number }>(
      `/api/requests/${encodeURIComponent(stashId)}/releases`,
    );
  }

  grab(
    stashId: string,
    release: Pick<WhisparrRelease, 'guid' | 'indexerId'>,
  ): Observable<{ accepted: true }> {
    return this.http.post<{ accepted: true }>(
      `/api/requests/${encodeURIComponent(stashId)}/releases`,
      {
        guid: release.guid,
        indexerId: release.indexerId,
      },
    );
  }

  /** Whether Prowlarr is set up, so "Find downloads" can be offered. */
  prowlarrStatus(): Observable<{ prowlarr: { configured: boolean } }> {
    return this.http.get<{ prowlarr: { configured: boolean } }>('/api/downloads/status');
  }

  /**
   * Prowlarr's releases for a scene from any catalog, shaped like Whisparr's
   * so the release picker shows both the same way.
   */
  searchProwlarr(
    sceneId: string,
    provider: CatalogProviderType,
    /** Your own words, searched as typed. */
    query?: string,
    /** Only these indexers; every one when empty. */
    indexerIds: readonly number[] = [],
  ): Observable<ReleaseSearchResult> {
    const params: Record<string, string> = { provider };
    if (query?.trim()) {
      params['q'] = query.trim();
    }
    if (indexerIds.length > 0) {
      params['indexerIds'] = indexerIds.join(',');
    }
    return this.http
      .get<{
        releases: ProwlarrRelease[];
        queries: string[];
        notice?: string;
      }>(`/api/downloads/scenes/${encodeURIComponent(sceneId)}/releases`, {
        params,
      })
      .pipe(
        map((result) => ({
          releases: result.releases.map(fromProwlarr),
          queries: result.queries,
          ...(result.notice ? { notice: result.notice } : {}),
        })),
      );
  }

  /** Prowlarr's indexers turned on, by name. */
  prowlarrIndexers(): Observable<ProwlarrIndexer[]> {
    return this.http.get<ProwlarrIndexer[]>('/api/downloads/indexers');
  }

  grabProwlarr(
    sceneId: string,
    provider: CatalogProviderType,
    release: Pick<WhisparrRelease, 'guid' | 'indexerId' | 'title' | 'indexer'>,
  ): Observable<ProwlarrGrabResult> {
    return this.http.post<ProwlarrGrabResult>(
      `/api/downloads/scenes/${encodeURIComponent(sceneId)}/releases`,
      {
        guid: release.guid,
        indexerId: release.indexerId,
        provider,
        title: release.title,
        ...(release.indexer ? { indexer: release.indexer } : {}),
      },
    );
  }
}

/** Prowlarr has no quality profiles or rejections; everything can be downloaded. */
export function fromProwlarr(release: ProwlarrRelease): WhisparrRelease {
  return {
    guid: release.guid,
    indexerId: release.indexerId,
    indexer: release.indexer,
    title: release.title,
    size: release.size,
    quality: null,
    resolution: null,
    protocol: release.protocol,
    seeders: release.seeders,
    leechers: release.leechers,
    ageHours: release.ageHours,
    customFormatScore: null,
    rejected: false,
    rejections: [],
    languages: [],
    infoUrl: release.infoUrl,
    downloadAllowed: true,
    match: release.match,
    ...(release.failedBefore ? { failedBefore: release.failedBefore } : {}),
  };
}
