import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { fetchWithTimeout } from '../fetch-with-timeout';
import {
  describeErrorResponse,
  ProviderResponseError,
  readResponseText,
} from '../provider-response';
import { fileNameFrom, looksLikeNzb } from '../prowlarr/prowlarr.adapter';

/** nzbporn's Newznab API: the address its settings start with. */
export const NZBPORN_API_URL = 'https://api.nzbporn.org';

export interface NzbpornAdapterBaseConfig {
  baseUrl: string;
  apiKey?: string | null;
}

/** One release as nzbporn lists it. */
export interface NzbpornRelease {
  /** nzbporn's id for it: what an NZB is fetched by. */
  id: string;
  title: string;
  /** Bytes, when nzbporn says. */
  size: number | null;
  /** ISO time it was posted, when nzbporn says. */
  postedAt: string | null;
  /** Its category's name, like "XXX/x264". */
  category: string | null;
  /** Where its NZB is served (carries the API key, so stays on the server). */
  nzbUrl: string | null;
}

export interface NzbpornPage {
  releases: NzbpornRelease[];
  /** How many there are in all, when nzbporn says. */
  total: number | null;
}

/** nzbporn's own top category: everything it has. */
export const NZBPORN_ALL_CATEGORY = 6000;

const LIST_TIMEOUT_MS = 30_000;
const NZB_TIMEOUT_MS = 60_000;
const MAX_NZB_BYTES = 50 * 1024 * 1024;
/** What an nzbporn release id may be: no slashes, no query. */
const RELEASE_ID = /^[A-Za-z0-9_.-]{1,128}$/;

/**
 * nzbporn's Newznab API: lists and searches its releases, and hands over
 * their NZBs. The API key goes in the query, as Newznab has it; it's never
 * logged.
 */
@Injectable()
export class NzbpornAdapter {
  private readonly logger = new Logger(NzbpornAdapter.name);

  /** The key works: a one-result search answers without an error. */
  async testConnection(config: NzbpornAdapterBaseConfig): Promise<void> {
    await this.list(config, { limit: 1 });
  }

  /** The newest releases, or those whose name has the words searched. */
  async list(
    config: NzbpornAdapterBaseConfig,
    options: {
      query?: string;
      category?: number;
      offset?: number;
      limit?: number;
    } = {},
  ): Promise<NzbpornPage> {
    const params = new URLSearchParams({
      t: 'search',
      cat: String(options.category ?? NZBPORN_ALL_CATEGORY),
      limit: String(options.limit ?? 50),
      offset: String(options.offset ?? 0),
    });
    const query = options.query?.trim();
    if (query) {
      params.set('q', query);
    }
    const body = await this.call(config, params, LIST_TIMEOUT_MS);
    return parseNewznabPage(body);
  }

  /**
   * A release's NZB. Fetched from the link nzbporn listed it with when
   * that's on nzbporn's own address, else by its id.
   */
  async fetchNzb(
    config: NzbpornAdapterBaseConfig,
    release: { id: string; nzbUrl?: string | null },
  ): Promise<{ content: Uint8Array; fileName: string | null }> {
    const url = this.nzbUrlFor(config, release);
    let response: Response;
    try {
      response = await fetchWithTimeout(
        url.toString(),
        {
          method: 'GET',
          headers: { Accept: 'application/x-nzb, */*' },
          redirect: 'follow',
        },
        NZB_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Fetching an NZB from nzbporn failed: ${messageOf(error)}`,
      );
      throw new BadGatewayException(
        isAbort(error)
          ? 'nzbporn took too long to hand over the NZB.'
          : 'Couldn’t reach nzbporn for the NZB.',
      );
    }
    if (!response.ok) {
      const message = await describeErrorResponse(response, 'nzbporn');
      this.logger.warn(`nzbporn NZB download: ${message}`);
      throw new BadGatewayException(
        `nzbporn couldn’t hand over the NZB: ${message}`,
      );
    }
    let content: Uint8Array;
    try {
      content = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new BadGatewayException(
        'The connection to nzbporn dropped while fetching the NZB.',
      );
    }
    if (content.byteLength > MAX_NZB_BYTES || !looksLikeNzb(content)) {
      // Newznab answers a bad key or a gone release with an <error>, not 4xx.
      const error = newznabError(
        new TextDecoder('utf-8', { fatal: false }).decode(
          content.subarray(0, 2048),
        ),
      );
      this.logger.warn(
        `nzbporn didn't send an NZB file (${content.byteLength} bytes)${error ? `: ${error}` : ''}.`,
      );
      throw new BadGatewayException(
        error
          ? `nzbporn didn’t hand over the NZB: ${error}`
          : 'nzbporn didn’t send an NZB file. Try another release.',
      );
    }
    return {
      content,
      fileName: fileNameFrom(response.headers.get('content-disposition')),
    };
  }

  /**
   * The listed link when it's on nzbporn's own site (the API key added if
   * it lacks one), else the API's own fetch by id. Any other address is
   * refused: it'd be sent nzbporn's key.
   */
  private nzbUrlFor(
    config: NzbpornAdapterBaseConfig,
    release: { id: string; nzbUrl?: string | null },
  ): URL {
    const key = config.apiKey?.trim() ?? '';
    if (release.nzbUrl) {
      try {
        const listed = new URL(release.nzbUrl);
        if (
          (listed.protocol === 'https:' || listed.protocol === 'http:') &&
          sameSite(listed, config.baseUrl)
        ) {
          if (key && !listed.searchParams.has('apikey')) {
            listed.searchParams.set('apikey', key);
          }
          return listed;
        }
      } catch {
        // Fall back to fetching it by id.
      }
    }
    if (!RELEASE_ID.test(release.id)) {
      throw new BadGatewayException('That isn’t an nzbporn release.');
    }
    const url = apiUrl(config.baseUrl);
    url.search = new URLSearchParams({
      t: 'get',
      id: release.id,
      ...(key ? { apikey: key } : {}),
    }).toString();
    return url;
  }

