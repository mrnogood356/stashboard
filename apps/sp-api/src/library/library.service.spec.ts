import { PrismaService } from '../prisma/prisma.service';
import { LibrarySceneQueryService } from './library-scene-query.service';
import type { MovieFolderService } from '../movies/movie-folder';
import { LibraryService, sharedFolder } from './library.service';

const librarySceneListSelect = {
  stashSceneId: true,
  linkedStashId: true,
  title: true,
  description: true,
  imageUrl: true,
  posterGroupId: true,
  posterUrl: true,
  studioId: true,
  studioName: true,
  studioImageUrl: true,
  performerNames: true,
  releaseDate: true,
  productionDate: true,
  duration: true,
  width: true,
  height: true,
  viewUrl: true,
  localCreatedAt: true,
};

function buildLibraryRow(overrides: Record<string, unknown> = {}) {
  return {
    stashSceneId: '411',
    linkedStashId: 'stash-411',
    linkedCatalogRefs: ['STASHDB|stash-411'],
    title: 'Fresh Local Scene',
    description: 'Already indexed locally.',
    imageUrl: 'http://stash.local/scene/411/screenshot?t=1711000411',
    studioId: 'studio-1',
    studioName: 'Archive',
    studioImageUrl: 'http://stash.local/studio/studio-1/image?t=1711000001',
    performerIds: ['performer-1'],
    performerNames: ['Performer One'],
    tagIds: ['tag-1', 'tag-2'],
    tagNames: ['Tag One', 'Tag Two'],
    releaseDate: '2026-03-24',
    productionDate: '2025-11-02',
    duration: 1800,
    width: 3840,
    height: 2160,
    viewUrl: 'http://stash.local/scenes/411',
    localCreatedAt: new Date('2026-03-23T00:00:00.000Z'),
    localUpdatedAt: new Date('2026-03-24T00:00:00.000Z'),
    hasFavoritePerformer: false,
    favoriteStudio: false,
    hasFavoriteTag: false,
    lastSyncedAt: new Date('2026-03-30T00:00:00.000Z'),
    createdAt: new Date('2026-03-30T00:00:00.000Z'),
    updatedAt: new Date('2026-03-30T00:00:00.000Z'),
    ...overrides,
  };
}

