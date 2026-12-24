import {
  BadGatewayException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { RuntimeHealthService } from '../../runtime-health/runtime-health.service';
import { fingerprintKey } from '../stash/fingerprints.util';
import {
  type StashdbAdapterBaseConfig,
  type StashdbAdapterSceneFeedConfig,
  type StashdbAdapterTrendingConfig,
  type StashdbFacet,
  type StashdbFavoriteResult,
  type StashdbMatchScene,
  type StashdbPendingScenesResult,
  type StashdbPerformerDetails,
  type StashdbPerformerFeedConfig,
  type StashdbPerformerFeedItem,
  type StashdbPerformerGender,
  type StashdbPerformerScenesConfig,
  type StashdbPerformersFeedResult,
  type StashdbScene,
  type StashdbSceneDetails,
  type StashdbSceneFacets,
  type StashdbSceneFacetsConfig,
  type StashdbSceneFeedSort,
  type StashdbSceneFingerprints,
  type StashdbSceneImage,
  type StashdbSceneMetadata,
  type StashdbScenePerformer,
  type StashdbSceneUrl,
  type StashdbSortDirection,
  type StashdbStudioDetails,
  type StashdbStudioFeedItem,
  type StashdbStudioOption,
  type StashdbStudiosFeedConfig,
  type StashdbStudiosFeedResult,
  type StashdbTagOption,
  type StashdbTagSearchConfig,
  type StashdbTrendingScenesResult,
} from '../stashdb/stashdb.types';
import { NOT_FOUND, type QueryParams, ThePornDbHttp } from './theporndb-http';

/** ThePornDB answers at most this many items a page. */
export const THEPORNDB_PAGE_SIZE = 25;
/** A list asked for in bigger pages takes at most this many requests. */
const MAX_REQUESTS_PER_LIST = 4;
/** Scenes looked at for a performer's or studio's categories, at most. */
const MAX_FACET_SCENES = 100;
/** Fingerprints looked up per local file, at most (one request each). */
const MAX_HASHES_PER_GROUP = 4;
/**
 * A scene's fingerprints from a list are kept this long: as long as a scene's
 * own page is (the HTTP layer's item cache), since they're the same.
 */
const LISTED_HASHES_TTL_MS = 30 * 60_000;
/** Scenes whose listed fingerprints are kept, at most (the oldest go first). */
const LISTED_HASHES_MAX = 5_000;
/** Below this, a duration is a placeholder ThePornDB sometimes has (like 1). */
const MIN_REAL_DURATION_SECONDS = 30;

type Row = Record<string, unknown>;

interface Listing {
  rows: Row[];
  total: number;
}

/** A full movie on ThePornDB, as opposed to a scene. */
export interface ThePornDbMovie {
  /** ThePornDB's UUID, which Whisparr adds the movie by (`tpdbid:<id>`). */
  id: string;
  title: string;
  /** Release date, YYYY-MM-DD. */
  date: string | null;
  studioId: string | null;
  studioName: string | null;
  /** The front of the box, upright. */
  coverUrl: string | null;
  /** A wide picture, for the page's banner. */
  imageUrl: string | null;
  /** Seconds. */
  duration: number | null;
  performers: Array<{ id: string; name: string }>;
}

export interface ThePornDbMovieDetails extends ThePornDbMovie {
  description: string | null;
  /** The movie's page at its studio. */
  url: string | null;
  backCoverUrl: string | null;
  /** The movie's own page on ThePornDB, which only this movie has. */
  pageUrl: string | null;
  /** A video file at the studio, when ThePornDB has one. */
  trailerUrl: string | null;
  tagNames: string[];
  /** Its categories, with the ids the movie list filters by. */
  tags: Array<{ id: string; name: string }>;
}

export interface ThePornDbMovieListOptions {
  page: number;
  perPage: number;
  text?: string | null;
  studioIds?: readonly string[];
  /** ThePornDB category ids, which its filters take. */
  tagIds?: readonly string[];
  /** With several categories: any of them (OR) or all of them (AND). */
  tagMode?: 'AND' | 'OR';
  sort: StashdbSceneFeedSort;
  direction?: StashdbSortDirection;
}

/**
 * ThePornDB as a catalog, through its REST API (api.theporndb.net), answering
 * in the same shapes as the stash-box catalogs (StashdbAdapter), so every page
 * works the same. Scenes, performers and studios keep ThePornDB's UUIDs as
 * their ids; tags use ThePornDB's numeric ids, which its filters take.
 */
export class ThePornDbApi {
  readonly http: ThePornDbHttp;
  /** A performer's or site's numeric id, which ThePornDB's filters take, by UUID. */
  private readonly numericIds = new Map<string, number>();
  /**
   * Each listed scene's fingerprints, by id. A list already carries them,
   * the same as the scene's own page: checking a page of scenes against the
   * library then needs no request per scene, which ran into ThePornDB's
   * rate limit and made a page take 12 to 40 seconds (issue #182).
   */
  private readonly listedHashes = new Map<
    string,
    { keys: string[]; at: number }
  >();

  constructor(
    runtimeHealthService: RuntimeHealthService,
    http?: ThePornDbHttp,
  ) {
    this.http = http ?? new ThePornDbHttp(runtimeHealthService);
  }

  /** Exposed for tests: the time now, in milliseconds. */
  protected now(): number {
    return Date.now();
  }

  /** Exposed for tests: today's date (YYYY-MM-DD). */
  protected today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  // ---------- connection ----------

  async testConnection(config: StashdbAdapterBaseConfig): Promise<void> {
    await this.checkConnection(config, false);
  }

  async probeConnection(config: StashdbAdapterBaseConfig): Promise<void> {
    await this.checkConnection(config, true);
  }

  private async checkConnection(
    config: StashdbAdapterBaseConfig,
    track: boolean,
  ): Promise<void> {
    if (!config.apiKey?.trim()) {
      throw new BadRequestException(
        'ThePornDB needs an API token: make one at theporndb.net (your profile → API Tokens).',
      );
    }
    const body = await this.http.get(config, '/scenes', { per_page: 1 }, track);
    if (body === NOT_FOUND || !Array.isArray((body as Row)?.data)) {
      throw new BadGatewayException(
        `${config.baseUrl} didn't answer like ThePornDB's API. Its address is https://api.theporndb.net.`,
      );
    }
  }

  // ---------- scene lists ----------

  async getSceneFeed(
    config: StashdbAdapterSceneFeedConfig | StashdbAdapterTrendingConfig,
    sort: StashdbSceneFeedSort,
    direction: StashdbSortDirection = 'DESC',
  ): Promise<StashdbTrendingScenesResult> {
    const feed = config as Partial<StashdbAdapterSceneFeedConfig>;
    // ThePornDB keeps no favorites Stashboard can read for these lists.
    if (feed.favorites) {
      return { total: 0, scenes: [] };
    }
    const params: QueryParams = { orderBy: sceneOrder(sort, direction) };
    const text = feed.text?.trim().slice(0, 200);
    if (text) {
      params.q = text;
    }
    const tagIds = tagNumbers(feed.tagFilter?.tagIds ?? []);
    if (feed.tagFilter && tagIds.length === 0) {
      return { total: 0, scenes: [] };
    }
    addTags(params, tagIds, feed.tagFilter?.mode === 'AND');

    if (feed.releasedAfter) {
      params.date = feed.releasedAfter;
      params.date_operation = '>';
    }
    this.startToday(params);

    let listing = await this.sceneList(
      config,
      '/scenes',
      params,
      feed.studioIds ?? [],
      config.page,
      config.perPage,
    );
    // JAV is kept apart from other scenes: a code ("DBIF-001") finds its
    // scenes there.
    if (
      text &&
      isSceneCode(text) &&
      listing.rows.length === 0 &&
      listing.total === 0
    ) {
      listing = await this.sceneList(
        config,
        '/jav',
        params,
        feed.studioIds ?? [],
        config.page,
        config.perPage,
      );
    }
    return {
      total: listing.total,
      scenes: this.withoutFuture(listing.rows, params).map((row) =>
        toFeedScene(row, true),
      ),
    };
  }

  async getScenesForPerformer(
    config: StashdbPerformerScenesConfig,
  ): Promise<StashdbTrendingScenesResult> {
    if (config.onlyFavoriteStudios) {
      return { total: 0, scenes: [] };
    }
    const performerId = await this.performerNumericId(
      config,
      config.performerId,
    );
    if (performerId === null) {
      return { total: 0, scenes: [] };
    }
    const params: QueryParams = {
      performer_id: performerId,
      orderBy: sceneOrder(config.sort, config.direction ?? 'DESC'),
    };
    const tagIds = tagNumbers(config.tagIds ?? []);
    if ((config.tagIds ?? []).some((id) => id.trim()) && tagIds.length === 0) {
      return { total: 0, scenes: [] };
    }
    addTags(params, tagIds, false);
    this.startToday(params);
    const listing = await this.sceneList(
      config,
      '/scenes',
      params,
      config.studioIds ?? [],
      config.page,
      config.perPage,
    );
    return {
      total: listing.total,
      scenes: this.withoutFuture(listing.rows, params).map((row) =>
        toFeedScene(row, true),
      ),
    };
  }

  async getSceneFacets(
    config: StashdbSceneFacetsConfig,
  ): Promise<StashdbSceneFacets> {
    const params: QueryParams = { orderBy: 'recently_released' };
    if (config.performerId) {
      const id = await this.performerNumericId(config, config.performerId);
      if (id === null) {
        return { total: 0, scanned: 0, tags: [], studios: [] };
      }
      params.performer_id = id;
    } else if (config.studioId) {
      const id = await this.siteNumericId(config, config.studioId);
      if (id === null) {
        return { total: 0, scanned: 0, tags: [], studios: [] };
      }
      params.site_id = id;
      params.site_operation = 'Site/Parent/Network';
    }
    this.startToday(params);
    const limit = Math.min(config.maxScenes, MAX_FACET_SCENES);
    const listing = await this.list(config, '/scenes', params, 1, limit);
    const rows = this.withoutFuture(listing.rows, params);
    const tags = new Map<string, StashdbFacet>();
    const studios = new Map<string, StashdbFacet>();
    const add = (
      into: Map<string, StashdbFacet>,
      id: string | null,
      name: string | null,
    ) => {
      if (!id || !name) {
        return;
      }
      const facet = into.get(id) ?? { id, name, count: 0 };
      facet.count += 1;
      into.set(id, facet);
    };
    for (const row of rows) {
      for (const tag of rows_(row.tags)) {
        add(tags, idText(tag.id), text_(tag.name));
      }
      const site = row_(row.site);
      add(studios, text_(site?.uuid), text_(site?.name));
    }
    const ranked = (facets: Map<string, StashdbFacet>) =>
      [...facets.values()].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name),
      );
    return {
      total: listing.total,
      scanned: rows.length,
      tags: ranked(tags),
      studios: ranked(studios),
    };
  }

  /** New scenes waiting for approval: ThePornDB doesn't share those. */
  getPendingScenes(): Promise<StashdbPendingScenesResult> {
    return Promise.resolve({ total: 0, scenes: [] });
  }

  // ---------- tags ----------

  async searchTags(
    config: StashdbTagSearchConfig,
  ): Promise<StashdbTagOption[]> {
    const query = config.query.trim();
    if (!query) {
      return [];
    }
    const body = await this.http.get(config, '/tags', {
      q: query,
      per_page: THEPORNDB_PAGE_SIZE,
    });
    return dataRows(body).flatMap((tag) => {
      const id = idText(tag.id);
      const name = text_(tag.name);
      return id && name ? [{ id, name, description: null, aliases: [] }] : [];
    });
  }

  /** Each name's tag id (exact name, any case), keyed by the lowercase name. */
  async findTagIdsByNames(
    config: StashdbAdapterBaseConfig,
    names: readonly string[],
  ): Promise<Map<string, string | null>> {
    const found = new Map<string, string | null>();
    const wanted = [
      ...new Set(names.map((name) => name.trim()).filter(Boolean)),
    ];
    for (const name of wanted) {
      const key = name.toLowerCase();
      const options = await this.searchTags({ ...config, query: name });
      found.set(
        key,
        options.find((tag) => tag.name.toLowerCase() === key)?.id ?? null,
      );
    }
    return found;
  }

  /**
   * Which ids can be ThePornDB tags. It has no lookup by tag id, so any
   * numeric id counts; another catalog's (a UUID) doesn't.
   */
  existingTagIds(
    _config: StashdbAdapterBaseConfig,
    ids: readonly string[],
  ): Promise<Set<string>> {
    return Promise.resolve(
      new Set(ids.map((id) => id.trim()).filter((id) => /^\d+$/.test(id))),
    );
  }

  // ---------- one scene ----------

  async getSceneById(
    sceneId: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbSceneDetails> {
    const row = await this.sceneRow(config, sceneId);
    if (!row) {
      throw new NotFoundException(`Scene ${sceneId} not found in ThePornDB.`);
    }
    return toSceneDetails(row);
  }

  async getSceneMetadataByIds(
    sceneIds: string[],
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbSceneMetadata[]> {
    const result: StashdbSceneMetadata[] = [];
    for (const id of unique(sceneIds)) {
      const row = await this.sceneRow(config, id);
      if (row) {
        const scene = toSceneDetails(row);
        result.push({
          id: scene.id,
          title: scene.title,
          details: scene.details,
          imageUrl: scene.imageUrl,
          studioId: scene.studioId,
          studioName: scene.studioName,
          studioImageUrl: scene.studioImageUrl,
          releaseDate: scene.releaseDate,
          duration: scene.duration,
          performerNames: performerNamesOf(row),
        });
      }
    }
    return result;
  }

  async getSceneFingerprints(
    sceneId: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbSceneFingerprints | null> {
    const row = await this.sceneRow(config, sceneId);
    const id = text_(row?.id);
    if (!row || !id) {
      return null;
    }
    return {
      id,
      title: text_(row.title),
      studioName: text_(row_(row.site)?.name),
      date: text_(row.date),
      duration: durationOf(row),
      fingerprints: hashesOf(row).sort(
        (left, right) => right.submissions - left.submissions,
      ),
    };
  }

  async getFingerprintKeysByIds(
    config: StashdbAdapterBaseConfig,
    ids: string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    for (const id of unique(ids)) {
      // A scene a list showed lately: its fingerprints came with it.
      const listed = this.listedHashes.get(id);
      if (listed && this.now() - listed.at < LISTED_HASHES_TTL_MS) {
        result.set(id, listed.keys);
        continue;
      }
      const row = await this.sceneRow(config, id);
      if (!row) {
        continue;
      }
      result.set(id, fingerprintKeysOf(row));
    }
    return result;
  }

  /** Keeps the fingerprints of a list's scenes (rows that carry them). */
  private rememberListedHashes(rows: Row[]): void {
    const at = this.now();
    for (const row of rows) {
      const id = text_(row.id);
      // Only a row that has the field: one without it says nothing.
      if (!id || !Array.isArray(row.hashes)) {
        continue;
      }
      this.listedHashes.delete(id);
      this.listedHashes.set(id, { keys: fingerprintKeysOf(row), at });
    }
    while (this.listedHashes.size > LISTED_HASHES_MAX) {
      this.listedHashes.delete(this.listedHashes.keys().next().value as string);
    }
  }

  async getMatchScenesByIds(
    config: StashdbAdapterBaseConfig,
    ids: string[],
  ): Promise<StashdbMatchScene[]> {
    return [...(await this.getMatchScenesById(config, ids)).values()];
  }

  async getMatchScenesById(
    config: StashdbAdapterBaseConfig,
    ids: string[],
  ): Promise<Map<string, StashdbMatchScene>> {
    const result = new Map<string, StashdbMatchScene>();
    for (const id of unique(ids)) {
      const row = await this.sceneRow(config, id);
      const scene = row ? toMatchScene(row) : null;
      if (scene) {
        result.set(id, scene);
      }
    }
    return result;
  }

  /**
   * Scenes with a file fingerprint of each group (OSHASH or PHASH; ThePornDB
   * has no MD5 lookup). ThePornDB answers a lookup with its nearest scene,
   * so only a scene that really lists the hash counts.
   */
  async findScenesByFingerprints(
    config: StashdbAdapterBaseConfig,
    groups: Array<
      Array<{ hash: string; algorithm: 'PHASH' | 'OSHASH' | 'MD5' }>
    >,
    trackRuntimeHealth = true,
  ): Promise<StashdbMatchScene[][]> {
    const result: StashdbMatchScene[][] = [];
    for (const group of groups) {
      const found = new Map<string, StashdbMatchScene>();
      const prints = group
        .filter(
          (print) =>
            print.algorithm !== 'MD5' &&
            print.hash.trim() &&
            !/^0+$/.test(print.hash.trim()),
        )
        .slice(0, MAX_HASHES_PER_GROUP);
      for (const print of prints) {
        const hash = print.hash.trim().toLowerCase();
        const body = await this.http.get(
          config,
          `/scenes/hash/${encodeURIComponent(hash)}`,
          { type: print.algorithm },
          trackRuntimeHealth,
        );
        const row = body === NOT_FOUND ? null : row_((body as Row)?.data);
        if (
          !row ||
          !hashesOf(row).some(
            (known) =>
              known.hash.toLowerCase() === hash &&
              known.algorithm === print.algorithm,
          )
        ) {
          continue;
        }
        const scene = toMatchScene(row);
        if (scene) {
          found.set(scene.id, scene);
        }
      }
      result.push([...found.values()]);
    }
    return result;
  }

  async searchScenesByText(
    config: StashdbAdapterBaseConfig,
    term: string,
    limit = 8,
    trackRuntimeHealth = true,
  ): Promise<StashdbMatchScene[]> {
    const cleaned = term.trim().slice(0, 200);
    if (!cleaned) {
      return [];
    }
    const body = await this.http.get(
      config,
      '/scenes',
      {
        q: cleaned,
        orderBy: 'most_relevant',
        per_page: Math.min(Math.max(1, limit), THEPORNDB_PAGE_SIZE),
      },
      trackRuntimeHealth,
    );
    let rows = dataRows(body);
    if (rows.length === 0 && isSceneCode(cleaned)) {
      rows = dataRows(
        await this.http.get(
          config,
          '/jav',
          {
            q: cleaned,
            per_page: Math.min(Math.max(1, limit), THEPORNDB_PAGE_SIZE),
          },
          trackRuntimeHealth,
        ),
      );
    }
    return rows.flatMap((row) => {
      const scene = toMatchScene(row);
      return scene ? [scene] : [];
    });
  }

  // ---------- performers ----------

  async getPerformersFeed(
    config: StashdbPerformerFeedConfig,
  ): Promise<StashdbPerformersFeedResult> {
    if (config.favoritesOnly) {
      return { total: 0, performers: [] };
    }
    if (config.studioId?.trim()) {
      return this.performersOfStudio(config, config.studioId.trim());
    }
    const params: QueryParams = {
      orderBy: performerOrder(config.sort, config.direction ?? 'ASC'),
    };
    const name = config.name?.trim();
    if (name) {
      params.q = name;
      // Best matches first when searching by name.
      if (!config.sort) {
        params.orderBy = 'most_relevant';
      }
    }
    if (config.gender) {
      params.gender = genderParam(config.gender);
    }
    const listing = await this.list(
      config,
      '/performers',
      params,
      config.page,
      config.perPage,
    );
    return {
      total: listing.total,
      performers: listing.rows.flatMap((row) => {
        const item = toPerformerFeedItem(row);
        return item ? [item] : [];
      }),
    };
  }

  /**
   * ThePornDB can't list a studio's performers: they're taken from its newest
   * scenes instead, most seen first.
   */
  private async performersOfStudio(
    config: StashdbPerformerFeedConfig,
    studioId: string,
  ): Promise<StashdbPerformersFeedResult> {
    const siteId = await this.siteNumericId(config, studioId);
    if (siteId === null) {
      return { total: 0, performers: [] };
    }
    const params: QueryParams = {
      site_id: siteId,
      site_operation: 'Site/Parent/Network',
      orderBy: 'recently_released',
    };
    this.startToday(params);
    const scenes = await this.list(
      config,
      '/scenes',
      params,
      1,
      MAX_FACET_SCENES,
    );
    const seen = new Map<string, StashdbPerformerFeedItem>();
    for (const scene of this.withoutFuture(scenes.rows, params)) {
      for (const appearance of rows_(scene.performers)) {
        const performer = row_(appearance.parent) ?? appearance;
        const item = toPerformerFeedItem(performer);
        if (!item) {
          continue;
        }
        const known = seen.get(item.id);
        if (known) {
          known.sceneCount += 1;
        } else {
          seen.set(item.id, { ...item, sceneCount: 1 });
        }
      }
    }
    const name = config.name?.trim().toLowerCase();
    const all = [...seen.values()]
      .filter(
        (item) =>
          (!name || item.name.toLowerCase().includes(name)) &&
          (!config.gender || item.gender === config.gender),
      )
      .sort(
        (a, b) => b.sceneCount - a.sceneCount || a.name.localeCompare(b.name),
      );
    const start = (config.page - 1) * config.perPage;
    return {
      total: all.length,
      performers: all.slice(start, start + config.perPage),
    };
  }

  async getPerformerById(
    performerId: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbPerformerDetails> {
    const row = await this.performerRow(config, performerId);
    if (!row) {
      throw new NotFoundException(
        `Performer ${performerId} not found in ThePornDB.`,
      );
    }
    return toPerformerDetails(row);
  }

  favoritePerformer(): Promise<StashdbFavoriteResult> {
    return Promise.reject(noFavorites());
  }

  // ---------- studios ----------

  async getStudiosFeed(
    config: StashdbStudiosFeedConfig,
  ): Promise<StashdbStudiosFeedResult> {
    const params: QueryParams = {
      orderBy: studioOrder(config.sort, config.direction),
    };
    const name = config.name?.trim();
    if (name) {
      params.q = name;
    }
    if (config.favoritesOnly) {
      params.is_favourite = true;
    }
    const listing = await this.list(
      config,
      '/sites',
      params,
      config.page,
      config.perPage,
    );
    return {
      total: listing.total,
      studios: listing.rows.flatMap((row) => {
        const item = toStudioFeedItem(row);
        return item ? [item] : [];
      }),
    };
  }

  async getStudioById(
    studioId: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbStudioDetails> {
    const row = await this.siteRow(config, studioId);
    if (!row) {
      throw new NotFoundException(`Studio ${studioId} not found in ThePornDB.`);
    }
    const numericId = typeof row.id === 'number' ? row.id : null;
    const children = numericId
      ? await this.list(config, '/sites', { parent_id: numericId }, 1, 100)
      : { rows: [], total: 0 };
    return toStudioDetails(row, children.rows);
  }

  async searchStudios(
    queryText: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<StashdbStudioOption[]> {
    const query = queryText.trim();
    if (!query) {
      return [];
    }
    const body = await this.http.get(config, '/sites', {
      q: query,
      per_page: THEPORNDB_PAGE_SIZE,
    });
    return dataRows(body).flatMap((row) => {
      const id = text_(row.uuid);
      const name = text_(row.name);
      return id && name ? [{ id, name, childStudios: [] }] : [];
    });
  }

  favoriteStudio(): Promise<StashdbFavoriteResult> {
    return Promise.reject(noFavorites());
  }

  // ---------- movies ----------

  /**
   * One page of full movies (issue #193). Some studios only have movies,
   * like DBM Video. Search, studio and order work as they do for scenes,
   * and releases dated in the future are left out the same way.
   */
  async getMovies(
    config: StashdbAdapterBaseConfig,
    options: ThePornDbMovieListOptions,
  ): Promise<{ total: number; movies: ThePornDbMovie[] }> {
    const params: QueryParams = {
      orderBy: sceneOrder(options.sort, options.direction ?? 'DESC'),
    };
    const text = options.text?.trim().slice(0, 200);
    if (text) {
      params.q = text;
    }
    // Movies have the same categories as scenes, with the same ids.
    const tagIds = tagNumbers(options.tagIds ?? []);
    const asked = new Set(
      (options.tagIds ?? []).map((id) => id.trim()).filter((id) => id),
    );
    // A category ThePornDB doesn't have matches nothing: with none it knows,
    // or when all must match, no movie can.
    if (
      asked.size > 0 &&
      (tagIds.length === 0 ||
        (options.tagMode === 'AND' && tagIds.length < asked.size))
    ) {
      return { total: 0, movies: [] };
    }
    addTags(params, tagIds, options.tagMode === 'AND');
    // Some movies are dated years ahead (3024): whatever the order, only
    // ones released by today are listed.
    const today = this.today();
    params.date = today;
    params.date_operation = '<=';
    skipMissingLengths(params);
    const listing = await this.sceneList(
      config,
      '/movies',
      params,
      options.studioIds ?? [],
      options.page,
      options.perPage,
    );
    return {
      total: listing.total,
      movies: listing.rows.flatMap((row) => {
        const movie = isAfter(text_(row.date), today) ? null : toMovie(row);
        return movie ? [movie] : [];
      }),
    };
  }

  async getMovieById(
    movieId: string,
    config: StashdbAdapterBaseConfig,
  ): Promise<ThePornDbMovieDetails> {
    const id = movieId.trim();
    const body = isThePornDbId(id)
      ? await this.http.get(config, `/movies/${id}`)
      : NOT_FOUND;
    const row = body === NOT_FOUND ? null : row_((body as Row)?.data);
    const movie = row ? toMovie(row) : null;
    if (!row || !movie) {
      throw new NotFoundException(`Movie ${id} not found in ThePornDB.`);
    }
    return {
      ...movie,
      description: text_(row.description),
      url: text_(row.url),
      backCoverUrl: text_(row.back_image),
      pageUrl: tpdbMoviePage(text_(row.slug)),
      trailerUrl: httpUrl(row.trailer),
      tagNames: rows_(row.tags).flatMap((tag) => {
        const name = text_(tag.name);
        return name ? [name] : [];
      }),
      tags: rows_(row.tags).flatMap((tag) => {
        const id = idText(tag.id);
        const name = text_(tag.name);
        return id && name ? [{ id, name }] : [];
      }),
    };
  }

  // ---------- requests ----------

  /**
   * Some scenes are dated years ahead: a newest-first list starts today
   * (unless the caller already set a date filter).
   */
  private startToday(params: QueryParams): void {
    if (params.orderBy === 'recently_released' && params.date === undefined) {
      params.date = this.today();
      params.date_operation = '<=';
    }
    skipMissingLengths(params);
  }

  /** Also leaves out future-dated rows the date filter let through. */
  private withoutFuture(rows: Row[], params: QueryParams): Row[] {
    if (params.orderBy !== 'recently_released') {
      return rows;
    }
    const today = this.today();
    return rows.filter((row) => !isAfter(text_(row.date), today));
  }

  /**
   * One page of scenes from these studios (each with its own sites), or from
   * all. ThePornDB filters by one site at a time, so with several, their
   * lists are merged in the list's order: each studio's pages are read only
   * as far as the merged page needs, about one request per 25 scenes
   * shown, however many studios or how deep the page.
   */
  private async sceneList(
    config: StashdbAdapterBaseConfig,
    path: string,
    params: QueryParams,
    studioIds: readonly string[],
    page: number,
    perPage: number,
  ): Promise<Listing> {
    const studios = unique(studioIds);
    const siteParams = async (
      studioId: string,
    ): Promise<QueryParams | null> => {
      const siteId = await this.siteNumericId(config, studioId);
      return siteId === null
        ? null
        : { ...params, site_id: siteId, site_operation: 'Site/Parent/Network' };
    };
    if (studios.length === 0) {
      return this.list(config, path, params, page, perPage);
    }
    if (studios.length === 1) {
      const only = await siteParams(studios[0]);
      return only
        ? this.list(config, path, only, page, perPage)
        : { rows: [], total: 0 };
    }

    interface Cursor {
      params: QueryParams;
      next: number;
      buffer: Row[];
      done: boolean;
    }
    const cursors: Cursor[] = [];
    let total = 0;
    // A studio's list already has its sites' scenes (Site/Parent/Network):
    // a selected site under another selected studio would count them twice.
    const sites = await this.selectedSites(config, studios);
    const selected = new Set(sites.map((site) => site.id));
    const independent = sites.filter(
      (site) =>
        !site.above.some((above) => above !== site.id && selected.has(above)),
    );
    const refill = async (cursor: Cursor): Promise<void> => {
      while (cursor.buffer.length === 0 && !cursor.done) {
        const answer = await this.page(
          config,
          path,
          cursor.params,
          cursor.next,
        );
        if (cursor.next === 1) {
          total += answer.total;
        }
        cursor.buffer = answer.rows;
        cursor.done = answer.last;
        cursor.next += 1;
      }
    };
    for (const site of independent) {
      const cursor: Cursor = {
        params: {
          ...params,
          site_id: site.id,
          site_operation: 'Site/Parent/Network',
        },
        next: 1,
        buffer: [],
        done: false,
      };
      await refill(cursor);
      cursors.push(cursor);
    }

    const order = rowOrder(String(params.orderBy ?? ''));
    const size = Math.max(1, Math.floor(perPage));
    const start = (Math.max(1, Math.floor(page)) - 1) * size;
    const seen = new Set<string>();
    const rows: Row[] = [];
    let position = 0;
    while (position < start + size) {
      let best: Cursor | null = null;
      for (const cursor of cursors) {
        await refill(cursor);
        if (
          cursor.buffer.length > 0 &&
          (!best || order(cursor.buffer[0], best.buffer[0]) < 0)
        ) {
          best = cursor;
        }
      }
      if (!best) {
        // Every list ran out: what was found is the whole of it.
        total = position;
        break;
      }
      const row = best.buffer.shift() as Row;
      // A scene of a site two selected studios share counts once.
      const id = text_(row.id);
      if (id && seen.has(id)) {
        continue;
      }
      if (id) {
        seen.add(id);
      }
      if (position >= start) {
        rows.push(row);
      }
      position += 1;
    }
    // The page filled up just as every list ran out: the count is known too.
    // (Looking ahead takes a request only for a list whose page ran out, and
    // that page is the next one's anyway.)
    // Scenes already shown that are still waiting in another studio's list
    // don't count as more.
    if (position >= start + size) {
      for (const cursor of cursors) {
        for (;;) {
          await refill(cursor);
          const id = text_(cursor.buffer[0]?.id);
          if (!id || !seen.has(id)) {
            break;
          }
          cursor.buffer.shift();
        }
      }
      if (cursors.every((cursor) => cursor.buffer.length === 0)) {
        total = position;
      }
    }
    return { rows, total };
  }

  /** Each selected studio's site number, and the numbers of those above it. */
  private async selectedSites(
    config: StashdbAdapterBaseConfig,
    studioIds: readonly string[],
  ): Promise<Array<{ id: number; above: number[] }>> {
    const sites: Array<{ id: number; above: number[] }> = [];
    for (const studioId of studioIds) {
      const row = await this.siteRow(config, studioId);
      if (typeof row?.id !== 'number') {
        continue;
      }
      const above = [row.parent_id, row.network_id].filter(
        (value): value is number => typeof value === 'number',
      );
      if (!sites.some((site) => site.id === row.id)) {
        sites.push({ id: row.id, above });
      }
    }
    return sites;
  }

  /** One of ThePornDB's pages (at most 25), and whether it's the last. */
  private async page(
    config: StashdbAdapterBaseConfig,
    path: string,
    params: QueryParams,
    page: number,
  ): Promise<{ rows: Row[]; total: number; last: boolean; found: boolean }> {
    const body = await this.http.get(config, path, {
      ...params,
      page,
      per_page: THEPORNDB_PAGE_SIZE,
    });
    if (body === NOT_FOUND) {
      return { rows: [], total: 0, last: true, found: false };
    }
    const rows = dataRows(body);
    // A movie's fingerprints are never looked up as a scene's.
    if (path !== '/movies') {
      this.rememberListedHashes(rows);
    }
    const meta = row_((body as Row)?.meta);
    const total =
      typeof meta?.total === 'number'
        ? meta.total
        : (page - 1) * THEPORNDB_PAGE_SIZE +
          rows.length +
          (rows.length >= THEPORNDB_PAGE_SIZE ? 1 : 0);
    const lastPage = typeof meta?.last_page === 'number' ? meta.last_page : 0;
    return {
      rows,
      total,
      last: rows.length < THEPORNDB_PAGE_SIZE || page >= lastPage,
      found: true,
    };
  }

  /**
   * One page of `perPage` items, from ThePornDB's pages of at most 25: the
   * pages it covers are asked one after another, and cut to fit.
   */
  private async list(
    config: StashdbAdapterBaseConfig,
    path: string,
    params: QueryParams,
    page: number,
    perPage: number,
  ): Promise<Listing> {
    const size = Math.max(1, Math.floor(perPage));
    const start = (Math.max(1, Math.floor(page)) - 1) * size;
    const end = start + size;
    const first = Math.floor(start / THEPORNDB_PAGE_SIZE) + 1;
    const last = Math.min(
      Math.floor((end - 1) / THEPORNDB_PAGE_SIZE) + 1,
      first + MAX_REQUESTS_PER_LIST - 1,
    );
    const rows: Row[] = [];
    let total = 0;
    for (let current = first; current <= last; current += 1) {
      const answer = await this.page(config, path, params, current);
      // A later page that isn't there leaves the count an earlier one gave.
      if (!answer.found) {
        break;
      }
      total = answer.total;
      rows.push(...answer.rows);
      if (answer.last) {
        break;
      }
    }
    const offset = start - (first - 1) * THEPORNDB_PAGE_SIZE;
    return { rows: rows.slice(offset, offset + size), total };
  }

  private async sceneRow(
    config: StashdbAdapterBaseConfig,
    sceneId: string,
  ): Promise<Row | null> {
    const id = sceneId.trim();
    if (!isThePornDbId(id)) {
      return null;
    }
    const body = await this.http.get(config, `/scenes/${id}`);
    if (body !== NOT_FOUND) {
      return row_((body as Row)?.data);
    }
    // JAV scenes are only found under /jav.
    const jav = await this.http.get(config, `/jav/${id}`);
    return jav === NOT_FOUND ? null : row_((jav as Row)?.data);
  }

  private async performerRow(
    config: StashdbAdapterBaseConfig,
    performerId: string,
  ): Promise<Row | null> {
    const id = performerId.trim();
    if (!isThePornDbId(id)) {
      return null;
    }
    const body = await this.http.get(config, `/performers/${id}`);
    if (body !== NOT_FOUND) {
      return row_((body as Row)?.data);
    }
    // A scene can credit a site's performer that has no main performer.
    const site = await this.http.get(config, `/performer-sites/${id}`);
    return site === NOT_FOUND ? null : row_((site as Row)?.data);
  }

  private async siteRow(
    config: StashdbAdapterBaseConfig,
    siteId: string,
  ): Promise<Row | null> {
    const id = siteId.trim();
    if (!isThePornDbId(id)) {
      return null;
    }
    const body = await this.http.get(config, `/sites/${id}`);
    return body === NOT_FOUND ? null : row_((body as Row)?.data);
  }

  /** The number ThePornDB's scene filter takes for a performer. */
  private async performerNumericId(
    config: StashdbAdapterBaseConfig,
    performerId: string,
  ): Promise<number | null> {
    // Only a main performer's number: a site performer's (from
    // /performer-sites) is another kind of id the scene filter doesn't take.
    return this.numericIdOf(performerId, async () => {
      const id = performerId.trim();
      if (!isThePornDbId(id)) {
        return null;
      }
      const body = await this.http.get(config, `/performers/${id}`);
      const row = body === NOT_FOUND ? null : row_((body as Row)?.data);
      return typeof row?._id === 'number' ? row._id : null;
    });
  }

  /** The number ThePornDB's scene filter takes for a site. */
  private async siteNumericId(
    config: StashdbAdapterBaseConfig,
    siteId: string,
  ): Promise<number | null> {
    return this.numericIdOf(siteId, () =>
      this.siteRow(config, siteId).then((row) =>
        typeof row?.id === 'number' ? row.id : null,
      ),
    );
  }

  private async numericIdOf(
    uuid: string,
    look: () => Promise<number | null>,
  ): Promise<number | null> {
    const key = uuid.trim().toLowerCase();
    if (/^\d+$/.test(key)) {
      return Number(key);
    }
    const known = this.numericIds.get(key);
    if (known !== undefined) {
      return known;
    }
    const found = await look();
    if (found !== null) {
      if (this.numericIds.size > 5_000) {
        this.numericIds.clear();
      }
      this.numericIds.set(key, found);
    }
    return found;
  }
}

// ---------- mapping ----------

export function toFeedScene(row: Row, withTags = false): StashdbScene {
  const site = row_(row.site);
  const date = text_(row.date);
  return {
    id: text_(row.id) ?? '',
    title: text_(row.title) ?? 'Untitled scene',
    details: text_(row.description),
    imageUrl: sceneImageOf(row),
    studioId: text_(site?.uuid),
    studioName: text_(site?.name),
    studioImageUrl: text_(site?.logo) ?? text_(site?.favicon),
    date,
    releaseDate: date,
    productionDate: null,
    duration: durationOf(row),
    ...(withTags
      ? {
          tagIds: rows_(row.tags).flatMap((tag) => {
            const id = idText(tag.id);
            return id ? [id] : [];
          }),
          tagNames: rows_(row.tags).flatMap((tag) => {
            const name = text_(tag.name);
            return name ? [name] : [];
          }),
          performers: performersOf(row).map(({ id, name }) => ({ id, name })),
        }
      : {}),
  };
}

/** A movie row as a movie, or null without an id. */
export function toMovie(row: Row): ThePornDbMovie | null {
  const id = text_(row.id);
  if (!id) {
    return null;
  }
  const site = row_(row.site);
  const posters = row_(row.posters);
  const background = row_(row.background);
  const wide =
    text_(background?.large) ?? text_(background?.full) ?? text_(row.poster);
  return {
    id,
    title: text_(row.title) ?? 'Untitled movie',
    date: text_(row.date),
    studioId: text_(site?.uuid),
    studioName: text_(site?.name),
    coverUrl:
      text_(row.image) ??
      text_(row.poster_image) ??
      text_(posters?.large) ??
      wide,
    imageUrl: wide ?? text_(row.image),
    duration: durationOf(row),
    performers: performersOf(row).map(({ id: performerId, name }) => ({
      id: performerId,
      name,
    })),
  };
}

export function toSceneDetails(row: Row): StashdbSceneDetails {
  const scene = toFeedScene(row);
  const images: StashdbSceneImage[] = [];
  const background = row_(row.background);
  for (const [id, url] of [
    ['background', text_(background?.full) ?? text_(background?.large)],
    ['image', text_(row.image)],
    ['poster', text_(row.poster)],
  ] as const) {
    if (url && !images.some((image) => image.url === url)) {
      images.push({ id, url, width: null, height: null });
    }
  }
  const sourceUrls: StashdbSceneUrl[] = [];
  const studioUrl = text_(row.url);
  if (studioUrl) {
    sourceUrls.push({ url: studioUrl, type: 'STUDIO' });
  }
  for (const link of linksOf(row)) {
    if (!sourceUrls.some((entry) => entry.url === link)) {
      sourceUrls.push({ url: link, type: null });
    }
  }
  // Stash's ThePornDB links name a scene by its number, not its UUID.
  const numericId =
    typeof row._id === 'number' || typeof row._id === 'string'
      ? String(row._id).trim()
      : '';
  return {
    ...(numericId && numericId !== scene.id ? { otherIds: [numericId] } : {}),
    id: scene.id,
    title: scene.title,
    details: scene.details,
    imageUrl: scene.imageUrl,
    studioId: scene.studioId,
    studioName: scene.studioName,
    studioImageUrl: scene.studioImageUrl,
    releaseDate: scene.releaseDate,
    duration: scene.duration,
    performerNames: performerNamesOf(row),
    code: codeOf(row),
    images,
    studioIsFavorite: false,
    tags: rows_(row.tags).flatMap((tag) => {
      const id = idText(tag.id);
      const name = text_(tag.name);
      return id && name ? [{ id, name, description: null }] : [];
    }),
    performers: performersOf(row).map((performer): StashdbScenePerformer => ({
      id: performer.id,
      name: performer.name,
      gender: performer.gender,
      isFavorite: false,
      imageUrl: performer.imageUrl,
    })),
    sourceUrls,
  };
}

export function toMatchScene(row: Row): StashdbMatchScene | null {
  const id = text_(row.id);
  if (!id) {
    return null;
  }
  const site = row_(row.site);
  const siteId = text_(site?.uuid);
  const siteName = text_(site?.name);
  const studioUrl = text_(row.url);
  return {
    id,
    title: text_(row.title),
    code: codeOf(row),
    details: text_(row.description),
    director:
      rows_(row.directors)
        .map((director) => text_(director.name))
        .find(Boolean) ?? null,
    date: text_(row.date),
    duration: durationOf(row),
    imageUrl: sceneImageOf(row),
    studio:
      siteId && siteName
        ? {
            id: siteId,
            name: siteName,
            imageUrl: text_(site?.logo) ?? text_(site?.favicon),
          }
        : null,
    performers: performersOf(row).map((performer) => ({
      id: performer.id,
      name: performer.name,
      as: performer.as,
      disambiguation: performer.disambiguation,
      gender: performer.gender,
      imageUrl: performer.imageUrl,
    })),
    tags: rows_(row.tags).flatMap((tag) => {
      const tagId = idText(tag.id);
      const name = text_(tag.name);
      return tagId && name ? [{ id: tagId, name }] : [];
    }),
    urls: [...new Set([...(studioUrl ? [studioUrl] : []), ...linksOf(row)])],
  };
}

function toPerformerFeedItem(row: Row): StashdbPerformerFeedItem | null {
  const id = text_(row.id);
  const name = text_(row.name);
  if (!id || !name) {
    return null;
  }
  const extras = row_(row.extras) ?? row_(row.extra);
  return {
    id,
    name,
    gender: genderOf(extras?.gender),
    sceneCount: 0,
    isFavorite: false,
    imageUrl: text_(row.face) ?? text_(row.thumbnail) ?? text_(row.image),
  };
}

function toPerformerDetails(row: Row): StashdbPerformerDetails {
  const extras = row_(row.extras) ?? row_(row.extra) ?? {};
  const images: StashdbSceneImage[] = rows_(row.posters).flatMap((poster) => {
    const url = text_(poster.url);
    return url
      ? [{ id: idText(poster.id) ?? url, url, width: null, height: null }]
      : [];
  });
  const imageUrl =
    text_(row.image) ?? images[0]?.url ?? text_(row.face) ?? null;
  if (imageUrl && !images.some((image) => image.url === imageUrl)) {
    images.unshift({ id: 'image', url: imageUrl, width: null, height: null });
  }
  const birthDate = text_(extras.birthday);
  const deathDate = text_(extras.deathday);
  const { band, cup } = cupOf(text_(extras.cupsize));
  return {
    id: text_(row.id) ?? '',
    name: text_(row.name) ?? 'Unknown performer',
    disambiguation: text_(row.disambiguation),
    aliases: Array.isArray(row.aliases)
      ? row.aliases.filter(
          (alias): alias is string => typeof alias === 'string',
        )
      : [],
    gender: genderOf(extras.gender),
    birthDate,
    deathDate,
    age: ageOf(birthDate, deathDate),
    ethnicity: text_(extras.ethnicity),
    country: text_(extras.birthplace_code) ?? text_(extras.nationality),
    eyeColor: text_(extras.eye_colour),
    hairColor: text_(extras.hair_colour),
    height: centimetres(text_(extras.height)),
    cupSize: cup,
    bandSize: band,
    waistSize: numberOf(extras.waist),
    hipSize: numberOf(extras.hips),
    breastType:
      extras.fake_boobs === true
        ? 'FAKE'
        : extras.fake_boobs === false
          ? 'NATURAL'
          : null,
    careerStartYear: numberOf(extras.career_start_year),
    careerEndYear: numberOf(extras.career_end_year),
    deleted: false,
    mergedIds: [],
    mergedIntoId: null,
    isFavorite: false,
    createdAt: null,
    updatedAt: null,
    imageUrl,
    images,
  };
}

function toStudioFeedItem(row: Row): StashdbStudioFeedItem | null {
  const id = text_(row.uuid);
  const name = text_(row.name);
  if (!id || !name) {
    return null;
  }
  const parent = row_(row.parent);
  const parentId = text_(parent?.uuid);
  const parentName = text_(parent?.name);
  return {
    id,
    name,
    isFavorite: false,
    imageUrl: text_(row.logo) ?? text_(row.poster) ?? text_(row.favicon),
    parentStudio:
      parentId && parentName && parentId !== id
        ? { id: parentId, name: parentName }
        : null,
    childStudios: [],
  };
}

function toStudioDetails(row: Row, children: Row[]): StashdbStudioDetails {
  const id = text_(row.uuid) ?? '';
  const images: StashdbSceneImage[] = [];
  for (const [imageId, url] of [
    ['logo', text_(row.logo)],
    ['poster', text_(row.poster)],
    ['favicon', text_(row.favicon)],
  ] as const) {
    if (url) {
      images.push({ id: imageId, url, width: null, height: null });
    }
  }
  const site = text_(row.url);
  const parent = row_(row.parent);
  const parentId = text_(parent?.uuid);
  const parentName = text_(parent?.name);
  const parentUrl = text_(parent?.url);
  return {
    id,
    name: text_(row.name) ?? 'Unknown studio',
    aliases: [],
    deleted: false,
    isFavorite: false,
    createdAt: null,
    updatedAt: null,
    imageUrl: images[0]?.url ?? null,
    images,
    urls: site
      ? [
          {
            url: site,
            type: 'HOME',
            siteName: null,
            siteUrl: null,
            siteIcon: null,
          },
        ]
      : [],
    parentStudio:
      parentId && parentName && parentId !== id
        ? {
            id: parentId,
            name: parentName,
            aliases: [],
            isFavorite: false,
            urls: parentUrl
              ? [
                  {
                    url: parentUrl,
                    type: 'HOME',
                    siteName: null,
                    siteUrl: null,
                    siteIcon: null,
                  },
                ]
              : [],
          }
        : null,
    childStudios: children.flatMap((child) => {
      const childId = text_(child.uuid);
      const childName = text_(child.name);
      if (!childId || !childName || childId === id) {
        return [];
      }
      return [
        {
          id: childId,
          name: childName,
          aliases: [],
          deleted: false,
          isFavorite: false,
          createdAt: null,
          updatedAt: null,
          imageUrl: text_(child.logo) ?? text_(child.favicon),
        },
      ];
    }),
  };
}

interface ScenePerformer {
  id: string;
  name: string;
  as: string | null;
  disambiguation: string | null;
  gender: string | null;
  imageUrl: string | null;
}

/**
 * A scene's performers: the main performer when ThePornDB knows it (the one
 * its performer pages show), credited under the site's name for them.
 */
function performersOf(row: Row): ScenePerformer[] {
  const seen = new Set<string>();
  return rows_(row.performers).flatMap((appearance) => {
    const parent = row_(appearance.parent);
    const performer = parent ?? appearance;
    const id = text_(performer.id);
    const name = text_(performer.name);
    if (!id || !name || seen.has(id)) {
      return [];
    }
    seen.add(id);
    const credited = text_(appearance.name);
    const extras =
      row_(performer.extras) ?? row_(performer.extra) ?? row_(appearance.extra);
    return [
      {
        id,
        name,
        as: credited && credited !== name ? credited : null,
        disambiguation: text_(performer.disambiguation),
        gender: genderOf(extras?.gender),
        imageUrl:
          text_(performer.face) ??
          text_(performer.thumbnail) ??
          text_(appearance.face) ??
          text_(performer.image),
      },
    ];
  });
}

function performerNamesOf(row: Row): string[] {
  return performersOf(row).flatMap((performer) => [
    ...new Set([performer.name, performer.as].filter((n): n is string => !!n)),
  ]);
}

/** A scene's fingerprints as library match keys, each once. */
function fingerprintKeysOf(row: Row): string[] {
  const keys = hashesOf(row).flatMap((print) => {
    const key = fingerprintKey(print.algorithm, print.hash);
    return key ? [key] : [];
  });
  return [...new Set(keys)];
}

function hashesOf(row: Row): Array<{
  hash: string;
  algorithm: 'PHASH' | 'OSHASH' | 'MD5';
  submissions: number;
}> {
  return rows_(row.hashes).flatMap((entry) => {
    const hash = text_(entry.hash);
    const type = text_(entry.type)?.toUpperCase();
    if (
      !hash ||
      /^0+$/.test(hash) ||
      (type !== 'PHASH' && type !== 'OSHASH' && type !== 'MD5')
    ) {
      return [];
    }
    return [
      {
        hash,
        algorithm: type,
        submissions:
          typeof entry.submissions === 'number' ? entry.submissions : 0,
      },
    ];
  });
}

/** The scene's other pages ThePornDB lists (a StashDB page among them, say). */
function linksOf(row: Row): string[] {
  const links = row.links;
  const values: unknown[] = Array.isArray(links)
    ? links
    : links && typeof links === 'object'
      ? Object.values(links)
      : [];
  return values.flatMap((value) => {
    const url =
      typeof value === 'string' ? text_(value) : text_(row_(value)?.url);
    return url && /^https?:\/\//i.test(url) ? [url] : [];
  });
}

function sceneImageOf(row: Row): string | null {
  const background = row_(row.background);
  return (
    text_(background?.large) ??
    text_(background?.full) ??
    text_(row.image) ??
    text_(row.poster)
  );
}

/** Seconds, or null when ThePornDB has none or a placeholder (like 1). */
function durationOf(row: Row): number | null {
  const value = row.duration;
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_REAL_DURATION_SECONDS
    ? Math.round(value)
    : null;
}

function sceneOrder(
  sort: StashdbSceneFeedSort,
  direction: StashdbSortDirection,
): string {
  const newest = direction !== 'ASC';
  switch (sort) {
    case 'CREATED_AT':
      return newest ? 'recently_created' : 'former_created';
    case 'UPDATED_AT':
      return newest ? 'recently_updated' : 'former_updated';
    // Longest first, or shortest.
    case 'DURATION':
      return newest ? 'duration_desc' : 'duration_asc';
    // ThePornDB sorts neither by title nor by popularity: by date instead
    // (Stashboard doesn't offer these for it).
    case 'TITLE':
    case 'TRENDING':
    case 'POPULARITY':
    case 'DATE':
    default:
      return newest ? 'recently_released' : 'former_released';
  }
}

/** Sorts rows as ThePornDB's `orderBy` does, for merging lists. */
/**
 * Shortest first starts at a real length: ThePornDB keeps a missing one as 0
 * (or a few seconds), so the list would open on page after page of them.
 * Its duration filter takes an operation, though its docs don't say so.
 */
function skipMissingLengths(params: QueryParams): void {
  if (params.orderBy === 'duration_asc' && params.duration === undefined) {
    params.duration = MIN_REAL_DURATION_SECONDS;
    params.duration_operation = '>=';
  }
}

function rowOrder(orderBy: string): (a: Row, b: Row) => number {
  if (orderBy.startsWith('duration_')) {
    // Longest first (duration_desc) or shortest; one without a length last.
    const longest = orderBy === 'duration_desc';
    const length = (row: Row) =>
      typeof row.duration === 'number' && Number.isFinite(row.duration)
        ? row.duration
        : null;
    return (a, b) => {
      const left = length(a);
      const right = length(b);
      const byLength =
        left === null || right === null
          ? (left === null ? 1 : 0) - (right === null ? 1 : 0)
          : longest
            ? right - left
            : left - right;
      return byLength || (text_(a.id) ?? '').localeCompare(text_(b.id) ?? '');
    };
  }
  const field = orderBy.endsWith('_created')
    ? 'created'
    : orderBy.endsWith('_updated')
      ? 'last_updated'
      : 'date';
  const ascending = orderBy.startsWith('former_');
  return (a, b) => {
    const left = text_(a[field]) ?? '';
    const right = text_(b[field]) ?? '';
    const byField = ascending
      ? left.localeCompare(right)
      : right.localeCompare(left);
    return byField || (text_(a.id) ?? '').localeCompare(text_(b.id) ?? '');
  };
}

function performerOrder(
  sort: StashdbPerformerFeedConfig['sort'],
  direction: StashdbSortDirection,
): string {
  const ascending = direction === 'ASC';
  switch (sort) {
    case 'BIRTHDATE':
      return ascending ? 'reverse_birthed' : 'recently_birthed';
    case 'CREATED_AT':
      return ascending ? 'reverse_created' : 'recently_created';
    case 'UPDATED_AT':
      return ascending ? 'reverse_updated' : 'recently_updated';
    case 'SCENE_COUNT':
    case 'LAST_SCENE':
    case 'DEBUT':
      return 'most_relevant';
    case 'NAME':
    default:
      return ascending ? 'asc_name' : 'desc_name';
  }
}

function studioOrder(
  sort: StashdbStudiosFeedConfig['sort'],
  direction: StashdbSortDirection | undefined,
): string {
  switch (sort) {
    case 'CREATED_AT':
      return direction === 'ASC' ? 'reverse_created' : 'recently_created';
    case 'UPDATED_AT':
      return direction === 'ASC' ? 'reverse_updated' : 'recently_updated';
    case 'NAME':
    default:
      return direction === 'DESC' ? 'desc_name' : 'asc_name';
  }
}

/** ThePornDB's tag filter: tags[<id>]=…, all of them with tag_and. */
function addTags(params: QueryParams, tagIds: string[], all: boolean): void {
  for (const id of tagIds) {
    params[`tags[${id}]`] = id;
  }
  if (tagIds.length > 1) {
    params.tag_and = all;
  }
}

function tagNumbers(ids: readonly string[]): string[] {
  return [
    ...new Set(ids.map((id) => id.trim()).filter((id) => /^\d+$/.test(id))),
  ];
}

const GENDERS: Record<string, StashdbPerformerGender> = {
  male: 'MALE',
  female: 'FEMALE',
  'transgender male': 'TRANSGENDER_MALE',
  'transgender female': 'TRANSGENDER_FEMALE',
  'trans male': 'TRANSGENDER_MALE',
  'trans female': 'TRANSGENDER_FEMALE',
  intersex: 'INTERSEX',
  'non binary': 'NON_BINARY',
  'non-binary': 'NON_BINARY',
  unknown: 'UNKNOWN',
};

function genderOf(value: unknown): StashdbPerformerGender | null {
  const text = text_(value)?.toLowerCase().replace(/_/g, ' ');
  return text ? (GENDERS[text] ?? null) : null;
}

/** The gender filter as ThePornDB takes it: "Transgender Female". */
function genderParam(gender: StashdbPerformerGender): string {
  return gender
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** "34C" → band 34, cup "C". */
function cupOf(value: string | null): {
  band: number | null;
  cup: string | null;
} {
  const match = value ? /^(\d{2,3})\s*([A-Z]+)$/i.exec(value) : null;
  if (!match) {
    return { band: null, cup: value };
  }
  return { band: Number(match[1]), cup: match[2].toUpperCase() };
}

/** "175cm" → "175", as stash-box keeps heights. */
function centimetres(value: string | null): string | null {
  const match = value ? /^(\d{2,3})\s*cm$/i.exec(value) : null;
  return match ? match[1] : value;
}

function ageOf(birth: string | null, death: string | null): number | null {
  if (!birth || !/^\d{4}-\d{2}-\d{2}/.test(birth)) {
    return null;
  }
  const end =
    death && /^\d{4}-\d{2}-\d{2}/.test(death) ? new Date(death) : new Date();
  const start = new Date(birth);
  let age = end.getUTCFullYear() - start.getUTCFullYear();
  if (
    end.getUTCMonth() < start.getUTCMonth() ||
    (end.getUTCMonth() === start.getUTCMonth() &&
      end.getUTCDate() < start.getUTCDate())
  ) {
    age -= 1;
  }
  return age >= 0 && age < 130 ? age : null;
}

function noFavorites(): BadRequestException {
  return new BadRequestException(
    'Favorites on ThePornDB can’t be changed from Stashboard.',
  );
}

/**
 * The studio's code for a scene: its SKU, or for JAV (which has none) the
 * code its title starts with ("DBIF-001 - …"), else its id at the studio.
 */
function codeOf(row: Row): string | null {
  const sku = text_(row.sku);
  if (sku || text_(row.type)?.toUpperCase() !== 'JAV') {
    return sku;
  }
  const fromTitle = /^([a-z]{2,10}-\d{2,6}[a-z]?)\b/i.exec(
    text_(row.title) ?? '',
  );
  if (fromTitle) {
    return fromTitle[1].toUpperCase();
  }
  const external = text_(row.external_id);
  return external && isSceneCode(external) ? external.toUpperCase() : null;
}

/** One word of letters and digits with a digit in it, like "DBIF-001". */
export function isSceneCode(text: string): boolean {
  return /^[a-z]{2,10}-?\d{2,6}[a-z]?$/i.test(text.trim());
}

function isAfter(date: string | null, today: string): boolean {
  return !!date && date.slice(0, 10) > today;
}

/**
 * A UUID, as Stashboard keeps ThePornDB's items, or the number its stash-box
 * endpoint (and so Stash's links) uses for them; its API takes both.
 */
function isThePornDbId(value: string): boolean {
  return (
    /^\d{1,12}$/.test(value) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

function dataRows(body: unknown): Row[] {
  return body === NOT_FOUND ? [] : rows_((body as Row | null)?.data);
}

function rows_(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Row => !!entry && typeof entry === 'object',
      )
    : [];
}

function row_(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : null;
}

function text_(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** A web address, or null for anything else. */
function httpUrl(value: unknown): string | null {
  const url = text_(value);
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function idText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return text_(value);
}

function numberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

/** A movie's page on ThePornDB, from its slug; null without a usable one. */
function tpdbMoviePage(slug: string | null): string | null {
  return slug && /^[a-z0-9][a-z0-9-]*$/i.test(slug)
    ? `https://theporndb.net/movies/${slug}`
    : null;
}
