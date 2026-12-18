import { ActivatedRouteSnapshot, CanActivateFn, UrlTree } from '@angular/router';
import { Observable } from 'rxjs';
import { libraryCollectionRedirect } from './library-collection-redirect';

/**
 * A studio from a library scene: its catalog page when Stash links it to the
 * catalog, else its page in your library.
 */
export const libraryStudioRedirectGuard: CanActivateFn = (
  route: ActivatedRouteSnapshot,
): Observable<UrlTree> => libraryCollectionRedirect('studio', route);
