import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  HomeRailContentType,
  HomeRailKey,
  HomeRailKind,
  HomeRailSource,
} from '@prisma/client';
import { LibraryService } from '../library/library.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { SceneStatusService } from '../scene-status/scene-status.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { HybridScenesService } from '../hybrid-scenes/hybrid-scenes.service';
import { AcquisitionService } from '../acquisition/acquisition.service';
import { ScenesService } from '../scenes/scenes.service';
import { HomeService, viewerDay } from './home.service';

const now = new Date('2026-03-24T00:00:00.000Z');

function buildRail(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'rail-default',
    key: null,
    kind: HomeRailKind.CUSTOM,
    source: HomeRailSource.STASHDB,
    contentType: HomeRailContentType.SCENES,
    title: 'Custom Rail',
    subtitle: 'Custom subtitle',
    enabled: true,
    sortOrder: 0,
    config: {
      sort: 'DATE',
      direction: 'DESC',
      favorites: null,
      tagIds: [],
      tagNames: [],
      tagMode: null,
      studioIds: [],
      studioNames: [],
      limit: 16,
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildStashRail(overrides: Partial<Record<string, unknown>> = {}) {
  return buildRail({
    source: HomeRailSource.STASH,
    config: {
      sort: 'CREATED_AT',
      direction: 'DESC',
      titleQuery: null,
      tagIds: [],
      tagNames: [],
      tagMode: null,
      studioIds: [],
      studioNames: [],
      favoritePerformersOnly: false,
      favoriteStudiosOnly: false,
      favoriteTagsOnly: false,
      limit: 16,
    },
    ...overrides,
  });
}

function buildHybridRail(overrides: Partial<Record<string, unknown>> = {}) {
  return buildRail({
    source: HomeRailSource.HYBRID,
    config: {
      sort: 'DATE',
      direction: 'DESC',
      stashdbFavorites: null,
      tagIds: [],
      tagNames: [],
      tagMode: null,
      studioIds: [],
      studioNames: [],
      stashFavoritePerformersOnly: false,
      stashFavoriteStudiosOnly: false,
      stashFavoriteTagsOnly: false,
      libraryAvailability: 'MISSING_FROM_LIBRARY',
      limit: 16,
    },
    ...overrides,
  });
}

describe('HomeService', () => {
  const upsertMock = jest.fn();
  const findManyMock = jest.fn();
  const updateMock = jest.fn();
  const updateManyMock = jest.fn();
  const transactionMock = jest.fn();
  const findFirstMock = jest.fn();
  const createMock = jest.fn();
  const countMock = jest.fn();
  const findUniqueMock = jest.fn();
  const deleteMock = jest.fn();
  const integrationFindUniqueMock = jest.fn();
  const libraryGetScenesPreviewMock = jest.fn();
  const libraryGetScenesFeedMock = jest.fn();
  const librarySearchTagsMock = jest.fn();
  const librarySearchStudiosMock = jest.fn();
  const stashGetLocalSceneFeedMock = jest.fn();
  const stashSearchTagsMock = jest.fn();
  const stashSearchStudiosMock = jest.fn();
  const stashFindScenesByStashIdMock = jest.fn();
  const stashdbGetScenesBySortMock = jest.fn();
  const sceneStatusResolveForScenesMock = jest.fn();
  const sceneIndexFindManyMock = jest.fn();
  const acquisitionGetScenesFeedMock = jest.fn();
  const acquisitionService = {
    getScenesFeed: acquisitionGetScenesFeedMock,
  } as unknown as AcquisitionService;
  const stashGetLocalScenesByPlaybackMock = jest.fn();
  const stashGetScenesInProgressMock = jest.fn();

  const prismaService = {
    homeRail: {
      upsert: upsertMock,
      findMany: findManyMock,
      update: updateMock,
      updateMany: updateManyMock,
      findFirst: findFirstMock,
      create: createMock,
      findUnique: findUniqueMock,
      delete: deleteMock,
      count: countMock,
    },
    integrationConfig: {
      findUnique: integrationFindUniqueMock,
    },
    sceneIndex: {
      findMany: sceneIndexFindManyMock,
    },
    $transaction: transactionMock,
  } as unknown as PrismaService;

  const libraryService = {
    getScenesPreview: libraryGetScenesPreviewMock,
    getScenesFeed: libraryGetScenesFeedMock,
    searchTags: librarySearchTagsMock,
    searchStudios: librarySearchStudiosMock,
  } as unknown as LibraryService;

  const stashAdapter = {
    getLocalSceneFeed: stashGetLocalSceneFeedMock,
    searchTags: stashSearchTagsMock,
    searchStudios: stashSearchStudiosMock,
    findScenesByStashId: stashFindScenesByStashIdMock,
    getLocalScenesByPlayback: stashGetLocalScenesByPlaybackMock,
    getScenesInProgress: stashGetScenesInProgressMock,
  } as unknown as StashAdapter;

  const stashdbAdapter = {
    getScenesBySort: stashdbGetScenesBySortMock,
  } as unknown as StashdbAdapter;

  const sceneStatusResolveLocalMock = jest.fn().mockResolvedValue(new Map());
  const sceneStatusService = {
    resolveForScenes: sceneStatusResolveForScenesMock,
    resolveLocalSceneIds: sceneStatusResolveLocalMock,
  } as unknown as SceneStatusService;
  const catalogProviderService = {
    getConfiguredCatalogProvider: jest.fn(),
  } as unknown as CatalogProviderService;

  let service: HomeService;
  let hybridScenesService: HybridScenesService;

  beforeEach(() => {
    jest.clearAllMocks();
    countMock.mockResolvedValue(3);
    transactionMock.mockImplementation(
      (operations: Array<Promise<unknown>> | ((tx: unknown) => unknown)) =>
        typeof operations === 'function'
          ? operations({
              ...prismaService,
              $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
            })
          : Promise.all(operations),
    );
    updateManyMock.mockResolvedValue({ count: 0 });
    libraryGetScenesPreviewMock.mockResolvedValue([]);
    libraryGetScenesFeedMock.mockResolvedValue({
      total: 0,
      page: 1,
      perPage: 16,
      hasMore: false,
      items: [],
    });
    librarySearchTagsMock.mockResolvedValue([]);
    librarySearchStudiosMock.mockResolvedValue([]);
    sceneStatusResolveForScenesMock.mockResolvedValue(new Map());
    catalogProviderService.getConfiguredCatalogProvider = jest
      .fn()
      .mockResolvedValue({
        integrationType: 'STASHDB',
        providerKey: 'STASHDB',
        label: 'StashDB',
        baseUrl: 'http://stashdb.local/graphql',
        apiKey: 'stashdb-secret',
      });
    hybridScenesService = new HybridScenesService(stashAdapter, stashdbAdapter);
    service = new HomeService(
      prismaService,
      libraryService,
      catalogProviderService,
      sceneStatusService,
      hybridScenesService,
      acquisitionService,
      stashAdapter,
    );
  });

  it('bootstraps built-in rails, disables legacy hybrid rails, and returns supported rails in sort order', async () => {
    upsertMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([
      buildRail({
        id: 'built-in-1',
        key: HomeRailKey.FAVORITE_STUDIOS,
        kind: HomeRailKind.BUILTIN,
        title: 'Latest From Favorite Studios',
        subtitle: 'Studios subtitle',
        sortOrder: 0,
      }),
      buildRail({
        id: 'built-in-2',
        key: HomeRailKey.FAVORITE_PERFORMERS,
        kind: HomeRailKind.BUILTIN,
        title: 'Latest From Favorite Performers',
        subtitle: 'Performers subtitle',
        sortOrder: 1,
        config: null,
      }),
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
        title: 'Recently Added to Library',
        subtitle: 'Library subtitle',
        sortOrder: 2,
      }),
    ]);

    const result = await service.getRails();

    expect(upsertMock).toHaveBeenCalledTimes(7);
    expect(updateManyMock).toHaveBeenCalledWith({
      where: {
        source: 'HYBRID',
        enabled: true,
      },
      data: {
        enabled: false,
      },
    });
    expect(findManyMock).toHaveBeenCalledWith({
      where: {
        source: {
          not: 'HYBRID',
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(result.map((rail) => rail.key)).toEqual([
      'FAVORITE_STUDIOS',
      'FAVORITE_PERFORMERS',
      'RECENTLY_ADDED_LIBRARY',
    ]);
    expect(result[0]).toMatchObject({
      kind: 'BUILTIN',
      editable: false,
      deletable: false,
      config: { favorites: 'STUDIO', limit: 16 },
    });
    expect(result[1]).toMatchObject({
      config: { favorites: 'PERFORMER', limit: 16 },
    });
    expect(result[2]).toMatchObject({
      source: 'STASH',
      config: { sort: 'CREATED_AT', direction: 'DESC', limit: 16 },
    });
  });

  it('renumbers rails once at setup, so a new built-in rail never shares a place', async () => {
    upsertMock.mockResolvedValue({});
    updateMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([
      buildRail({ id: 'custom-1', sortOrder: 3 }),
      buildStashRail({
        id: 'built-in-still-waiting',
        key: HomeRailKey.STILL_WAITING,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 3,
      }),
    ]);

    await service.getRails();
    await service.getRails();

    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'custom-1' },
      data: { sortOrder: 0 },
    });
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'built-in-still-waiting' },
      data: { sortOrder: 1 },
    });
  });

  it('sets up the built-in rails once, not on every request', async () => {
    upsertMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([]);

    await service.getRails();
    await service.getRails();
    await service.getRails();

    expect(upsertMock).toHaveBeenCalledTimes(7);
    expect(updateManyMock).toHaveBeenCalledTimes(1);
  });

  it('tries the built-in rail setup again after it fails', async () => {
    upsertMock.mockRejectedValueOnce(new Error('db down'));
    upsertMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([]);

    await expect(service.getRails()).rejects.toThrow('db down');
    await service.getRails();

    expect(upsertMock).toHaveBeenCalledTimes(8);
  });

  it('keeps the catalog a catalog row was made for, and refuses one on a library row', async () => {
    upsertMock.mockResolvedValue({});
    findFirstMock.mockResolvedValue(
      buildStashRail({ id: 'built-in-3', sortOrder: 2 }),
    );
    createMock.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(buildRail({ id: 'custom-2', ...data })),
    );
    const config = {
      sort: 'DATE' as const,
      direction: 'DESC' as const,
      tagIds: [],
      tagNames: [],
      studioIds: [],
      studioNames: [],
      limit: 12,
    };

    await service.createRail({
      source: 'STASHDB',
      title: 'New on ThePornDB',
      enabled: true,
      config: { ...config, catalog: 'theporndb' as never },
    });
    await service.createRail({
      source: 'STASHDB',
      title: 'Main catalog',
      enabled: true,
      config: { ...config, catalog: 'NOT_A_CATALOG' as never },
    });

    const saved = createMock.mock.calls.map(
      ([arg]) =>
        (arg as { data: { config: { catalog: unknown } } }).data.config.catalog,
    );
    expect(saved).toEqual(['THEPORNDB', null]);
    await expect(
      service.createRail({
        source: 'STASH',
        title: 'Library',
        enabled: true,
        config: { ...config, sort: 'CREATED_AT' as const, catalog: 'FANSDB' },
      }),
    ).rejects.toThrow('Field catalog is not supported for STASH Home rails.');
  });

  it('refuses a new row once Home has as many as a backup can hold', async () => {
    upsertMock.mockResolvedValue({});
    countMock.mockResolvedValue(500);

    await expect(
      service.createRail({
        source: 'STASHDB',
        title: 'One too many',
        enabled: true,
        config: {
          sort: 'DATE',
          direction: 'DESC',
          tagIds: [],
          tagNames: [],
          studioIds: [],
          studioNames: [],
          limit: 12,
        },
      }),
    ).rejects.toThrow('Home can have up to 500 rows. Delete one first.');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('creates a custom StashDB scenes rail', async () => {
    upsertMock.mockResolvedValue({});
    findFirstMock.mockResolvedValue(
      buildStashRail({ id: 'built-in-3', sortOrder: 2 }),
    );
    createMock.mockResolvedValue(
      buildRail({
        id: 'custom-1',
        title: 'Weekend Queue',
        subtitle: null,
        sortOrder: 3,
        config: {
          sort: 'TRENDING',
          direction: 'ASC',
          favorites: 'ALL',
          tagIds: ['tag-1', 'tag-1', 'tag-2'],
          tagNames: ['Feature', 'Feature', 'Spotlight'],
          tagMode: 'AND',
          studioIds: ['studio-1'],
          studioNames: ['Pulse'],
          limit: 30,
        },
      }),
    );

    const result = await service.createRail({
      source: 'STASHDB',
      title: ' Weekend Queue ',
      subtitle: '  ',
      enabled: true,
      config: {
        sort: 'TRENDING',
        direction: 'ASC',
        favorites: 'ALL',
        tagIds: ['tag-1', 'tag-1', 'tag-2'],
        tagNames: ['Feature', 'Feature', 'Spotlight'],
        tagMode: 'AND',
        studioIds: ['studio-1'],
        studioNames: ['Pulse'],
        limit: 40,
      },
    });

    expect(createMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        key: null,
        kind: 'CUSTOM',
        source: 'STASHDB',
        contentType: 'SCENES',
        title: 'Weekend Queue',
        subtitle: null,
        sortOrder: 3,
        config: {
          catalog: null,
          sort: 'TRENDING',
          direction: 'ASC',
          favorites: 'ALL',
          tagIds: ['tag-1', 'tag-2'],
          tagNames: ['Feature', 'Spotlight'],
          tagMode: 'AND',
          studioIds: ['studio-1'],
          studioNames: ['Pulse'],
          limit: 30,
        },
      }),
    });
    expect(result).toMatchObject({
      id: 'custom-1',
      kind: 'CUSTOM',
      editable: true,
      deletable: true,
    });
  });

  it('creates a custom Stash rail with the constrained local-library config', async () => {
    upsertMock.mockResolvedValue({});
    findFirstMock.mockResolvedValue(
      buildStashRail({ id: 'built-in-3', sortOrder: 2 }),
    );
    createMock.mockResolvedValue(
      buildStashRail({
        id: 'custom-stash-1',
        title: 'Newest Library Scenes',
        subtitle: null,
        sortOrder: 3,
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          titleQuery: null,
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: [],
          studioNames: [],
          favoritePerformersOnly: false,
          favoriteStudiosOnly: false,
          favoriteTagsOnly: false,
          limit: 22,
        },
      }),
    );

    const result = await service.createRail({
      source: 'STASH',
      title: ' Newest Library Scenes ',
      subtitle: '',
      enabled: true,
      config: {
        sort: 'CREATED_AT',
        direction: 'DESC',
        limit: 22,
      },
    });

    expect(createMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'STASH',
        title: 'Newest Library Scenes',
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          titleQuery: null,
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: [],
          studioNames: [],
          favoritePerformersOnly: false,
          favoriteStudiosOnly: false,
          favoriteTagsOnly: false,
          limit: 22,
        },
      }),
    });
    expect(result).toMatchObject({
      id: 'custom-stash-1',
      source: 'STASH',
      config: {
        sort: 'CREATED_AT',
        direction: 'DESC',
        limit: 22,
      },
    });
  });

  it('rejects creation of custom hybrid rails', async () => {
    upsertMock.mockResolvedValue({});

    await expect(
      service.createRail({
        source: 'HYBRID' as never,
        title: ' Missing Favorite Studios ',
        subtitle: '',
        enabled: true,
        config: {
          sort: 'DATE',
          direction: 'DESC',
          limit: 18,
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('updates a custom rail config and metadata', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(buildRail({ id: 'custom-1' }));
    updateMock.mockResolvedValue(
      buildRail({
        id: 'custom-1',
        title: 'Fresh Picks',
        subtitle: 'Updated subtitle',
        enabled: false,
        config: {
          sort: 'UPDATED_AT',
          direction: 'DESC',
          favorites: null,
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: ['studio-2', 'studio-3'],
          studioNames: ['North', 'South'],
          limit: 12,
        },
      }),
    );

    const result = await service.updateRail('custom-1', {
      source: 'STASHDB',
      title: 'Fresh Picks',
      subtitle: 'Updated subtitle',
      enabled: false,
      config: {
        sort: 'UPDATED_AT',
        direction: 'DESC',
        favorites: null,
        tagIds: [],
        tagNames: [],
        tagMode: null,
        studioIds: ['studio-2', 'studio-3'],
        studioNames: ['North', 'South'],
        limit: 12,
      },
    });

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'custom-1' },
      data: expect.objectContaining({
        title: 'Fresh Picks',
        subtitle: 'Updated subtitle',
        enabled: false,
      }),
    });
    expect(result).toMatchObject({
      id: 'custom-1',
      title: 'Fresh Picks',
      enabled: false,
      config: {
        sort: 'UPDATED_AT',
        studioIds: ['studio-2', 'studio-3'],
      },
    });
  });

  it('updates a custom Stash rail and keeps source immutable', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildStashRail({
        id: 'custom-stash-1',
        config: {
          sort: 'UPDATED_AT',
          direction: 'ASC',
          titleQuery: 'anthology',
          tagIds: ['tag-1', 'tag-2'],
          tagNames: ['Feature', 'Archive'],
          tagMode: 'AND',
          studioIds: ['studio-1'],
          studioNames: ['Pulse'],
          favoritePerformersOnly: true,
          favoriteStudiosOnly: false,
          favoriteTagsOnly: false,
          limit: 10,
        },
      }),
    );
    updateMock.mockResolvedValue(
      buildStashRail({
        id: 'custom-stash-1',
        title: 'Library A-Z',
        config: {
          sort: 'TITLE',
          direction: 'ASC',
          titleQuery: 'archive',
          tagIds: ['tag-1'],
          tagNames: ['Feature'],
          tagMode: 'OR',
          studioIds: ['studio-3'],
          studioNames: ['North'],
          favoritePerformersOnly: false,
          favoriteStudiosOnly: true,
          favoriteTagsOnly: true,
          limit: 12,
        },
      }),
    );

    const result = await service.updateRail('custom-stash-1', {
      source: 'STASH',
      title: 'Library A-Z',
      subtitle: null,
      enabled: true,
      config: {
        sort: 'TITLE',
        direction: 'ASC',
        titleQuery: 'archive',
        tagIds: ['tag-1'],
        tagNames: ['Feature'],
        tagMode: 'OR',
        studioIds: ['studio-3'],
        studioNames: ['North'],
        favoritePerformersOnly: false,
        favoriteStudiosOnly: true,
        favoriteTagsOnly: true,
        limit: 12,
      },
    });

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'custom-stash-1' },
      data: expect.objectContaining({
        title: 'Library A-Z',
        config: {
          sort: 'TITLE',
          direction: 'ASC',
          titleQuery: 'archive',
          tagIds: ['tag-1'],
          tagNames: ['Feature'],
          tagMode: 'OR',
          studioIds: ['studio-3'],
          studioNames: ['North'],
          favoritePerformersOnly: false,
          favoriteStudiosOnly: true,
          favoriteTagsOnly: true,
          limit: 12,
        },
      }),
    });
    expect(result).toMatchObject({
      source: 'STASH',
      config: {
        sort: 'TITLE',
        direction: 'ASC',
        titleQuery: 'archive',
        tagIds: ['tag-1'],
        studioIds: ['studio-3'],
        favoriteStudiosOnly: true,
      },
    });
  });

  it('rejects editing legacy hybrid rails', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildHybridRail({
        id: 'custom-hybrid-1',
      }),
    );

    await expect(
      service.updateRail('custom-hybrid-1', {
        source: 'STASHDB',
        title: 'Already in Library Favorites',
        subtitle: 'Updated subtitle',
        enabled: false,
        config: {
          sort: 'TITLE',
          direction: 'ASC',
          limit: 12,
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects unsupported source-specific config pollution, hybrid source attempts, and source switching', async () => {
    upsertMock.mockResolvedValue({});

    await expect(
      service.createRail({
        source: 'STASH',
        title: 'Bad Stash Rail',
        subtitle: null,
        enabled: true,
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          favorites: 'ALL',
          limit: 16,
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    findUniqueMock.mockResolvedValue(buildRail({ id: 'custom-1' }));

    await expect(
      service.updateRail('custom-1', {
        source: 'HYBRID' as never,
        title: 'Bad Hybrid Rail',
        subtitle: null,
        enabled: true,
        config: {
          sort: 'DATE',
          direction: 'DESC',
          limit: 16,
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.updateRail('custom-1', {
        source: 'STASH',
        title: 'Crossed wires',
        subtitle: null,
        enabled: true,
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          limit: 16,
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deletes a custom rail and reindexes sort order', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildRail({ id: 'custom-1', sortOrder: 1 }),
    );
    deleteMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([
      buildRail({
        id: 'built-in-1',
        key: HomeRailKey.FAVORITE_STUDIOS,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 0,
      }),
      buildRail({
        id: 'built-in-2',
        key: HomeRailKey.FAVORITE_PERFORMERS,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 2,
      }),
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 3,
      }),
    ]);
    updateMock.mockResolvedValue({});

    await service.deleteRail('custom-1');

    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'custom-1' } });
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'built-in-2' },
      data: { sortOrder: 1 },
    });
  });

  it('rejects deletion of a built-in rail', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildRail({
        id: 'built-in-1',
        key: HomeRailKey.FAVORITE_STUDIOS,
        kind: HomeRailKind.BUILTIN,
      }),
    );

    await expect(service.deleteRail('built-in-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects editing a missing rail', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(null);

    await expect(
      service.updateRail('missing', {
        source: 'STASHDB',
        title: 'Missing',
        subtitle: null,
        enabled: true,
        config: {
          sort: 'DATE',
          direction: 'DESC',
          favorites: null,
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: [],
          studioNames: [],
          limit: 16,
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('updates enabled state and order by persisted rail id', async () => {
    const rails = [
      buildRail({
        id: 'built-in-1',
        key: HomeRailKey.FAVORITE_STUDIOS,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 0,
      }),
      buildRail({ id: 'custom-1', sortOrder: 1 }),
      buildRail({
        id: 'built-in-2',
        key: HomeRailKey.FAVORITE_PERFORMERS,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 2,
      }),
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
        sortOrder: 3,
      }),
    ];
    upsertMock.mockResolvedValue({});
    updateMock.mockResolvedValue({});
    findManyMock
      // The one-time setup's renumbering: already in order, nothing to do.
      .mockResolvedValueOnce(rails)
      .mockResolvedValueOnce(rails)
      .mockResolvedValueOnce([
        rails[2],
        { ...rails[0], enabled: false, sortOrder: 1 },
        { ...rails[1], enabled: true, sortOrder: 2 },
        { ...rails[3], enabled: true, sortOrder: 3 },
      ]);

    const result = await service.updateRails({
      rails: [
        { id: 'built-in-2', enabled: true },
        { id: 'built-in-1', enabled: false },
        { id: 'custom-1', enabled: true },
        { id: 'built-in-3', enabled: true },
      ],
    });

    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenNthCalledWith(1, {
      where: { id: 'built-in-2' },
      data: { enabled: true, sortOrder: 0 },
    });
    expect(updateMock).toHaveBeenNthCalledWith(2, {
      where: { id: 'built-in-1' },
      data: { enabled: false, sortOrder: 1 },
    });
    expect(updateMock).toHaveBeenNthCalledWith(3, {
      where: { id: 'custom-1' },
      data: { enabled: true, sortOrder: 2 },
    });
    expect(updateMock).toHaveBeenNthCalledWith(4, {
      where: { id: 'built-in-3' },
      data: { enabled: true, sortOrder: 3 },
    });
    expect(result.map((rail) => rail.id)).toEqual([
      'built-in-2',
      'built-in-1',
      'custom-1',
      'built-in-3',
    ]);
  });

  it('rejects duplicate ids in the reorder payload', async () => {
    upsertMock.mockResolvedValue({});
    findManyMock.mockResolvedValue([
      buildRail({
        id: 'built-in-1',
        key: HomeRailKey.FAVORITE_STUDIOS,
        kind: HomeRailKind.BUILTIN,
      }),
      buildRail({
        id: 'built-in-2',
        key: HomeRailKey.FAVORITE_PERFORMERS,
        kind: HomeRailKind.BUILTIN,
      }),
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
      }),
    ]);

    await expect(
      service.updateRails({
        rails: [
          { id: 'built-in-1', enabled: true },
          { id: 'built-in-1', enabled: false },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('starts Coming Soon from the viewer’s own day, not the server’s UTC one', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildRail({
        id: 'coming-soon',
        key: HomeRailKey.COMING_SOON,
        kind: HomeRailKind.BUILTIN,
        title: 'Coming Soon',
        config: { limit: 12 },
      }),
    );
    // A row that's kept (an empty one isn't), so only the day can rebuild it.
    const getCalendar = jest.fn().mockResolvedValue({
      items: [
        {
          id: 'waiting',
          title: 'Scene waiting',
          description: null,
          imageUrl: null,
          cardImageUrl: null,
          studioId: null,
          studio: 'Studio',
          studioImageUrl: null,
          releaseDate: '2026-12-24',
          duration: null,
          type: 'SCENE',
          source: 'STASHDB',
          status: { state: 'REQUESTED' },
          requestable: false,
        },
      ],
      complete: true,
      whisparr: 'ok',
    });
    service = new HomeService(
      prismaService,
      libraryService,
      catalogProviderService,
      sceneStatusService,
      hybridScenesService,
      acquisitionService,
      stashAdapter,
      undefined,
      { getCalendar } as unknown as ScenesService,
    );
    // 7 pm on the 23rd in UTC−6: already the 24th on the server's UTC clock.
    service.now = () => Date.parse('2026-12-24T01:00:00Z');

    await service.getRailContent('coming-soon', '2026-12-23');
    expect(getCalendar).toHaveBeenLastCalledWith(
      '2026-12-23',
      '2027-02-21',
      'ALL',
      'WHISPARR',
    );

    // The same day half a minute later: the kept row.
    service.now = () => Date.parse('2026-12-24T01:00:30Z');
    const kept = await service.getRailContent('coming-soon', '2026-12-23');
    expect(kept.items.map((item) => item.id)).toEqual(['waiting']);
    expect(getCalendar).toHaveBeenCalledTimes(1);

    // Another day, still within the kept row's minute: a new row.
    await service.getRailContent('coming-soon', '2026-12-24');
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(getCalendar).toHaveBeenLastCalledWith(
      '2026-12-24',
      expect.any(String),
      'ALL',
      'WHISPARR',
    );
  });

  it('takes the viewer’s day only when it’s a real day near the server’s', () => {
    const now = Date.parse('2026-12-24T01:00:00Z');
    expect(viewerDay('2026-12-23', now)).toBe('2026-12-23');
    expect(viewerDay('2026-12-25', now)).toBe('2026-12-25');
    expect(viewerDay(undefined, now)).toBe('2026-12-24');
    expect(viewerDay('2026-12-20', now)).toBe('2026-12-24');
    expect(viewerDay('2026-02-30', now)).toBe('2026-12-24');
    expect(viewerDay('soon', now)).toBe('2026-12-24');
    // Rolled over to 2 March, a day from this clock, but no real day.
    expect(viewerDay('2026-02-30', Date.parse('2026-03-01T12:00:00Z'))).toBe(
      '2026-03-01',
    );
  });

  it('leaves scenes already in the library out of Coming Soon, even from a kept row', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildRail({
        id: 'coming-soon',
        key: HomeRailKey.COMING_SOON,
        kind: HomeRailKind.BUILTIN,
        title: 'Coming Soon',
        config: { limit: 12 },
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    const scene = (id: string, state: string) => ({
      id,
      title: `Scene ${id}`,
      description: null,
      imageUrl: null,
      cardImageUrl: null,
      studioId: null,
      studio: 'Studio',
      studioImageUrl: null,
      releaseDate: today,
      duration: null,
      type: 'SCENE',
      source: 'STASHDB',
      status: { state },
      requestable: false,
    });
    const getCalendar = jest.fn().mockResolvedValue({
      items: [scene('waiting', 'REQUESTED'), scene('arrived', 'AVAILABLE')],
      complete: true,
      whisparr: 'ok',
    });
    service = new HomeService(
      prismaService,
      libraryService,
      catalogProviderService,
      sceneStatusService,
      hybridScenesService,
      acquisitionService,
      stashAdapter,
      undefined,
      { getCalendar } as unknown as ScenesService,
    );

    const first = await service.getRailContent('coming-soon');
    expect(first.items.map((item) => item.id)).toEqual(['waiting']);

    // The one still waiting arrives; the kept row drops it too.
    sceneStatusResolveForScenesMock.mockResolvedValue(
      new Map([['waiting', { state: 'AVAILABLE' }]]),
    );
    const second = await service.getRailContent('coming-soon');
    expect(second.items).toEqual([]);
    expect(second.message).toContain('Nothing Whisparr is waiting for');
  });

  it('leaves out of Coming Soon a scene linked in Stash that Whisparr still calls wanted', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildRail({
        id: 'coming-soon',
        key: HomeRailKey.COMING_SOON,
        kind: HomeRailKind.BUILTIN,
        title: 'Coming Soon',
        config: { limit: 12 },
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    findUniqueMock.mockResolvedValue(
      buildRail({
        id: 'coming-soon',
        key: HomeRailKey.COMING_SOON,
        kind: HomeRailKind.BUILTIN,
        title: 'Coming Soon',
        config: { limit: 12 },
      }),
    );
    const scene = (id: string) => ({
      id,
      title: `Scene ${id}`,
      description: null,
      imageUrl: null,
      cardImageUrl: null,
      studioId: null,
      studio: 'Studio',
      studioImageUrl: null,
      releaseDate: today,
      duration: null,
      type: 'SCENE',
      source: 'STASHDB',
      status: { state: 'REQUESTED' },
      requestable: false,
    });
    const getCalendar = jest.fn().mockResolvedValue({
      // More linked ones than the row holds, ahead of the one still wanted.
      items: [
        ...Array.from({ length: 30 }, (_, i) => scene(`linked${i}`)),
        scene('waiting'),
      ],
      complete: true,
      whisparr: 'ok',
    });
    // Its file was brought in by Stashboard and linked in Stash.
    sceneStatusResolveLocalMock.mockImplementation((ids: string[]) =>
      Promise.resolve(
        new Map(
          ids.filter((id) => id.startsWith('linked')).map((id) => [id, '42']),
        ),
      ),
    );
    service = new HomeService(
      prismaService,
      libraryService,
      catalogProviderService,
      sceneStatusService,
      hybridScenesService,
      acquisitionService,
      stashAdapter,
      undefined,
      { getCalendar } as unknown as ScenesService,
    );

    const first = await service.getRailContent('coming-soon');
    expect(first.items.map((item) => item.id)).toEqual(['waiting']);
    // And from the kept row too.
    const second = await service.getRailContent('coming-soon');
    expect(second.items.map((item) => item.id)).toEqual(['waiting']);
    sceneStatusResolveLocalMock.mockResolvedValue(new Map());
  });

  it('returns projection-backed rail items for the recently added library built-in', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
        title: 'Recently Added to Library',
        config: {
          sort: 'CREATED_AT',
          direction: 'DESC',
          titleQuery: null,
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: [],
          studioNames: [],
          favoritePerformersOnly: false,
          favoriteStudiosOnly: false,
          favoriteTagsOnly: false,
          limit: 12,
        },
      }),
    );
    libraryGetScenesPreviewMock.mockResolvedValue([
      {
        id: '411',
        title: 'Fresh Library Scene',
        description: null,
        imageUrl: '/api/media/stash/scenes/411/screenshot',
        cardImageUrl: '/api/media/stash/scenes/411/screenshot',
        studioId: 'studio-1',
        studio: 'Archive',
        studioImageUrl: '/api/media/stash/studios/studio-1/logo',
        releaseDate: '2026-03-24',
        duration: 1800,
        width: 3840,
        height: 2160,
        type: 'SCENE',
        source: 'STASH',
        viewUrl: 'http://stash.local/scenes/411',
        activeCatalogSceneId: null,
      },
    ]);

    const result = await service.getRailContent('built-in-3');

    expect(libraryGetScenesPreviewMock).toHaveBeenCalledWith(
      12,
      'CREATED_AT',
      'DESC',
      undefined,
      [],
      undefined,
      [],
      false,
      false,
      false,
    );
    expect(libraryGetScenesFeedMock).not.toHaveBeenCalled();
    expect(integrationFindUniqueMock).not.toHaveBeenCalled();
    expect(stashGetLocalSceneFeedMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      items: [
        expect.objectContaining({
          id: '411',
          source: 'STASH',
          width: 3840,
          height: 2160,
          requestable: false,
          imageUrl: '/api/media/stash/scenes/411/screenshot',
          cardImageUrl: '/api/media/stash/scenes/411/screenshot',
          studioImageUrl: '/api/media/stash/studios/studio-1/logo',
          viewUrl: 'http://stash.local/scenes/411',
          status: { state: 'AVAILABLE' },
        }),
      ],
      message: null,
    });
  });

  it('loads the built-in library rail without requiring live stash integration', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
      }),
    );
    libraryGetScenesPreviewMock.mockResolvedValue([
      {
        id: '512',
        title: 'Indexed Library Scene',
        description: 'Served from the projection.',
        imageUrl: '/api/media/stash/scenes/512/screenshot',
        cardImageUrl: '/api/media/stash/scenes/512/screenshot',
        studioId: 'studio-9',
        studio: 'Signal',
        studioImageUrl: '/api/media/stash/studios/studio-9/logo',
        releaseDate: '2026-03-25',
        duration: 900,
        type: 'SCENE',
        source: 'STASH',
        viewUrl: 'http://stash.local/scenes/512',
        activeCatalogSceneId: null,
      },
    ]);

    await expect(service.getRailContent('built-in-3')).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: '512',
          viewUrl: 'http://stash.local/scenes/512',
          status: { state: 'AVAILABLE' },
        }),
      ],
      message: null,
    });
    expect(libraryGetScenesFeedMock).not.toHaveBeenCalled();
    expect(integrationFindUniqueMock).not.toHaveBeenCalled();
    expect(stashGetLocalSceneFeedMock).not.toHaveBeenCalled();
  });

  it('returns a helpful message when the indexed library query fails for a stash rail', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildStashRail({
        id: 'built-in-3',
        key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
      }),
    );
    libraryGetScenesPreviewMock.mockRejectedValue(
      new Error('projection timeout'),
    );

    await expect(service.getRailContent('built-in-3')).resolves.toEqual({
      items: [],
      message: 'Unable to load indexed local-library scenes right now.',
    });
    expect(libraryGetScenesFeedMock).not.toHaveBeenCalled();
    expect(integrationFindUniqueMock).not.toHaveBeenCalled();
    expect(stashGetLocalSceneFeedMock).not.toHaveBeenCalled();
  });

  it('loads content for a custom Stash rail through the same local-library path', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildStashRail({
        id: 'custom-stash-2',
        key: null,
        kind: HomeRailKind.CUSTOM,
        title: 'Recently Updated Library',
        config: {
          sort: 'UPDATED_AT',
          direction: 'DESC',
          titleQuery: 'anthology',
          tagIds: ['tag-1'],
          tagNames: ['Feature'],
          tagMode: 'AND',
          studioIds: ['studio-5'],
          studioNames: ['Vault'],
          favoritePerformersOnly: true,
          favoriteStudiosOnly: true,
          favoriteTagsOnly: true,
          limit: 9,
        },
      }),
    );
    libraryGetScenesPreviewMock.mockResolvedValue([]);

    await expect(service.getRailContent('custom-stash-2')).resolves.toEqual({
      items: [],
      message: null,
    });
    expect(libraryGetScenesPreviewMock).toHaveBeenCalledWith(
      9,
      'UPDATED_AT',
      'DESC',
      'anthology',
      ['tag-1'],
      'AND',
      ['studio-5'],
      true,
      true,
      true,
    );
    expect(libraryGetScenesFeedMock).not.toHaveBeenCalled();
    expect(integrationFindUniqueMock).not.toHaveBeenCalled();
    expect(stashGetLocalSceneFeedMock).not.toHaveBeenCalled();
  });

  it('does not serve disabled legacy hybrid rails by id', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildHybridRail({
        id: 'custom-hybrid-disabled',
        enabled: false,
      }),
    );

    await expect(
      service.getRailContent('custom-hybrid-disabled'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(stashdbGetScenesBySortMock).not.toHaveBeenCalled();
    expect(stashFindScenesByStashIdMock).not.toHaveBeenCalled();
    expect(sceneStatusResolveForScenesMock).not.toHaveBeenCalled();
  });

  it('loads hybrid content by discovering on StashDB and matching in-library scenes in Stash', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildHybridRail({
        id: 'custom-hybrid-2',
        title: 'In Library Favorites',
        config: {
          sort: 'DATE',
          direction: 'DESC',
          stashdbFavorites: 'PERFORMER',
          tagIds: ['tag-2'],
          tagNames: ['Archive'],
          tagMode: 'OR',
          studioIds: ['studio-7'],
          studioNames: ['Studio Seven'],
          stashFavoritePerformersOnly: true,
          stashFavoriteStudiosOnly: false,
          stashFavoriteTagsOnly: true,
          libraryAvailability: 'IN_LIBRARY',
          limit: 6,
        },
      }),
    );
    integrationFindUniqueMock.mockResolvedValue({
      type: 'STASH',
      enabled: true,
      status: 'CONFIGURED',
      baseUrl: 'http://stash.local',
      apiKey: 'stash-secret',
    });
    stashdbGetScenesBySortMock.mockResolvedValue({
      total: 3,
      scenes: [
        {
          id: 'scene-1',
          title: 'One',
          details: null,
          imageUrl: 'https://stashdb.local/scene-1.jpg',
          studioId: 'studio-7',
          studioName: 'Studio Seven',
          studioImageUrl: null,
          releaseDate: '2025-01-01',
          productionDate: null,
          date: null,
          duration: 1200,
        },
        {
          id: 'scene-2',
          title: 'Two',
          details: null,
          imageUrl: 'https://stashdb.local/scene-2.jpg',
          studioId: 'studio-7',
          studioName: 'Studio Seven',
          studioImageUrl: null,
          releaseDate: '2025-01-02',
          productionDate: null,
          date: null,
          duration: 1300,
        },
        {
          id: 'scene-3',
          title: 'Three',
          details: null,
          imageUrl: 'https://stashdb.local/scene-3.jpg',
          studioId: 'studio-7',
          studioName: 'Studio Seven',
          studioImageUrl: null,
          releaseDate: '2025-01-03',
          productionDate: null,
          date: null,
          duration: 1400,
        },
      ],
    });
    stashFindScenesByStashIdMock.mockImplementation((stashId: string) =>
      Promise.resolve(
        stashId === 'scene-2' ? [] : [{ id: `local-${stashId}` }],
      ),
    );

    const result = await service.getRailContent('custom-hybrid-2');

    expect(stashdbGetScenesBySortMock).toHaveBeenCalledWith({
      baseUrl: 'http://stashdb.local/graphql',
      apiKey: 'stashdb-secret',
      page: 1,
      perPage: 12,
      sort: 'DATE',
      direction: 'DESC',
      favorites: 'PERFORMER',
      studioIds: ['studio-7'],
      tagFilter: {
        tagIds: ['tag-2'],
        mode: 'OR',
      },
    });
    expect(stashFindScenesByStashIdMock).toHaveBeenCalledTimes(3);
    expect(stashFindScenesByStashIdMock).toHaveBeenNthCalledWith(
      1,
      'scene-1',
      {
        baseUrl: 'http://stash.local',
        apiKey: 'stash-secret',
      },
      {
        favoritePerformersOnly: true,
        favoriteStudiosOnly: false,
        favoriteTagsOnly: true,
        providerKey: 'STASHDB',
      },
    );
    expect(sceneStatusResolveForScenesMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      items: [
        expect.objectContaining({
          id: 'scene-1',
          source: 'STASHDB',
          requestable: false,
          status: { state: 'AVAILABLE' },
        }),
        expect.objectContaining({
          id: 'scene-3',
          source: 'STASHDB',
          requestable: false,
          status: { state: 'AVAILABLE' },
        }),
      ],
      message: null,
    });
  });

  it('loads hybrid missing-library content with oversampling and actionable status enrichment', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildHybridRail({
        id: 'custom-hybrid-3',
        title: 'Missing From Library',
        config: {
          sort: 'UPDATED_AT',
          direction: 'ASC',
          stashdbFavorites: 'STUDIO',
          tagIds: [],
          tagNames: [],
          tagMode: null,
          studioIds: [],
          studioNames: [],
          stashFavoritePerformersOnly: false,
          stashFavoriteStudiosOnly: true,
          stashFavoriteTagsOnly: false,
          libraryAvailability: 'MISSING_FROM_LIBRARY',
          limit: 6,
        },
      }),
    );
    integrationFindUniqueMock.mockResolvedValue({
      type: 'STASH',
      enabled: true,
      status: 'CONFIGURED',
      baseUrl: 'http://stash.local',
      apiKey: 'stash-secret',
    });
    stashdbGetScenesBySortMock
      .mockResolvedValueOnce({
        total: 18,
        scenes: Array.from({ length: 12 }, (_, index) => ({
          id: `scene-${index + 1}`,
          title: `Scene ${index + 1}`,
          details: null,
          imageUrl: `https://stashdb.local/${index + 1}.jpg`,
          studioId: 'studio-1',
          studioName: 'Studio One',
          studioImageUrl: null,
          releaseDate: `2025-01-${String(index + 1).padStart(2, '0')}`,
          productionDate: null,
          date: null,
          duration: 1200,
        })),
      })
      .mockResolvedValueOnce({
        total: 18,
        scenes: [
          {
            id: 'scene-13',
            title: 'Scene 13',
            details: null,
            imageUrl: 'https://stashdb.local/13.jpg',
            studioId: 'studio-1',
            studioName: 'Studio One',
            studioImageUrl: null,
            releaseDate: '2025-01-13',
            productionDate: null,
            date: null,
            duration: 1200,
          },
          {
            id: 'scene-14',
            title: 'Scene 14',
            details: null,
            imageUrl: 'https://stashdb.local/14.jpg',
            studioId: 'studio-1',
            studioName: 'Studio One',
            studioImageUrl: null,
            releaseDate: '2025-01-14',
            productionDate: null,
            date: null,
            duration: 1200,
          },
        ],
      });
    stashFindScenesByStashIdMock.mockImplementation((stashId: string) =>
      Promise.resolve(
        stashId === 'scene-13' || stashId === 'scene-14'
          ? []
          : [{ id: `local-${stashId}` }],
      ),
    );
    sceneStatusResolveForScenesMock.mockResolvedValue(
      new Map([
        ['scene-13', { state: 'FAILED' }],
        ['scene-14', { state: 'DOWNLOADING' }],
      ]),
    );

    const result = await service.getRailContent('custom-hybrid-3');

    expect(stashdbGetScenesBySortMock).toHaveBeenCalledTimes(2);
    expect(stashFindScenesByStashIdMock).toHaveBeenCalledWith(
      'scene-13',
      {
        baseUrl: 'http://stash.local',
        apiKey: 'stash-secret',
      },
      {
        favoritePerformersOnly: false,
        favoriteStudiosOnly: false,
        favoriteTagsOnly: false,
        providerKey: 'STASHDB',
      },
    );
    expect(stashFindScenesByStashIdMock).toHaveBeenCalledWith(
      'scene-14',
      {
        baseUrl: 'http://stash.local',
        apiKey: 'stash-secret',
      },
      {
        favoritePerformersOnly: false,
        favoriteStudiosOnly: false,
        favoriteTagsOnly: false,
        providerKey: 'STASHDB',
      },
    );
    expect(sceneStatusResolveForScenesMock).toHaveBeenCalledWith([
      'scene-13',
      'scene-14',
    ]);
    expect(result).toEqual({
      items: [
        expect.objectContaining({
          id: 'scene-13',
          requestable: false,
          status: { state: 'FAILED' },
        }),
        expect.objectContaining({
          id: 'scene-14',
          requestable: false,
          status: { state: 'DOWNLOADING' },
        }),
      ],
      message: null,
    });
  });

  it('returns a helpful message when a hybrid rail is missing StashDB or Stash config', async () => {
    upsertMock.mockResolvedValue({});
    findUniqueMock.mockResolvedValue(
      buildHybridRail({
        id: 'custom-hybrid-4',
      }),
    );
    catalogProviderService.getConfiguredCatalogProvider = jest
      .fn()
      .mockRejectedValue(new Error('catalog unavailable'));

    await expect(service.getRailContent('custom-hybrid-4')).resolves.toEqual({
      items: [],
      message:
        'Configure the catalog provider for this Stashboard instance to populate this hybrid rail.',
    });

    catalogProviderService.getConfiguredCatalogProvider = jest
      .fn()
      .mockResolvedValue({
        integrationType: 'STASHDB',
        providerKey: 'STASHDB',
        label: 'StashDB',
        baseUrl: 'http://stashdb.local/graphql',
        apiKey: 'stashdb-secret',
      });
    integrationFindUniqueMock.mockResolvedValue(null);

    await expect(service.getRailContent('custom-hybrid-4')).resolves.toEqual({
      items: [],
      message:
        'Configure and enable your Stash integration to apply library matching.',
    });
  });

  it('searches indexed library tags and studios through the Home stash endpoints', async () => {
    librarySearchTagsMock.mockResolvedValue([{ id: 'tag-1', name: 'Archive' }]);
    librarySearchStudiosMock.mockResolvedValue([
      { id: 'studio-1', name: 'Pulse' },
    ]);

    await expect(service.searchStashTags('archive')).resolves.toEqual([
      { id: 'tag-1', name: 'Archive', description: null, aliases: [] },
    ]);
    await expect(service.searchStashStudios('pulse')).resolves.toEqual([
      { id: 'studio-1', name: 'Pulse', childStudios: [] },
    ]);
    expect(integrationFindUniqueMock).not.toHaveBeenCalled();
    expect(stashSearchTagsMock).not.toHaveBeenCalled();
    expect(stashSearchStudiosMock).not.toHaveBeenCalled();
  });

  describe('playback and waiting rails', () => {
    const stashIntegration = {
      type: 'STASH',
      enabled: true,
      status: 'CONFIGURED',
      baseUrl: 'http://stash.local',
      apiKey: 'stash-secret',
    };

    it('shows the first page of the Acquisition list for Still Waiting', async () => {
      findUniqueMock.mockResolvedValue(
        buildStashRail({
          id: 'waiting',
          key: 'STILL_WAITING',
          kind: HomeRailKind.BUILTIN,
        }),
      );
      acquisitionGetScenesFeedMock.mockResolvedValue({
        total: 2,
        page: 1,
        perPage: 16,
        hasMore: false,
        countsByLifecycle: {
          REQUESTED: 0,
          DOWNLOADING: 1,
          IMPORT_PENDING: 0,
          FAILED: 1,
        },
        items: [
          {
            id: 'catalog-failed',
            title: 'Failed Scene',
            description: null,
            imageUrl: 'https://cdn.stashdb.org/images/ef/gh/efgh',
            cardImageUrl: 'https://cdn.stashdb.org/images/ef/gh/efgh?size=600',
            studioId: 'studio-1',
            studio: 'Studio',
            studioImageUrl: null,
            releaseDate: '2026-01-02',
            duration: 600,
            type: 'SCENE',
            source: 'FANSDB',
            status: { state: 'FAILED' },
            queueStatus: 'failed',
            queueState: null,
            errorMessage: 'boom',
            whisparrViewUrl: 'http://whisparr.local/movie/1',
          },
          {
            id: 'catalog-1',
            title: 'Queued Scene',
            description: null,
            imageUrl: 'https://cdn.stashdb.org/images/ab/cd/abcd',
            cardImageUrl: 'https://cdn.stashdb.org/images/ab/cd/abcd?size=600',
            studioId: 'studio-1',
            studio: 'Studio',
            studioImageUrl: null,
            releaseDate: '2026-01-01',
            duration: 600,
            type: 'SCENE',
            source: 'FANSDB',
            status: { state: 'DOWNLOADING' },
            queueStatus: null,
            queueState: null,
            errorMessage: null,
            whisparrViewUrl: null,
          },
        ],
      });

      const result = await service.getRailContent('waiting');

      // Same list, filter and order as /acquisition, cut to the rail's size.
      expect(acquisitionGetScenesFeedMock).toHaveBeenCalledWith(1, 16, 'ANY', {
        sort: 'status',
      });
      expect(sceneIndexFindManyMock).not.toHaveBeenCalled();
      expect(result.message).toBeNull();
      expect(result.items.map((item) => item.id)).toEqual([
        'catalog-failed',
        'catalog-1',
      ]);
      expect(result.items[1]).toEqual({
        id: 'catalog-1',
        title: 'Queued Scene',
        description: null,
        imageUrl: 'https://cdn.stashdb.org/images/ab/cd/abcd',
        cardImageUrl: 'https://cdn.stashdb.org/images/ab/cd/abcd?size=600',
        studioId: 'studio-1',
        studio: 'Studio',
        studioImageUrl: null,
        releaseDate: '2026-01-01',
        duration: 600,
        type: 'SCENE',
        source: 'FANSDB',
        status: { state: 'DOWNLOADING' },
        requestable: false,
        viewUrl: null,
      });
      expect(libraryGetScenesPreviewMock).not.toHaveBeenCalled();
    });

    it('reports a message when the waiting list cannot load', async () => {
      findUniqueMock.mockResolvedValue(
        buildStashRail({
          id: 'waiting',
          key: 'STILL_WAITING',
          kind: HomeRailKind.BUILTIN,
        }),
      );
      acquisitionGetScenesFeedMock.mockRejectedValue(new Error('db down'));

      await expect(service.getRailContent('waiting')).resolves.toEqual({
        items: [],
        message: "Couldn't load wanted scenes right now.",
      });
    });

    it.each([
      ['UNWATCHED_LIBRARY', 'UNWATCHED'],
      ['MOST_PLAYED_LIBRARY', 'MOST_PLAYED'],
    ])(
      'loads %s from Stash play counts through the media proxy',
      async (key, mode) => {
        findUniqueMock.mockResolvedValue(
          buildStashRail({ id: 'playback', key, kind: HomeRailKind.BUILTIN }),
        );
        integrationFindUniqueMock.mockResolvedValue(stashIntegration);
        stashGetLocalScenesByPlaybackMock.mockResolvedValue([
          {
            id: '77',
            title: 'Played Scene',
            description: null,
            imageUrl: 'http://stash.local/scene/77/screenshot?t=1700000077',
            cardImageUrl: 'http://stash.local/scene/77/screenshot',
            studioId: '5',
            studio: 'Studio',
            studioImageUrl: 'http://stash.local/studio/5/image?t=1700000005',
            releaseDate: null,
            duration: 1200,
            viewUrl: 'http://stash.local/scenes/77',
          },
        ]);

        const result = await service.getRailContent('playback');

        expect(stashGetLocalScenesByPlaybackMock).toHaveBeenCalledWith(
          { baseUrl: 'http://stash.local', apiKey: 'stash-secret' },
          mode,
          16,
        );
        expect(result.items).toEqual([
          expect.objectContaining({
            id: '77',
            source: 'STASH',
            status: { state: 'AVAILABLE' },
            imageUrl: '/api/media/stash/scenes/77/screenshot?v=1700000077',
            cardImageUrl:
              '/api/media/stash/scenes/77/screenshot?v=1700000077&w=480',
            studioImageUrl: '/api/media/stash/studios/5/logo?v=1700000005',
            viewUrl: 'http://stash.local/scenes/77',
          }),
        ]);
      },
    );

    it('shows Continue Watching with progress through each scene', async () => {
      findUniqueMock.mockResolvedValue(
        buildStashRail({
          id: 'continue',
          key: 'CONTINUE_WATCHING',
          kind: HomeRailKind.BUILTIN,
        }),
      );
      integrationFindUniqueMock.mockResolvedValue(stashIntegration);
      stashGetScenesInProgressMock.mockResolvedValue([
        {
          id: '5',
          title: 'Half Watched',
          description: null,
          imageUrl: 'http://stash.local/scene/5/screenshot?t=1700000050',
          cardImageUrl: 'http://stash.local/scene/5/screenshot',
          studioId: null,
          studio: null,
          studioImageUrl: null,
          releaseDate: null,
          duration: 1200,
          viewUrl: 'http://stash.local/scenes/5',
          resumeTime: 300,
        },
        {
          id: '6',
          title: 'In The Credits',
          description: null,
          imageUrl: null,
          cardImageUrl: null,
          studioId: null,
          studio: null,
          studioImageUrl: null,
          releaseDate: null,
          duration: 1000,
          viewUrl: 'http://stash.local/scenes/6',
          resumeTime: 980,
        },
      ]);

      const result = await service.getRailContent('continue');

      expect(stashGetScenesInProgressMock).toHaveBeenCalledWith(
        { baseUrl: 'http://stash.local', apiKey: 'stash-secret' },
        24,
      );
      expect(result.items).toEqual([
        expect.objectContaining({
          id: '5',
          progress: 0.25,
          cardImageUrl:
            '/api/media/stash/scenes/5/screenshot?v=1700000050&w=480',
        }),
      ]);
    });

    it('explains how to fix a playback rail when Stash is not configured', async () => {
      findUniqueMock.mockResolvedValue(
        buildStashRail({
          id: 'playback',
          key: 'MOST_PLAYED_LIBRARY',
          kind: HomeRailKind.BUILTIN,
        }),
      );
      integrationFindUniqueMock.mockResolvedValue(null);

      await expect(service.getRailContent('playback')).resolves.toEqual({
        items: [],
        message:
          'Configure and enable your Stash integration to populate this rail.',
      });
      expect(stashGetLocalScenesByPlaybackMock).not.toHaveBeenCalled();
    });
  });
});
