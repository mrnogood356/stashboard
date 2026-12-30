import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CalendarSource,
  DiscoverResponse,
  FavoriteMutationResponse,
  OwnedCopies,
  PerformerDetails,
  PerformerFeedResponse,
  PerformerGender,
  PerformerSort,
  PerformerStudioOption,
  SceneDetails,
  SceneFavoritesFilter,
  PendingScenes,
  SceneFacets,
  SceneFeedSort,
  SceneRequestOptions,
  ScenesCalendarResponse,
  ScenesFeedResponse,
  SceneTagMatchMode,
  SceneTagOption,
  SortDirection,
  StudioDetails,
  StudioFeedResponse,
  StudioFeedSort,
  SubmitSceneRequestPayload,
  SubmitSceneRequestResponse,
  RequestSettings,
} from './discover.types';
import { CatalogProviderType } from './integrations.types';

/** What a bulk request did, scene by scene. */
export interface BulkSceneRequestResult {
  requested: string[];
  alreadyHad: string[];
  failed: Array<{ stashId: string; reason: string }>;
}

@Injectable({
  providedIn: 'root',
})
export class DiscoverService {
  private readonly http = inject(HttpClient);

  /** Text search of StashDB/FansDB scenes (titles and details). */
  searchScenes(
    query: string,
    page = 1,
    perPage = 12,
    /** Also show scenes Settings → Hidden content leaves out. */
    showHidden = false,
  ): Observable<ScenesFeedResponse> {
    let params = new HttpParams()
      .set('page', page.toString())
      .set('perPage', perPage.toString())
      .set('sort', 'DATE')
      .set('direction', 'DESC')
      .set('query', query);
    if (showHidden) {
      params = params.set('showHidden', '1');
    }
    return this.http.get<ScenesFeedResponse>('/api/scenes', { params });
  }

  /** Releases from your starred studios and/or performers, and scenes in Whisparr, between two days. */
  getCalendar(
    from: string,
    to: string,
    favorites: SceneFavoritesFilter = 'ALL',
    source: CalendarSource = 'ALL',
  ): Observable<ScenesCalendarResponse> {
    const params = new HttpParams()
      .set('from', from)
      .set('to', to)
      .set('favorites', favorites)
      .set('source', source);
    return this.http.get<ScenesCalendarResponse>('/api/scenes/calendar', { params });
  }

  getScenesFeed(
    page: number,
    perPage: number,
    sort?: SceneFeedSort,
    direction?: SortDirection,
    tagIds?: string[],
    tagMode?: SceneTagMatchMode,
    favorites?: SceneFavoritesFilter,
    studioIds?: string[],
    /** Words to leave out of the results (title, details, studio, tags). */
    excludeTerms?: string[],
    /** The tags' names, in tagIds' order: another catalog looks them up by name. */
    tagNames?: string[],
    /** Also show scenes Settings → Hidden content leaves out. */
    showHidden?: boolean,
    /** Text to find in scene titles and details (Search's "See all"). */
    query?: string,
    /** A catalog to ask instead of the page's (a Home row's own catalog). */
    catalog?: CatalogProviderType | null,
  ): Observable<ScenesFeedResponse> {
    let params = new HttpParams().set('page', page.toString()).set('perPage', perPage.toString());

    if (query?.trim()) {
      params = params.set('query', query.trim());
    }

    if (sort) {
      params = params.set('sort', sort);
    }
    if (direction) {
      params = params.set('direction', direction);
    }
    if (tagIds && tagIds.length > 0) {
      params = params.set('tagIds', tagIds.join(','));
      if (tagNames && tagNames.length === tagIds.length) {
        // Encoded one by one so a name with a comma stays whole.
        params = params.set('tagNames', tagNames.map((name) => encodeURIComponent(name)).join(','));
      }
    }
    if (tagMode) {
      params = params.set('tagMode', tagMode);
    }
    if (favorites) {
      params = params.set('favorites', favorites);
    }
    if (studioIds && studioIds.length > 0) {
      params = params.set('studioIds', studioIds.join(','));
    }
    if (excludeTerms && excludeTerms.length > 0) {
      params = params.set('exclude', excludeTerms.join(','));
    }
    if (showHidden) {
      params = params.set('showHidden', '1');
    }

    return this.http.get<ScenesFeedResponse>('/api/scenes', {
      params,
      headers: catalogHeaders(catalog),
    });
  }

