import { BadGatewayException, Logger } from '@nestjs/common';
import { RuntimeHealthServiceKey } from '@prisma/client';
import { logReachable, logUnreachable } from '../../logging/outage';
import { RuntimeHealthService } from '../../runtime-health/runtime-health.service';
import { fetchWithTimeout } from '../fetch-with-timeout';
import {
  ProviderResponseError,
  readErrorResponse,
  readJsonResponse,
} from '../provider-response';
import { pauseCatalog, withCatalogSlot } from '../stashdb/catalog-rate-limit';
import { type StashdbAdapterBaseConfig } from '../stashdb/stashdb.types';

/**
 * How long a list or search is reused, like the stash-box catalogs'
 * (ANSWER_TTL_MS): short, so new scenes show up soon.
 */
const ANSWER_TTL_MS = 3 * 60_000;
/**
 * How long one scene, performer or studio is reused: their details barely
 * change, and pages ask for the same ones again and again.
 */
const ITEM_TTL_MS = 30 * 60_000;
/** One item by id: /scenes/{id}, /jav/{id}, /performers/{id}, /sites/{id}… */
const ITEM_PATH = /^\/(scenes|jav|performers|performer-sites|sites)\/[^/]+$/;
/** Answers kept at most; the oldest go first. */
const MAX_ANSWERS = 500;
/** After a 429, one more try only when ThePornDB asks to wait this long or less. */
const RETRY_AFTER_429_MAX_MS = 30_000;

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue>;

/** A request ThePornDB answered "not found" (404). */
export const NOT_FOUND = Symbol('not found');

/**
 * Talks to ThePornDB's REST API: the token, readable errors, waiting when
 * asked to (429, Retry-After), an answer cache (lists for minutes, single
 * items for half an hour), and the catalog's runtime health.
 */
export class ThePornDbHttp {
  private readonly logger = new Logger('ThePornDB');
  private readonly answers = new Map<
    string,
    { at: number; ttl: number; body: unknown }
  >();
  private readonly asking = new Map<string, Promise<unknown>>();

  constructor(private readonly runtimeHealthService: RuntimeHealthService) {}

  /** Exposed for tests. */
  protected now(): number {
    return Date.now();
  }

  /**
   * GETs a path. Resolves to NOT_FOUND on a 404; throws BadGatewayException
   * on anything else that isn't an answer. `track` false: a connection
   * check, asked afresh and not counted toward the catalog's health.
   */
  async get(
    config: StashdbAdapterBaseConfig,
    path: string,
    params: QueryParams = {},
    track = true,
  ): Promise<unknown> {
    const url = buildUrl(config.baseUrl, path, params);
    if (!track) {
      return this.send(config, url, track);
    }
    const key = `${url}\u0000${config.apiKey?.trim() ?? ''}`;
    const kept = this.answers.get(key);
    if (kept && this.now() - kept.at < kept.ttl) {
      return copyOf(kept.body);
    }
    let asked = this.asking.get(key);
    if (!asked) {
      const asking = this.send(config, url, track).finally(() => {
        if (this.asking.get(key) === asking) {
          this.asking.delete(key);
        }
      });
      asked = asking;
      this.asking.set(key, asking);
    }
    const body = await asked;
    this.answers.delete(key);
    this.answers.set(key, {
      at: this.now(),
      // "Not there" is asked again soon: it may be added.
      ttl:
        body !== NOT_FOUND && ITEM_PATH.test(url.pathname)
          ? ITEM_TTL_MS
          : ANSWER_TTL_MS,
      body,
    });
    while (this.answers.size > MAX_ANSWERS) {
      this.answers.delete(this.answers.keys().next().value as string);
    }
    return copyOf(body);
  }

