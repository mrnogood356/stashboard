import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

export type SavedFilterPage = 'browse' | 'library';

/** A set of filters saved under a name: the page's address settings. */
export interface SavedFilter {
  id: string;
  page: SavedFilterPage;
  name: string;
  query: Record<string, string>;
}

@Injectable({ providedIn: 'root' })
export class SavedFiltersApiService {
  private readonly http = inject(HttpClient);

  list(page: SavedFilterPage): Observable<SavedFilter[]> {
    return this.http.get<SavedFilter[]>('/api/saved-filters', {
      params: new HttpParams().set('page', page),
    });
  }

  /** Saves under the name, replacing one already called that. */
  save(
    page: SavedFilterPage,
    name: string,
    query: Record<string, string>,
  ): Observable<SavedFilter> {
    return this.http.put<SavedFilter>('/api/saved-filters', { page, name, query });
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`/api/saved-filters/${encodeURIComponent(id)}`);
  }
}