  /** Categories by name; in `catalog` when given, else the page's catalog. */
  searchSceneTags(
    query: string,
    catalog?: CatalogProviderType | null,
  ): Observable<SceneTagOption[]> {
    const params = new HttpParams().set('query', query);
    return this.http.get<SceneTagOption[]>('/api/scenes/tags', {
      params,
      headers: catalogHeaders(catalog),
    });
  }

  getSceneDetails(stashId: string): Observable<SceneDetails> {
    return this.http.get<SceneDetails>(`/api/scenes/${encodeURIComponent(stashId)}`);
  }

  /** Settings → Integrations → Whisparr: the quality profile requests start from. */
  getRequestSettings(): Observable<RequestSettings> {
    return this.http.get<RequestSettings>('/api/requests/settings');
  }

  /** Saves only what's given: each default is saved on its own. */
  saveRequestSettings(
    changes: Partial<Pick<RequestSettings, 'defaultQualityProfileId' | 'movieRootFolderPath'>>,
  ): Observable<RequestSettings> {
    return this.http.put<RequestSettings>('/api/requests/settings', changes);
  }

  getSceneRequestOptions(stashId: string): Observable<SceneRequestOptions> {
    return this.http.get<SceneRequestOptions>(
      `/api/requests/${encodeURIComponent(stashId)}/options`,
    );
  }

  /**
   * Copies of the scene you likely already have, checked before requesting
   * or downloading it. The API never fails this; empty means no warning.
   */
  getOwnedCopies(stashId: string, provider?: CatalogProviderType | null): Observable<OwnedCopies> {
    let params = new HttpParams();
    if (provider) {
      params = params.set('provider', provider);
    }
    return this.http.get<OwnedCopies>(`/api/requests/${encodeURIComponent(stashId)}/owned`, {
      params,
    });
  }

  /** Browse → Select: requests every scene picked, with the request sheet's defaults. */
  bulkRequest(stashIds: string[]): Observable<BulkSceneRequestResult> {
    return this.http.post<BulkSceneRequestResult>('/api/requests/bulk', { stashIds });
  }

  submitSceneRequest(
    stashId: string,
    payload: SubmitSceneRequestPayload,
  ): Observable<SubmitSceneRequestResponse> {
    return this.http.post<SubmitSceneRequestResponse>(
      `/api/requests/${encodeURIComponent(stashId)}`,
      payload,
    );
  }

  getPerformersFeed(
    page: number,
    perPage: number,
    filters?: {
      name?: string;
      gender?: PerformerGender;
      sort?: PerformerSort;
      direction?: SortDirection;
      favoritesOnly?: boolean;
      /** Only performers in this catalog studio's scenes. */
      studioId?: string;
    },
  ): Observable<PerformerFeedResponse> {
    let params = new HttpParams().set('page', page.toString()).set('perPage', perPage.toString());

    if (filters?.name) {
      params = params.set('name', filters.name);
    }
    if (filters?.gender) {
      params = params.set('gender', filters.gender);
    }
    if (filters?.sort) {
      params = params.set('sort', filters.sort);
    }
    if (filters?.direction) {
      params = params.set('direction', filters.direction);
    }
    if (filters?.favoritesOnly) {
      params = params.set('favoritesOnly', 'true');
    }
    if (filters?.studioId) {
      params = params.set('studioId', filters.studioId);
    }
    return this.http.get<PerformerFeedResponse>('/api/performers', { params });
  }

  /** The performer's own categories and studios, with counts. */
  getPerformerFacets(performerId: string): Observable<SceneFacets> {
    return this.http.get<SceneFacets>(`/api/performers/${encodeURIComponent(performerId)}/facets`);
  }

  /** The studio's own categories, with counts. */
  /** New scenes sent to the catalog for this studio, not accepted yet. */
  getStudioPendingScenes(studioId: string): Observable<PendingScenes> {
    return this.http.get<PendingScenes>(`/api/studios/${encodeURIComponent(studioId)}/pending`);
  }

  /** New scenes sent to the catalog with this performer, not accepted yet. */
  getPerformerPendingScenes(performerId: string): Observable<PendingScenes> {
    return this.http.get<PendingScenes>(
      `/api/performers/${encodeURIComponent(performerId)}/pending`,
    );
  }

  getStudioFacets(studioId: string): Observable<SceneFacets> {
    return this.http.get<SceneFacets>(`/api/studios/${encodeURIComponent(studioId)}/facets`);
  }

