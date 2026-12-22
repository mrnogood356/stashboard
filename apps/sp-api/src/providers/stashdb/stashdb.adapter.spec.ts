import { BadGatewayException, Logger } from '@nestjs/common';
import { RuntimeHealthService } from '../../runtime-health/runtime-health.service';
import { StashdbAdapter } from './stashdb.adapter';
import { resetCatalogRateLimit } from './catalog-rate-limit';

describe('StashdbAdapter', () => {
  let adapter: StashdbAdapter;
  let runtimeHealthService: {
    recordSuccess: jest.Mock;
    recordFailure: jest.Mock;
    isMainCatalog: jest.Mock;
  };
  let originalFetch: typeof fetch;
  const fetchMock = jest.fn();

  beforeAll(() => {
    originalFetch = global.fetch;
    Object.assign(global, { fetch: fetchMock });
  });

  afterAll(() => {
    Object.assign(global, { fetch: originalFetch });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resetCatalogRateLimit();
    runtimeHealthService = {
      recordSuccess: jest.fn().mockResolvedValue(undefined),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      isMainCatalog: jest.fn().mockResolvedValue(true),
    };
    adapter = new StashdbAdapter(
      runtimeHealthService as unknown as RuntimeHealthService,
    );
  });

  it('does not record runtime health failures for setup connectivity checks', async () => {
    fetchMock.mockRejectedValue(new Error('network failure'));

    await expect(
      adapter.testConnection({
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).rejects.toThrow(
      'Failed to reach StashDB provider endpoint: network failure',
    );

    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    expect(runtimeHealthService.recordSuccess).not.toHaveBeenCalled();
  });

  it('leaves the catalog’s health alone when another catalog fails or answers', async () => {
    runtimeHealthService.isMainCatalog.mockResolvedValue(false);
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new Error('network failure'));
    const fansdb = { baseUrl: 'https://fansdb.cc/graphql' };

    await expect(adapter.searchScenesByText(fansdb, 'a b c')).rejects.toThrow();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { searchScene: [] } }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    await adapter.searchScenesByText(fansdb, 'd e f');

    expect(runtimeHealthService.isMainCatalog).toHaveBeenCalledWith(
      'https://fansdb.cc/graphql',
    );
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    expect(runtimeHealthService.recordSuccess).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('treats a database error on the catalog’s server as that query failing, said once', async () => {
    const message =
      'ERROR: window_agg placeholder should not be executed (SQLSTATE XX000)';
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ errors: [{ message }] }), {
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const config = { baseUrl: 'http://stashdb.local/graphql' };

    await expect(adapter.searchScenesByText(config, 'a b c')).rejects.toThrow(
      'SQLSTATE',
    );
    await expect(adapter.searchScenesByText(config, 'd e f')).rejects.toThrow(
      'SQLSTATE',
    );

    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    expect(
      warn.mock.calls.filter(([text]) => String(text).includes('MatchSearch')),
    ).toHaveLength(1);
    warn.mockRestore();
  });

  it('sends enum values as strings to a catalog that wants them so (ThePornDB), and remembers it', async () => {
    const queries: string[] = [];
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const { query } = JSON.parse(String(init.body)) as { query: string };
      queries.push(query);
      // Like ThePornDB: sort and direction are strings there.
      const bare = /(?:sort|direction):\s*([A-Z_]+)\b/.exec(query);
      const body = bare
        ? {
            errors: [
              {
                message: `String cannot represent a non string value: ${bare[1]}`,
              },
            ],
          }
        : { data: { queryScenes: { count: 0, scenes: [] } } };
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    const config = {
      baseUrl: 'https://theporndb.net/graphql',
      page: 1,
      perPage: 24,
    };

    await expect(adapter.getScenesSortedByDate(config)).resolves.toMatchObject({
      total: 0,
    });
    expect(queries).toHaveLength(3);
    expect(queries[2]).toContain('sort: "DATE"');
    expect(queries[2]).toContain('direction: "DESC"');

    // Next time (another page, not kept) it goes out right first time.
    await adapter.getScenesSortedByDate({ ...config, page: 2 });
    expect(queries).toHaveLength(4);
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
  });

  it('reuses an answer for a few minutes, and asks again after a change', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ data: { queryScenes: { count: 0, scenes: [] } } }),
          { headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    let now = 1_000_000;
    Object.assign(adapter, { now: () => now });
    const config = {
      baseUrl: 'https://stashdb.org/graphql',
      page: 1,
      perPage: 24,
    };

    // Asked twice at once, or again soon: the catalog is asked once.
    await Promise.all([
      adapter.getScenesSortedByDate(config),
      adapter.getScenesSortedByDate(config),
    ]);
    await adapter.getScenesSortedByDate(config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A kept answer isn't a sign the catalog is up: only live ones count.
    expect(runtimeHealthService.recordSuccess).toHaveBeenCalledTimes(2);

    // Three minutes on, it's asked again.
    now += 3 * 60_000;
    await adapter.getScenesSortedByDate(config);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // A change there (a favorite) drops what was kept.
    await adapter
      .favoritePerformer('p1', true, { baseUrl: config.baseUrl })
      .catch(() => undefined);
    await adapter.getScenesSortedByDate(config);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('doesn’t keep an answer that was on its way while a change was made', async () => {
    let release: () => void = () => undefined;
    let calls = 0;
    // Told apart by their totals: 1 from before the change, 2 after.
    const answer = (count: number) =>
      new Response(
        JSON.stringify({ data: { queryScenes: { count, scenes: [] } } }),
        { headers: { 'content-type': 'application/json' } },
      );
    fetchMock.mockImplementation(() => {
      calls += 1;
      // The first look-up answers only after the change was made.
      return calls === 1
        ? new Promise<Response>((resolve) => {
            release = () => resolve(answer(1));
          })
        : Promise.resolve(answer(2));
    });
    const config = {
      baseUrl: 'https://stashdb.org/graphql',
      page: 1,
      perPage: 24,
    };

    const before = adapter.getScenesSortedByDate(config);
    await adapter
      .favoritePerformer('p1', true, { baseUrl: config.baseUrl })
      .catch(() => undefined);
    // Asked after the change: not joined to the one asked before it, and
    // answered (and kept) before the older one comes back.
    await expect(adapter.getScenesSortedByDate(config)).resolves.toMatchObject({
      total: 2,
    });
    release();
    await expect(before).resolves.toMatchObject({ total: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // The answer from after the change is what's kept; the late older one
    // didn't replace it.
    await expect(adapter.getScenesSortedByDate(config)).resolves.toMatchObject({
      total: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries a query whose value another request learned meanwhile', async () => {
    let calls = 0;
    const queries: string[] = [];
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const { query } = JSON.parse(String(init.body)) as { query: string };
      queries.push(query);
      calls += 1;
      const bare = /(?:sort|direction):\s*([A-Z_]+)\b/.exec(query);
      const body = bare
        ? {
            errors: [
              {
                message: `String cannot represent a non string value: ${bare[1]}`,
              },
            ],
          }
        : { data: { queryScenes: { count: 0, scenes: [] } } };
      // The first two (sent together, both bare) answer after both went out.
      const delay = calls <= 2 ? 10 : 0;
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve(
              new Response(JSON.stringify(body), {
                headers: { 'content-type': 'application/json' },
              }),
            ),
          delay,
        ),
      );
    });
    const config = {
      baseUrl: 'https://theporndb.net/graphql',
      page: 1,
      perPage: 24,
    };

    await expect(
      Promise.all([
        adapter.getScenesSortedByDate(config),
        adapter.getScenesSortedByDate(config),
      ]),
    ).resolves.toHaveLength(2);
    expect(queries.at(-1)).toContain('direction: "DESC"');
  });

  it('reads scenes whose ids come back as numbers (ThePornDB)', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            queryScenes: {
              count: 1,
              scenes: [
                {
                  id: 1234,
                  title: 'A scene',
                  date: '2026-10-01',
                  images: [{ id: 9, url: 'https://cdn.example/a.jpg' }],
                  studio: { id: 77, name: 'A studio', images: [] },
                },
              ],
            },
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );

    const result = await adapter.getScenesSortedByDate({
      baseUrl: 'https://theporndb.net/graphql',
      page: 1,
      perPage: 24,
    });

    expect(result.scenes).toHaveLength(1);
    expect(result.scenes[0]).toMatchObject({
      id: '1234',
      studioId: '77',
      imageUrl: 'https://cdn.example/a.jpg',
    });
  });

  it('leaves enum values alone for StashDB', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ data: { queryScenes: { count: 0, scenes: [] } } }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    await adapter.getScenesSortedByDate({
      baseUrl: 'https://stashdb.org/graphql',
      page: 1,
      perPage: 24,
    });
    const { query } = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body),
    ) as { query: string };
    expect(query).toContain('sort: DATE');
  });

  it('filters scenes to releases after a day when asked', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: { queryScenes: { count: 0, scenes: [] } } }),
        {
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local',
      page: 1,
      perPage: 100,
      sort: 'DATE',
      direction: 'ASC',
      favorites: 'STUDIO',
      releasedAfter: '2026-10-31',
    });

    const body = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body),
    ) as { query: string; variables: Record<string, unknown> };
    expect(body.query).toContain('$releasedAfter: Date!');
    expect(body.query).toContain(
      'date: { value: $releasedAfter, modifier: GREATER_THAN }',
    );
    expect(body.query).toContain('direction: ASC');
    expect(body.variables.releasedAfter).toBe('2026-10-31');
  });

  describe('when the catalog’s own search fails', () => {
    const broken = () =>
      new Response(
        JSON.stringify({
          errors: [{ message: 'window_agg placeholder (SQLSTATE XX000)' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    const answer = (data: unknown) =>
      new Response(JSON.stringify({ data }), {
        headers: { 'content-type': 'application/json' },
      });
    const sentQueries = () =>
      fetchMock.mock.calls.map(
        ([, init]) =>
          (JSON.parse(String((init as RequestInit).body)) as { query: string })
            .query,
      );
    const config = {
      baseUrl: 'http://stashdb.local',
      page: 1,
      perPage: 2,
      sort: 'DATE' as const,
      text: 'beach day',
    };

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    it('asks again without the count, and estimates it', async () => {
      fetchMock.mockResolvedValueOnce(broken()).mockResolvedValueOnce(
        answer({
          queryScenes: {
            scenes: [
              { id: 's1', title: 'One', images: [] },
              { id: 's2', title: 'Two', images: [] },
            ],
          },
        }),
      );

      const result = await adapter.getScenesBySort(config);

      expect(result.scenes.map((scene) => scene.id)).toEqual(['s1', 's2']);
      // A full page: there may be more.
      expect(result.total).toBe(3);
      const [first, second] = sentQueries();
      expect(first).toMatch(/^\s*count\s*$/m);
      expect(second).not.toMatch(/^\s*count\s*$/m);
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('falls back to its other search when that fails too', async () => {
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(
          answer({
            searchScenes: {
              count: 40,
              scenes: [{ id: 's9', title: 'Nine', images: [] }],
            },
          }),
        );

      const result = await adapter.getScenesBySort(config);

      expect(result).toMatchObject({ total: 40 });
      expect(result.scenes.map((scene) => scene.id)).toEqual(['s9']);
      expect(sentQueries()[2]).toContain('searchScenes(term: $term');
    });

    it('uses the older search on servers without the newer one', async () => {
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              errors: [{ message: 'Cannot query field "searchScenes"' }],
            }),
            { headers: { 'content-type': 'application/json' } },
          ),
        )
        .mockResolvedValueOnce(
          answer({ searchScene: [{ id: 's9', title: 'Nine', images: [] }] }),
        );

      const result = await adapter.getScenesBySort(config);

      expect(result).toMatchObject({ total: 1 });
      expect(result.scenes.map((scene) => scene.id)).toEqual(['s9']);
      expect(sentQueries()[3]).toContain('searchScene(term: $term');
      // A missing search isn't the catalog being down.
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('doesn’t fall back while studios narrow the list: that search can’t filter', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(broken()));

      await expect(
        adapter.getScenesBySort({ ...config, studioIds: ['studio-1'] }),
      ).rejects.toThrow('SQLSTATE');

      expect(sentQueries()).toHaveLength(2);
      expect(sentQueries().join('\n')).not.toContain('searchScene(');
    });

    it('finds performers by name without the count too', async () => {
      fetchMock.mockResolvedValueOnce(broken()).mockResolvedValueOnce(
        answer({
          queryPerformers: {
            performers: [{ id: 'p1', name: 'Ana', images: [] }],
          },
        }),
      );

      const result = await adapter.getPerformersFeed({
        baseUrl: 'http://stashdb.local',
        page: 1,
        perPage: 12,
        name: 'ana',
      });

      expect(result).toMatchObject({ total: 1 });
      expect(result.performers.map((performer) => performer.id)).toEqual([
        'p1',
      ]);
    });
  });

  describe('when nothing has that title', () => {
    const answer = (data: unknown) =>
      new Response(JSON.stringify({ data }), {
        headers: { 'content-type': 'application/json' },
      });
    const refused = (message: string) =>
      new Response(JSON.stringify({ errors: [{ message }] }), {
        headers: { 'content-type': 'application/json' },
      });
    const sent = () =>
      fetchMock.mock.calls.map(
        ([, init]) =>
          JSON.parse(String((init as RequestInit).body)) as {
            query: string;
            variables: Record<string, unknown>;
          },
      );
    const config = {
      baseUrl: 'https://javstash.org',
      page: 1,
      perPage: 2,
      sort: 'TRENDING' as const,
      text: 'DBIF-001',
    };
    const none = () => answer({ queryScenes: { count: 0, scenes: [] } });

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    it('finds a scene code by code, keeping the sort and the count', async () => {
      fetchMock.mockResolvedValueOnce(none()).mockResolvedValueOnce(
        answer({
          queryScenes: {
            count: 5,
            scenes: [{ id: 'j1', title: 'One', images: [] }],
          },
        }),
      );

      const result = await adapter.getScenesBySort({
        ...config,
        studioIds: ['studio-1'],
      });

      expect(result).toMatchObject({ total: 5 });
      expect(result.scenes.map((scene) => scene.id)).toEqual(['j1']);
      const byCode = sent()[1];
      expect(byCode.query).toContain(
        'code: { value: $code, modifier: INCLUDES }',
      );
      expect(byCode.query).toContain('sort: TRENDING');
      expect(byCode.query).toContain('studios: { value: $studioIds');
      expect(byCode.query).not.toContain('$text');
      expect(byCode.variables).toMatchObject({
        code: 'DBIF-001',
        studioIds: ['studio-1'],
      });
      expect(byCode.variables).not.toHaveProperty('text');
    });

    it('then asks the catalog’s own search, a page at a time', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(refused('Unknown field "code"'))
        .mockResolvedValueOnce(
          answer({
            searchScenes: {
              count: 12,
              scenes: [{ id: 'j3', title: 'Three', images: [] }],
            },
          }),
        );

      const result = await adapter.getScenesBySort({ ...config, page: 2 });

      expect(result).toMatchObject({ total: 12 });
      expect(result.scenes.map((scene) => scene.id)).toEqual(['j3']);
      expect(sent()[2].variables).toEqual({
        term: 'DBIF-001',
        page: 2,
        perPage: 2,
      });
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('doesn’t ask by code for more than one word', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(
          answer({ searchScenes: { count: 0, scenes: [] } }),
        );

      const result = await adapter.getScenesBySort({
        ...config,
        text: 'beach day',
      });

      expect(result).toMatchObject({ total: 0, scenes: [] });
      expect(sent()).toHaveLength(2);
      expect(sent()[1].query).toContain('searchScenes(');
    });

    it('says the catalog failed when every other search failed, not that nothing matched', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(refused('not authorized'))
        .mockResolvedValueOnce(refused('not authorized'));

      await expect(adapter.getScenesBySort(config)).rejects.toThrow(
        'not authorized',
      );
    });

    it('takes the catalog search’s none over an earlier failure', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(refused('not authorized'))
        .mockResolvedValueOnce(
          answer({ searchScenes: { count: 0, scenes: [] } }),
        );

      await expect(adapter.getScenesBySort(config)).resolves.toMatchObject({
        total: 0,
        scenes: [],
      });
    });

    it('keeps the catalog search’s total on a page past its last scene', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(
          answer({ searchScenes: { count: 4, scenes: [] } }),
        );

      const result = await adapter.getScenesBySort({ ...config, page: 3 });

      expect(result).toMatchObject({ total: 4, scenes: [] });
    });

    it('doesn’t use the catalog search with a release date: it can’t keep to it', async () => {
      fetchMock.mockResolvedValueOnce(none()).mockResolvedValueOnce(none());

      await adapter.getScenesBySort({
        ...config,
        releasedAfter: '2026-10-31',
      });

      expect(sent()).toHaveLength(2);
      expect(sent()[1].query).toContain('code: { value: $code');
      expect(sent()[1].variables).toMatchObject({
        releasedAfter: '2026-10-31',
      });
    });

    it('keeps the code search’s total on a filtered page past its last scene', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(
          answer({ queryScenes: { count: 4, scenes: [] } }),
        );

      const result = await adapter.getScenesBySort({
        ...config,
        page: 3,
        studioIds: ['studio-1'],
      });

      expect(result).toMatchObject({ total: 4, scenes: [] });
      expect(sent()).toHaveLength(2);
    });

    it('takes the catalog search’s total of none over an estimate', async () => {
      const broken = () => refused('window_agg placeholder (SQLSTATE XX000)');
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(
          answer({ searchScenes: { count: 0, scenes: [] } }),
        );

      const result = await adapter.getScenesBySort({
        ...config,
        text: 'beach day',
        page: 2,
      });

      expect(result).toMatchObject({ total: 0, scenes: [] });
    });

    it('says the catalog answered once the older search finds it', async () => {
      const broken = () => refused('window_agg placeholder (SQLSTATE XX000)');
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(refused('Cannot query field "searchScenes"'))
        .mockResolvedValueOnce(
          answer({ searchScene: [{ id: 's9', title: 'Nine', images: [] }] }),
        );

      await adapter.getScenesBySort({ ...config, text: 'beach day' });

      expect(runtimeHealthService.recordSuccess).toHaveBeenCalledTimes(1);
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('says the catalog failed when its last search did', async () => {
      const broken = () => refused('window_agg placeholder (SQLSTATE XX000)');
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(refused('Cannot query field "searchScenes"'))
        .mockResolvedValueOnce(new Response('down', { status: 503 }));

      await expect(
        adapter.getScenesBySort({ ...config, text: 'beach day' }),
      ).rejects.toThrow('SQLSTATE');

      expect(runtimeHealthService.recordFailure).toHaveBeenCalledTimes(1);
      expect(runtimeHealthService.recordSuccess).not.toHaveBeenCalled();
    });

    it('doesn’t count a failure a later search recovers from', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(new Response('down', { status: 503 }))
        .mockResolvedValueOnce(
          answer({
            searchScenes: {
              count: 1,
              scenes: [{ id: 'j1', title: 'One', images: [] }],
            },
          }),
        );

      const result = await adapter.getScenesBySort(config);

      expect(result.scenes.map((scene) => scene.id)).toEqual(['j1']);
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('takes a code total over the title search’s failure', async () => {
      const broken = () => refused('window_agg placeholder (SQLSTATE XX000)');
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(
          answer({ queryScenes: { count: 4, scenes: [] } }),
        );

      const result = await adapter.getScenesBySort({
        ...config,
        page: 3,
        studioIds: ['studio-1'],
      });

      expect(result).toMatchObject({ total: 4, scenes: [] });
    });

    it('doesn’t count a search an older catalog refuses with an HTTP error', async () => {
      const broken = () => refused('window_agg placeholder (SQLSTATE XX000)');
      fetchMock
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              errors: [
                {
                  message: 'Cannot query field "searchScenes" on type "Query".',
                },
              ],
            }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          ),
        );

      await expect(
        adapter.getScenesBySort({ ...config, text: 'beach day', page: 2 }),
      ).rejects.toThrow('SQLSTATE');

      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('still sees a refused search past a long error body', async () => {
      fetchMock
        .mockResolvedValueOnce(none())
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              extensions: { trace: 'x'.repeat(300) },
              errors: [
                {
                  message: 'Cannot query field "searchScenes" on type "Query".',
                },
              ],
            }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          ),
        )
        .mockResolvedValueOnce(
          answer({ searchScene: [{ id: 's9', title: 'Nine', images: [] }] }),
        );

      const result = await adapter.getScenesBySort({
        ...config,
        text: 'beach day',
      });

      expect(result.scenes.map((scene) => scene.id)).toEqual(['s9']);
      expect(sent()[2].query).toContain('searchScene(term: $term');
      expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
    });

    it('leaves it at the title search when that found something', async () => {
      fetchMock.mockResolvedValueOnce(
        answer({
          queryScenes: {
            count: 1,
            scenes: [{ id: 't1', title: 'Title', images: [] }],
          },
        }),
      );

      const result = await adapter.getScenesBySort(config);

      expect(result.scenes.map((scene) => scene.id)).toEqual(['t1']);
      expect(sent()).toHaveLength(1);
    });
  });

  it('waits as long as the catalog asks after a 429, then tries once more', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response('slow down', {
          status: 429,
          headers: { 'retry-after': '0' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { searchScene: [] } }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(
      adapter.searchScenesByText({ baseUrl: 'http://stashdb.local' }, 'x'),
    ).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
  });

  it('gives up straight away when the catalog asks for a long wait, without calling it down', async () => {
    fetchMock.mockResolvedValue(
      new Response('slow down', {
        status: 429,
        headers: { 'retry-after': '120' },
      }),
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(
      adapter.searchScenesByText({ baseUrl: 'http://stashdb.local' }, 'x'),
    ).rejects.toThrow('slow down; try again in 120 seconds');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();
  });

  it('says the same refusal once per catalog, and counts a lost database connection as the catalog down', async () => {
    const answer = (message: string) =>
      fetchMock.mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ errors: [{ message }] }), {
            headers: { 'content-type': 'application/json' },
          }),
        ),
      );
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    answer('ERROR: window_agg placeholder (SQLSTATE XX000)');

    for (const baseUrl of ['https://stashdb.org', 'https://fansdb.cc']) {
      await expect(
        adapter.searchScenesByText({ baseUrl }, 'a b c'),
      ).rejects.toThrow('SQLSTATE');
    }
    const said = warn.mock.calls
      .map(([text]) => String(text))
      .filter((text) => text.includes('MatchSearch'));
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('stashdb.org');
    expect(said[1]).toContain('fansdb.cc');
    expect(runtimeHealthService.recordFailure).not.toHaveBeenCalled();

    answer('ERROR: terminating connection (SQLSTATE 08006)');
    await expect(
      adapter.searchScenesByText({ baseUrl: 'https://stashdb.org' }, 'd e f'),
    ).rejects.toThrow('08006');
    expect(runtimeHealthService.recordFailure).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('preserves nested Node fetch timeout causes in connectivity errors', async () => {
    const timeout = Object.assign(
      new Error('connect ETIMEDOUT 2606:4700::6810:85e5:443'),
      {
        code: 'ETIMEDOUT',
      },
    );
    const aggregateError = new AggregateError([timeout], 'fetch failed');
    const fetchError = new TypeError('fetch failed', {
      cause: aggregateError,
    });
    fetchMock.mockRejectedValue(fetchError);

    await expect(
      adapter.testConnection({
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).rejects.toThrow(
      'Failed to reach StashDB provider endpoint: fetch failed; ETIMEDOUT connect ETIMEDOUT 2606:4700::6810:85e5:443',
    );
  });

  it('requests studio images and normalizes studio badge URL from the widest image', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 1,
              scenes: [
                {
                  id: 'scene-1',
                  title: 'Scene 1',
                  details: 'Details',
                  date: '2026-03-01',
                  release_date: '2026-03-02',
                  production_date: '2026-03-03',
                  duration: 640,
                  images: [
                    {
                      id: 'img-1',
                      url: 'https://scene-small.jpg',
                      width: 320,
                      height: 180,
                    },
                    {
                      id: 'img-2',
                      url: 'https://scene-large.jpg',
                      width: 1920,
                      height: 1080,
                    },
                  ],
                  studio: {
                    id: 'studio-1',
                    name: 'Studio Name',
                    images: [
                      {
                        id: 'studio-img-1',
                        url: 'https://studio-small.jpg',
                        width: 64,
                        height: 64,
                      },
                      {
                        id: 'studio-img-2',
                        url: 'https://studio-large.jpg',
                        width: 512,
                        height: 512,
                      },
                    ],
                  },
                },
              ],
            },
          },
        }),
    });

    const result = await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'TRENDING',
      direction: 'DESC',
    });

    expect(result).toEqual({
      total: 1,
      scenes: [
        {
          id: 'scene-1',
          title: 'Scene 1',
          details: 'Details',
          imageUrl: 'https://scene-large.jpg',
          studioId: 'studio-1',
          studioName: 'Studio Name',
          studioImageUrl: 'https://studio-large.jpg',
          date: '2026-03-01',
          releaseDate: '2026-03-02',
          productionDate: '2026-03-03',
          duration: 640,
        },
      ],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('studio');
    expect(requestBody.query).toContain('images');
  });

  it('returns normalized studioImageUrl for scene details from studio images', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            findScene: {
              id: 'scene-1',
              title: 'Scene 1',
              details: 'Details',
              date: '2026-03-01',
              release_date: '2026-03-02',
              production_date: '2026-03-03',
              duration: 640,
              images: [
                {
                  id: 'img-1',
                  url: 'https://scene-large.jpg',
                  width: 1920,
                  height: 1080,
                },
              ],
              tags: [],
              urls: [],
              performers: [],
              studio: {
                id: 'studio-1',
                name: 'Studio Name',
                is_favorite: false,
                images: [
                  {
                    id: 'studio-img-1',
                    url: 'https://studio-small.jpg',
                    width: 180,
                    height: 120,
                  },
                  {
                    id: 'studio-img-2',
                    url: 'https://studio-wide.png',
                    width: 860,
                    height: 180,
                  },
                ],
              },
            },
          },
        }),
    });

    const result = await adapter.getSceneById('scene-1', {
      baseUrl: 'http://stashdb.local/graphql',
    });

    expect(result).toMatchObject({
      id: 'scene-1',
      studioName: 'Studio Name',
      studioImageUrl: 'https://studio-wide.png',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('findScene');
    expect(requestBody.query).toContain('studio');
    expect(requestBody.query).toContain('images');
  });

  it('opens and lists scenes that have no title', async () => {
    const untitled = {
      id: 'scene-untitled',
      title: null,
      details: null,
      date: '2026-03-01',
      duration: 600,
      images: [],
      tags: [],
      urls: [],
      performers: [],
      studio: null,
    };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ data: { findScene: untitled } }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          data: { queryScenes: { count: 1, scenes: [untitled] } },
        }),
    });

    await expect(
      adapter.getSceneById('scene-untitled', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toMatchObject({ id: 'scene-untitled', title: 'Untitled scene' });
    await expect(
      adapter.getScenesSortedByDate({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 25,
      }),
    ).resolves.toMatchObject({
      total: 1,
      scenes: [{ id: 'scene-untitled', title: 'Untitled scene' }],
    });
  });

  it('batches lightweight scene metadata lookups with GraphQL aliases', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            scene_0: {
              id: 'scene-1',
              title: 'Scene 1',
              details: 'Details 1',
              date: '2026-03-01',
              release_date: '2026-03-02',
              production_date: '2026-03-03',
              duration: 640,
              images: [
                {
                  id: 'img-1',
                  url: 'https://scene-1-large.jpg',
                  width: 1920,
                  height: 1080,
                },
              ],
              studio: {
                id: 'studio-1',
                name: 'Studio One',
                images: [
                  {
                    id: 'studio-1-img',
                    url: 'https://studio-1-large.jpg',
                    width: 512,
                    height: 512,
                  },
                ],
              },
              performers: [
                { as: null, performer: { name: 'Ann' } },
                { as: 'Bee', performer: { name: 'Bea' } },
              ],
            },
            scene_1: {
              id: 'scene-2',
              title: 'Scene 2',
              details: null,
              date: null,
              release_date: null,
              production_date: '2026-04-01',
              duration: 720,
              images: [],
              studio: null,
            },
          },
        }),
    });

    const result = await adapter.getSceneMetadataByIds(['scene-1', 'scene-2'], {
      baseUrl: 'http://stashdb.local/graphql',
    });

    expect(result).toEqual([
      {
        id: 'scene-1',
        title: 'Scene 1',
        details: 'Details 1',
        imageUrl: 'https://scene-1-large.jpg',
        studioId: 'studio-1',
        studioName: 'Studio One',
        studioImageUrl: 'https://studio-1-large.jpg',
        releaseDate: '2026-03-02',
        duration: 640,
        performerNames: ['Ann', 'Bea', 'Bee'],
      },
      {
        id: 'scene-2',
        title: 'Scene 2',
        details: null,
        imageUrl: null,
        studioId: null,
        studioName: null,
        studioImageUrl: null,
        releaseDate: '2026-04-01',
        duration: 720,
        performerNames: [],
      },
    ]);

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: Record<string, string> };

    expect(requestBody.query).toContain('scene_0: findScene(id: $id0)');
    expect(requestBody.query).toContain('scene_1: findScene(id: $id1)');
    // Only performer names, for searching.
    expect(requestBody.query).toContain('performer {');
    expect(requestBody.query).not.toContain('gender');
    expect(requestBody.query).not.toContain('tags');
    expect(requestBody.query).not.toContain('urls');
    expect(requestBody.variables).toEqual({
      id0: 'scene-1',
      id1: 'scene-2',
    });
  });

  it('requests date-sorted scenes for the scenes feed', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await expect(
      adapter.getScenesSortedByDate({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 25,
      }),
    ).resolves.toEqual({
      total: 0,
      scenes: [],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('sort: DATE');
    expect(requestBody.query).toContain('direction: DESC');
    expect(runtimeHealthService.recordSuccess).toHaveBeenCalledWith('CATALOG');
  });

  it('passes through selected sort value for scene feeds', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await expect(
      adapter.getScenesBySort({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 25,
        sort: 'UPDATED_AT',
      }),
    ).resolves.toEqual({
      total: 0,
      scenes: [],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('sort: UPDATED_AT');
    expect(requestBody.query).toContain('direction: DESC');
  });

  it('fetches tag ids and names for the scene feed only when asked', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 1,
              scenes: [
                {
                  id: 'scene-1',
                  title: 'Scene 1',
                  tags: [
                    { id: 'tag-anal', name: 'Anal' },
                    { id: null, name: null },
                    { id: 'tag-pov', name: 'POV' },
                  ],
                  performers: [
                    { performer: { id: 'p-1', name: 'Jane' } },
                    { performer: null },
                  ],
                },
              ],
            },
          },
        }),
    });

    const result = await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'TRENDING',
      includeTagNames: true,
    });
    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'TRENDING',
    });

    const [withTags, withoutTags] = fetchMock.mock.calls.map(
      (call) =>
        (
          JSON.parse((call as [string, { body: string }])[1].body) as {
            query: string;
          }
        ).query,
    );
    expect(result.scenes[0].tagNames).toEqual(['Anal', 'POV']);
    expect(result.scenes[0].tagIds).toEqual(['tag-anal', 'tag-pov']);
    expect(result.scenes[0].performers).toEqual([{ id: 'p-1', name: 'Jane' }]);
    expect(withTags).toContain('tags { id name }');
    expect(withTags).toContain('performers { performer { id name } }');
    expect(withoutTags).not.toContain('tags { id name }');
    expect(withoutTags).not.toContain('performers { performer');
  });

  it("loads a scene's fingerprints, most submitted first", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            findScene: {
              id: 'scene-1',
              title: 'Title',
              date: '2024-01-01',
              release_date: '2024-02-02',
              duration: 1800,
              studio: { name: 'Studio' },
              fingerprints: [
                { hash: 'p', algorithm: 'PHASH', submissions: 2 },
                { hash: 'o', algorithm: 'OSHASH', submissions: 7 },
                { hash: 'x', algorithm: 'SOMETHING', submissions: 9 },
                { hash: null, algorithm: 'MD5', submissions: 9 },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.getSceneFingerprints('scene-1', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      id: 'scene-1',
      title: 'Title',
      studioName: 'Studio',
      date: '2024-02-02',
      duration: 1800,
      fingerprints: [
        { hash: 'o', algorithm: 'OSHASH', submissions: 7 },
        { hash: 'p', algorithm: 'PHASH', submissions: 2 },
      ],
    });
  });

  it('returns null fingerprints for a scene the catalog does not have', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: { findScene: null } }),
    });

    await expect(
      adapter.getSceneFingerprints('missing', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toBeNull();
  });

  it('records catalog runtime failures when provider requests fail', async () => {
    fetchMock.mockRejectedValue(new Error('network failure'));

    await expect(
      adapter.getScenesBySort({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 25,
        sort: 'DATE',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(runtimeHealthService.recordFailure).toHaveBeenCalledWith(
      'CATALOG',
      'Failed to reach StashDB provider endpoint: network failure',
    );
  });

  it('reports a reply that is not JSON as a catalog failure, not a crash', async () => {
    fetchMock.mockResolvedValue(new Response('Not Found', { status: 200 }));

    await expect(
      adapter.getScenesBySort({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 25,
        sort: 'DATE',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(runtimeHealthService.recordFailure).toHaveBeenCalledWith(
      'CATALOG',
      `The catalog provider replied with something that isn't JSON ("Not Found"). Check its URL.`,
    );
  });

  it('loads scenes by id for matching, in one request', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            s0: {
              id: 'a',
              title: 'Scene A',
              performers: [],
              tags: [],
              urls: [],
            },
            s1: null,
          },
        }),
    });

    const scenes = await adapter.getMatchScenesByIds(
      { baseUrl: 'http://stashdb.local/graphql' },
      ['a', 'missing', 'a'],
    );

    expect(scenes.map((scene) => scene.id)).toEqual(['a']);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: Record<string, string> };
    expect(body.variables).toEqual({ id0: 'a', id1: 'missing' });
    expect(body.query).toContain('s1: findScene(id: $id1)');
  });

  it('passes through requested scene direction', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      direction: 'ASC',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('direction: ASC');
  });

  it('maps OR tag mode to INCLUDES and sends selected tag ids', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      tagFilter: {
        tagIds: ['tag-1', 'tag-2'],
        mode: 'OR',
      },
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: { tagIds?: string[] } };

    expect(requestBody.query).toContain('modifier: INCLUDES');
    expect(requestBody.variables.tagIds).toEqual(['tag-1', 'tag-2']);
  });

  it('maps AND tag mode to INCLUDES_ALL', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      tagFilter: {
        tagIds: ['tag-9'],
        mode: 'AND',
      },
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('modifier: INCLUDES_ALL');
  });

  it('omits tags filter when no tag ids are provided', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      tagFilter: {
        tagIds: [],
        mode: 'OR',
      },
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).not.toContain('tags:');
  });

  it('omits favorites filter when favorites is unset', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).not.toContain('favorites:');
  });

  it('includes favorites: ALL when requested', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      favorites: 'ALL',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('favorites: ALL');
  });

  it('includes favorites: PERFORMER when requested', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      favorites: 'PERFORMER',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('favorites: PERFORMER');
  });

  it('includes favorites: STUDIO when requested', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesBySort({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      favorites: 'STUDIO',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('favorites: STUDIO');
  });

  it('searches tags and normalizes result shape', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryTags: {
              tags: [
                {
                  id: 'tag-1',
                  name: 'Natural',
                  description: 'Natural scenes',
                  aliases: ['Nat', 42],
                },
                {
                  // ThePornDB sends ids as numbers: read as text.
                  id: 12,
                  name: 'Numbered',
                  description: null,
                  aliases: [],
                },
                {
                  id: null,
                  name: 'Invalid',
                  description: null,
                  aliases: [],
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.searchTags({
        baseUrl: 'http://stashdb.local/graphql',
        query: 'nat',
      }),
    ).resolves.toEqual([
      {
        id: 'tag-1',
        name: 'Natural',
        description: 'Natural scenes',
        aliases: ['Nat'],
      },
      { id: '12', name: 'Numbered', description: null, aliases: [] },
    ]);

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: { name?: string } };

    expect(requestBody.query).toContain('queryTags');
    expect(requestBody.variables.name).toBe('nat');
  });

  it('finds tags by an alias too, after the name matches', async () => {
    const tag = (id: string, name: string, aliases: string[] = []) => ({
      id,
      name,
      description: null,
      aliases,
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryTags: { tags: [tag('t1', 'Creampie Compilation')] },
            searchTag: [
              tag('t1', 'Creampie Compilation'),
              tag('t2', '中出し', ['Creampie']),
            ],
          },
        }),
    });

    const tags = await adapter.searchTags({
      baseUrl: 'https://javstash.org/graphql',
      query: 'creampie',
    });

    expect(tags.map((found) => found.name)).toEqual([
      'Creampie Compilation',
      '中出し',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body(0).query).toContain('searchTag(term: $name');
  });

  it('searches names alone on a catalog without searchTag', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            errors: [
              { message: 'Cannot query field "searchTag" on type "Query".' },
            ],
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              queryTags: {
                tags: [
                  { id: 't1', name: 'Natural', description: null, aliases: [] },
                ],
              },
            },
          }),
      });

    const tags = await adapter.searchTags({
      baseUrl: 'http://stashdb.local/graphql',
      query: 'nat',
    });

    expect(tags.map((found) => found.name)).toEqual(['Natural']);
    expect(body(1).query).not.toContain('searchTag');
  });

  const body = (call: number) =>
    JSON.parse(
      (fetchMock.mock.calls[call] as [string, { body: string }])[1].body,
    ) as { query: string; variables: Record<string, string> };

  it('looks up many tag names in one request', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: { t0: { id: 'tag-anal' }, t1: { id: 'tag-pov' } },
        }),
    });

    const found = await adapter.findTagIdsByNames(
      { baseUrl: 'http://stashdb.local/graphql' },
      ['Anal', 'POV'],
    );

    expect(found).toEqual(
      new Map([
        ['anal', 'tag-anal'],
        ['pov', 'tag-pov'],
      ]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body(0).query).toContain('t1: findTagOrAlias(name: $n1)');
    expect(body(0).variables).toEqual({ n0: 'Anal', n1: 'POV' });
  });

  it('searches, in one request, only the names the exact lookup missed', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({ data: { t0: { id: 'tag-anal' }, t1: null } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              t0: {
                tags: [
                  { id: 'tag-1', name: 'Accidental Anal', aliases: [] },
                  { id: 'tag-blonde', name: 'Blonde', aliases: [] },
                ],
              },
            },
          }),
      });

    const found = await adapter.findTagIdsByNames(
      { baseUrl: 'http://stashdb.local/graphql' },
      ['Anal', 'blonde'],
    );

    expect(found.get('anal')).toBe('tag-anal');
    expect(found.get('blonde')).toBe('tag-blonde');
    expect(body(1).query).toContain('per_page: 100');
    expect(body(1).variables).toEqual({ n0: 'blonde' });
  });

  it('falls back to the search when the server lacks findTagOrAlias', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            errors: [{ message: 'Cannot query field "findTagOrAlias"' }],
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              t0: { tags: [{ id: 'tag-2', name: 'Anal', aliases: [] }] },
            },
          }),
      });

    const found = await adapter.findTagIdsByNames(
      { baseUrl: 'http://stashdb.local/graphql' },
      ['anal'],
    );

    expect(found.get('anal')).toBe('tag-2');
  });

  it('reports no tag when the catalog has none by that name', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ data: { t0: null } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ data: { t0: { tags: [] } } }),
      });

    const found = await adapter.findTagIdsByNames(
      { baseUrl: 'http://stashdb.local/graphql' },
      ['Nope'],
    );

    expect(found.get('nope')).toBeNull();
  });

  it('checks many tag ids in one request', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: { t0: { id: 'tag-1' }, t1: null } }),
    });

    await expect(
      adapter.existingTagIds({ baseUrl: 'http://stashdb.local/graphql' }, [
        'tag-1',
        'tag-2',
      ]),
    ).resolves.toEqual(new Set(['tag-1']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('queries performers with default NAME sort', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryPerformers: {
              count: 1,
              performers: [
                {
                  id: 'p-1',
                  name: 'Performer One',
                  gender: 'FEMALE',
                  scene_count: 12,
                  is_favorite: true,
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.getPerformersFeed({
        baseUrl: 'http://stashdb.local/graphql',
        page: 1,
        perPage: 50,
      }),
    ).resolves.toEqual({
      total: 1,
      performers: [
        {
          id: 'p-1',
          name: 'Performer One',
          gender: 'FEMALE',
          sceneCount: 12,
          isFavorite: true,
          imageUrl: null,
        },
      ],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('sort: NAME');
    expect(requestBody.query).toContain('direction: ASC');
    expect(requestBody.query).toContain('images');
    expect(requestBody.query).not.toContain('is_favorite: true');
  });

  it('forwards performer feed filters and non-default sort', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryPerformers: {
              count: 0,
              performers: [],
            },
          },
        }),
    });

    await adapter.getPerformersFeed({
      baseUrl: 'http://stashdb.local/graphql',
      page: 2,
      perPage: 50,
      name: 'aj',
      gender: 'FEMALE',
      sort: 'SCENE_COUNT',
      favoritesOnly: true,
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: { name?: string } };

    expect(requestBody.query).toContain('name: $name');
    expect(requestBody.query).toContain('gender: FEMALE');
    expect(requestBody.query).toContain('sort: SCENE_COUNT');
    expect(requestBody.query).toContain('direction: ASC');
    expect(requestBody.query).toContain('is_favorite: true');
    expect(requestBody.variables.name).toBe('aj');
  });

  it('passes through requested performer feed direction', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryPerformers: {
              count: 0,
              performers: [],
            },
          },
        }),
    });

    await adapter.getPerformersFeed({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 50,
      direction: 'DESC',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('direction: DESC');
  });

  it('asks only for a studio’s performers when given its id', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: { queryPerformers: { count: 0, performers: [] } },
        }),
    });

    await adapter.getPerformersFeed({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 50,
      studioId: 'studio-1',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: Record<string, unknown> };
    expect(requestBody.query).toContain('studio_id: $studioId');
    expect(requestBody.query).toContain('$studioId: ID!');
    expect(requestBody.variables.studioId).toBe('studio-1');
  });

  it('omits is_favorite filter when favoritesOnly is false', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryPerformers: {
              count: 0,
              performers: [],
            },
          },
        }),
    });

    await adapter.getPerformersFeed({
      baseUrl: 'http://stashdb.local/graphql',
      page: 1,
      perPage: 50,
      favoritesOnly: false,
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).not.toContain('is_favorite: true');
  });

  it('normalizes findPerformer response for performer details', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            findPerformer: {
              id: 'p-1',
              name: 'Performer One',
              disambiguation: 'v2',
              aliases: ['Alias'],
              gender: 'FEMALE',
              birth_date: '1990-01-01',
              death_date: null,
              age: 35,
              ethnicity: 'Ethnicity',
              country: 'US',
              eye_color: 'Brown',
              hair_color: 'Black',
              height: '170cm',
              cup_size: 'C',
              band_size: 34,
              waist_size: 24,
              hip_size: 35,
              breast_type: 'NATURAL',
              career_start_year: 2010,
              career_end_year: null,
              deleted: false,
              merged_ids: ['p-old'],
              merged_into_id: null,
              is_favorite: true,
              created: '2024-01-01',
              updated: '2025-01-01',
              images: [
                {
                  id: 'img-1',
                  url: 'https://small.jpg',
                  width: 320,
                  height: 240,
                },
                {
                  id: 'img-2',
                  url: 'https://large.jpg',
                  width: 1024,
                  height: 768,
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.getPerformerById('p-1', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toMatchObject({
      id: 'p-1',
      name: 'Performer One',
      isFavorite: true,
      imageUrl: 'https://large.jpg',
      images: [{ id: 'img-1' }, { id: 'img-2' }],
    });
  });

  it('normalizes findStudio response for studio details', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            findStudio: {
              id: 'studio-1',
              name: 'Studio One',
              aliases: ['Alias One'],
              deleted: false,
              is_favorite: true,
              created: '2024-01-01',
              updated: '2024-02-01',
              urls: [
                {
                  url: 'https://stashdb.org/studios/studio-1',
                  type: 'DETAILS',
                  site: {
                    name: 'StashDB',
                    url: 'https://stashdb.org',
                    icon: 'https://stashdb.org/icon.png',
                  },
                },
              ],
              parent: {
                id: 'parent-1',
                name: 'Parent Studio',
                aliases: ['Parent Alias'],
                is_favorite: false,
                urls: [
                  {
                    url: 'https://stashdb.org/studios/parent-1',
                    type: 'DETAILS',
                    site: {
                      name: 'StashDB',
                      url: 'https://stashdb.org',
                      icon: null,
                    },
                  },
                ],
              },
              child_studios: [
                {
                  id: 'child-1',
                  name: 'Child Studio',
                  aliases: [],
                  deleted: false,
                  is_favorite: false,
                  created: '2024-03-01',
                  updated: '2024-03-02',
                  urls: [],
                  images: [
                    {
                      id: 'child-img-1',
                      url: 'https://child-small.jpg',
                      width: 128,
                      height: 128,
                    },
                    {
                      id: 'child-img-2',
                      url: 'https://child-large.jpg',
                      width: 512,
                      height: 256,
                    },
                  ],
                },
              ],
              images: [
                {
                  id: 'studio-img-1',
                  url: 'https://studio-small.jpg',
                  width: 64,
                  height: 64,
                },
                {
                  id: 'studio-img-2',
                  url: 'https://studio-large.jpg',
                  width: 720,
                  height: 400,
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.getStudioById('studio-1', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      id: 'studio-1',
      name: 'Studio One',
      aliases: ['Alias One'],
      deleted: false,
      isFavorite: true,
      createdAt: '2024-01-01',
      updatedAt: '2024-02-01',
      imageUrl: 'https://studio-large.jpg',
      images: [
        {
          id: 'studio-img-1',
          url: 'https://studio-small.jpg',
          width: 64,
          height: 64,
        },
        {
          id: 'studio-img-2',
          url: 'https://studio-large.jpg',
          width: 720,
          height: 400,
        },
      ],
      urls: [
        {
          url: 'https://stashdb.org/studios/studio-1',
          type: 'DETAILS',
          siteName: 'StashDB',
          siteUrl: 'https://stashdb.org',
          siteIcon: 'https://stashdb.org/icon.png',
        },
      ],
      parentStudio: {
        id: 'parent-1',
        name: 'Parent Studio',
        aliases: ['Parent Alias'],
        isFavorite: false,
        urls: [
          {
            url: 'https://stashdb.org/studios/parent-1',
            type: 'DETAILS',
            siteName: 'StashDB',
            siteUrl: 'https://stashdb.org',
            siteIcon: null,
          },
        ],
      },
      childStudios: [
        {
          id: 'child-1',
          name: 'Child Studio',
          aliases: [],
          deleted: false,
          isFavorite: false,
          createdAt: '2024-03-01',
          updatedAt: '2024-03-02',
          imageUrl: 'https://child-large.jpg',
        },
      ],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: { id: string } };

    expect(requestBody.query).toContain('findStudio');
    expect(requestBody.variables.id).toBe('studio-1');
  });

  it('throws NotFoundException when findStudio returns null', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            findStudio: null,
          },
        }),
    });

    await expect(
      adapter.getStudioById('studio-404', {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).rejects.toThrow('Studio studio-404 not found in StashDB.');
  });

  it('normalizes studio search with child studios', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryStudios: {
              studios: [
                {
                  id: 'studio-1',
                  name: 'Network',
                  child_studios: [
                    { id: 'studio-1a', name: 'Child A' },
                    { id: 'studio-1b', name: 'Child B' },
                  ],
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.searchStudios('net', { baseUrl: 'http://stashdb.local/graphql' }),
    ).resolves.toEqual([
      {
        id: 'studio-1',
        name: 'Network',
        childStudios: [
          { id: 'studio-1a', name: 'Child A' },
          { id: 'studio-1b', name: 'Child B' },
        ],
      },
    ]);
  });

  it('queries studios feed with sort/name/favorites and normalizes image + children', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryStudios: {
              count: 2,
              studios: [
                {
                  id: 'studio-1',
                  name: 'Studio One',
                  is_favorite: true,
                  parent: {
                    id: 'parent-1',
                    name: 'Parent Studio',
                  },
                  images: [
                    {
                      id: 'studio-img-small',
                      url: 'https://studio-small.jpg',
                      width: 64,
                      height: 64,
                    },
                    {
                      id: 'studio-img-large',
                      url: 'https://studio-large.jpg',
                      width: 480,
                      height: 320,
                    },
                  ],
                  child_studios: [
                    { id: 'child-1', name: 'Child One' },
                    { id: 'child-2', name: 'Child Two' },
                  ],
                },
                {
                  id: 'parent-1',
                  name: 'Parent Studio',
                  is_favorite: false,
                  parent: null,
                  images: [],
                  child_studios: [{ id: 'studio-1', name: 'Studio One' }],
                },
              ],
            },
          },
        }),
    });

    await expect(
      adapter.getStudiosFeed({
        baseUrl: 'http://stashdb.local/graphql',
        page: 2,
        perPage: 25,
        sort: 'UPDATED_AT',
        direction: 'DESC',
        name: 'studio',
        favoritesOnly: true,
      }),
    ).resolves.toEqual({
      total: 2,
      studios: [
        {
          id: 'studio-1',
          name: 'Studio One',
          isFavorite: true,
          imageUrl: 'https://studio-large.jpg',
          parentStudio: { id: 'parent-1', name: 'Parent Studio' },
          childStudios: [
            { id: 'child-1', name: 'Child One' },
            { id: 'child-2', name: 'Child Two' },
          ],
        },
        {
          id: 'parent-1',
          name: 'Parent Studio',
          isFavorite: false,
          imageUrl: null,
          parentStudio: null,
          childStudios: [{ id: 'studio-1', name: 'Studio One' }],
        },
      ],
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as {
      query: string;
      variables: { page: number; perPage: number; name?: string };
    };

    expect(requestBody.query).toContain('queryStudios');
    expect(requestBody.query).toContain('sort: UPDATED_AT');
    expect(requestBody.query).toContain('direction: DESC');
    expect(requestBody.query).toContain('parent {');
    expect(requestBody.query).toContain('is_favorite: true');
    expect(requestBody.variables).toEqual({
      page: 2,
      perPage: 25,
      name: 'studio',
    });
  });

  it('builds performer-scoped scenes query with optional filters', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesForPerformer({
      baseUrl: 'http://stashdb.local/graphql',
      performerId: 'p-1',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      studioIds: ['studio-1'],
      tagIds: ['tag-1', 'tag-2'],
      onlyFavoriteStudios: true,
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string; variables: Record<string, unknown> };

    expect(requestBody.query).toContain(
      'performers: { value: $performerId, modifier: INCLUDES }',
    );
    expect(requestBody.query).toContain('direction: DESC');
    expect(requestBody.query).toContain(
      'studios: { value: $studioIds, modifier: INCLUDES }',
    );
    expect(requestBody.query).toContain(
      'tags: { value: $tagIds, modifier: INCLUDES }',
    );
    expect(requestBody.query).toContain('favorites: STUDIO');
    expect(requestBody.variables.performerId).toEqual(['p-1']);
    expect(requestBody.variables.studioIds).toEqual(['studio-1']);
    expect(requestBody.variables.tagIds).toEqual(['tag-1', 'tag-2']);
  });

  it('omits optional performer-scoped scene filters when unset', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesForPerformer({
      baseUrl: 'http://stashdb.local/graphql',
      performerId: 'p-1',
      page: 1,
      perPage: 25,
      sort: 'DATE',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).not.toContain('studios:');
    expect(requestBody.query).not.toContain('tags:');
    expect(requestBody.query).not.toContain('favorites: STUDIO');
    expect(requestBody.query).toContain('direction: DESC');
  });

  it('passes through requested performer-scenes direction', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            queryScenes: {
              count: 0,
              scenes: [],
            },
          },
        }),
    });

    await adapter.getScenesForPerformer({
      baseUrl: 'http://stashdb.local/graphql',
      performerId: 'p-1',
      page: 1,
      perPage: 25,
      sort: 'DATE',
      direction: 'ASC',
    });

    const requestBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
    ) as { query: string };

    expect(requestBody.query).toContain('direction: ASC');
  });

  it('favorites performer successfully', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            favoritePerformer: true,
          },
        }),
    });

    await expect(
      adapter.favoritePerformer('performer-1', true, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: true,
      alreadyFavorited: false,
    });
  });

  it('treats performer duplicate favorite as idempotent success', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: null,
          errors: [
            {
              message:
                'ERROR: duplicate key value violates unique constraint "performer_favorites_unique_idx" (SQLSTATE 23505)',
              path: ['favoritePerformer'],
            },
          ],
        }),
    });

    await expect(
      adapter.favoritePerformer('performer-1', true, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: true,
      alreadyFavorited: true,
    });
  });

  it('favorites studio successfully', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            favoriteStudio: true,
          },
        }),
    });

    await expect(
      adapter.favoriteStudio('studio-1', true, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: true,
      alreadyFavorited: false,
    });
  });

  it('treats studio duplicate favorite as idempotent success', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: null,
          errors: [
            {
              message:
                'ERROR: duplicate key value violates unique constraint "studio_favorites_unique_idx" (SQLSTATE 23505)',
              path: ['favoriteStudio'],
            },
          ],
        }),
    });

    await expect(
      adapter.favoriteStudio('studio-1', true, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: true,
      alreadyFavorited: true,
    });
  });

  it('unfavorites performer successfully', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            favoritePerformer: true,
          },
        }),
    });

    await expect(
      adapter.favoritePerformer('performer-1', false, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: false,
      alreadyFavorited: false,
    });
  });

  it('unfavorites studio successfully', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: {
            favoriteStudio: true,
          },
        }),
    });

    await expect(
      adapter.favoriteStudio('studio-1', false, {
        baseUrl: 'http://stashdb.local/graphql',
      }),
    ).resolves.toEqual({
      favorited: false,
      alreadyFavorited: false,
    });
  });

  it('lists pending new scenes for a studio, leaving out the studio’s own edits', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            queryEdits: {
              count: 2,
              edits: [
                {
                  id: 'e1',
                  target_type: 'SCENE',
                  operation: 'CREATE',
                  vote_count: 3,
                  created: '2026-11-20T10:00:00Z',
                  details: {
                    title: 'Coming Soon',
                    date: '2026-12-01',
                    duration: 1800,
                    studio: { id: 's1', name: 'Gold Studio' },
                    added_performers: [
                      { performer: { id: 'p1', name: 'Nova' } },
                    ],
                    added_images: [null, { url: 'https://img/1' }],
                  },
                },
                {
                  id: 'e2',
                  target_type: 'STUDIO',
                  operation: 'MODIFY',
                  vote_count: 0,
                  created: '2026-11-19T10:00:00Z',
                  details: {},
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await adapter.getPendingScenes(
      { baseUrl: 'https://stashdb.org/graphql', apiKey: 'key' },
      { kind: 'STUDIO', id: 's1' },
    );

    expect(result).toEqual({
      total: 2,
      scenes: [
        {
          editId: 'e1',
          title: 'Coming Soon',
          date: '2026-12-01',
          duration: 1800,
          studio: { id: 's1', name: 'Gold Studio' },
          performers: [{ id: 'p1', name: 'Nova' }],
          imageUrl: 'https://img/1',
          votes: 3,
          submittedAt: '2026-11-20T10:00:00Z',
        },
      ],
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as {
      variables: { input: Record<string, unknown> };
    };
    expect(body.variables.input).toEqual(
      expect.objectContaining({
        target_type: 'STUDIO',
        target_id: 's1',
        status: 'PENDING',
        operation: 'CREATE',
      }),
    );
  });

  it('finds StashDB scenes by a studio page, and by day and title', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              queryScenes: {
                scenes: [
                  {
                    id: 'stashdb-scene',
                    title: 'The Perfect Christmas',
                    date: '2026-12-20',
                    studio: { id: 'studio', name: 'Taboo Heat' },
                    performers: [],
                    tags: [],
                    urls: [{ url: 'https://www.tabooheat.com/en/video/1' }],
                  },
                ],
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const stashdb = { baseUrl: 'https://stashdb.org/graphql', apiKey: 'key' };

    const byUrl = await adapter.findScenesByUrl(
      stashdb,
      'https://www.tabooheat.com/en/video/1',
    );
    const byTitle = await adapter.findScenesByDateAndTitle(
      stashdb,
      '2026-12-20',
      'The Perfect Christmas',
    );

    const bodies = fetchMock.mock.calls.map(
      ([, init]) =>
        JSON.parse((init as RequestInit).body as string) as {
          query: string;
          variables: Record<string, unknown>;
        },
    );
    expect(bodies[0].query).toContain('url: { value: $url, modifier: EQUALS }');
    expect(bodies[0].variables).toEqual({
      url: 'https://www.tabooheat.com/en/video/1',
    });
    expect(bodies[1].query).toContain(
      'date: { value: $date, modifier: EQUALS }',
    );
    expect(bodies[1].variables).toEqual({
      date: '2026-12-20',
      text: 'The Perfect Christmas',
    });
    expect(byUrl.map((scene) => scene.id)).toEqual(['stashdb-scene']);
    expect(byTitle.complete).toBe(true);
    expect(byTitle.scenes[0]).toMatchObject({
      title: 'The Perfect Christmas',
      studio: { name: 'Taboo Heat' },
    });
    // A lookup for another catalog's page doesn't say whether StashDB is up.
    expect(runtimeHealthService.recordSuccess).not.toHaveBeenCalled();
  });
});
