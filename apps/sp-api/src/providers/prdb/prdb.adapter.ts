import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { fetchWithTimeout } from '../fetch-with-timeout';
import {
  describeErrorResponse,
  ProviderResponseError,
  readJsonResponse,
} from '../provider-response';

/** PRDB's API: the address its settings start with. */
export const PRDB_API_URL = 'https://api.prdb.net';

export interface PrdbAdapterBaseConfig {
  baseUrl: string;
  apiKey?: string | null;
}

/** A scene as PRDB has it, as much as a release's preview needs. */
export interface PrdbScene {
  id: string;
  title: string;
  studio: string | null;
  releaseDate: string | null;
  performers: string[];
  images: string[];
}

/** Release names PRDB is asked about at once; it takes up to 200. */
export const PRDB_BATCH = 200;

const TIMEOUT_MS = 30_000;

/**
 * PRDB's API, for previews of usenet releases: which scene a release name
 * is, and that scene's title, studio, cast and images. Its key goes in the
 * X-Api-Key header.
 */
@Injectable()
export class PrdbAdapter {
  private readonly logger = new Logger(PrdbAdapter.name);

  /** The key works and has API access: its request budget answers. */
  async testConnection(config: PrdbAdapterBaseConfig): Promise<void> {
    await this.call(config, 'GET', 'rate-limit');
  }

  /**
   * The scene each release name is, by name; a name PRDB can't tell for
   * sure (unmatched, or more than one scene) is left out.
   */
  async resolve(
    config: PrdbAdapterBaseConfig,
    releases: Array<{ title: string; size?: number | null }>,
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (let start = 0; start < releases.length; start += PRDB_BATCH) {
      const batch = releases.slice(start, start + PRDB_BATCH);
      const payload = await this.call(config, 'POST', 'releases/resolve', {
        releases: batch.map((release, index) => ({
          ref: String(index),
          title: release.title,
          ...(release.size && release.size > 0
            ? { sizeBytes: Math.round(release.size) }
            : {}),
        })),
      });
      const results = (payload as { results?: unknown } | null)?.results;
      if (!Array.isArray(results)) {
        continue;
      }
      for (const result of results) {
        const row = result as {
          ref?: unknown;
          status?: unknown;
          videoIds?: unknown;
        } | null;
        const release = batch[Number(row?.ref)];
        const ids = Array.isArray(row?.videoIds) ? row.videoIds : [];
        if (
          release &&
          row?.status === 'resolved' &&
          ids.length === 1 &&
          typeof ids[0] === 'string'
        ) {
          found.set(release.title, ids[0]);
        }
      }
    }
    return found;
  }

  /** Scenes by PRDB id; ids PRDB doesn't have are left out. */
  async scenes(
    config: PrdbAdapterBaseConfig,
    ids: string[],
  ): Promise<PrdbScene[]> {
    const scenes: PrdbScene[] = [];
    for (let start = 0; start < ids.length; start += PRDB_BATCH) {
      const payload = await this.call(config, 'POST', 'videos/batch', {
        ids: ids.slice(start, start + PRDB_BATCH),
      });
      const rows = Array.isArray(payload)
        ? payload
        : ((payload as { items?: unknown } | null)?.items ?? []);
      for (const row of Array.isArray(rows) ? rows : []) {
        const scene = toScene(row);
        if (scene) {
          scenes.push(scene);
        }
      }
    }
    return scenes;
  }

  private async call(
    config: PrdbAdapterBaseConfig,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const url = new URL(config.baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${path}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (config.apiKey?.trim()) {
      headers['X-Api-Key'] = config.apiKey.trim();
    }
    this.logger.debug(`PRDB ${method} /${path}`);
    let response: Response;
    try {
      response = await fetchWithTimeout(
        url.toString(),
        {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        },
        TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(`PRDB request to /${path} failed: ${messageOf(error)}`);
      throw new BadGatewayException(
        isAbort(error)
          ? 'PRDB took too long to answer.'
          : 'Couldn’t reach PRDB. Check its address in Settings → Integrations.',
      );
    }
    if (!response.ok) {
      const message = await describeErrorResponse(response, 'PRDB');
      this.logger.warn(`PRDB /${path}: ${message}`);
      throw new BadGatewayException(
        response.status === 401
          ? 'PRDB refused the API key. Check it in Settings → Integrations.'
          : response.status === 403
            ? 'PRDB says this account’s plan has no API access.'
            : response.status === 429
              ? 'PRDB’s request limit for this account is used up for now.'
              : message,
      );
    }
    try {
      return await readJsonResponse(response, 'PRDB');
    } catch (error) {
      throw new BadGatewayException(
        error instanceof ProviderResponseError
          ? error.message
          : 'PRDB replied with something unreadable.',
      );
    }
  }
}

function toScene(value: unknown): PrdbScene | null {
  const row = value as Record<string, unknown> | null;
  const id = typeof row?.id === 'string' ? row.id : null;
  const title = typeof row?.title === 'string' ? row.title.trim() : '';
  if (!id || !title) {
    return null;
  }
  const site = row?.site as { title?: unknown } | null | undefined;
  const actors = Array.isArray(row?.actors) ? row.actors : [];
  const images = Array.isArray(row?.images) ? row.images : [];
  return {
    id,
    title,
    studio: typeof site?.title === 'string' ? site.title : null,
    releaseDate:
      typeof row?.releaseDate === 'string'
        ? row.releaseDate.slice(0, 10)
        : null,
    performers: actors.flatMap((actor) => {
      const name = (actor as { name?: unknown } | null)?.name;
      return typeof name === 'string' && name.trim() ? [name.trim()] : [];
    }),
    images: images.flatMap((image) => {
      const url = (image as { url?: unknown } | null)?.url;
      return typeof url === 'string' && /^https:\/\//i.test(url) ? [url] : [];
    }),
  };
}

function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