describe('LibraryService', () => {
  const librarySceneIndexFindManyMock = jest.fn();
  const librarySceneIndexCountMock = jest.fn();
  const syncStateFindUniqueMock = jest.fn();
  const queryRawMock = jest.fn();
  const movieFoldersMock = jest.fn();
  const whisparrReadyMock = jest.fn();

  const prismaService = {
    librarySceneIndex: {
      findMany: librarySceneIndexFindManyMock,
      count: librarySceneIndexCountMock,
    },
    syncState: { findUnique: syncStateFindUniqueMock },
    $queryRaw: queryRawMock,
  } as unknown as PrismaService;

  let service: LibraryService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LibraryService(
      prismaService,
      new LibrarySceneQueryService(prismaService),
      {
        folders: movieFoldersMock,
        whisparrReady: whisparrReadyMock,
      } as unknown as MovieFolderService,
    );
    movieFoldersMock.mockResolvedValue([]);
    whisparrReadyMock.mockResolvedValue(true);
    librarySceneIndexFindManyMock.mockResolvedValue([buildLibraryRow()]);
    librarySceneIndexCountMock.mockResolvedValue(3);
    // The last library sync began at midnight and took a minute.
    syncStateFindUniqueMock.mockResolvedValue({
      lastSuccessAt: new Date('2026-03-30T00:01:00.000Z'),
      lastDurationMs: 60_000,
      lastProcessedCount: 3,
    });
    queryRawMock.mockResolvedValue([]);
  });

  it('gives a movie its poster, from its Stash group’s front cover', async () => {
    librarySceneIndexFindManyMock.mockResolvedValue([
      buildLibraryRow({
        posterGroupId: '5',
        posterUrl: 'http://stash.local/group/5/frontimage?t=1700',
      }),
    ]);

    const result = await service.getScenesFeed(1, 24);

    expect(result.items[0].posterUrl).toBe(
      '/api/media/stash/groups/5/front?v=1700&w=480',
    );
  });

  it('builds the library feed from the local-library projection', async () => {
    const result = await service.getScenesFeed(1, 2);

    expect(result.total).toBe(3);
    expect(result.hasMore).toBe(true);
    expect(result.latestSyncAt).toEqual(new Date('2026-03-30T00:00:00.000Z'));
    expect(result.items).toEqual([
      {
        id: '411',
        activeCatalogSceneId: 'stash-411',
        title: 'Fresh Local Scene',
        description: 'Already indexed locally.',
        imageUrl: '/api/media/stash/scenes/411/screenshot?v=1711000411',
        cardImageUrl:
          '/api/media/stash/scenes/411/screenshot?v=1711000411&w=480',
        posterUrl: null,
        studioId: 'studio-1',
        studio: 'Archive',
        studioImageUrl: '/api/media/stash/studios/studio-1/logo?v=1711000001',
        performerNames: ['Performer One'],
        releaseDate: '2026-03-24',
        productionDate: '2025-11-02',
        duration: 1800,
        width: 3840,
        height: 2160,
        localCreatedAt: new Date('2026-03-23T00:00:00.000Z'),
        type: 'SCENE',
        source: 'STASH',
        viewUrl: 'http://stash.local/scenes/411',
      },
    ]);
    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        orderBy: [
          { releaseDate: { sort: 'desc', nulls: 'last' } },
          { title: 'asc' },
          { stashSceneId: 'asc' },
        ],
        select: librarySceneListSelect,
        skip: 0,
        take: 2,
      }),
    );
    expect(librarySceneIndexCountMock).toHaveBeenCalledWith({ where: {} });
  });

  it('loads a preview-sized projection slice without counting the full result set', async () => {
    const result = await service.getScenesPreview(
      12,
      'CREATED_AT',
      'DESC',
      'archive',
      [' tag-1 ', 'tag-1'],
      'AND',
      [' studio-1 ', 'studio-1'],
      true,
      false,
      true,
    );

    expect(result).toEqual([
      {
        id: '411',
        activeCatalogSceneId: 'stash-411',
        title: 'Fresh Local Scene',
        description: 'Already indexed locally.',
        imageUrl: '/api/media/stash/scenes/411/screenshot?v=1711000411',
        cardImageUrl:
          '/api/media/stash/scenes/411/screenshot?v=1711000411&w=480',
        posterUrl: null,
        studioId: 'studio-1',
        studio: 'Archive',
        studioImageUrl: '/api/media/stash/studios/studio-1/logo?v=1711000001',
        performerNames: ['Performer One'],
        releaseDate: '2026-03-24',
        productionDate: '2025-11-02',
        duration: 1800,
        width: 3840,
        height: 2160,
        localCreatedAt: new Date('2026-03-23T00:00:00.000Z'),
        type: 'SCENE',
        source: 'STASH',
        viewUrl: 'http://stash.local/scenes/411',
      },
    ]);
    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith({
      where: {
        AND: [
          {
            OR: [
              { title: { contains: 'archive', mode: 'insensitive' } },
              { description: { contains: 'archive', mode: 'insensitive' } },
              { studioName: { contains: 'archive', mode: 'insensitive' } },
              { performerNames: { has: 'archive' } },
            ],
          },
          {
            tagIds: {
              hasEvery: ['tag-1'],
            },
          },
          {
            studioId: {
              in: ['studio-1'],
            },
          },
          { hasFavoritePerformer: true },
          { hasFavoriteTag: true },
        ],
      },
      orderBy: [
        { localCreatedAt: { sort: 'desc', nulls: 'last' } },
        { title: 'asc' },
        { stashSceneId: 'asc' },
      ],
      select: librarySceneListSelect,
      take: 12,
    });
    expect(librarySceneIndexCountMock).not.toHaveBeenCalled();
  });

  it('does not expose a catalog link id when the projection lacks an active-provider match', async () => {
    librarySceneIndexFindManyMock.mockResolvedValue([
      buildLibraryRow({
        linkedStashId: null,
        linkedCatalogRefs: ['FANSDB|stash-411'],
      }),
    ]);
    librarySceneIndexCountMock.mockResolvedValue(1);

    const result = await service.getScenesFeed(1, 1);

    expect(result.items).toEqual([
      expect.objectContaining({
        id: '411',
        activeCatalogSceneId: null,
      }),
    ]);
  });

  it('applies query, tag, studio, and sort filters in the database query', async () => {
    await service.getScenesFeed(
      2,
      10,
      'TITLE',
      'ASC',
      'archive',
      ['tag-1', 'tag-2'],
      'AND',
      ['studio-1', 'studio-2'],
    );

    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { title: { contains: 'archive', mode: 'insensitive' } },
                { description: { contains: 'archive', mode: 'insensitive' } },
                { studioName: { contains: 'archive', mode: 'insensitive' } },
                { performerNames: { has: 'archive' } },
              ],
            },
            {
              tagIds: {
                hasEvery: ['tag-1', 'tag-2'],
              },
            },
            {
              studioId: {
                in: ['studio-1', 'studio-2'],
              },
            },
          ],
        },
        orderBy: [{ title: 'asc' }, { stashSceneId: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
  });

  it('sorts by production date, with scenes without one last', async () => {
    await service.getScenesFeed(1, 10, 'PRODUCTION_DATE', 'DESC');

    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [
          { productionDate: { sort: 'desc', nulls: 'last' } },
          { releaseDate: { sort: 'desc', nulls: 'last' } },
          { title: 'asc' },
          { stashSceneId: 'asc' },
        ],
      }),
    );
  });

  describe('movies and scenes', () => {
    const feed = (kind: 'MOVIES' | 'SCENES') =>
      service.getScenesFeed(
        1,
        24,
        'UPDATED_AT',
        'DESC',
        undefined,
        [],
        'OR',
        [],
        false,
        false,
        false,
        undefined,
        kind,
      );

    beforeEach(() => {
      // The folders Whisparr keeps two movies in, as Stash sees them.
      movieFoldersMock.mockResolvedValue([
        '/media/movies/A (2026)',
        '/media/movies/B (2025)',
      ]);
    });

    it('shows as movies the files in a movie’s folder, as Stash sees it', async () => {
      const result = await feed('MOVIES');

      expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                OR: [
                  { filePath: { startsWith: '/media/movies/A (2026)/' } },
                  { filePath: { startsWith: '/media/movies/B (2025)/' } },
                ],
              },
            ],
          },
        }),
      );
      expect(result.movieFolder).toBe('/media/movies');
    });

    it('still lists scenes when Whisparr can’t be asked, but not movies', async () => {
      movieFoldersMock.mockRejectedValue(new Error('Whisparr is unreachable'));
      await expect(feed('SCENES')).resolves.toMatchObject({
        movieFolder: null,
      });
      await expect(feed('MOVIES')).rejects.toThrow('Whisparr is unreachable');
    });

    it('shows as scenes everything else, and files not known yet', async () => {
      await feed('SCENES');

      expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                OR: [
                  { filePath: null },
                  {
                    NOT: {
                      OR: [
                        { filePath: { startsWith: '/media/movies/A (2026)/' } },
                        { filePath: { startsWith: '/media/movies/B (2025)/' } },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        }),
      );
    });

    it('has no movies, and every scene, while Whisparr has no movies', async () => {
      movieFoldersMock.mockResolvedValue([]);

      const movies = await feed('MOVIES');
      expect(movies).toMatchObject({
        total: 0,
        items: [],
        movieFolder: null,
        whisparrReady: true,
      });
      expect(librarySceneIndexFindManyMock).not.toHaveBeenCalled();

      // Without Whisparr set up, Movies says so.
      whisparrReadyMock.mockResolvedValue(false);
      await expect(feed('MOVIES')).resolves.toMatchObject({
        whisparrReady: false,
      });

      const scenes = await feed('SCENES');
      expect(scenes.movieFolder).toBeNull();
      expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });
  });

  it('applies local favorite overlay filters from the library surface', async () => {
    await service.getScenesFeed(
      1,
      24,
      'UPDATED_AT',
      'DESC',
      undefined,
      [],
      'OR',
      [],
      true,
      true,
      false,
    );

    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ hasFavoritePerformer: true }, { favoriteStudio: true }],
        },
      }),
    );
  });

  it('returns indexed tag options from the local-library projection', async () => {
    queryRawMock.mockResolvedValue([
      { id: 'tag-1', name: 'Tag One' },
      { id: 'tag-2', name: 'Tag Two' },
    ]);

    await expect(service.searchTags('tag')).resolves.toEqual([
      { id: 'tag-1', name: 'Tag One' },
      { id: 'tag-2', name: 'Tag Two' },
    ]);
    expect(queryRawMock).toHaveBeenCalledTimes(1);
  });

  it('prefilters tag option search before unnesting every tag row', async () => {
    await service.searchTags('tag');

    expect(queryRawMock).toHaveBeenCalledTimes(1);

    const query = queryRawMock.mock.calls[0][0] as {
      strings: string[];
      values: unknown[];
    };

    expect(query.strings.join(' ')).toContain(
      `library_scene_tag_names_search_text("tagNames") ILIKE`,
    );
    expect(query.strings.join(' ')).toContain(
      `CROSS JOIN LATERAL unnest("tagIds", "tagNames")`,
    );
    expect(query.values).toEqual(['%tag%', '%tag%', 200]);
  });

  it('lists everyone in your own scenes, most scenes first, a page at a time', async () => {
    queryRawMock.mockResolvedValueOnce([
      { id: '7', name: 'Alex Rivers', count: 12 },
      { id: '8', name: 'Alexa Lane', count: 3 },
    ]);

    const result = await service.listPerformers('alex', 1, 1);

    expect(result).toEqual({
      total: 2,
      page: 1,
      perPage: 1,
      hasMore: true,
      snapshot: expect.any(String),
      items: [
        {
          id: '7',
          name: 'Alex Rivers',
          count: 12,
          imageUrl: '/api/media/stash/performers/7/image?w=480',
        },
      ],
    });
    const list = queryRawMock.mock.calls[0][0] as {
      strings: string[];
      values: unknown[];
    };
    expect(list.strings.join(' ')).toContain(
      'unnest(s."performerIds", s."performerNames")',
    );
    expect(list.strings.join(' ')).toContain(
      'ORDER BY count DESC, name ASC, id ASC',
    );
    expect(list.values).toEqual(['%alex%']);
  });

  it('pages through the order the first page saw, so nobody who moves up is missed', async () => {
    // First page: A, B | C, D.
    queryRawMock.mockResolvedValueOnce([
      { id: 'a', name: 'A', count: 9 },
      { id: 'b', name: 'B', count: 8 },
      { id: 'c', name: 'C', count: 7 },
      { id: 'd', name: 'D', count: 6 },
    ]);
    const first = await service.listStudios('', 1, 2);
    expect(first.items.map((item) => item.id)).toEqual(['a', 'b']);

    // D gets more scenes before Show more: ranked again, it'd be on page 1
    // and page 2 would be B, C. With the snapshot, page 2 is still C, D.
    queryRawMock.mockResolvedValueOnce([
      { id: 'd', name: 'D', count: 20 },
      { id: 'a', name: 'A', count: 9 },
      { id: 'b', name: 'B', count: 8 },
      { id: 'c', name: 'C', count: 7 },
    ]);
    const second = await service.listStudios('', 2, 2, first.snapshot);
    expect(second.items.map((item) => item.id)).toEqual(['c', 'd']);
    expect(second).toMatchObject({ hasMore: false, snapshot: first.snapshot });
    expect(queryRawMock).toHaveBeenCalledTimes(1);

    // A new search, or another list, ranks again.
    const again = await service.listStudios('', 1, 2);
    expect(again.items.map((item) => item.id)).toEqual(['d', 'a']);
    expect(again.snapshot).not.toBe(first.snapshot);
    queryRawMock.mockResolvedValueOnce([{ id: 'p', name: 'P', count: 1 }]);
    const people = await service.listPerformers('', 1, 2, first.snapshot);
    expect(people.items.map((item) => item.id)).toEqual(['p']);
  });

  it('lists every studio with a scene of yours in a steady order, names as plain text', async () => {
    queryRawMock.mockResolvedValueOnce([]);
    const result = await service.listStudios('A_B 50%', 9, 48);
    expect(result).toMatchObject({ total: 0, hasMore: false, items: [] });
    const list = queryRawMock.mock.calls[0][0] as {
      strings: string[];
      values: unknown[];
    };
    expect(list.strings.join(' ')).toContain(
      'ORDER BY count DESC, name ASC, id ASC',
    );
    expect(list.values[0]).toBe('%A\\_B 50\\%%');
  });

  it('searches tags and studios for what you typed, % and _ included', async () => {
    queryRawMock.mockResolvedValue([]);
    await service.searchTags('50%_off');
    await service.searchStudios('A_B');
    const [tags, studios] = queryRawMock.mock.calls.map(
      ([sql]) => sql as { strings: string[]; values: unknown[] },
    );
    expect(tags.values).toEqual(expect.arrayContaining(['%50\\%\\_off%']));
    expect(tags.strings.join(' ')).toContain("ESCAPE '\\'");
    expect(studios.values).toEqual(expect.arrayContaining(['%A\\_B%']));
    expect(studios.strings.join(' ')).toContain("ESCAPE '\\'");
  });

  it('returns indexed studio options from the local-library projection', async () => {
    queryRawMock.mockResolvedValue([{ id: 'studio-1', name: 'Archive' }]);

    await expect(service.searchStudios('arch')).resolves.toEqual([
      { id: 'studio-1', name: 'Archive' },
    ]);
    expect(queryRawMock).toHaveBeenCalledTimes(1);
  });

  it('deduplicates trimmed tag and studio filters while preserving OR matching', async () => {
    await service.getScenesFeed(
      1,
      24,
      'RELEASE_DATE',
      'DESC',
      undefined,
      [' tag-1 ', 'tag-1', 'tag-2'],
      'OR',
      [' studio-1 ', 'studio-1', 'studio-2'],
    );

    expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              tagIds: {
                hasSome: ['tag-1', 'tag-2'],
              },
            },
            {
              studioId: {
                in: ['studio-1', 'studio-2'],
              },
            },
          ],
        },
      }),
    );
  });

  it('lists the most used tags and studios when nothing is typed', async () => {
    queryRawMock.mockResolvedValue([
      { id: 'tag-1', name: 'Outdoor', count: 40 },
    ]);

    await expect(service.searchTags('   ')).resolves.toEqual([
      { id: 'tag-1', name: 'Outdoor', count: 40 },
    ]);
    await service.searchStudios('');

    const [tags, studios] = queryRawMock.mock.calls.map(
      (call) => call[0] as { strings: string[]; values: unknown[] },
    );
    expect(tags.strings.join(' ')).not.toContain('ILIKE');
    expect(tags.strings.join(' ')).toContain('ORDER BY count DESC');
    expect(studios.strings.join(' ')).not.toContain('ILIKE');
    expect(studios.values).toEqual([200]);
  });

  it("narrows options to one performer's or studio's scenes", async () => {
    await service.searchTags(undefined, { performerId: 'p1' });
    await service.searchStudios('arc', { performerId: 'p1' });
    await service.searchTags(undefined, { studioId: 's1' });

    const [perfTags, perfStudios, studioTags] = queryRawMock.mock.calls.map(
      (call) => call[0] as { strings: string[]; values: unknown[] },
    );
    expect(perfTags.strings.join(' ')).toContain('"performerIds" @> ARRAY[');
    expect(perfTags.values).toEqual(['p1', 200]);
    expect(perfStudios.values).toEqual(['%arc%', 'p1', 200]);
    expect(studioTags.strings.join(' ')).toContain('"studioId" =');
    expect(studioTags.values).toEqual(['s1', 200]);
  });
});

describe('sharedFolder', () => {
  it('names the folder the movie folders are in', () => {
    expect(sharedFolder(['/media/movies/A (2026)'])).toBe('/media/movies');
    expect(
      sharedFolder(['/media/movies/A (2026)', '/media/movies/B (2025)/']),
    ).toBe('/media/movies');
    expect(sharedFolder(['/a/movies/A', '/b/movies/B'])).toBe('/a/movies');
    expect(sharedFolder([])).toBeNull();
  });
});
