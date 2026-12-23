import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { CatalogProviderKey } from '../catalog/catalog-browse.service';

/** Where a scene wanted from another catalog is. */
export type CatalogWantState = 'searching' | 'not-found' | 'found' | 'downloading';

/** A scene wanted from a catalog Whisparr doesn't know, searched by Find missing. */
export interface CatalogWant {
  provider: CatalogProviderKey;
  /** The catalog's own name, like “FansDB”. */
  providerLabel: string;
  sceneId: string;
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

@Injectable({ providedIn: 'root' })
export class CatalogWantsApiService {
  private readonly http = inject(HttpClient);

  list(): Observable<CatalogWant[]> {
    return this.http.get<CatalogWant[]>('/api/catalog-wants');
  }

  status(provider: string, sceneId: string): Observable<CatalogWantStatus> {
    return this.http.get<CatalogWantStatus>(this.url(provider, sceneId));
  }

  add(provider: string, sceneId: string): Observable<CatalogWant> {
    return this.http.put<CatalogWant>(this.url(provider, sceneId), {});
  }

  remove(provider: string, sceneId: string): Observable<void> {
    return this.http.delete<void>(this.url(provider, sceneId));
  }

  private url(provider: string, sceneId: string): string {
    return `/api/catalog-wants/${encodeURIComponent(provider)}/${encodeURIComponent(sceneId)}`;
  }
}
