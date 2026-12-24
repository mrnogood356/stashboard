import { Router, UrlTree } from '@angular/router';

/** Pages it makes no sense to come back to after signing in. */
const NO_RETURN = ['/login', '/bootstrap', '/unreachable'];

/**
 * Where to go after signing in: the page you were sent away from, when it's
 * one of this app's own (a path, never another site), else Home.
 */
export function safeReturnTo(value: string | null | undefined): string {
  const target = value?.trim() ?? '';
  if (
    !target.startsWith('/') ||
    target.startsWith('//') ||
    target.includes('\\') ||
    target.length > 2000 ||
    NO_RETURN.includes(routePath(target))
  ) {
    return '/';
  }
  return target;
}

/**
 * The page a path opens, as the router reads it: without its query,
 * fragment or matrix parameters, its escapes decoded and no trailing slash
 * ("/%6Cogin;x=1#top" is "/login").
 */
function routePath(target: string): string {
  const path = target.split(/[?#]/, 1)[0];
  const segments = path.split('/').map((segment) => {
    const bare = segment.split(';', 1)[0];
    try {
      return decodeURIComponent(bare);
    } catch {
      return bare;
    }
  });
  return segments.join('/').replace(/\/+$/, '') || '/';
}

/** The sign-in page, remembering where you were (Home needs no reminder). */
export function loginUrl(router: Router, from: string | null | undefined): UrlTree {
  const returnTo = safeReturnTo(from);
  return returnTo === '/'
    ? router.createUrlTree(['/login'])
    : router.createUrlTree(['/login'], { queryParams: { returnTo } });
}
