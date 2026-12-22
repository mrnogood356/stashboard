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
 * The REST address to save for a ThePornDB catalog: its API's, whatever was
 * typed. ThePornDB has one API, and Stashboard reaches it only at an address
 * isThePornDbRestAddress knows; any other would be sent to the stash-box
 * client. Another address of ThePornDB's API (another of its hosts) is kept.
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
    // Not an address at all: ThePornDB's is used.
  }
  return isThePornDbRestAddress(trimmed) ? trimmed : THEPORNDB_API_URL;
}
