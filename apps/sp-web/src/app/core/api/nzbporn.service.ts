import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** The scene PRDB says a release is. */
export interface NzbpornScene {
  title: string;
  studio: string | null;
  releaseDate: string | null;
  performers: string[];
  images: string[];
}

export interface NzbpornRelease {
  id: string;
  title: string;
  size: number | null;
  postedAt: string | null;
  category: string | null;
  scene: NzbpornScene | null;
}

export interface NzbpornPage {
  releases: NzbpornRelease[];
  page: number;
  hasMore: boolean;
  previews: 'on' | 'not-set-up' | 'failed';
  previewsError: string | null;
}

export interface NzbpornStatus {
  nzbporn: boolean;
  prdb: boolean;
  /** The download client Send uses ("SABnzbd" or "NZBGet"); null when none. */
  client: string | null;
  categories: Array<{ id: number; name: string }>;
}

export interface NzbpornSent {
  client: string;
  category: string;
  /** Finished downloads brings it into the library once it's done. */
  broughtIn: boolean;
}

@Injectable({ providedIn: 'root' })
export class NzbpornApiService {
  private readonly http = inject(HttpClient);

  status(): Observable<NzbpornStatus> {
    return this.http.get<NzbpornStatus>('/api/nzbporn/status');
  }

  releases(options: { query?: string; category?: number; page?: number }): Observable<NzbpornPage> {
    let params = new HttpParams();
    if (options.query?.trim()) {
      params = params.set('q', options.query.trim());
    }
    if (options.category) {
      params = params.set('category', String(options.category));
    }
    if (options.page) {
      params = params.set('page', String(options.page));
    }
    return this.http.get<NzbpornPage>('/api/nzbporn/releases', { params });
  }

  send(id: string): Observable<NzbpornSent> {
    return this.http.post<NzbpornSent>('/api/nzbporn/send', { id });
  }
}
