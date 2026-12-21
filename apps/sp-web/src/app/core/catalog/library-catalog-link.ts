import { HttpErrorResponse } from '@angular/common/http';
import {
  Observable,
  catchError,
  concat,
  defaultIfEmpty,
  filter,
  map,
  of,
  switchMap,
  take,
} from 'rxjs';
import type { CatalogLink } from '../api/local-library.service';
import type { CatalogBrowseProviders, CatalogProviderKey } from './catalog-browse.service';

export type CollectionKind = 'performer' | 'studio';

/** A library performer or studio: its catalog links. */
export interface LinkedCollection {
  catalogIds?: string[];
  catalogLinks?: CatalogLink[];
}

/** Their catalog page, and which catalog it's in. */
export interface CatalogPage {
  catalogId: string;
  provider: CatalogProviderKey | null;
  /** The catalog's name, like StashDB. */
  label: string;
}

/** Why there's no catalog page to show, in plain words. */
export interface NoCatalogPage {
  reason: string;
  /** True when setting up a catalog in Settings → Integrations would help. */
  offerSettings: boolean;
}

export type CatalogPageResult = { page: CatalogPage } | { none: NoCatalogPage };

/**
 * Loads one catalog performer or studio by id, from the catalog it's linked
 * to when that's known (null: the page's own catalog).
 */
export type CatalogDetailsLoader = (
  id: string,
  provider: CatalogProviderKey | null,
) => Observable<{ provider?: CatalogProviderKey | null }>;

const LABELS: Record<CatalogProviderKey, string> = {
  STASHDB: 'StashDB',
  FANSDB: 'FansDB',
  JAVSTASH: 'JAVStash',
  THEPORNDB: 'ThePornDB',
};

/**
 * Finds the catalog page of a library performer or studio: the first of its
 * links the catalog knows, ones Stashboard can browse tried first. When there
 * isn't one, says why: not linked, linked only to a catalog Stashboard can't
 * browse, linked to one that isn't set up, or that catalog
 * didn't have them.
 */
export function findCatalogPage(
  kind: CollectionKind,
  collection: LinkedCollection,
  load: CatalogDetailsLoader,
  providers: () => Observable<CatalogBrowseProviders | null>,
): Observable<CatalogPageResult> {
  const links = linksOf(collection);
  const ordered = [
    ...links.filter((link) => link.provider !== null),
    ...links.filter((link) => link.provider === null),
  ];
  const failures: Array<{ link: CatalogLink; notFound: boolean }> = [];
  const lookups = ordered.map((link) =>
    load(link.id, link.provider).pipe(
      map((details): CatalogPageResult => {
        const provider = details.provider ?? link.provider ?? null;
        return {
          page: {
            catalogId: link.id,
            provider,
            label: provider ? LABELS[provider] : link.source || 'the catalog',
          },
        };
      }),
      catchError((error: unknown) => {
        failures.push({
          link,
          notFound: error instanceof HttpErrorResponse && error.status === 404,
        });
        return of(null);
      }),
    ),
  );
  return concat(...lookups).pipe(
    filter((found): found is CatalogPageResult => found !== null),
    take(1),
    defaultIfEmpty(null),
    switchMap((found) =>
      found
        ? of(found)
        : providers().pipe(
            map((ready): CatalogPageResult => ({ none: whyNone(kind, links, failures, ready) })),
          ),
    ),
  );
}

function linksOf(collection: LinkedCollection): CatalogLink[] {
  if (collection.catalogLinks) {
    return collection.catalogLinks;
  }
  // An older API sent only the ids.
  return (collection.catalogIds ?? []).map((id) => ({ id, source: '', provider: null }));
}

function whyNone(
  kind: CollectionKind,
  links: CatalogLink[],
  failures: Array<{ link: CatalogLink; notFound: boolean }>,
  ready: CatalogBrowseProviders | null,
): NoCatalogPage {
  const them = kind === 'studio' ? 'it' : 'them';
  const their = kind === 'studio' ? 'its' : 'their';
  const onlyLibrary = 'so this shows only your library';
  if (links.length === 0) {
    return {
      reason: `${kind === 'studio' ? 'It isn’t' : 'They aren’t'} linked to a catalog in Stash, ${onlyLibrary}. Matching ${their} scenes in Stash (Identify or the Tagger) links ${them}.`,
      offerSettings: false,
    };
  }
  const browsable = links.filter((link) => link.provider !== null);
  if (browsable.length === 0) {
    const sources = unique(links.map((link) => link.source || 'another catalog'));
    return {
      reason: `Linked to ${joinNames(sources)} only. Stashboard can show every scene from StashDB and FansDB, but not from ${joinNames(sources, 'or')}, ${onlyLibrary}.`,
      offerSettings: false,
    };
  }
  const available = new Set((ready?.available ?? []).map((option) => option.key));
  const notSetUp = browsable.filter((link) => link.provider && !available.has(link.provider));
  if (ready && notSetUp.length === browsable.length) {
    const names = unique(notSetUp.map((link) => LABELS[link.provider as CatalogProviderKey]));
    return {
      reason: `Linked to ${joinNames(names)}, which isn’t set up in Stashboard, ${onlyLibrary}. Set it up to see all ${their} scenes.`,
      offerSettings: true,
    };
  }
  const tried = failures.filter((failure) => failure.link.provider !== null);
  const names = unique(tried.map((failure) => LABELS[failure.link.provider as CatalogProviderKey]));
  const where = joinNames(names.length > 0 ? names : ['The catalog']);
  if (tried.length > 0 && tried.every((failure) => failure.notFound)) {
    return {
      reason: `${where} doesn’t have ${them} any more (merged or removed there, maybe), ${onlyLibrary}.`,
      offerSettings: false,
    };
  }
  return {
    reason: `Couldn’t reach ${where} just now, ${onlyLibrary}. Try again in a bit.`,
    offerSettings: false,
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function joinNames(names: string[], word = 'and'): string {
  if (names.length <= 1) {
    return names[0] ?? '';
  }
  return `${names.slice(0, -1).join(', ')} ${word} ${names[names.length - 1]}`;
}

const VIEW_KEY = 'stashboard.collectionView';

/** Which side of a performer's or studio's page you picked last. */
export type CollectionView = 'library' | 'catalog';

/** A pick storage couldn't save (private browsing): it lasts for this visit. */
let unsavedPick: CollectionView | null = null;
/** The last pick this visit, for when storage can't be read at all. */
let lastPick: CollectionView | null = null;

export function lastCollectionView(): CollectionView {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    // What storage holds wins whenever it can be read.
    if (stored === 'library' || stored === 'catalog') {
      return stored;
    }
    return unsavedPick ?? 'catalog';
  } catch {
    return lastPick ?? 'catalog';
  }
}

export function rememberCollectionView(view: CollectionView): void {
  lastPick = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
    unsavedPick = null;
  } catch {
    unsavedPick = view;
  }
}
