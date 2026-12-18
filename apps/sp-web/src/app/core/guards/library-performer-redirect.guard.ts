import { ActivatedRouteSnapshot, CanActivateFn, UrlTree } from '@angular/router';
import { Observable } from 'rxjs';
import { libraryCollectionRedirect } from './library-collection-redirect';

/**
 * A performer from a library scene: their catalog page (every scene they've
 * made, the ones you have marked, with sorting) when Stash links them to the
 * catalog, else their page in your library.
 */
export const libraryPerformerRedirectGuard: CanActivateFn = (
  route: ActivatedRouteSnapshot,
): Observable<UrlTree> => libraryCollectionRedirect('performer', route);
