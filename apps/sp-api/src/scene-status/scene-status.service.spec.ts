import { NotFoundException } from '@nestjs/common';
import {
  IntegrationStatus,
  IntegrationType,
  RequestStatus,
} from '@prisma/client';
import { IndexingService } from '../indexing/indexing.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import { SceneStatusService } from './scene-status.service';

describe('SceneStatusService', () => {
  const requestDelegate = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
  };

  const sceneStashAliasFindManyMock = jest.fn();
  const librarySceneIndexFindManyMock = jest.fn();
  const prisma = {
    request: requestDelegate,
    sceneStashAlias: { findMany: sceneStashAliasFindManyMock },
    librarySceneIndex: { findMany: librarySceneIndexFindManyMock },
  } as unknown as PrismaService;

  const findOneMock = jest.fn();
  const findMovieByStashIdMock = jest.fn();
  const getQueueSnapshotMock = jest.fn();
  const findScenesByStashIdMock = jest.fn();
  const getFreshSceneIndexRowsMock = jest.fn();
  const syncConfirmationsMock = jest
    .fn()
    .mockResolvedValue({ library: null, whisparr: null });
  const canResolveUnknownScenesAsNotRequestedMock = jest.fn();
  const toSceneStatusMock = jest.fn();

  const indexingService = {
    getFreshSceneIndexRows: getFreshSceneIndexRowsMock,
    syncConfirmations: syncConfirmationsMock,
    canResolveUnknownScenesAsNotRequested:
      canResolveUnknownScenesAsNotRequestedMock,
    toSceneStatus: toSceneStatusMock,
  } as unknown as IndexingService;

  const integrationsService = {
    findOne: findOneMock,
  } as unknown as IntegrationsService;
  const catalogProviderService = {
    getConfiguredCatalogProviderOrNull: jest.fn(),
  } as unknown as CatalogProviderService;

  const stashAdapter = {
    findScenesByStashId: findScenesByStashIdMock,
  } as unknown as StashAdapter;

  const whisparrAdapter = {
    findMovieByStashId: findMovieByStashIdMock,
    getQueueSnapshot: getQueueSnapshotMock,
  } as unknown as WhisparrAdapter;

  const configuredWhisparrIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://whisparr.local',
    apiKey: 'whisparr-key',
  };

  const configuredStashIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://stash.local',
    apiKey: 'stash-key',
  };

  const configuredStashdbIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://stashdb.local',
    apiKey: 'stashdb-key',
  };

  const getFingerprintKeysByIdsMock = jest.fn();
  const stashdbAdapter = {
    getFingerprintKeysByIds: getFingerprintKeysByIdsMock,
  } as unknown as StashdbAdapter;

  let service: SceneStatusService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SceneStatusService(
      indexingService,
      prisma,
      integrationsService,
      catalogProviderService,
      stashAdapter,
      whisparrAdapter,
      stashdbAdapter,
    );

    findOneMock.mockImplementation((type: IntegrationType) => {
      if (type === IntegrationType.WHISPARR) {
        return Promise.resolve(configuredWhisparrIntegration);
      }

      if (type === IntegrationType.STASH) {
        return Promise.resolve(configuredStashIntegration);
      }

      return Promise.reject(new Error(`Unexpected integration type: ${type}`));
    });
    catalogProviderService.readInstanceCatalogProviderKey = jest
      .fn()
      .mockResolvedValue('STASHDB');
    sceneStashAliasFindManyMock.mockResolvedValue([]);
    catalogProviderService.getConfiguredCatalogProviderOrNull = jest
      .fn()
      .mockResolvedValue({
        integrationType: 'STASHDB',
        providerKey: 'STASHDB',
        label: 'StashDB',
        baseUrl: configuredStashdbIntegration.baseUrl,
        apiKey: configuredStashdbIntegration.apiKey,
      });
    catalogProviderService.getSecondaryBrowseProviderKey = jest
      .fn()
      .mockResolvedValue(null);
    requestDelegate.findUnique.mockResolvedValue(null);
    requestDelegate.findMany.mockResolvedValue([]);
    findScenesByStashIdMock.mockResolvedValue([]);
    findMovieByStashIdMock.mockResolvedValue(null);
    getQueueSnapshotMock.mockResolvedValue([]);
    getFreshSceneIndexRowsMock.mockResolvedValue(new Map());
    canResolveUnknownScenesAsNotRequestedMock.mockResolvedValue(false);
    toSceneStatusMock.mockImplementation(
      (row: { computedLifecycle: string }) => ({
        state: row.computedLifecycle,
      }),
    );
  });

  describe('browsing a second catalog (FansDB next to StashDB)', () => {
    beforeEach(() => {
      catalogProviderService.getSecondaryBrowseProviderKey = jest
        .fn()
        .mockResolvedValue('FANSDB');
      canResolveUnknownScenesAsNotRequestedMock.mockResolvedValue(true);
      librarySceneIndexFindManyMock.mockImplementation(
        (args: { where: { linkedCatalogRefs?: { hasSome: string[] } } }) =>
          Promise.resolve(
            args.where.linkedCatalogRefs?.hasSome.includes('FANSDB|fans-1')
              ? [
                  {
                    stashSceneId: '42',
                    linkedCatalogRefs: ['STASHDB|main-1', 'FANSDB|fans-1'],
                  },
                ]
              : [],
          ),
      );
    });

    it('marks scenes Stash links to that catalog as in the library', async () => {
      const statuses = await service.resolveForScenes(['fans-1', 'fans-2']);
      expect(statuses.get('fans-1')).toEqual({ state: 'AVAILABLE' });
      expect(statuses.get('fans-2')).toEqual({ state: 'NOT_REQUESTED' });
      await expect(service.resolveForScene('fans-1')).resolves.toEqual({
        state: 'AVAILABLE',
      });
    });

    it('counts the same file as yours when Stash hasn’t linked it there', async () => {
      catalogProviderService.getConfiguredCatalogProvider = jest
        .fn()
        .mockResolvedValue({ baseUrl: 'https://fansdb.cc/graphql' });
      getFingerprintKeysByIdsMock.mockResolvedValue(
        new Map([
          ['fans-3', ['OSHASH|aaa', 'PHASH|bbb']],
          ['fans-4', ['MD5|zzz']],
        ]),
      );
      librarySceneIndexFindManyMock.mockImplementation(
        (args: { where: { fingerprints?: { hasSome: string[] } } }) =>
          Promise.resolve(
            args.where.fingerprints?.hasSome.includes('PHASH|bbb')
              ? [{ stashSceneId: '77', fingerprints: ['PHASH|bbb'] }]
              : [],
          ),
      );
      const statuses = await service.resolveForScenes(['fans-3', 'fans-4']);
      expect(statuses.get('fans-3')).toEqual({ state: 'AVAILABLE' });
      expect(statuses.get('fans-4')).toEqual({ state: 'NOT_REQUESTED' });
      // Asked once; the next page view uses what it learned.
      await service.resolveForScenes(['fans-3', 'fans-4']);
      expect(getFingerprintKeysByIdsMock).toHaveBeenCalledTimes(1);
    });

    it('gives them their library scene, for previews and Play', async () => {
      const local = await service.resolveLocalSceneIds(['fans-1', 'fans-2']);
      expect([...local]).toEqual([['fans-1', '42']]);
    });
  });

  describe('resolveForScene', () => {
    it('returns NOT_REQUESTED when id is empty', async () => {
      await expect(service.resolveForScene('  ')).resolves.toEqual({
        state: 'NOT_REQUESTED',
      });
      expect(requestDelegate.findUnique).not.toHaveBeenCalled();
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
    });

    it('returns NOT_REQUESTED when no request, no Whisparr movie, and no Stash copy exist', async () => {
      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'NOT_REQUESTED',
      });
    });

    it('returns a fresh indexed lifecycle without provider lookups', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              computedLifecycle: 'DOWNLOADING',
            },
          ],
        ]),
      );

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'DOWNLOADING',
      });
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
      expect(getQueueSnapshotMock).not.toHaveBeenCalled();
    });

    it('says which step an indexed failed scene stopped at', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              computedLifecycle: 'FAILED',
              whisparrQueueState: 'importBlocked',
            },
          ],
        ]),
      );

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'FAILED',
        queueState: 'importBlocked',
      });
    });

    it('returns NOT_REQUESTED without remote fallback when the evidence index is fresh and comprehensive', async () => {
      canResolveUnknownScenesAsNotRequestedMock.mockResolvedValue(true);

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'NOT_REQUESTED',
      });
      expect(requestDelegate.findUnique).not.toHaveBeenCalled();
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
      expect(getQueueSnapshotMock).not.toHaveBeenCalled();
    });

    it('returns REQUESTED when a fallback Request row exists without Whisparr evidence yet', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.REQUESTED,
      });

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'REQUESTED',
      });
    });

    it('returns FAILED when the fallback Request row failed and no stronger live state exists', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.FAILED,
      });

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'FAILED',
      });
    });

    it('returns REQUESTED when Whisparr knows the scene but acquisition has not started', async () => {
      findMovieByStashIdMock.mockResolvedValue({
        movieId: 101,
        stashId: 'scene-1',
        hasFile: false,
      });

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'REQUESTED',
      });
    });

    it('returns DOWNLOADING when a failed fallback row is overridden by an active Whisparr download', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.FAILED,
      });
      findMovieByStashIdMock.mockResolvedValue({
        movieId: 101,
        stashId: 'scene-1',
        hasFile: false,
      });
      getQueueSnapshotMock.mockResolvedValue([
        {
          movieId: 101,
          status: 'downloading',
          trackedDownloadState: 'Downloading',
          trackedDownloadStatus: 'Ok',
          errorMessage: null,
        },
      ]);

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'DOWNLOADING',
      });
    });

    it('returns FAILED when Whisparr queue status reports an operational problem', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.REQUESTED,
      });
      findMovieByStashIdMock.mockResolvedValue({
        movieId: 101,
        stashId: 'scene-1',
        hasFile: false,
      });
      getQueueSnapshotMock.mockResolvedValue([
        {
          movieId: 101,
          status: 'warning',
          trackedDownloadState: 'Downloading',
          trackedDownloadStatus: 'Ok',
          errorMessage: 'The download is stalled with no connections',
        },
      ]);

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'FAILED',
      });
    });

    it('returns IMPORT_PENDING when a failed fallback row is overridden by Whisparr file/import state', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.FAILED,
      });
      findMovieByStashIdMock.mockResolvedValue({
        movieId: 101,
        stashId: 'scene-1',
        hasFile: true,
      });

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'IMPORT_PENDING',
      });
    });

    it('returns AVAILABLE when a failed fallback row is overridden by Stash availability', async () => {
      requestDelegate.findUnique.mockResolvedValue({
        status: RequestStatus.FAILED,
      });
      findScenesByStashIdMock.mockResolvedValue([
        {
          id: 'local-1',
          width: 1920,
          height: 1080,
          viewUrl: 'http://stash.local/scenes/local-1',
          label: '1080p',
        },
      ]);

      await expect(service.resolveForScene('scene-1')).resolves.toEqual({
        state: 'AVAILABLE',
      });
      expect(findScenesByStashIdMock).toHaveBeenCalledWith(
        'scene-1',
        {
          baseUrl: 'http://stash.local',
          apiKey: 'stash-key',
        },
        {
          providerKey: 'STASHDB',
        },
      );
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
      expect(getQueueSnapshotMock).not.toHaveBeenCalled();
    });
  });

  describe('stashHasScene', () => {
    it('answers from a fresh index row without asking Stash', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              stashAvailable: true,
              stashLastSyncedAt: new Date(),
            },
          ],
        ]),
      );
      await expect(service.stashHasScene('scene-1')).resolves.toBe(true);
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
    });

    it('asks Stash when the row’s last word from Stash is old, however fresh the row', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              stashAvailable: false,
              stashLastSyncedAt: new Date(Date.now() - 2 * 3600_000),
            },
          ],
        ]),
      );
      findScenesByStashIdMock.mockResolvedValue([{ id: 'local-1' }]);
      await expect(service.stashHasScene('scene-1')).resolves.toBe(true);
    });

    it('answers from the index for a scene the last library sync found, though its row is old', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              stashAvailable: true,
              stashLastSyncedAt: new Date(Date.now() - 2 * 3600_000),
            },
          ],
        ]),
      );
      // The library sync a minute ago confirmed it without writing the row.
      syncConfirmationsMock.mockResolvedValueOnce({
        library: new Date(Date.now() - 60_000),
        whisparr: null,
      });

      await expect(service.stashHasScene('scene-1')).resolves.toBe(true);
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      // Judged against the sync times read before the row, not alongside it.
      expect(getFreshSceneIndexRowsMock).toHaveBeenCalledWith(
        ['scene-1'],
        expect.objectContaining({ library: expect.any(Date) }),
      );
    });

    it('says it can’t tell when Stash’s settings can’t be read, and no when Stash isn’t set up', async () => {
      findOneMock.mockRejectedValue(new Error('database down'));
      await expect(service.stashHasScene('scene-1')).resolves.toBeNull();
      findOneMock.mockRejectedValue(new NotFoundException('not set up'));
      await expect(service.stashHasScene('scene-1')).resolves.toBe(false);
    });

    it('asks Stash when the index can’t say, even when unknown scenes count as not requested', async () => {
      canResolveUnknownScenesAsNotRequestedMock.mockResolvedValue(true);
      findScenesByStashIdMock.mockResolvedValue([{ id: 'local-1' }]);
      await expect(service.stashHasScene('scene-1')).resolves.toBe(true);
      findScenesByStashIdMock.mockResolvedValue([]);
      await expect(service.stashHasScene('scene-2')).resolves.toBe(false);
    });

    it('finds the scene in Stash under a scene you said is the same one', async () => {
      sceneStashAliasFindManyMock.mockResolvedValue([
        { stashId: 'scene-other', aliasOf: 'scene-1' },
      ]);
      findScenesByStashIdMock.mockImplementation((id: string) =>
        Promise.resolve(id === 'scene-other' ? [{ id: 'local-1' }] : []),
      );
      await expect(service.stashHasScene('scene-1')).resolves.toBe(true);
    });

    it('says it can’t tell when the catalog settings can’t be read', async () => {
      (
        catalogProviderService.readInstanceCatalogProviderKey as jest.Mock
      ).mockRejectedValue(new Error('database down'));
      await expect(service.stashHasScene('scene-1')).resolves.toBeNull();
    });

    it('says it can’t tell when Stash doesn’t answer', async () => {
      findScenesByStashIdMock.mockRejectedValue(new Error('Stash is down'));
      await expect(service.stashHasScene('scene-1')).resolves.toBeNull();
    });
  });

  describe('resolveForScenes', () => {
    it('returns empty map for no ids', async () => {
      await expect(service.resolveForScenes([])).resolves.toEqual(new Map());
      expect(requestDelegate.findMany).not.toHaveBeenCalled();
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
    });

    it('applies lifecycle precedence across fallback rows, Whisparr, and Stash', async () => {
      requestDelegate.findMany.mockResolvedValue([
        { stashId: 'scene-1', status: RequestStatus.REQUESTED },
        { stashId: 'scene-5', status: RequestStatus.FAILED },
      ]);
      findScenesByStashIdMock.mockImplementation((stashId: string) =>
        Promise.resolve(
          stashId === 'scene-4'
            ? [
                {
                  id: 'local-4',
                  width: 1920,
                  height: 1080,
                  viewUrl: 'http://stash.local/scenes/local-4',
                  label: '1080p',
                },
              ]
            : [],
        ),
      );
      getQueueSnapshotMock.mockResolvedValue([
        {
          movieId: 102,
          status: 'downloading',
          trackedDownloadState: 'Downloading',
          trackedDownloadStatus: 'Ok',
          errorMessage: null,
        },
      ]);
      findMovieByStashIdMock.mockImplementation((stashId: string) => {
        if (stashId === 'scene-2') {
          return Promise.resolve({
            movieId: 102,
            stashId,
            hasFile: false,
          });
        }

        if (stashId === 'scene-3') {
          return Promise.resolve({
            movieId: 103,
            stashId,
            hasFile: true,
          });
        }

        return Promise.resolve(null);
      });

      const result = await service.resolveForScenes([
        'scene-1',
        'scene-2',
        'scene-3',
        'scene-4',
        'scene-5',
      ]);

      expect(getQueueSnapshotMock).toHaveBeenCalledTimes(1);
      expect(findMovieByStashIdMock).toHaveBeenCalledTimes(4);
      expect(findMovieByStashIdMock).not.toHaveBeenCalledWith(
        'scene-4',
        configuredWhisparrIntegration,
      );
      expect(result.get('scene-1')).toEqual({ state: 'REQUESTED' });
      expect(result.get('scene-2')).toEqual({ state: 'DOWNLOADING' });
      expect(result.get('scene-3')).toEqual({ state: 'IMPORT_PENDING' });
      expect(result.get('scene-4')).toEqual({ state: 'AVAILABLE' });
      expect(result.get('scene-5')).toEqual({ state: 'FAILED' });
    });

    it('reuses indexed statuses before falling back to remote resolution', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              computedLifecycle: 'AVAILABLE',
            },
          ],
        ]),
      );
      requestDelegate.findMany.mockResolvedValue([
        { stashId: 'scene-2', status: RequestStatus.REQUESTED },
      ]);

      const result = await service.resolveForScenes(['scene-1', 'scene-2']);

      expect(result).toEqual(
        new Map([
          ['scene-1', { state: 'AVAILABLE' }],
          ['scene-2', { state: 'REQUESTED' }],
        ]),
      );
      expect(findScenesByStashIdMock).toHaveBeenCalledTimes(1);
    });

    it('returns NOT_REQUESTED for unresolved scenes without provider fanout when the evidence index is fresh', async () => {
      getFreshSceneIndexRowsMock.mockResolvedValue(
        new Map([
          [
            'scene-1',
            {
              stashId: 'scene-1',
              computedLifecycle: 'AVAILABLE',
            },
          ],
        ]),
      );
      canResolveUnknownScenesAsNotRequestedMock.mockResolvedValue(true);

      const result = await service.resolveForScenes(['scene-1', 'scene-2']);

      expect(result).toEqual(
        new Map([
          ['scene-1', { state: 'AVAILABLE' }],
          ['scene-2', { state: 'NOT_REQUESTED' }],
        ]),
      );
      expect(requestDelegate.findMany).not.toHaveBeenCalled();
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
      expect(getQueueSnapshotMock).not.toHaveBeenCalled();
    });

    it('uses queue status as the batch classifier for stalled/problem downloads', async () => {
      requestDelegate.findMany.mockResolvedValue([
        { stashId: 'scene-1', status: RequestStatus.REQUESTED },
      ]);
      getQueueSnapshotMock.mockResolvedValue([
        {
          movieId: 201,
          status: 'warning',
          trackedDownloadState: 'Downloading',
          trackedDownloadStatus: 'Ok',
          errorMessage: 'The download is stalled with no connections',
        },
        {
          movieId: 202,
          status: 'completed',
          trackedDownloadState: 'Downloading',
          trackedDownloadStatus: 'Ok',
          errorMessage: null,
        },
      ]);
      findMovieByStashIdMock.mockImplementation((stashId: string) => {
        if (stashId === 'scene-2') {
          return Promise.resolve({
            movieId: 201,
            stashId,
            hasFile: false,
          });
        }

        if (stashId === 'scene-3') {
          return Promise.resolve({
            movieId: 202,
            stashId,
            hasFile: false,
          });
        }

        return Promise.resolve(null);
      });

      const result = await service.resolveForScenes([
        'scene-1',
        'scene-2',
        'scene-3',
      ]);

      expect(result.get('scene-1')).toEqual({ state: 'REQUESTED' });
      expect(result.get('scene-2')).toEqual({ state: 'FAILED' });
      expect(result.get('scene-3')).toEqual({ state: 'IMPORT_PENDING' });
    });

    it('keeps fallback-plus-stash resolution when Whisparr queue fetch fails', async () => {
      requestDelegate.findMany.mockResolvedValue([
        { stashId: 'scene-1', status: RequestStatus.FAILED },
      ]);
      getQueueSnapshotMock.mockRejectedValue(new Error('provider failed'));

      const result = await service.resolveForScenes(['scene-1', 'scene-2']);

      expect(result.get('scene-1')).toEqual({ state: 'FAILED' });
      expect(result.get('scene-2')).toEqual({ state: 'NOT_REQUESTED' });
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
    });

    it('reuses cached Stash availability results across repeated lookups within the ttl window', async () => {
      findScenesByStashIdMock.mockResolvedValue([
        {
          id: 'local-1',
          width: 1920,
          height: 1080,
          viewUrl: 'http://stash.local/scenes/local-1',
          label: '1080p',
        },
      ]);

      await service.resolveForScenes(['scene-1']);
      await service.resolveForScenes(['scene-1']);

      expect(findScenesByStashIdMock).toHaveBeenCalledTimes(1);
      expect(findMovieByStashIdMock).not.toHaveBeenCalled();
    });
  });

  describe('resolveLocalSceneIds', () => {
    it('maps catalog scenes to their local Stash scene in one batch, following merged ids', async () => {
      sceneStashAliasFindManyMock.mockResolvedValue([
        { stashId: 'old-id', aliasOf: 'merged-id' },
      ]);
      librarySceneIndexFindManyMock.mockResolvedValue([
        { stashSceneId: '11', linkedStashId: 'scene-1' },
        { stashSceneId: '12', linkedStashId: 'scene-1' },
        { stashSceneId: '20', linkedStashId: 'merged-id' },
      ]);

      const result = await service.resolveLocalSceneIds([
        'scene-1',
        'old-id',
        'missing',
        'scene-1',
      ]);

      expect(result).toEqual(
        new Map([
          ['scene-1', '11'],
          ['old-id', '20'],
        ]),
      );
      expect(librarySceneIndexFindManyMock).toHaveBeenCalledTimes(1);
      expect(librarySceneIndexFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            linkedStashId: {
              in: ['scene-1', 'old-id', 'missing', 'merged-id'],
            },
          },
        }),
      );
    });

    it('skips the database for an empty list and survives lookup errors', async () => {
      await expect(service.resolveLocalSceneIds([' '])).resolves.toEqual(
        new Map(),
      );
      expect(sceneStashAliasFindManyMock).not.toHaveBeenCalled();

      sceneStashAliasFindManyMock.mockRejectedValue(new Error('db down'));
      await expect(service.resolveLocalSceneIds(['scene-1'])).resolves.toEqual(
        new Map(),
      );
    });
  });
});
