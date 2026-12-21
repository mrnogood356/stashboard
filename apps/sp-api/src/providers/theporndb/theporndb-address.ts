/** ThePornDB's REST API: the address a ThePornDB catalog uses unless told otherwise. */
export const THEPORNDB_API_URL = 'https://api.theporndb.net';

/**
 * True for ThePornDB's REST API (api.theporndb.net), not its stash-box
 * GraphQL endpoint (theporndb.net/graphql), which can't list scenes and is
 * still used as a stash-box by the organizer.
 */
export function isThePornDbRestAddress(
  baseUrl: string | null | undefined,
): boolean {
  if (!baseUrl?.trim()) {
    return false;
  }
  try {
    const url = new URL(baseUrl.trim());
    const host = url.hostname.toLowerCase();
    return (
      (host === 'theporndb.net' || host.endsWith('.theporndb.net')) &&
      !/\/graphql\/?$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * The REST address to save for a ThePornDB catalog: the default when none
 * is given, and ThePornDB's site or stash-box address (theporndb.net,
 * theporndb.net/graphql, as Stash has it) turned into its API's.
 */
export function normalizeThePornDbAddress(
  baseUrl: string | null | undefined,
): string {
  const trimmed = baseUrl?.trim();
  if (!trimmed) {
    return THEPORNDB_API_URL;
  }
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (host === 'theporndb.net' || host === 'www.theporndb.net') {
      return THEPORNDB_API_URL;
    }
    if (
      host.endsWith('.theporndb.net') &&
      /\/graphql\/?$/i.test(url.pathname)
    ) {
      url.pathname = url.pathname.replace(/\/graphql\/?$/i, '') || '/';
      return url.toString().replace(/\/$/, '');
    }
  } catch {
    // Not an address: saved as typed, and the test says what's wrong.
  }
  return trimmed;
}
