import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { RuntimeHealthService } from '../../runtime-health/runtime-health.service';
import { resetCatalogRateLimit } from '../stashdb/catalog-rate-limit';
import { StashdbAdapter } from '../stashdb/stashdb.adapter';
import {
  isThePornDbRestAddress,
  normalizeThePornDbAddress,
} from './theporndb-address';
import { isSceneCode } from './theporndb.api';

const SCENE_ID = '3a7562a0-5cf5-4b4a-a6d5-be35d3fd84b4';
const SITE_ID = '31307411-6255-4a6e-b119-23f2261284bc';
const PERFORMER_ID = 'b2208b9e-e4b1-47e7-ae9b-e45647ddc4fb';

function sceneRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SCENE_ID,
    _id: 11789276,
    title: 'The Perfect Christmas',
    type: 'Scene',
    description: 'A scene.',
    date: '2026-12-20',
    url: 'https://www.tabooheat.com/en/video/1',
    image: 'https://images.example.com/1.jpg',
    poster: 'https://thumb.theporndb.net/poster.jpg',
    background: {
      full: 'https://cdn.theporndb.net/bg-full.jpg',
      large: 'https://cdn.theporndb.net/bg-large.jpg',
    },
    duration: 1426,
    sku: null,
    external_id: '286782',
    site: {
      uuid: SITE_ID,
      id: 6046,
      name: 'Taboo Heat',
      logo: 'https://cdn.theporndb.net/logo.png',
      parent: { uuid: 'parent-uuid', id: 6847, name: 'Cory Chase Network' },
    },
    performers: [
      {
        id: 'site-performer-uuid',
        _id: 2371650,
        name: 'Amiee C',
        extra: { gender: 'Female' },
        face: 'https://thumb.theporndb.net/site-face.jpg',
        parent: {
          id: PERFORMER_ID,
          _id: 87133,
          name: 'Amiee Cambridge',
          disambiguation: null,
          extras: { gender: 'Female' },
          face: 'https://thumb.theporndb.net/face.jpg',
        },
      },
    ],
    tags: [
      { id: 895, uuid: 'tag-uuid', name: 'All Sex' },
      { id: 1139, uuid: 'tag-uuid-2', name: 'Pegging' },
    ],
    hashes: [
      { hash: '841f20f7c0bd9aea', type: 'PHASH', submissions: 30 },
      { hash: '0000000000000000', type: 'OSHASH', submissions: 1 },
      { hash: '37d75ffe946b82ab', type: 'OSHASH', submissions: 9 },
    ],
    links: [],
    ...overrides,
  };
}

