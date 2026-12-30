import { IntegrationStatus, type IntegrationConfig } from '@prisma/client';
import type {
  DownloadClientKind,
  SabnzbdAdapterBaseConfig,
} from './sabnzbd.adapter';

/** The download clients, in the order one is picked when both are set up. */
export const DOWNLOAD_CLIENT_TYPES: readonly DownloadClientKind[] = [
  'SABNZBD',
  'NZBGET',
];

/** What reading the download client needs from Prisma (any client, or a mock). */
interface DownloadClientSource {
  integrationConfig: {
    findUnique(args: {
      where: { type: DownloadClientKind };
    }): Promise<IntegrationConfig | null>;
  };
}

/**
 * The download client Stashboard sends downloads to: SABnzbd or NZBGet,
 * whichever is turned on (SABnzbd when both are), once it passed its test.
 * A failed test leaves none, rather than the other one.
 * With `tested: false`, one that's saved counts even if its last test
 * failed (for the setup check, which says what's wrong). Null when there's
 * none, or when a read fails (never the next client instead).
 */
export async function readDownloadClientConfig(
  prisma: DownloadClientSource,
  options: { tested?: boolean } = {},
): Promise<SabnzbdAdapterBaseConfig | null> {
  // One at a time, SABnzbd first: NZBGet is only read when SABnzbd isn't
  // ready. A failed read stops here: taking the next client on a passing
  // error would check SABnzbd's downloads against NZBGet.
  for (const client of DOWNLOAD_CLIENT_TYPES) {
    let row: IntegrationConfig | null;
    try {
      row = await prisma.integrationConfig.findUnique({
        where: { type: client },
      });
    } catch {
      return null;
    }
    // The first one turned on is the one used. If its last test failed,
    // there's none until it's fixed or turned off: sends never move to the
    // other client on their own.
    const config = downloadClientConfigOf(client, row, { tested: false });
    if (config) {
      return options.tested === false ||
        row?.status === IntegrationStatus.CONFIGURED
        ? config
        : null;
    }
  }
  return null;
}

/** One saved download client's connection, or null when it can't be used. */
export function downloadClientConfigOf(
  client: DownloadClientKind,
  row: Pick<
    IntegrationConfig,
    'enabled' | 'status' | 'baseUrl' | 'apiKey' | 'config'
  > | null,
  options: { tested?: boolean } = {},
): SabnzbdAdapterBaseConfig | null {
  const baseUrl = row?.baseUrl?.trim();
  if (
    !row ||
    !row.enabled ||
    !baseUrl ||
    (options.tested !== false && row.status !== IntegrationStatus.CONFIGURED)
  ) {
    return null;
  }
  return {
    baseUrl,
    apiKey: row.apiKey,
    client,
    username: client === 'NZBGET' ? usernameOf(row.config) : null,
  };
}

/** NZBGet's username, kept in the integration's config. */
export function usernameOf(config: unknown): string | null {
  const username = (config as { username?: unknown } | null)?.username;
  return typeof username === 'string' && username.trim()
    ? username.trim()
    : null;
}
