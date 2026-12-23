import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Observable, catchError, filter, of, shareReplay, tap } from 'rxjs';

import {
  integrationLabel,
  isCatalogProviderType,
  type CatalogProviderType,
} from '../api/integrations.types';

export type CatalogProviderKey = CatalogProviderType;

export interface CatalogBrowseProviders {
  instance: CatalogProviderKey | null;
  available: Array<{ key: CatalogProviderKey; label: string; browseOnly: boolean }>;
}

const STORAGE_KEY = 'stashboard.browseProvider';
/** Pages that follow the catalog switch (StashDB, FansDB, JAVStash, ThePornDB). */
const LIST_ROUTE = /^\/(scenes|performers|studios)(\/|$)/;
/** Home, which never takes a catalog from its address. */
const HOME_ROUTE = /^\/home(\/|$)/;
/** Pages that inherit the provider of the page they were opened from. */
const DETAIL_ROUTE = /^\/(scene|performer|studio)\//;

/**
 * Which catalog provider the browse pages show. The instance provider handles
 * requests; a second ready provider (e.g. FansDB next to StashDB) can be browsed.
 */
@Injectable({ providedIn: 'root' })
export class CatalogBrowseService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  /** Provider the current page uses; null means the instance provider. */
  private readonly pageProvider = signal<CatalogProviderKey | null>(null);
  private readonly providers = signal<CatalogBrowseProviders | null>(null);
  private readonly stored = signal<CatalogProviderKey | null>(readStored());
  /** A browse page's linked catalog, waiting to be checked against the ready ones. */
  private pendingLink: CatalogProviderKey | null = null;
  /** A request for the ready catalogs is on its way. */
  private loading = false;
  private providersRequest: Observable<CatalogBrowseProviders | null> | null = null;

  readonly options = computed(() => this.providers()?.available ?? []);
  readonly hasChoice = computed(() => this.options().length > 1);
  /** The catalog requests and search go to; null until known. */
  readonly instanceKey = computed(() => this.providers()?.instance ?? null);
  /** The name of the catalog requests and search go to ("StashDB" until known). */
  readonly instanceLabel = computed(() => {
    const providers = this.providers();
    const instance = providers?.available.find((option) => option.key === providers.instance);
    return instance?.label ?? integrationLabel(providers?.instance ?? 'STASHDB');
  });

  /**
   * The catalog the current page's lists come from: the one it browses, or
   * the main one. Null until known.
   */
  readonly currentCatalog = computed<CatalogProviderKey | null>(
    () => this.pageProvider() ?? this.providers()?.instance ?? null,
  );

  /** The provider browse pages should use right now. */
  readonly selected = computed<CatalogProviderKey | null>(() => {
    const providers = this.providers();
    const stored = this.stored();
    if (!providers) {
      return stored;
    }
    if (stored && providers.available.some((option) => option.key === stored)) {
      return stored;
    }
    return providers.instance;
  });

  constructor() {
    this.pageProvider.set(this.providerForUrl(this.router.url, null));
    // Provider of the page being left; detail pages inherit it.
    let previousPage = this.pageProvider();
    this.router.events
      .pipe(
        filter(
          (event): event is NavigationStart | NavigationEnd =>
            event instanceof NavigationStart || event instanceof NavigationEnd,
        ),
      )
      .subscribe((event) => {
        if (event instanceof NavigationStart) {
          // Leaving the page: its link, still waiting, no longer counts.
          this.pendingLink = null;
          previousPage = this.pageProvider();
          this.pageProvider.set(this.providerForUrl(event.url, previousPage));
        } else {
          this.adoptLinkedCatalog(event.urlAfterRedirects);
          this.pageProvider.set(this.providerForUrl(event.urlAfterRedirects, previousPage));
        }
      });
  }

  /**
   * Provider to send with catalog requests made right now, or null for the
   * instance provider. During a navigation it is worked out for the page being
   * opened, so that page's first requests already use the right provider.
   */
  providerForRequest(): CatalogProviderKey | null {
    const navigation = this.router.getCurrentNavigation();
    const provider = navigation
      ? this.providerForUrl(navigation.extractedUrl.toString(), this.pageProvider())
      : this.pageProvider();
    const instance = this.providers()?.instance ?? null;
    return provider && provider !== instance ? provider : null;
  }

  /**
   * A browse page opened on a named catalog (a Home row's link, say) makes
   * it the one Browse shows from then on, as picking it in the switch does:
   * otherwise the switch, and the next visit to Browse, would still show the
   * catalog browsed last.
   */
  private adoptLinkedCatalog(url: string): void {
    // A link waiting for the ready catalogs is dropped by the next page.
    this.pendingLink = null;
    const [path, query] = pathAndQuery(url);
    if (!LIST_ROUTE.test(path)) {
      return;
    }
    const explicit = new URLSearchParams(query).get('provider')?.toUpperCase();
    if (!isCatalogProviderType(explicit)) {
      return;
    }
    const providers = this.providers();
    if (!providers) {
      // Not known yet whether it's ready: decided once the answer comes.
      this.pendingLink = explicit;
      return;
    }
    // Only a catalog that's ready replaces the one you chose: an unknown or
    // broken one would leave Browse on the main catalog from then on.
    if (
      providers.available.some((option) => option.key === explicit) &&
      this.stored() !== explicit
    ) {
      this.select(explicit);
    }
  }

  private providerForUrl(
    url: string,
    previous: CatalogProviderKey | null,
  ): CatalogProviderKey | null {
    const [path, query] = pathAndQuery(url);
    if (HOME_ROUTE.test(path)) {
      // Home rows pick their own catalog; the rest of Home uses the instance's.
      return null;
    }
    const explicit = new URLSearchParams(query).get('provider')?.toUpperCase();
    if (isCatalogProviderType(explicit)) {
      return explicit;
    }
    if (LIST_ROUTE.test(path)) {
      return this.selected();
    }
    if (DETAIL_ROUTE.test(path)) {
      // A scene opened from FansDB browsing stays on FansDB, including the
      // performer and studio pages reached from it; from Home it uses the instance.
      return previous;
    }
    return null;
  }

  /**
   * Asks the server which catalogs are ready, each time a browse page opens:
   * one set up in Settings meanwhile shows up without reloading the app.
   * What's known is kept until the answer comes.
   */
  ensureLoaded(): void {
    if (this.loading) {
      return;
    }
    this.loading = true;
    this.http.get<CatalogBrowseProviders>('/api/catalog/providers').subscribe({
      next: (providers) => {
        this.loading = false;
        this.useProviders(providers);
      },
      error: () => {
        this.loading = false;
      },
    });
  }

  /** The ready providers, loaded once; null when they couldn't be loaded. */
  providers$(): Observable<CatalogBrowseProviders | null> {
    const loaded = this.providers();
    if (loaded) {
      return of(loaded);
    }
    this.providersRequest ??= this.http.get<CatalogBrowseProviders>('/api/catalog/providers').pipe(
      tap((providers) => this.useProviders(providers)),
      catchError(() => {
        this.providersRequest = null;
        return of(null);
      }),
      shareReplay(1),
    );
    return this.providersRequest;
  }

  /**
   * Takes the ready catalogs, and works out the current page's catalog
   * again: one remembered from an earlier visit that's no longer ready
   * gives way to the main one, for this page's requests and recent picks.
   */
  private useProviders(providers: CatalogBrowseProviders): void {
    this.providers.set(providers);
    const linked = this.pendingLink;
    this.pendingLink = null;
    if (
      linked &&
      providers.available.some((option) => option.key === linked) &&
      this.stored() !== linked
    ) {
      this.select(linked);
    }
    if (!this.router.getCurrentNavigation()) {
      this.pageProvider.set(this.providerForUrl(this.router.url, this.pageProvider()));
    }
  }

  select(key: CatalogProviderKey): void {
    this.stored.set(key);
    try {
      localStorage.setItem(STORAGE_KEY, key);
    } catch {
      // Storage unavailable (private mode); the choice lasts for this visit.
    }
  }
}

/** A URL's path and query, without the fragment (#…) that may end it. */
function pathAndQuery(url: string): [string, string] {
  const hash = url.indexOf('#');
  const [path, query = ''] = (hash < 0 ? url : url.slice(0, hash)).split('?', 2);
  return [path, query];
}

function readStored(): CatalogProviderKey | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isCatalogProviderType(value) ? value : null;
  } catch {
    return null;
  }
}
