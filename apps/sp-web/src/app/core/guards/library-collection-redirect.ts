import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, Router, UrlTree } from '@angular/router';
import { Observable, catchError, map, of, switchMap } from 'rxjs';
import { DiscoverService } from '../api/discover.service';
import { LocalLibraryService } from '../api/local-library.service';
import { CatalogBrowseService } from '../catalog/catalog-browse.service';
import {
  CatalogDetailsLoader,
  CollectionKind,
  LinkedCollection,
  findCatalogPage,
  lastCollectionView,
} from '../catalog/library-catalog-link';

/**
 * A performer or studio from a library scene: their catalog page (every scene,
 * the ones you have marked) when Stash links them to a catalog Stashboard can
 * show, else their page in your library. If you last switched to Your library
 * on one of these pages, that's where it opens.
 */
export function libraryCollectionRedirect(
  kind: CollectionKind,
  route: ActivatedRouteSnapshot,
): Observable<UrlTree> {
  const router = inject(Router);
  const local = inject(LocalLibraryService);
  const discover = inject(DiscoverService);
  const browse = inject(CatalogBrowseService);
  const id = route.paramMap.get('id') ?? '';
  const queryParams = route.queryParams;
  const libraryPage = router.createUrlTree([`/library/${kind}`, id], { queryParams });
  if (lastCollectionView() === 'library') {
    return of(libraryPage);
  }
  const collection: Observable<LinkedCollection> =
    kind === 'studio' ? local.studio(id) : local.performer(id);
  const load: CatalogDetailsLoader = (catalogId, provider) =>
    kind === 'studio'
      ? discover.getStudioDetails(catalogId, provider)
      : discover.getPerformerDetails(catalogId, provider);
  return collection.pipe(
    switchMap((found) => findCatalogPage(kind, found, load, () => browse.providers$())),
    // The catalog that had them, so their scenes come from it too.
    map((result) =>
      'page' in result
        ? router.createUrlTree([`/${kind}`, result.page.catalogId], {
            queryParams: result.page.provider
              ? { ...queryParams, provider: result.page.provider }
              : queryParams,
          })
        : libraryPage,
    ),
    catchError(() => of(libraryPage)),
  );
}