  private async call(
    config: NzbpornAdapterBaseConfig,
    params: URLSearchParams,
    timeoutMs: number,
  ): Promise<string> {
    const url = apiUrl(config.baseUrl);
    const key = config.apiKey?.trim();
    if (key) {
      params.set('apikey', key);
    }
    url.search = params.toString();
    this.logger.debug(
      `nzbporn GET /api?t=${params.get('t')}&cat=${params.get('cat')}&offset=${params.get('offset')}${params.get('q') ? `&q=${params.get('q')}` : ''}`,
    );
    let response: Response;
    try {
      response = await fetchWithTimeout(
        url.toString(),
        { method: 'GET', headers: { Accept: 'application/xml, text/xml' } },
        timeoutMs,
      );
    } catch (error) {
      this.logger.warn(`nzbporn request failed: ${messageOf(error)}`);
      throw new BadGatewayException(
        isAbort(error)
          ? 'nzbporn took too long to answer.'
          : 'Couldn’t reach nzbporn. Check its address in Settings → Integrations.',
      );
    }
    if (!response.ok) {
      const message = await describeErrorResponse(response, 'nzbporn');
      this.logger.warn(`nzbporn: ${message}`);
      throw new BadGatewayException(message);
    }
    let body: string;
    try {
      body = await readResponseText(response, 'nzbporn');
    } catch (error) {
      throw new BadGatewayException(
        error instanceof ProviderResponseError
          ? error.message
          : 'nzbporn replied with something unreadable.',
      );
    }
    const error = newznabError(body);
    if (error) {
      this.logger.warn(`nzbporn refused the request: ${error}`);
      throw new BadGatewayException(
        /credential|api ?key/i.test(error)
          ? 'nzbporn refused the API key. Check it in Settings → Integrations.'
          : `nzbporn refused the request: ${error}`,
      );
    }
    if (!/<rss[\s>]/i.test(body)) {
      throw new BadGatewayException(
        'nzbporn replied with something that isn’t a release list. Check its address in Settings → Integrations.',
      );
    }
    return body;
  }
}

/** {baseUrl}/api, whatever path the address had. */
function apiUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api`;
  return url;
}

/**
 * Releases from a Newznab RSS answer. Each <item>'s title, id (its
 * newznab "guid" attribute, else the end of its <guid>), size, posting
 * time, category and NZB link.
 */
export function parseNewznabPage(body: string): NzbpornPage {
  const totalMatch = body.match(/<newznab:response\b[^>]*\btotal="(\d+)"/i);
  const releases: NzbpornRelease[] = [];
  for (const [, item] of body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const attrs = new Map<string, string>();
    for (const [, name, value] of item.matchAll(
      /<(?:newznab|nntmux):attr\b[^>]*\bname="([^"]*)"[^>]*\bvalue="([^"]*)"/gi,
    )) {
      if (!attrs.has(name.toLowerCase())) {
        attrs.set(name.toLowerCase(), decodeXml(value));
      }
    }
    const title = textOf(item, 'title');
    const guidText = textOf(item, 'guid');
    const id =
      attrs.get('guid') ??
      guidText?.split(/[/=]/).filter(Boolean).pop() ??
      null;
    if (!title || !id) {
      continue;
    }
    const enclosure = item.match(/<enclosure\b([^>]*)\/?>/i)?.[1] ?? '';
    const enclosureUrl = enclosure.match(/\burl="([^"]*)"/i)?.[1];
    const enclosureLength = enclosure.match(/\blength="(\d+)"/i)?.[1];
    const size = Number(attrs.get('size') ?? enclosureLength ?? NaN);
    const posted = textOf(item, 'pubDate');
    const postedAt = posted ? new Date(posted) : null;
    releases.push({
      id,
      title,
      size: Number.isFinite(size) && size > 0 ? size : null,
      postedAt:
        postedAt && !Number.isNaN(postedAt.getTime())
          ? postedAt.toISOString()
          : null,
      category: textOf(item, 'category'),
      nzbUrl:
        (enclosureUrl ? decodeXml(enclosureUrl) : null) ?? textOf(item, 'link'),
    });
  }
  return {
    releases,
    total: totalMatch ? Number(totalMatch[1]) : null,
  };
}

/** A Newznab <error> answer's description; null when it isn't one. */
export function newznabError(body: string): string | null {
  const match = body.match(/<error\b[^>]*\bdescription="([^"]*)"/i);
  return match ? decodeXml(match[1]).trim() || 'Unknown error' : null;
}

function textOf(xml: string, tag: string): string | null {
  const match = xml.match(
    new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'),
  );
  if (!match) {
    return null;
  }
  const raw = match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
  const text = decodeXml(raw).trim();
  return text || null;
}

function decodeXml(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (whole, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith('#x')) {
        return codePoint(parseInt(lower.slice(2), 16), whole);
      }
      if (lower.startsWith('#')) {
        return codePoint(parseInt(lower.slice(1), 10), whole);
      }
      return (
        { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? whole
      );
    },
  );
}

function codePoint(value: number, fallback: string): string {
  try {
    return String.fromCodePoint(value);
  } catch {
    return fallback;
  }
}

/** The same site as nzbporn's address: its host, or another under it. */
function sameSite(url: URL, baseUrl: string): boolean {
  try {
    const base = new URL(baseUrl).hostname.toLowerCase();
    const site = base.split('.').slice(-2).join('.');
    const host = url.hostname.toLowerCase();
    return host === base || host === site || host.endsWith(`.${site}`);
  } catch {
    return false;
  }
}

function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