function page(
  data: unknown[],
  meta: Partial<{ total: number; last_page: number }> = {},
) {
  return { data, meta: { total: data.length, last_page: 1, ...meta } };
}

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('ThePornDB catalog (REST)', () => {
  const tpdb = { baseUrl: 'https://api.theporndb.net', apiKey: 'token' };
  let adapter: StashdbAdapter;
  let runtimeHealthService: {
    recordSuccess: jest.Mock;
    recordFailure: jest.Mock;
    isMainCatalog: jest.Mock;
  };
  let originalFetch: typeof fetch;
  const fetchMock = jest.fn();
  /** Answers by path; unknown paths are 404s. */
  let routes: Record<string, (url: URL) => Response>;

  const asked = (): URL[] =>
    fetchMock.mock.calls.map(([input]) => new URL(String(input)));

  beforeAll(() => {
    originalFetch = global.fetch;
    Object.assign(global, { fetch: fetchMock });
  });

  afterAll(() => {
    Object.assign(global, { fetch: originalFetch });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    resetCatalogRateLimit();
    routes = {};
    fetchMock.mockImplementation((input: unknown) => {
      const url = new URL(String(input));
      const route = routes[url.pathname];
      return Promise.resolve(
        route ? route(url) : json({ message: 'not found' }, 404),
      );
    });
    runtimeHealthService = {
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      isMainCatalog: jest.fn().mockResolvedValue(true),
    };
    adapter = new StashdbAdapter(
      runtimeHealthService as unknown as RuntimeHealthService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('asks the REST API with the token, never the GraphQL endpoint', async () => {
    routes['/scenes'] = () => json(page([sceneRow()]));

    await adapter.testConnection(tpdb);

    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(input)).toBe('https://api.theporndb.net/scenes?per_page=1');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer token',
    );
    expect(runtimeHealthService.recordSuccess).not.toHaveBeenCalled();
  });

  it('needs a token to test the connection', async () => {
    await expect(
      adapter.testConnection({ baseUrl: tpdb.baseUrl }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists the newest scenes up to today, in pages of 25 whatever was asked', async () => {
    const rows = Array.from({ length: 25 }, (_, index) =>
      sceneRow({
        id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
      }),
    );
    routes['/scenes'] = () =>
      json(page(rows, { total: 10000, last_page: 400 }));
    const today = new Date().toISOString().slice(0, 10);

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 2,
      perPage: 40,
      sort: 'DATE',
    });

    // Items 40-79 are on ThePornDB's pages 2, 3 and 4.
    expect(asked().map((url) => url.searchParams.get('page'))).toEqual([
      '2',
      '3',
      '4',
    ]);
    const first = asked()[0];
    expect(first.searchParams.get('per_page')).toBe('25');
    expect(first.searchParams.get('orderBy')).toBe('recently_released');
    expect(first.searchParams.get('date')).toBe(today);
    expect(first.searchParams.get('date_operation')).toBe('<=');
    expect(result.total).toBe(10000);
    expect(result.scenes).toHaveLength(40);
    expect(result.scenes[0]).toMatchObject({
      title: 'The Perfect Christmas',
      studioId: SITE_ID,
      studioName: 'Taboo Heat',
      imageUrl: 'https://cdn.theporndb.net/bg-large.jpg',
      releaseDate: '2026-12-20',
      duration: 1426,
    });
  });

  it('leaves out a bogus duration', async () => {
    routes['/scenes'] = () => json(page([sceneRow({ duration: 1 })]));

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'DATE',
    });

    expect(result.scenes[0].duration).toBeNull();
  });

  it('filters by studio, tags and text with ThePornDB’s numeric ids', async () => {
    routes[`/sites/${SITE_ID}`] = () =>
      json({ data: { uuid: SITE_ID, id: 6046, name: 'Taboo Heat' } });
    routes['/scenes'] = () => json(page([sceneRow()]));

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'CREATED_AT',
      studioIds: [SITE_ID],
      tagFilter: { tagIds: ['1139', '895'], mode: 'AND' },
      text: 'christmas',
      includeTagNames: true,
    });

    const list = asked().find((url) => url.pathname === '/scenes')!;
    expect(list.searchParams.get('site_id')).toBe('6046');
    expect(list.searchParams.get('site_operation')).toBe('Site/Parent/Network');
    expect(list.searchParams.get('tags[1139]')).toBe('1139');
    expect(list.searchParams.get('tags[895]')).toBe('895');
    expect(list.searchParams.get('tag_and')).toBe('1');
    expect(list.searchParams.get('q')).toBe('christmas');
    expect(list.searchParams.get('orderBy')).toBe('recently_created');
    expect(list.searchParams.has('date')).toBe(false);
    expect(result.scenes[0].tagIds).toEqual(['895', '1139']);
    expect(result.scenes[0].performers).toEqual([
      { id: PERFORMER_ID, name: 'Amiee Cambridge' },
    ]);
  });

  it('merges the scenes of every selected studio, newest first', async () => {
    const OTHER_SITE = '41307411-6255-4a6e-b119-23f2261284bc';
    routes[`/sites/${SITE_ID}`] = () =>
      json({ data: { uuid: SITE_ID, id: 6046, name: 'Taboo Heat' } });
    routes[`/sites/${OTHER_SITE}`] = () =>
      json({ data: { uuid: OTHER_SITE, id: 7000, name: 'Other' } });
    const scene = (n: number, date: string) =>
      sceneRow({ id: `00000000-0000-4000-8000-00000000000${n}`, date });
    routes['/scenes'] = (url) =>
      url.searchParams.get('site_id') === '6046'
        ? json(page([scene(1, '2026-12-20'), scene(2, '2026-12-01')]))
        : json(page([scene(3, '2026-12-10'), scene(4, '2026-11-01')]));

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 3,
      sort: 'DATE',
      studioIds: [SITE_ID, OTHER_SITE],
    });

    const lists = asked().filter((url) => url.pathname === '/scenes');
    expect(lists.map((url) => url.searchParams.get('site_id'))).toEqual([
      '6046',
      '7000',
    ]);
    expect(result.total).toBe(4);
    expect(result.scenes.map((item) => item.releaseDate)).toEqual([
      '2026-12-20',
      '2026-12-10',
      '2026-12-01',
    ]);
  });

  it('lists the longest scenes first, merging studios by length too', async () => {
    const OTHER_SITE = '41307411-6255-4a6e-b119-23f2261284bc';
    routes[`/sites/${SITE_ID}`] = () =>
      json({ data: { uuid: SITE_ID, id: 6046, name: 'Taboo Heat' } });
    routes[`/sites/${OTHER_SITE}`] = () =>
      json({ data: { uuid: OTHER_SITE, id: 7000, name: 'Other' } });
    const scene = (n: number, duration: number | null) =>
      sceneRow({ id: `00000000-0000-4000-8000-00000000000${n}`, duration });
    routes['/scenes'] = (url) =>
      url.searchParams.get('site_id') === '6046'
        ? json(page([scene(1, 3600), scene(2, 1200)]))
        : json(page([scene(3, 2400), scene(4, null)]));

    const longest = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 4,
      sort: 'DURATION',
      direction: 'DESC',
      studioIds: [SITE_ID, OTHER_SITE],
    });

    expect(
      asked()
        .filter((url) => url.pathname === '/scenes')
        .map((url) => url.searchParams.get('orderBy')),
    ).toEqual(['duration_desc', 'duration_desc']);
    // Merged by length; one without a length last.
    expect(longest.scenes.map((item) => item.duration)).toEqual([
      3600,
      2400,
      1200,
      null,
    ]);

    await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 4,
      sort: 'DURATION',
      direction: 'ASC',
    });
    const shortest = asked().at(-1)!.searchParams;
    expect(shortest.get('orderBy')).toBe('duration_asc');
    // ThePornDB keeps a missing length as 0: shortest starts at a real one.
    expect(shortest.get('duration')).toBe('30');
    expect(shortest.get('duration_operation')).toBe('>=');
    // Longest needs no such floor: the missing ones are last already.
    expect(
      asked()
        .filter((url) => url.searchParams.get('orderBy') === 'duration_desc')
        .every((url) => !url.searchParams.has('duration')),
    ).toBe(true);
  });

  it('pages deep into the merged scenes of many studios, leaving none out', async () => {
    // Six studios, each with 30 scenes (two of ThePornDB's pages), dated so
    // that their lists interleave.
    const studios = Array.from(
      { length: 6 },
      (_, s) => `${s + 1}0000000-0000-4000-8000-000000000000`,
    );
    studios.forEach((uuid, s) => {
      routes[`/sites/${uuid}`] = () =>
        json({ data: { uuid, id: 100 + s, name: `Studio ${s}` } });
    });
    const dateOf = (s: number, n: number) => {
      const day = new Date(Date.UTC(2026, 11, 1) - (n * 6 + s) * 86_400_000);
      return day.toISOString().slice(0, 10);
    };
    routes['/scenes'] = (url) => {
      const s = Number(url.searchParams.get('site_id')) - 100;
      const pageNo = Number(url.searchParams.get('page'));
      const rows = Array.from({ length: 30 }, (_, n) =>
        sceneRow({
          id: `${s}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
          date: dateOf(s, n),
        }),
      ).slice((pageNo - 1) * 25, pageNo * 25);
      return json({ data: rows, meta: { total: 30, last_page: 2 } });
    };

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 3,
      perPage: 20,
      sort: 'DATE',
      studioIds: studios,
    });

    const all = studios
      .flatMap((_, s) => Array.from({ length: 30 }, (_, n) => dateOf(s, n)))
      .sort()
      .reverse();
    expect(result.total).toBe(180);
    expect(result.scenes.map((scene) => scene.releaseDate)).toEqual(
      all.slice(40, 60),
    );
    const asked_ = asked().filter((url) => url.pathname === '/scenes');
    expect(
      new Set(asked_.map((url) => url.searchParams.get('site_id'))).size,
    ).toBe(6);
    // Only the first pages were needed for scenes 40-59.
    expect(asked_.every((url) => url.searchParams.get('page') === '1')).toBe(
      true,
    );
  });

  it('counts a selected site under a selected studio once, past scene 100', async () => {
    const PARENT = 'a0000000-0000-4000-8000-000000000000';
    const CHILD = 'b0000000-0000-4000-8000-000000000000';
    const OTHER = 'c0000000-0000-4000-8000-000000000000';
    routes[`/sites/${PARENT}`] = () =>
      json({ data: { uuid: PARENT, id: 100, parent_id: null, name: 'P' } });
    routes[`/sites/${CHILD}`] = () =>
      json({ data: { uuid: CHILD, id: 101, parent_id: 100, name: 'C' } });
    routes[`/sites/${OTHER}`] = () =>
      json({ data: { uuid: OTHER, id: 200, network_id: null, name: 'O' } });
    // 70 scenes each: three of ThePornDB's pages. The parent's list already
    // has the child site's scenes.
    const dateOf = (site: number, n: number) =>
      new Date(
        Date.UTC(2026, 11, 1) - (n * 2 + (site === 200 ? 1 : 0)) * 86_400_000,
      )
        .toISOString()
        .slice(0, 10);
    routes['/scenes'] = (url) => {
      const site = Number(url.searchParams.get('site_id'));
      const pageNo = Number(url.searchParams.get('page'));
      const rows = Array.from({ length: 70 }, (_, n) =>
        sceneRow({
          id: `${site}00000-0000-4000-8000-${String(n).padStart(12, '0')}`,
          date: dateOf(site, n),
        }),
      ).slice((pageNo - 1) * 25, pageNo * 25);
      return json({ data: rows, meta: { total: 70, last_page: 3 } });
    };

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 6,
      perPage: 20,
      sort: 'DATE',
      studioIds: [PARENT, CHILD, OTHER],
    });

    const lists = asked().filter((url) => url.pathname === '/scenes');
    expect(lists.some((url) => url.searchParams.get('site_id') === '101')).toBe(
      false,
    );
    expect(result.total).toBe(140);
    const expected = [100, 200]
      .flatMap((site) => Array.from({ length: 70 }, (_, n) => dateOf(site, n)))
      .sort()
      .reverse()
      .slice(100, 120);
    expect(result.scenes.map((scene) => scene.releaseDate)).toEqual(expected);
  });

  it('gives the true total once the merged lists run out', async () => {
    const A = 'd0000000-0000-4000-8000-000000000000';
    const B = 'e0000000-0000-4000-8000-000000000000';
    routes[`/sites/${A}`] = () =>
      json({ data: { uuid: A, id: 300, name: 'A' } });
    routes[`/sites/${B}`] = () =>
      json({ data: { uuid: B, id: 400, name: 'B' } });
    // ThePornDB counts more than it lists here (a scene on both sites, say).
    routes['/scenes'] = () =>
      json({ data: [sceneRow()], meta: { total: 3, last_page: 1 } });

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'DATE',
      studioIds: [A, B],
    });

    expect(result.scenes).toHaveLength(1);
    expect(result.total).toBe(1);
  });

  it('gives the true total when the page fills just as the lists run out', async () => {
    const A = 'f1000000-0000-4000-8000-000000000000';
    const B = 'f2000000-0000-4000-8000-000000000000';
    routes[`/sites/${A}`] = () =>
      json({ data: { uuid: A, id: 500, name: 'A' } });
    routes[`/sites/${B}`] = () =>
      json({ data: { uuid: B, id: 600, name: 'B' } });
    // 10 scenes each, but each list reports 20.
    routes['/scenes'] = (url) => {
      const site = url.searchParams.get('site_id');
      return json({
        data: Array.from({ length: 10 }, (_, n) =>
          sceneRow({
            id: `${site}00000-0000-4000-8000-${String(n).padStart(12, '0')}`,
          }),
        ),
        meta: { total: 20, last_page: 1 },
      });
    };

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 20,
      sort: 'DATE',
      studioIds: [A, B],
    });

    expect(result.scenes).toHaveLength(20);
    expect(result.total).toBe(20);
  });

  it('keeps the count of an earlier page when a later one is not there', async () => {
    routes['/scenes'] = (url) =>
      url.searchParams.get('page') === '1'
        ? json({
            data: Array.from({ length: 25 }, (_, n) =>
              sceneRow({
                id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
              }),
            ),
            meta: { total: 50, last_page: 2 },
          })
        : json({ message: 'not found' }, 404);

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 40,
      sort: 'CREATED_AT',
    });

    expect(result.scenes).toHaveLength(25);
    expect(result.total).toBe(50);
  });

  it('gives the true total when the scenes left are ones already shown', async () => {
    const A = 'f3000000-0000-4000-8000-000000000000';
    const B = 'f4000000-0000-4000-8000-000000000000';
    routes[`/sites/${A}`] = () =>
      json({ data: { uuid: A, id: 700, name: 'A' } });
    routes[`/sites/${B}`] = () =>
      json({ data: { uuid: B, id: 800, name: 'B' } });
    // Both lists hold the same 24 scenes (a scene credited to both).
    routes['/scenes'] = () =>
      json({
        data: Array.from({ length: 24 }, (_, n) =>
          sceneRow({
            id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
          }),
        ),
        meta: { total: 24, last_page: 1 },
      });

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'DATE',
      studioIds: [A, B],
    });

    expect(result.scenes).toHaveLength(24);
    expect(result.total).toBe(24);
  });

  it('keeps future-dated scenes out of every newest-first list', async () => {
    const today = new Date().toISOString().slice(0, 10);
    routes[`/performers/${PERFORMER_ID}`] = () =>
      json({ data: { id: PERFORMER_ID, _id: 87133, name: 'Amiee' } });
    routes['/scenes'] = () =>
      json(
        page([
          sceneRow({ date: '2099-01-01' }),
          sceneRow({ id: '00000000-0000-4000-8000-000000000001' }),
        ]),
      );

    const byTitle = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'TITLE',
    });
    const performers = await adapter.getScenesForPerformer({
      ...tpdb,
      performerId: PERFORMER_ID,
      page: 1,
      perPage: 24,
      sort: 'DATE',
    });
    const facets = await adapter.getSceneFacets({
      ...tpdb,
      performerId: PERFORMER_ID,
      maxScenes: 50,
    });

    for (const url of asked().filter((item) => item.pathname === '/scenes')) {
      expect(url.searchParams.get('date')).toBe(today);
      expect(url.searchParams.get('date_operation')).toBe('<=');
    }
    expect(byTitle.scenes.map((item) => item.releaseDate)).toEqual([
      '2026-12-20',
    ]);
    expect(performers.scenes).toHaveLength(1);
    expect(facets.scanned).toBe(1);
  });

  it('lists no scenes for a performer known only on one site', async () => {
    routes['/performer-sites/7bbcbb93-726d-43e7-a00b-e8097b2c8273'] = () =>
      json({
        data: {
          id: '7bbcbb93-726d-43e7-a00b-e8097b2c8273',
          _id: 2797188,
          name: 'Candyxcolt',
        },
      });

    const performer = await adapter.getPerformerById(
      '7bbcbb93-726d-43e7-a00b-e8097b2c8273',
      tpdb,
    );
    const scenes = await adapter.getScenesForPerformer({
      ...tpdb,
      performerId: '7bbcbb93-726d-43e7-a00b-e8097b2c8273',
      page: 1,
      perPage: 24,
      sort: 'DATE',
    });

    expect(performer.name).toBe('Candyxcolt');
    // Its number is a site performer's, which the scene filter doesn't take.
    expect(scenes).toEqual({ total: 0, scenes: [] });
    expect(asked().some((url) => url.pathname === '/scenes')).toBe(false);
  });

  it('finds JAV by its code when the scene search has none', async () => {
    routes['/scenes'] = () => json(page([], { total: 0 }));
    routes['/jav'] = () =>
      json(
        page([
          sceneRow({
            type: 'JAV',
            title: 'DBIF-001 - Armored Angel',
            external_id: 'dbif-001',
          }),
        ]),
      );

    const result = await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'DATE',
      text: 'DBIF-001',
    });
    const found = await adapter.searchScenesByText(tpdb, 'DBIF-001');

    expect(result.scenes.map((scene) => scene.title)).toEqual([
      'DBIF-001 - Armored Angel',
    ]);
    expect(found[0].code).toBe('DBIF-001');
  });

  it('lists full movies apart from scenes, newest first up to today, by studio and text', async () => {
    const movieId = '3233969a-2ff0-42ae-9398-54dc699e4f2b';
    routes['/sites/' + SITE_ID] = () =>
      json({ data: { uuid: SITE_ID, id: 8438, name: 'DBM Video' } });
    routes['/movies'] = () =>
      json(
        page(
          [
            sceneRow({
              id: movieId,
              type: 'Movie',
              title: 'Gören: Gefügig Und Geil',
              image: 'https://movieassets.example.com/front.jpg',
              duration: 5431,
            }),
          ],
          { total: 5477, last_page: 220 },
        ),
      );
    const today = new Date().toISOString().slice(0, 10);

    const result = await adapter.getMovies(tpdb, {
      page: 1,
      perPage: 24,
      text: 'geil',
      studioIds: [SITE_ID],
      sort: 'DATE',
    });

    const list = asked().find((url) => url.pathname === '/movies');
    expect(list?.searchParams.get('q')).toBe('geil');
    expect(list?.searchParams.get('site_id')).toBe('8438');
    expect(list?.searchParams.get('orderBy')).toBe('recently_released');
    expect(list?.searchParams.get('date')).toBe(today);
    expect(list?.searchParams.get('date_operation')).toBe('<=');
    expect(asked().some((url) => url.pathname === '/scenes')).toBe(false);
    expect(result.total).toBe(5477);
    expect(result.movies).toEqual([
      {
        id: movieId,
        title: 'Gören: Gefügig Und Geil',
        date: '2026-12-20',
        studioId: SITE_ID,
        studioName: 'Taboo Heat',
        coverUrl: 'https://movieassets.example.com/front.jpg',
        imageUrl: 'https://cdn.theporndb.net/bg-large.jpg',
        duration: 5431,
        performers: [{ id: PERFORMER_ID, name: 'Amiee Cambridge' }],
      },
    ]);
  });

  it('filters movies by category, any or all of them, with the ids scenes use', async () => {
    routes['/movies'] = () => json(page([sceneRow()]));

    await adapter.getMovies(tpdb, {
      page: 1,
      perPage: 24,
      sort: 'DATE',
      tagIds: ['895', '1139'],
      tagMode: 'AND',
    });
    const all = asked().find((url) => url.pathname === '/movies');
    expect(all?.searchParams.get('tags[895]')).toBe('895');
    expect(all?.searchParams.get('tags[1139]')).toBe('1139');
    expect(all?.searchParams.get('tag_and')).toBe('1');

    // All must match, and one isn't ThePornDB's: no movie can.
    fetchMock.mockClear();
    await expect(
      adapter.getMovies(tpdb, {
        page: 1,
        perPage: 24,
        sort: 'DATE',
        tagIds: ['895', 'tag-uuid'],
        tagMode: 'AND',
      }),
    ).resolves.toEqual({ total: 0, movies: [] });
    expect(fetchMock).not.toHaveBeenCalled();

    // Ids of another catalog match nothing here, so nothing is asked.
    fetchMock.mockClear();
    await expect(
      adapter.getMovies(tpdb, {
        page: 1,
        perPage: 24,
        sort: 'DATE',
        tagIds: ['tag-uuid'],
      }),
    ).resolves.toEqual({ total: 0, movies: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('leaves out movies dated in the future whatever the order', async () => {
    const today = new Date().toISOString().slice(0, 10);
    routes['/movies'] = () =>
      json(
        page([
          sceneRow({ id: '11111111-1111-4111-8111-111111111111' }),
          sceneRow({
            id: '22222222-2222-4222-8222-222222222222',
            date: '3024-01-03',
          }),
        ]),
      );

    for (const [sort, direction] of [
      ['CREATED_AT', 'DESC'],
      ['DATE', 'ASC'],
    ] as const) {
      const result = await adapter.getMovies(tpdb, {
        page: 1,
        perPage: 24,
        sort,
        direction,
      });
      expect(result.movies.map((movie) => movie.id)).toEqual([
        '11111111-1111-4111-8111-111111111111',
      ]);
    }
    for (const url of asked().filter((u) => u.pathname === '/movies')) {
      expect(url.searchParams.get('date')).toBe(today);
      expect(url.searchParams.get('date_operation')).toBe('<=');
    }
  });

  it('opens a movie with its description, back cover and trailer', async () => {
    const movieId = '3233969a-2ff0-42ae-9398-54dc699e4f2b';
    routes[`/movies/${movieId}`] = () =>
      json({
        data: sceneRow({
          id: movieId,
          type: 'Movie',
          back_image: 'https://movieassets.example.com/back.jpg',
          trailer: 'https://cdn.example.com/trailer.mp4',
          slug: 'studio-a-long-movie',
        }),
      });

    const movie = await adapter.getMovieById(movieId, tpdb);

    expect(movie).toMatchObject({
      id: movieId,
      description: 'A scene.',
      url: 'https://www.tabooheat.com/en/video/1',
      backCoverUrl: 'https://movieassets.example.com/back.jpg',
      pageUrl: 'https://theporndb.net/movies/studio-a-long-movie',
      trailerUrl: 'https://cdn.example.com/trailer.mp4',
      tagNames: ['All Sex', 'Pegging'],
      tags: [
        { id: '895', name: 'All Sex' },
        { id: '1139', name: 'Pegging' },
      ],
    });
    await expect(adapter.getMovieById(SCENE_ID, tpdb)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      adapter.getMovieById(movieId, {
        baseUrl: 'https://stashdb.org/graphql',
        apiKey: 'key',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('maps one scene to what the scene page and Find downloads use', async () => {
    routes[`/scenes/${SCENE_ID}`] = () =>
      json({
        data: sceneRow({
          links: [
            'https://stashdb.org/scenes/fd89451a-5fb3-4bd6-ae38-ddfae319142b',
          ],
        }),
      });

    const scene = await adapter.getSceneById(SCENE_ID, tpdb);

    expect(scene).toMatchObject({
      id: SCENE_ID,
      title: 'The Perfect Christmas',
      studioName: 'Taboo Heat',
      code: null,
      performerNames: ['Amiee Cambridge', 'Amiee C'],
      tags: [
        { id: '895', name: 'All Sex', description: null },
        { id: '1139', name: 'Pegging', description: null },
      ],
      performers: [
        {
          id: PERFORMER_ID,
          name: 'Amiee Cambridge',
          gender: 'FEMALE',
          imageUrl: 'https://thumb.theporndb.net/face.jpg',
        },
      ],
      sourceUrls: [
        { url: 'https://www.tabooheat.com/en/video/1', type: 'STUDIO' },
        {
          url: 'https://stashdb.org/scenes/fd89451a-5fb3-4bd6-ae38-ddfae319142b',
          type: null,
        },
      ],
    });
    expect(scene.images[0].url).toBe('https://cdn.theporndb.net/bg-full.jpg');
  });

  it('says not found for a scene ThePornDB doesn’t have, or an id of another catalog', async () => {
    await expect(adapter.getSceneById(SCENE_ID, tpdb)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      adapter.getSceneById('not-an-id', tpdb),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The second id isn't a ThePornDB id: nothing is asked for it.
    expect(asked().map((url) => url.pathname)).toEqual([
      `/scenes/${SCENE_ID}`,
      `/jav/${SCENE_ID}`,
    ]);
  });

  it('opens a scene by the number Stash’s ThePornDB links use', async () => {
    routes['/scenes/11789276'] = () => json({ data: sceneRow() });

    await expect(adapter.getSceneById('11789276', tpdb)).resolves.toMatchObject(
      // Its number kept too: Stash's links to the scene use it.
      { id: SCENE_ID, otherIds: ['11789276'] },
    );
  });

  it('keeps only real fingerprints, most submitted first', async () => {
    routes[`/scenes/${SCENE_ID}`] = () => json({ data: sceneRow() });

    const prints = await adapter.getSceneFingerprints(SCENE_ID, tpdb);

    expect(prints?.fingerprints).toEqual([
      { hash: '841f20f7c0bd9aea', algorithm: 'PHASH', submissions: 30 },
      { hash: '37d75ffe946b82ab', algorithm: 'OSHASH', submissions: 9 },
    ]);
  });

  it('counts a fingerprint match only when the scene lists that hash', async () => {
    routes['/scenes/hash/841f20f7c0bd9aea'] = () => json({ data: sceneRow() });
    // ThePornDB answers an unknown hash with some other scene.
    routes['/scenes/hash/1234567890abcdef'] = () => json({ data: sceneRow() });

    const found = await adapter.findScenesByFingerprints(tpdb, [
      [{ hash: '841F20F7C0BD9AEA', algorithm: 'PHASH' }],
      [{ hash: '1234567890abcdef', algorithm: 'OSHASH' }],
      [{ hash: 'abc', algorithm: 'MD5' }],
    ]);

    expect(found.map((group) => group.map((scene) => scene.id))).toEqual([
      [SCENE_ID],
      [],
      [],
    ]);
    expect(asked()[0].searchParams.get('type')).toBe('PHASH');
  });

  it('lists a performer’s scenes by their numeric id', async () => {
    routes[`/performers/${PERFORMER_ID}`] = () =>
      json({
        data: {
          id: PERFORMER_ID,
          _id: 87133,
          name: 'Amiee Cambridge',
          aliases: ['Goddess Amiee'],
          extras: {
            gender: 'Female',
            birthday: '1988-10-06',
            cupsize: '34C',
            height: '175cm',
            hips: '38',
            fake_boobs: true,
            career_start_year: 2011,
            birthplace_code: 'US',
          },
          image: 'https://cdn.theporndb.net/performer.jpg',
          posters: [],
        },
      });
    routes['/scenes'] = () => json(page([sceneRow()], { total: 3473 }));

    const performer = await adapter.getPerformerById(PERFORMER_ID, tpdb);
    const scenes = await adapter.getScenesForPerformer({
      ...tpdb,
      performerId: PERFORMER_ID,
      page: 1,
      perPage: 24,
      sort: 'DATE',
    });

    expect(performer).toMatchObject({
      name: 'Amiee Cambridge',
      aliases: ['Goddess Amiee'],
      gender: 'FEMALE',
      birthDate: '1988-10-06',
      cupSize: 'C',
      bandSize: 34,
      height: '175',
      hipSize: 38,
      breastType: 'FAKE',
      careerStartYear: 2011,
      country: 'US',
      imageUrl: 'https://cdn.theporndb.net/performer.jpg',
    });
    const list = asked().find((url) => url.pathname === '/scenes')!;
    expect(list.searchParams.get('performer_id')).toBe('87133');
    expect(scenes.total).toBe(3473);
  });

  it('searches performers and studios, with ThePornDB’s names for sorts and genders', async () => {
    routes['/performers'] = () =>
      json(
        page([
          {
            id: PERFORMER_ID,
            name: 'Amiee Cambridge',
            extras: { gender: 'Transgender Female' },
            face: 'https://thumb.theporndb.net/face.jpg',
          },
        ]),
      );
    routes['/sites'] = () =>
      json(
        page([
          {
            uuid: SITE_ID,
            id: 6046,
            name: 'Taboo Heat',
            logo: 'https://cdn.theporndb.net/logo.png',
            parent: { uuid: 'parent-uuid', name: 'Cory Chase Network' },
          },
        ]),
      );

    const performers = await adapter.getPerformersFeed({
      ...tpdb,
      page: 1,
      perPage: 24,
      name: 'amiee',
      gender: 'TRANSGENDER_FEMALE',
      sort: 'NAME',
      direction: 'ASC',
    });
    const studios = await adapter.getStudiosFeed({
      ...tpdb,
      page: 1,
      perPage: 24,
      name: 'taboo',
    });

    const [people, sites] = asked();
    expect(people.searchParams.get('gender')).toBe('Transgender Female');
    expect(people.searchParams.get('orderBy')).toBe('asc_name');
    expect(people.searchParams.get('q')).toBe('amiee');
    expect(sites.searchParams.get('orderBy')).toBe('asc_name');
    expect(performers.performers[0]).toEqual({
      id: PERFORMER_ID,
      name: 'Amiee Cambridge',
      gender: 'TRANSGENDER_FEMALE',
      sceneCount: 0,
      isFavorite: false,
      imageUrl: 'https://thumb.theporndb.net/face.jpg',
    });
    expect(studios.studios[0]).toMatchObject({
      id: SITE_ID,
      name: 'Taboo Heat',
      parentStudio: { id: 'parent-uuid', name: 'Cory Chase Network' },
    });
  });

  it('shows a studio with its sites', async () => {
    routes[`/sites/${SITE_ID}`] = () =>
      json({
        data: {
          uuid: SITE_ID,
          id: 6847,
          name: 'Cory Chase Network',
          url: 'https://corychase.com',
          logo: null,
        },
      });
    routes['/sites'] = () =>
      json(page([{ uuid: 'child-uuid', id: 6046, name: 'Taboo Heat' }]));

    const studio = await adapter.getStudioById(SITE_ID, tpdb);

    expect(asked()[1].searchParams.get('parent_id')).toBe('6847');
    expect(studio).toMatchObject({
      name: 'Cory Chase Network',
      urls: [{ url: 'https://corychase.com', type: 'HOME' }],
      childStudios: [{ id: 'child-uuid', name: 'Taboo Heat' }],
    });
  });

  it('can’t change favorites', async () => {
    await expect(
      adapter.favoriteStudio(SITE_ID, true, tpdb),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits when asked to slow down, then asks once more', async () => {
    let calls = 0;
    routes['/tags'] = () => {
      calls += 1;
      return calls === 1
        ? new Response('error code: 1015', {
            status: 429,
            headers: { 'retry-after': '0' },
          })
        : json(page([{ id: 1139, name: 'Pegging' }]));
    };

    const tags = await adapter.searchTags({ ...tpdb, query: 'pegging' });

    expect(calls).toBe(2);
    expect(tags).toEqual([
      { id: '1139', name: 'Pegging', description: null, aliases: [] },
    ]);
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
  });

  it('gives up at once when asked to wait long, without calling ThePornDB down', async () => {
    routes['/tags'] = () =>
      new Response('error code: 1015', {
        status: 429,
        headers: { 'retry-after': '120' },
      });

    await expect(
      adapter.searchTags({ ...tpdb, query: 'pegging' }),
    ).rejects.toThrow('try again in 120 seconds');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
  });

  it('says a refused token plainly', async () => {
    routes['/scenes'] = () => json({ message: 'Unauthenticated.' }, 401);

    await expect(
      adapter.getScenesBySort({ ...tpdb, page: 1, perPage: 24, sort: 'DATE' }),
    ).rejects.toThrow('ThePornDB refused the API token (401)');
    expect(runtimeHealthService.recordFailure).toHaveBeenCalled();
  });

  it('checks a listed page against the library from the list, without a request per scene', async () => {
    const ids = Array.from(
      { length: 24 },
      (_, index) =>
        `00000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
    );
    routes['/scenes'] = () =>
      json(
        page(
          ids.map((id) => sceneRow({ id })),
          { total: 24 },
        ),
      );
    const unlisted = '11111111-1111-4111-8111-111111111111';
    routes[`/scenes/${unlisted}`] = () =>
      json({ data: sceneRow({ id: unlisted }) });

    await adapter.getScenesBySort({
      ...tpdb,
      page: 1,
      perPage: 24,
      sort: 'DATE',
    });
    fetchMock.mockClear();
    const keys = await adapter.getFingerprintKeysByIds(tpdb, [
      ...ids,
      unlisted,
    ]);

    // Only the scene no list showed is asked for: 24 scenes no longer take
    // 24 requests, past ThePornDB's 15 per 10 seconds (issue #182).
    expect(asked().map((url) => url.pathname)).toEqual([`/scenes/${unlisted}`]);
    expect(keys.get(ids[0])).toEqual(keys.get(unlisted));
    expect(keys.get(ids[0])?.length).toBeGreaterThan(0);
  });

  it('asks for a listed scene’s fingerprints again once they’re half an hour old', async () => {
    routes['/scenes'] = () => json(page([sceneRow()]));
    routes[`/scenes/${SCENE_ID}`] = () => json({ data: sceneRow() });
    const start = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      await adapter.getScenesBySort({
        ...tpdb,
        page: 1,
        perPage: 24,
        sort: 'DATE',
      });
      now.mockReturnValue(start + 31 * 60_000);
      fetchMock.mockClear();

      await adapter.getFingerprintKeysByIds(tpdb, [SCENE_ID]);

      expect(asked().map((url) => url.pathname)).toEqual([
        `/scenes/${SCENE_ID}`,
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it('keeps a scene for half an hour, but a list only for minutes', async () => {
    routes[`/scenes/${SCENE_ID}`] = () => json({ data: sceneRow() });
    routes['/tags'] = () => json(page([{ id: 1139, name: 'Pegging' }]));
    const start = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      await adapter.getSceneById(SCENE_ID, tpdb);
      await adapter.searchTags({ ...tpdb, query: 'pegging' });
      // Ten minutes on: the scene is reused, the list asked again.
      now.mockReturnValue(start + 10 * 60_000);
      await adapter.getSceneById(SCENE_ID, tpdb);
      await adapter.searchTags({ ...tpdb, query: 'pegging' });
      expect(asked().map((url) => url.pathname)).toEqual([
        `/scenes/${SCENE_ID}`,
        '/tags',
        '/tags',
      ]);
      // Past half an hour, the scene is asked again too.
      now.mockReturnValue(start + 31 * 60_000);
      await adapter.getSceneById(SCENE_ID, tpdb);
      expect(
        asked().filter((url) => url.pathname.startsWith('/scenes/')),
      ).toHaveLength(2);
    } finally {
      now.mockRestore();
    }
  });

  it('reuses a recent answer instead of asking again', async () => {
    routes['/tags'] = () => json(page([{ id: 1139, name: 'Pegging' }]));

    await adapter.searchTags({ ...tpdb, query: 'pegging' });
    await adapter.searchTags({ ...tpdb, query: 'pegging' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('ThePornDB addresses', () => {
  it('routes only the REST API to the REST adapter', () => {
    expect(isThePornDbRestAddress('https://api.theporndb.net')).toBe(true);
    expect(isThePornDbRestAddress('https://api.theporndb.net/')).toBe(true);
    // Its stash-box endpoint stays a stash-box (the organizer uses it).
    expect(isThePornDbRestAddress('https://theporndb.net/graphql')).toBe(false);
    expect(isThePornDbRestAddress('https://stashdb.org/graphql')).toBe(false);
    expect(isThePornDbRestAddress('https://evil-theporndb.net')).toBe(false);
    expect(isThePornDbRestAddress('not a url')).toBe(false);
  });

  it('turns ThePornDB’s site and stash-box addresses into its API’s', () => {
    expect(normalizeThePornDbAddress('')).toBe('https://api.theporndb.net');
    expect(normalizeThePornDbAddress(null)).toBe('https://api.theporndb.net');
    expect(normalizeThePornDbAddress('https://theporndb.net/graphql')).toBe(
      'https://api.theporndb.net',
    );
    expect(normalizeThePornDbAddress('https://api.theporndb.net/graphql')).toBe(
      'https://api.theporndb.net',
    );
    // Any other address would go to the stash-box client: ThePornDB's API
    // is used instead.
    expect(normalizeThePornDbAddress('http://localhost:8080')).toBe(
      'https://api.theporndb.net',
    );
    expect(normalizeThePornDbAddress('not an address')).toBe(
      'https://api.theporndb.net',
    );
    expect(normalizeThePornDbAddress('https://api.theporndb.net/')).toBe(
      'https://api.theporndb.net/',
    );
  });

  it('knows a scene code', () => {
    expect(isSceneCode('DBIF-001')).toBe(true);
    expect(isSceneCode('ssis123')).toBe(true);
    expect(isSceneCode('perfect christmas')).toBe(false);
    expect(isSceneCode('christmas')).toBe(false);
  });
});
