import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { AuthService } from '../api/auth.service';
import { loginUrl, safeReturnTo } from '../auth/login-return';
import { isUnreachableError, unreachableUrl } from '../network/unreachable';

export const requireAuthenticatedGuard: CanActivateFn = (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return authService.refreshStatus().pipe(
    map((status) => {
      if (status.bootstrapRequired) {
        return router.createUrlTree(['/bootstrap']);
      }

      return status.authenticated ? true : loginUrl(router, state.url);
    }),
    catchError((error: unknown) =>
      of(
        isUnreachableError(error) ? unreachableUrl(router, state.url) : loginUrl(router, state.url),
      ),
    ),
  );
};

export const loginOnlyWhenLoggedOutGuard: CanActivateFn = (route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return authService.refreshStatus().pipe(
    map((status) => {
      if (status.bootstrapRequired) {
        return router.createUrlTree(['/bootstrap']);
      }

      // Signed in already: on to where the link was going.
      return status.authenticated
        ? router.parseUrl(safeReturnTo(route.queryParamMap.get('returnTo')))
        : true;
    }),
    // Nothing to sign in to while Stashboard can't be reached.
    catchError((error: unknown) =>
      of(isUnreachableError(error) ? unreachableUrl(router, state.url) : true),
    ),
  );
};

export const bootstrapOnlyWhenRequiredGuard: CanActivateFn = (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return authService.refreshStatus().pipe(
    map((status) => {
      if (status.bootstrapRequired) {
        return true;
      }

      return status.authenticated ? router.createUrlTree(['/']) : router.createUrlTree(['/login']);
    }),
    // Nothing to sign in to while Stashboard can't be reached.
    catchError((error: unknown) =>
      of(isUnreachableError(error) ? unreachableUrl(router, state.url) : true),
    ),
  );
};