  private async send(
    config: StashdbAdapterBaseConfig,
    url: URL,
    track: boolean,
  ): Promise<unknown> {
    const host = url.host;
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = config.apiKey?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const what = url.pathname;
    this.logger.verbose(`ThePornDB GET ${what}`);
    const request = () =>
      withCatalogSlot(host, () =>
        fetchWithTimeout(url, { method: 'GET', headers }),
      );

    let response: Response;
    try {
      response = await request();
      if (response.status === 429) {
        const wait = pauseCatalog(host, response.headers.get('retry-after'));
        this.logger.warn(
          `ThePornDB asked Stashboard to slow down (${what}); pausing requests to it for ${Math.ceil(wait / 1000)}s.`,
        );
        if (wait > RETRY_AFTER_429_MAX_MS) {
          throw new BadGatewayException(
            `ThePornDB asked Stashboard to slow down; try again in ${Math.ceil(wait / 1000)} seconds.`,
          );
        }
        response = await request();
      }
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      const message = `Failed to reach ThePornDB at ${host}: ${errorMessage(error)}`;
      logUnreachable(this.logger, `catalog ${url.origin}`, url.origin, message);
      if (track) {
        await this.reportFailure(config, message);
      }
      throw new BadGatewayException(message);
    }

    logReachable(
      this.logger,
      `catalog ${url.origin}`,
      url.origin,
      `ThePornDB at ${host}`,
    );

    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      if (track) {
        await this.reportSuccess(config);
      }
      return NOT_FOUND;
    }

    if (!response.ok) {
      const { message } = await readErrorResponse(response, 'ThePornDB');
      this.logger.warn(
        `ThePornDB answered ${response.status} to ${what}: ${message}`,
      );
      if (response.status === 429) {
        // Still too many: wait it out, without calling the catalog down.
        pauseCatalog(host, response.headers.get('retry-after'));
      } else if (track && response.status !== 422) {
        // 422 is a search ThePornDB doesn't take, not ThePornDB failing.
        await this.reportFailure(config, message);
      }
      throw new BadGatewayException(
        response.status === 401 || response.status === 403
          ? `ThePornDB refused the API token (${response.status}). Check it in Settings → Integrations.`
          : message,
      );
    }

    try {
      const body = await readJsonResponse<unknown>(response, 'ThePornDB');
      if (track) {
        await this.reportSuccess(config);
      }
      return body ?? {};
    } catch (error) {
      if (!(error instanceof ProviderResponseError)) {
        throw error;
      }
      if (track) {
        await this.reportFailure(config, error.message);
      }
      throw new BadGatewayException(error.message);
    }
  }

  async reportSuccess(config: StashdbAdapterBaseConfig): Promise<void> {
    try {
      if (await this.runtimeHealthService.isMainCatalog(config.baseUrl)) {
        await this.runtimeHealthService.recordSuccess(
          RuntimeHealthServiceKey.CATALOG,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Failed to record catalog runtime recovery: ${errorMessage(error)}`,
      );
    }
  }

  async reportFailure(
    config: StashdbAdapterBaseConfig,
    error: unknown,
  ): Promise<void> {
    try {
      if (await this.runtimeHealthService.isMainCatalog(config.baseUrl)) {
        await this.runtimeHealthService.recordFailure(
          RuntimeHealthServiceKey.CATALOG,
          error,
        );
      }
    } catch (reportingError) {
      this.logger.warn(
        `Failed to record catalog runtime failure: ${errorMessage(reportingError)}`,
      );
    }
  }
}

/** A copy callers may change; NOT_FOUND stays itself. */
function copyOf(body: unknown): unknown {
  return body === NOT_FOUND ? body : structuredClone(body);
}

/** The API address plus a path and its query (empty values left out). */
export function buildUrl(
  baseUrl: string,
  path: string,
  params: QueryParams,
): URL {
  const base = new URL(baseUrl.trim());
  const prefix = base.pathname.replace(/\/+$/, '');
  base.pathname = `${prefix}/${path.replace(/^\/+/, '')}`;
  base.search = '';
  for (const [name, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') {
      continue;
    }
    base.searchParams.set(
      name,
      typeof value === 'boolean' ? (value ? '1' : '0') : String(value),
    );
  }
  return base;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const detail =
      cause instanceof Error && cause.message ? ` (${cause.message})` : '';
    return `${error.message || 'unknown error'}${detail}`;
  }
  return 'unknown error';
}