  /** With a provider, asks that catalog rather than the one the page is showing. */
  getPerformerDetails(
    performerId: string,
    provider?: CatalogProviderType | null,
  ): Observable<PerformerDetails> {
    return this.http.get<PerformerDetails>(`/api/performers/${encodeURIComponent(performerId)}`, {
      headers: providerHeader(provider),
    });
  }

  getPerformerScenesFeed(
    performerId: string,
    page: number,
    perPage: number,
    filters?: {
      sort?: SceneFeedSort;
      direction?: SortDirection;
      studioIds?: string[];
      tagIds?: string[];
      onlyFavoriteStudios?: boolean;
      /** Also show scenes Settings → Hidden content leaves out. */
      showHidden?: boolean;
    },
  ): Observable<DiscoverResponse> {
    let params = new HttpParams().set('page', page.toString()).set('perPage', perPage.toString());

    if (filters?.sort) {
      params = params.set('sort', filters.sort);
    }
    if (filters?.direction) {
      params = params.set('direction', filters.direction);
    }
    if (filters?.studioIds && filters.studioIds.length > 0) {
      params = params.set('studioIds', filters.studioIds.join(','));
    }
    if (filters?.tagIds && filters.tagIds.length > 0) {
      params = params.set('tagIds', filters.tagIds.join(','));
    }
    if (filters?.onlyFavoriteStudios) {
      params = params.set('onlyFavoriteStudios', 'true');
    }
    if (filters?.showHidden) {
      params = params.set('showHidden', '1');
    }

    return this.http.get<DiscoverResponse>(
      `/api/performers/${encodeURIComponent(performerId)}/scenes`,
      { params },
    );
  }

  /** Studios by name; in `catalog` when given, else the page's catalog. */
  searchPerformerStudios(
    query: string,
    catalog?: CatalogProviderType | null,
  ): Observable<PerformerStudioOption[]> {
    const params = new HttpParams().set('query', query);
    return this.http.get<PerformerStudioOption[]>('/api/performers/studios', {
      params,
      headers: catalogHeaders(catalog),
    });
  }

  favoritePerformer(performerId: string, favorite: boolean): Observable<FavoriteMutationResponse> {
    return this.http.post<FavoriteMutationResponse>(
      `/api/performers/${encodeURIComponent(performerId)}/favorite`,
      { favorite },
    );
  }

  favoriteStudio(studioId: string, favorite: boolean): Observable<FavoriteMutationResponse> {
    return this.http.post<FavoriteMutationResponse>(
      `/api/scenes/studios/${encodeURIComponent(studioId)}/favorite`,
      { favorite },
    );
  }

  getStudiosFeed(
    page: number,
    perPage: number,
    filters?: {
      name?: string;
      sort?: StudioFeedSort;
      direction?: SortDirection;
      favoritesOnly?: boolean;
    },
  ): Observable<StudioFeedResponse> {
    let params = new HttpParams().set('page', page.toString()).set('perPage', perPage.toString());

    if (filters?.name) {
      params = params.set('name', filters.name);
    }
    if (filters?.sort) {
      params = params.set('sort', filters.sort);
    }
    if (filters?.direction) {
      params = params.set('direction', filters.direction);
    }
    if (filters?.favoritesOnly) {
      params = params.set('favoritesOnly', 'true');
    }

    return this.http.get<StudioFeedResponse>('/api/studios', { params });
  }

  /** With a provider, asks that catalog rather than the one the page is showing. */
  getStudioDetails(
    studioId: string,
    provider?: CatalogProviderType | null,
  ): Observable<StudioDetails> {
    return this.http.get<StudioDetails>(`/api/studios/${encodeURIComponent(studioId)}`, {
      headers: providerHeader(provider),
    });
  }
}

/** The catalog header for one request; the interceptor keeps it. */
function providerHeader(provider: CatalogProviderType | null | undefined): Record<string, string> {
  return provider ? { 'X-Catalog-Provider': provider } : {};
}

/**
 * Names the catalog a request is for; the catalog interceptor leaves a
 * request that names one alone. None: the page's catalog.
 */
function catalogHeaders(catalog: CatalogProviderType | null | undefined): HttpHeaders | undefined {
  return catalog ? new HttpHeaders({ 'X-Catalog-Provider': catalog }) : undefined;
}
