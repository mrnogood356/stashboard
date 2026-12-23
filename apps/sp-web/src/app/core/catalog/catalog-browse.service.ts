import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';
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

interface PendingLink {
  key: CatalogProviderKey;
  /** The last request made before the link was opened. */
  after: number;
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
  /**
   * A browse page's linked catalog, waiting to be checked against the ready
   * ones. Only an answer to a request made after `after` decides it: one
   * asked earlier may predate a catalog set up or removed in Settings.
   */
  private pendingLink: PendingLink | null = null;
  /** Number of the last request for the ready catalogs. */
  private requestSeq = 0;
  /** A request for the ready catalogs is on its way. */
  private loading = false;
  /** Ask again once the request on its way answers: it's too old for a link. */
  private askAgain = false;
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
    // The link of the page being left, for a navigation that's cancelled.
    let previousLink: PendingLink | null = null;
    this.router.events
      .pipe(
        filter(
          (event): event is NavigationStart | NavigationEnd | NavigationCancel | NavigationError =>
            event instanceof NavigationStart ||
            event instanceof NavigationEnd ||
            event instanceof NavigationCancel ||
            event instanceof NavigationError,
        ),
      )
      .subscribe((event) => {
        if (event instanceof NavigationStart) {
          // Leaving the page: its link, still waiting, no longer counts.
          previousLink = this.pendingLink;
          this.pendingLink = this.linkFor(event.url, null);
          previousPage = this.pageProvider();
          this.pageProvider.set(this.providerForUrl(event.url, previousPage));
        } else if (event instanceof NavigationEnd) {
          this.pendingLink = this.linkFor(event.urlAfterRedirects, this.pendingLink);
          if (this.pendingLink) {
            this.ensureLoaded();
          }
          this.pageProvider.set(this.providerForUrl(event.urlAfterRedirects, previousPage));
        } else {
          // Still on the page you were on: its link, if it was waiting, still counts.
          const stayed = this.linkFor(this.router.url, null);
          this.pendingLink = stayed && previousLink?.key === stayed.key ? previousLink : null;
          if (this.pendingLink) {
            // An answer that came meanwhile was for the other page: ask again.
            this.ensureLoaded();
          }
          // Worked out again: the ready catalogs may have changed meanwhile.
          this.pageProvider.set(this.providerForUrl(this.router.url, previousPage));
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
   * catalog browsed last. The link waits for an answer asked after it was
   * opened, so a catalog set up or removed in Settings meanwhile is judged
   * as it is now. `current` is kept when it names the same catalog.
   */
  private linkFor(url: string, current: PendingLink | null): PendingLink | null {
    const [path, query] = pathAndQuery(url);
    if (!LIST_ROUTE.test(path)) {
      return null;
    }
    const explicit = new URLSearchParams(query).get('provider')?.toUpperCase();
    if (!isCatalogProviderType(explicit)) {
      return null;
    }
    return current?.key === explicit ? current : { key: explicit, after: this.requestSeq };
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
    const list = LIST_ROUTE.test(path);
    if (isCatalogProviderType(explicit)) {
      const providers = this.providers();
      // A list page linked to a catalog that isn't ready gets its lists from
      // the main catalog, as the server answers for it: say so, not the link,
      // and keep to it, so its lists never mix two catalogs. A link still
      // waiting for a fresh answer keeps its catalog: it may have been set
      // up since the last answer.
      if (
        list &&
        providers &&
        this.pendingLink?.key !== explicit &&
        !providers.available.some((option) => option.key === explicit)
      ) {
        return providers.instance;
      }
      return explicit;
    }
    if (list) {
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
      // A link opened since this request was made needs a newer answer.
      if (this.pendingLink && this.pendingLink.after >= this.requestSeq) {
        this.askAgain = true;
      }
      return;
    }
    this.loading = true;
    this.askAgain = false;
    const seq = ++this.requestSeq;
    const done = () => {
      this.loading = false;
      if (this.askAgain) {
        this.ensureLoaded();
      }
    };
    this.http.get<CatalogBrowseProviders>('/api/catalog/providers').subscribe({
      next: (providers) => {
        this.useProviders(providers, seq);
        done();
      },
      error: done,
    });
  }

  /** The ready providers, loaded once; null when they couldn't be loaded. */
  providers$(): Observable<CatalogBrowseProviders | null> {
    const loaded = this.providers();
    if (loaded) {
      return of(loaded);
    }
    if (this.providersRequest) {
      return this.providersRequest;
    }
    const seq = ++this.requestSeq;
    this.providersRequest = this.http.get<CatalogBrowseProviders>('/api/catalog/providers').pipe(
      tap((providers) => this.useProviders(providers, seq)),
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
  private useProviders(providers: CatalogBrowseProviders, seq: number): void {
    this.providers.set(providers);
    const linked = this.pendingLink;
    // Only a catalog that's ready replaces the one you chose: an unknown or
    // broken one would leave Browse on the main catalog from then on.
    // Decided once no navigation is running: one still running can be
    // cancelled, and its link mustn't have changed your choice by then.
    if (linked && seq > linked.after && !this.router.getCurrentNavigation()) {
      this.pendingLink = null;
      if (
        providers.available.some((option) => option.key === linked.key) &&
        this.stored() !== linked.key
      ) {
        this.save(linked.key);
      }
    }
    if (!this.router.getCurrentNavigation()) {
      this.pageProvider.set(this.providerForUrl(this.router.url, this.pageProvider()));
    }
  }

  /** Your pick in the catalog switch: a link still waiting gives way to it. */
  select(key: CatalogProviderKey): void {
    this.pendingLink = null;
    this.save(key);
  }

  private save(key: CatalogProviderKey): void {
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
