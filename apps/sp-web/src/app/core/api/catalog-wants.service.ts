import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, Subject, tap } from 'rxjs';
import type { CatalogProviderKey } from '../catalog/catalog-browse.service';

/** Where a scene wanted from another catalog is. */
export type CatalogWantState = 'searching' | 'not-found' | 'found' | 'downloading';

/** A scene wanted from a catalog Whisparr doesn't know, searched by Find missing. */
export interface CatalogWant {
  provider: CatalogProviderKey;
  /** The catalog's own name, like “FansDB”. */
  providerLabel: string;
  sceneId: string;
  /** Its other ids in that catalog (ThePornDB's number); older servers leave it out. */
  otherIds?: string[];
  title: string;
  imageUrl: string | null;
  studio: string | null;
  releaseDate: string | null;
  addedAt: string;
  state: CatalogWantState;
  /** What the last search said, when it found nothing. */
  detail: string | null;
  /** When it's searched again, after a search found nothing. */
  nextSearchAt: string | null;
}

export interface CatalogWantStatus {
  wanted: boolean;
  /** What has to be set up before it can be added; null when nothing. */
  blockedBy: string | null;
}

/** A scene put on Wanted, or taken off it. */
export interface CatalogWantChange {
  provider: string;
  sceneId: string;
  wanted: boolean;
}

@Injectable({ providedIn: 'root' })
export class CatalogWantsApiService {
  private readonly http = inject(HttpClient);
  private readonly changed = new Subject<CatalogWantChange>();
  /** Every add or removal that worked, from any page. */
  readonly changes: Observable<CatalogWantChange> = this.changed.asObservable();

  list(): Observable<CatalogWant[]> {
    return this.http.get<CatalogWant[]>('/api/catalog-wants');
  }

  status(provider: string, sceneId: string): Observable<CatalogWantStatus> {
    return this.http.get<CatalogWantStatus>(this.url(provider, sceneId));
  }

  add(provider: string, sceneId: string): Observable<CatalogWant> {
    return this.http
      .put<CatalogWant>(this.url(provider, sceneId), {})
      .pipe(tap(() => this.changed.next({ provider, sceneId, wanted: true })));
  }

  remove(provider: string, sceneId: string): Observable<void> {
    return this.http
      .delete<void>(this.url(provider, sceneId))
      .pipe(tap(() => this.changed.next({ provider, sceneId, wanted: false })));
  }

  private url(provider: string, sceneId: string): string {
    return `/api/catalog-wants/${encodeURIComponent(provider)}/${encodeURIComponent(sceneId)}`;
  }
}
