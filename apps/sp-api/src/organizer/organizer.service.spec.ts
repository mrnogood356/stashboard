import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { Logger } from '@nestjs/common';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IndexingService } from '../indexing/indexing.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type {
  StashAdapter,
  StashOrganizerScene,
} from '../providers/stash/stash.adapter';
import type {
  StashdbAdapter,
  StashdbMatchScene,
} from '../providers/stashdb/stashdb.adapter';
import {
  MatchCandidateDto,
  OrganizerService,
  dedupeTargets,
  pickSure,
  pickTargetRoot,
  planRename,
  planUnmatchedMove,
  staticPrefix,
  withoutRepeatedPrefix,
} from './organizer.service';
import { checkKeepFolders } from './organizer-core';
import type { WhisparrHandoffService } from './whisparr-handoff.service';

/** Background runs finish on their own; wait for that rather than a fixed time. */
/** The matches each card shows, as the page sends them when you say no. */
async function shownOnPage(
  service: OrganizerService,
  sceneIds: string[],
): Promise<
  Array<{ sceneId: string; foundAt: string; candidateIds: string[] }>
> {
  const cards = await service.matchProposals();
  return cards
    .filter((card) => sceneIds.includes(card.scene.id))
    .map((card) => ({
      sceneId: card.scene.id,
      foundAt: card.foundAt,
      candidateIds: [card.match, ...card.alternatives].map((c) => c.id),
    }));
}

/** Says no to the cards as the page does. */
async function sayNo(
  service: OrganizerService,
  sceneIds: string[] = ['7'],
): Promise<{ left: number }> {
  return service.dismissProposals(
    sceneIds,
    await shownOnPage(service, sceneIds),
  );
}

async function waitUntilIdle(service: OrganizerService): Promise<void> {
  for (
    let attempt = 0;
    attempt < 500 && service.status().running;
    attempt += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function localScene(
  overrides: Partial<StashOrganizerScene> = {},
): StashOrganizerScene {
  return {
    id: '7',
    title: null,
    code: null,
    date: null,
    organized: false,
    screenshotVersion: '1',
    studio: null,
    performers: [],
    tagIds: ['t-old'],
    stashIds: [],
    files: [
      {
        id: 'f7',
        path: '/data/inbox/BrightStudio.23.08.14.Summer.Afternoon.mp4',
        basename: 'BrightStudio.23.08.14.Summer.Afternoon.mp4',
        duration: 1800,
        size: 1000,
        width: 1920,
        height: 1080,
        fingerprints: [{ type: 'phash', value: 'abc' }],
      },
    ],
    ...overrides,
  };
}

const remote: StashdbMatchScene = {
  id: 'remote-1',
  title: 'Summer Afternoon',
  code: null,
  details: 'About',
  director: null,
  date: '2023-08-14',
  duration: 1801,
  imageUrl: 'https://cdn.example/cover.jpg',
  studio: {
    id: 'rs',
    name: 'Bright Studio',
    imageUrl: 'https://cdn.example/studio.png',
  },
  performers: [
    {
      id: 'rp',
      name: 'Jane Doe',
      as: null,
      disambiguation: null,
      gender: 'FEMALE',
      imageUrl: 'https://cdn.example/jane.jpg',
    },
    {
      id: 'rm',
      name: 'John Roe',
      as: null,
      disambiguation: null,
      gender: 'MALE',
      imageUrl: null,
    },
  ],
  tags: [{ id: 'rt', name: 'Outdoors' }],
  urls: ['https://example.com/scene'],
};

describe('OrganizerService', () => {
  let settings: Record<string, unknown>;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let stash: Record<string, jest.Mock>;
  let stashdb: Record<string, jest.Mock>;
  let service: OrganizerService;
  let handoff: Record<string, jest.Mock>;
  let indexing: Record<string, jest.Mock>;
  let catalog: Record<string, jest.Mock>;
  /** The match_proposal table, kept between service instances in a test. */
  let proposalRows: Map<string, unknown>;
  let dismissedRows: Set<string>;
  let makeService: () => OrganizerService;

  beforeEach(() => {
    proposalRows = new Map();
    dismissedRows = new Set();
    settings = {
      key: 'GLOBAL',
      renamePattern: '{studio}/{date} - {title}',
      renameRoot: null,
      renameAfterMatch: false,
      moveUnmatched: false,
      cleanEmptyFolders: false,
      skipWhisparrFiles: true,
      autoMatchNightly: false,
      useStashScrapers: false,
      submitFingerprints: false,
      tpdbApiKey: null,
      sendToWhisparr: false,
      addToWhisparr: false,
      whisparrImportMode: 'move',
      whisparrPathFrom: null,
      whisparrPathTo: null,
      lastRunKind: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunMessage: null,
    };
    prisma = {
      organizerSettings: {
        findUnique: jest.fn(() => Promise.resolve(settings)),
        create: jest.fn(),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          settings = { ...settings, ...data };
          return Promise.resolve(settings);
        }),
      },
      organizerRename: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn().mockResolvedValue({}),
      },
      sceneIndex: { findMany: jest.fn().mockResolvedValue([]) },
      sceneStashAlias: {
        upsert: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
      dismissedMatch: {
        createMany: jest.fn(
          ({
            data,
          }: {
            data: Array<{ sceneId: string; candidateId: string }>;
          }) => {
            data.forEach((row) =>
              dismissedRows.add(JSON.stringify([row.sceneId, row.candidateId])),
            );
            return Promise.resolve({ count: data.length });
          },
        ),
        findMany: jest.fn(({ where }: { where: { sceneId: string } }) =>
          Promise.resolve(
            [...dismissedRows]
              .map((key) => JSON.parse(key) as [string, string])
              .filter(([sceneId]) => sceneId === where.sceneId)
              .map(([, candidateId]) => ({ candidateId })),
          ),
        ),
      },
      matchProposal: {
        findMany: jest.fn(() =>
          Promise.resolve(
            [...proposalRows].map(([sceneId, data]) => ({
              sceneId,
              data: JSON.parse(JSON.stringify(data)) as unknown,
            })),
          ),
        ),
        upsert: jest.fn(
          ({
            where,
            update,
          }: {
            where: { sceneId: string };
            update: { data: unknown };
          }) => {
            proposalRows.set(
              where.sceneId,
              JSON.parse(JSON.stringify(update.data)),
            );
            return Promise.resolve({});
          },
        ),
        deleteMany: jest.fn(
          ({ where }: { where: { sceneId: { in: string[] } } }) => {
            where.sceneId.in.forEach((id) => proposalRows.delete(id));
            return Promise.resolve({ count: 0 });
          },
        ),
      },
      integrationConfig: {
        findUnique: jest.fn().mockResolvedValue({
          type: 'STASH',
          enabled: true,
          status: 'CONFIGURED',
          baseUrl: 'http://stash.local',
          apiKey: null,
        }),
      },
    };
    stash = {
      getOrganizerScene: jest.fn().mockResolvedValue(localScene()),
      findOrganizerScenes: jest
        .fn()
        .mockResolvedValue({ total: 1, items: [localScene()] }),
      listStashBoxes: jest.fn().mockResolvedValue([
        {
          name: 'StashDB',
          endpoint: 'https://stashdb.org/graphql',
          apiKey: 'k',
        },
      ]),
      listFragmentSceneScrapers: jest.fn().mockResolvedValue([]),
      identifyWithScrapers: jest.fn().mockResolvedValue('job-1'),
      waitForJob: jest.fn().mockResolvedValue('FINISHED'),
      getIdentifyDefaults: jest.fn().mockResolvedValue({
        includeMalePerformers: null,
        createMissing: { performers: null, studio: null, tags: null },
      }),
      ensureStudio: jest.fn().mockResolvedValue('studio-1'),
      ensurePerformer: jest.fn().mockResolvedValue('performer-1'),
      ensureTag: jest.fn().mockResolvedValue('tag-1'),
      applySceneMatch: jest.fn().mockResolvedValue(undefined),
      submitFingerprints: jest.fn().mockResolvedValue(undefined),
      getLibraryRoots: jest.fn().mockResolvedValue(['/data']),
      moveFile: jest.fn().mockResolvedValue(undefined),
      scanPaths: jest.fn().mockResolvedValue('scan-job'),
      removeExtraFile: jest.fn().mockResolvedValue(undefined),
      sceneIdsForPaths: jest.fn().mockResolvedValue([]),
      mergeScenes: jest.fn().mockResolvedValue(undefined),
      startLibraryTask: jest.fn().mockResolvedValue(null),
      listGalleryFolders: jest.fn().mockResolvedValue([]),
    };
    stashdb = {
      findScenesByFingerprints: jest.fn().mockResolvedValue([[remote]]),
      searchScenesByText: jest.fn().mockResolvedValue([]),
      getMatchScenesById: jest.fn().mockResolvedValue(new Map()),
    };
    catalog = {
      getInstanceCatalogProvider: jest
        .fn()
        .mockResolvedValue({ baseUrl: 'https://stashdb.org', apiKey: 'k' }),
    };
    indexing = {
      syncLibraryProjection: jest.fn().mockResolvedValue(null),
      requestImmediateRefresh: jest.fn().mockResolvedValue(undefined),
    };
    handoff = {
      repairCatalogLinks: jest.fn(),
      catalogLinksRepaired: jest.fn().mockResolvedValue(true),
      movieFolders: jest.fn().mockResolvedValue([]),
      noteNotInStash: jest.fn(),
      noteSharedFile: jest.fn(),
      send: jest.fn().mockResolvedValue({ sent: [], skipped: {}, failed: [] }),
      isAvailable: jest.fn().mockResolvedValue(true),
      missingInWhisparr: jest.fn().mockResolvedValue([]),
      countMissingInWhisparr: jest.fn().mockResolvedValue(0),
      catalogEndpoint: jest
        .fn()
        .mockResolvedValue('https://stashdb.org/graphql'),
      checkPath: jest.fn(),
      trackedStashIds: jest.fn().mockResolvedValue(new Set<string>()),
      trackedFolders: jest.fn().mockResolvedValue([]),
      filesAsStashSees: jest.fn().mockResolvedValue([]),
      refreshMovies: jest.fn().mockResolvedValue(undefined),
      rootFoldersAsStashSees: jest.fn().mockResolvedValue([]),
      repairPlan: jest.fn(),
      namingConfig: jest.fn().mockResolvedValue(null),
      leavesCopies: jest.fn().mockResolvedValue(null),
      resetPaths: jest.fn().mockResolvedValue(undefined),
      scanWhereWhisparrPut: jest.fn().mockResolvedValue(undefined),
    };
    makeService = () => {
      const made = new OrganizerService(
        prisma as unknown as PrismaService,
        stash as unknown as StashAdapter,
        stashdb as unknown as StashdbAdapter,
        catalog as unknown as CatalogProviderService,
        indexing as unknown as IndexingService,
        handoff as unknown as WhisparrHandoffService,
      );
      made.pause = () => Promise.resolve();
      return made;
    };
    service = makeService();
  });

  afterEach(() => service.onModuleDestroy());

  describe('linkDownloadedScene', () => {
    beforeEach(() => {
      prisma.integrationConfig.findUnique.mockImplementation(
        ({ where }: { where: { type: string } }) =>
          Promise.resolve(
            where.type === 'FANSDB'
              ? {
                  type: 'FANSDB',
                  enabled: true,
                  status: 'CONFIGURED',
                  baseUrl: 'https://fansdb.cc/graphql',
                  apiKey: 'mine',
                }
              : where.type === 'STASH'
                ? {
                    type: 'STASH',
                    enabled: true,
                    status: 'CONFIGURED',
                    baseUrl: 'http://stash.local',
                    apiKey: null,
                  }
                : null,
          ),
      );
      stash.listStashBoxes.mockResolvedValue([
        {
          name: 'StashDB',
          endpoint: 'https://stashdb.org/graphql',
          apiKey: 'k',
        },
        {
          name: 'FansDB',
          endpoint: 'https://fansdb.cc/graphql',
          apiKey: 'box',
        },
      ]);
      stashdb.getMatchScenesById.mockResolvedValue(
        new Map([['remote-1', remote]]),
      );
    });

    it('holds a download back when the fingerprint lookup fails', async () => {
      stashdb.findScenesByFingerprints.mockRejectedValue(
        new Error('timed out'),
      );
      await expect(
        service.checkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).resolves.toMatchObject({ verdict: 'held', actual: null });
    });

    it('holds a download when the wanted scene can’t be looked up and the fingerprints name another', async () => {
      stashdb.getMatchScenesById.mockRejectedValue(new Error('timed out'));
      await expect(
        service.checkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'wanted-9',
        }),
      ).resolves.toMatchObject({ verdict: 'held' });
    });

    it('still confirms by fingerprint when only the wanted scene’s lookup fails', async () => {
      stashdb.getMatchScenesById.mockRejectedValue(new Error('timed out'));
      await expect(
        service.checkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).resolves.toMatchObject({ verdict: 'confirmed' });
    });

    it('holds a download its path doesn’t find on the scene, not its other file', async () => {
      await expect(
        service.checkDownloadedScene(
          '7',
          { provider: 'FANSDB', sceneId: 'remote-1' },
          '/dl/gone.mkv',
        ),
      ).resolves.toMatchObject({ verdict: 'held' });
      expect(stashdb.findScenesByFingerprints).not.toHaveBeenCalled();
    });

    it('unlinks nothing, and asks no catalog, when the scene has no links', async () => {
      stash.setSceneStashIds = jest.fn();
      stash.getOrganizerScene.mockResolvedValue(localScene({ stashIds: [] }));
      stashdb.getMatchScenesById.mockClear();
      // Even with no catalog set up to match against.
      jest
        .spyOn(
          service as unknown as { context: () => Promise<unknown> },
          'context',
        )
        .mockRejectedValue(new Error('Nothing to match against.'));
      await expect(
        service.unlinkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).resolves.toBeUndefined();
      expect(stash.setSceneStashIds).not.toHaveBeenCalled();
      expect(stashdb.getMatchScenesById).not.toHaveBeenCalled();
    });

    it('asks the catalog nothing when the scene has no link to it', async () => {
      stash.setSceneStashIds = jest.fn();
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          stashIds: [
            { endpoint: 'https://stashdb.org/graphql', stashId: 's1' },
          ],
        }),
      );
      stashdb.getMatchScenesById.mockClear();
      await service.unlinkDownloadedScene('7', {
        provider: 'FANSDB',
        sceneId: 'remote-1',
      });
      expect(stashdb.getMatchScenesById).not.toHaveBeenCalled();
      expect(stash.setSceneStashIds).not.toHaveBeenCalled();
    });

    it('takes off only this catalog’s link when another uses the same id', async () => {
      stash.setSceneStashIds = jest.fn().mockResolvedValue(undefined);
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          stashIds: [
            { endpoint: 'https://fansdb.cc/graphql', stashId: 'remote-1' },
            { endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' },
          ],
        }),
      );
      await service.unlinkDownloadedScene('7', {
        provider: 'FANSDB',
        sceneId: 'remote-1',
      });
      expect(stash.setSceneStashIds).toHaveBeenCalledWith(
        expect.anything(),
        '7',
        [{ endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' }],
      );
    });

    it('takes off a ThePornDB link saved under its API’s address', async () => {
      catalog.getInstanceCatalogProvider.mockResolvedValue({
        baseUrl: 'https://api.theporndb.net',
        apiKey: 't',
      });
      stash.listStashBoxes.mockResolvedValue([
        {
          name: 'ThePornDB',
          endpoint: 'https://theporndb.net/graphql',
          apiKey: 't',
        },
        {
          name: 'StashDB',
          endpoint: 'https://stashdb.org/graphql',
          apiKey: 'k',
        },
      ]);
      const others =
        prisma.integrationConfig.findUnique.getMockImplementation()!;
      prisma.integrationConfig.findUnique.mockImplementation(
        (args: { where: { type: string } }) =>
          args.where.type === 'THEPORNDB'
            ? Promise.resolve({
                type: 'THEPORNDB',
                enabled: true,
                status: 'CONFIGURED',
                baseUrl: 'https://api.theporndb.net',
                apiKey: 't',
              })
            : (others(args) as Promise<unknown>),
      );
      stash.setSceneStashIds = jest.fn().mockResolvedValue(undefined);
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          stashIds: [
            { endpoint: 'https://api.theporndb.net/graphql', stashId: 'tp-1' },
            { endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' },
          ],
        }),
      );
      await service.unlinkDownloadedScene('7', {
        provider: 'THEPORNDB',
        sceneId: 'tp-1',
      });
      expect(stash.setSceneStashIds).toHaveBeenCalledWith(
        expect.anything(),
        '7',
        [{ endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' }],
      );
    });

    it('takes off the old id and the one it was merged into, under either ThePornDB address', async () => {
      catalog.getInstanceCatalogProvider.mockResolvedValue({
        baseUrl: 'https://api.theporndb.net',
        apiKey: 't',
      });
      stash.listStashBoxes.mockResolvedValue([
        {
          name: 'ThePornDB',
          endpoint: 'https://theporndb.net/graphql',
          apiKey: 't',
        },
        {
          name: 'StashDB',
          endpoint: 'https://stashdb.org/graphql',
          apiKey: 'k',
        },
      ]);
      const others =
        prisma.integrationConfig.findUnique.getMockImplementation()!;
      prisma.integrationConfig.findUnique.mockImplementation(
        (args: { where: { type: string } }) =>
          args.where.type === 'THEPORNDB'
            ? Promise.resolve({
                type: 'THEPORNDB',
                enabled: true,
                status: 'CONFIGURED',
                baseUrl: 'https://api.theporndb.net',
                apiKey: 't',
              })
            : (others(args) as Promise<unknown>),
      );
      stash.setSceneStashIds = jest.fn().mockResolvedValue(undefined);
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          stashIds: [
            { endpoint: 'https://api.theporndb.net/graphql', stashId: 'tp-1' },
            { endpoint: 'https://theporndb.net/graphql', stashId: 'tp-2' },
            { endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' },
          ],
        }),
      );
      // ThePornDB merged tp-1 into tp-2.
      stashdb.getMatchScenesById.mockResolvedValue(
        new Map([['tp-1', { id: 'tp-2' }]]),
      );
      await service.unlinkDownloadedScene('7', {
        provider: 'THEPORNDB',
        sceneId: 'tp-1',
      });
      expect(stash.setSceneStashIds).toHaveBeenCalledWith(
        expect.anything(),
        '7',
        [{ endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' }],
      );
    });

    it('judges only the downloaded file when the Stash scene holds others', async () => {
      const scene = localScene();
      stash.getOrganizerScene.mockResolvedValue({
        ...scene,
        files: [
          {
            ...scene.files[0],
            id: 'old',
            path: '/lib/old.mp4',
            basename: 'old.mp4',
          },
          {
            ...scene.files[0],
            id: 'new',
            path: '/dl/new.mp4',
            basename: 'new.mp4',
            fingerprints: [{ type: 'phash', value: 'new' }],
          },
        ],
      });
      await service.checkDownloadedScene(
        '7',
        { provider: 'FANSDB', sceneId: 'remote-1' },
        '/dl/new.mp4',
      );
      expect(stashdb.findScenesByFingerprints).toHaveBeenCalledWith(
        expect.anything(),
        [[{ hash: 'new', algorithm: 'PHASH' }]],
        expect.anything(),
      );
      await expect(
        service.checkDownloadedScene(
          '7',
          { provider: 'FANSDB', sceneId: 'remote-1' },
          '/dl/other.mp4',
        ),
      ).resolves.toMatchObject({ verdict: 'held' });
    });

    it('holds a download back when Stash can’t be read for the check', async () => {
      stash.getOrganizerScene.mockRejectedValue(new Error('Stash is down'));
      await expect(
        service.checkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).resolves.toMatchObject({ verdict: 'held' });
    });

    it('unlinks a merged scene under the id it was linked by', async () => {
      stash.setSceneStashIds = jest.fn().mockResolvedValue(undefined);
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          stashIds: [
            { endpoint: 'https://fansdb.cc/graphql', stashId: 'remote-1' },
            { endpoint: 'https://other/graphql', stashId: 'keep' },
          ],
        }),
      );
      stashdb.getMatchScenesById.mockResolvedValue(
        new Map([['old-id', remote]]),
      );
      await service.unlinkDownloadedScene('7', {
        provider: 'FANSDB',
        sceneId: 'old-id',
      });
      expect(stash.setSceneStashIds).toHaveBeenCalledWith(
        expect.anything(),
        '7',
        [{ endpoint: 'https://other/graphql', stashId: 'keep' }],
      );
    });

    it('confirms a download of a scene that was merged into another', async () => {
      stashdb.getMatchScenesById.mockResolvedValue(
        new Map([['old-id', remote]]),
      );
      await expect(
        service.checkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'old-id',
        }),
      ).resolves.toMatchObject({ verdict: 'confirmed' });
    });

    it('links the scene to the exact catalog scene it was downloaded for', async () => {
      await expect(
        service.linkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).resolves.toEqual({ title: 'Summer Afternoon' });

      // Stashboard's own FansDB key, and the endpoint Stash knows FansDB by.
      expect(stashdb.getMatchScenesById).toHaveBeenCalledWith(
        { baseUrl: 'https://fansdb.cc/graphql', apiKey: 'mine' },
        ['remote-1'],
      );
      expect(stashdb.findScenesByFingerprints).not.toHaveBeenCalled();
      expect(stash.applySceneMatch).toHaveBeenCalledWith(
        expect.anything(),
        '7',
        expect.objectContaining({
          title: 'Summer Afternoon',
          stashIds: [
            { endpoint: 'https://fansdb.cc/graphql', stashId: 'remote-1' },
          ],
        }),
      );
    });

    it('leaves the file where it is, even with “Rename after match” on', async () => {
      // Downloads go into their own folder in the destination instead
      // (placeInSceneFolder), never out into the library folder.
      settings.renameAfterMatch = true;
      await service.linkDownloadedScene('7', {
        provider: 'FANSDB',
        sceneId: 'remote-1',
      });
      expect(stash.moveFile).not.toHaveBeenCalled();
    });

    it('says plainly when the catalog isn’t set up or the scene is gone', async () => {
      await expect(
        service.linkDownloadedScene('7', {
          provider: 'STASHDB',
          sceneId: 'remote-1',
        }),
      ).rejects.toThrow('StashDB isn’t set up in Stashboard any more');

      stashdb.getMatchScenesById.mockResolvedValue(new Map());
      await expect(
        service.linkDownloadedScene('7', {
          provider: 'FANSDB',
          sceneId: 'remote-1',
        }),
      ).rejects.toThrow('FansDB has no scene remote-1 any more.');
      expect(stash.applySceneMatch).not.toHaveBeenCalled();
    });
  });

  describe('placeInSceneFolder', () => {
    let root: string;
    let destination: string;
    let current: string;
    let activity: { record: jest.Mock; registerUndo: jest.Mock };

    const matchedScene = (): StashOrganizerScene =>
      localScene({
        title: 'Summer Afternoon',
        date: '2023-08-14',
        studio: { id: 's1', name: 'Bright Studio' },
        stashIds: [
          { endpoint: 'https://fansdb.cc/graphql', stashId: 'remote-1' },
        ],
        files: [
          {
            ...localScene().files[0],
            path: current,
            basename: path.basename(current),
          },
        ],
      });

    beforeEach(() => {
      root = mkdtempSync(path.join(tmpdir(), 'scene-folder-'));
      destination = path.join(root, 'stash content', 'fansdb');
      mkdirSync(destination, { recursive: true });
      current = path.join(destination, 'Bright.Studio.Summer.Afternoon.mkv');
      writeFileSync(current, 'video');
      stash.getLibraryRoots.mockResolvedValue([
        path.join(root, 'stash content'),
      ]);
      stash.getOrganizerScene.mockImplementation(() =>
        Promise.resolve(matchedScene()),
      );
      stash.moveFile.mockImplementation(
        (_config: unknown, _fileId: string, folder: string, name: string) => {
          current = path.join(folder, name);
          return Promise.resolve();
        },
      );
      activity = { record: jest.fn(), registerUndo: jest.fn() };
      Object.assign(service, { activity });
    });

    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('puts the file in a folder of its own, by the pattern, inside the destination', async () => {
      const from = current;
      const folder = path.join(
        destination,
        'Bright Studio',
        '2023-08-14 - Summer Afternoon',
      );
      await expect(
        service.placeInSceneFolder('7', from, destination),
      ).resolves.toEqual({
        to: path.join(folder, '2023-08-14 - Summer Afternoon.mkv'),
        reason: null,
      });
      // Through Stash, so it keeps the scene; inside the destination, not
      // the library folder.
      expect(stash.moveFile).toHaveBeenCalledWith(
        expect.anything(),
        'f7',
        folder,
        '2023-08-14 - Summer Afternoon.mkv',
      );
      // Recorded for Undo, like other renames.
      expect(prisma.organizerRename.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fileId: 'f7', fromPath: from }),
      });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'rename',
          undo: { type: 'rename-batch', batchId: expect.any(String) },
        }),
      );
    });

    it('doesn’t repeat a fixed folder the destination already ends in', async () => {
      settings.renamePattern = 'fansdb/{studio}/{date} - {title}';
      const { to } = await service.placeInSceneFolder(
        '7',
        current,
        destination,
      );
      expect(to).toBe(
        path.join(
          destination,
          'Bright Studio',
          '2023-08-14 - Summer Afternoon',
          '2023-08-14 - Summer Afternoon.mkv',
        ),
      );
    });

    it('keeps a pattern that already gives the scene its own folder', async () => {
      settings.renamePattern = '{studio}/{date} - {title}/{title}';
      const { to } = await service.placeInSceneFolder(
        '7',
        current,
        destination,
      );
      expect(to).toBe(
        path.join(
          destination,
          'Bright Studio',
          '2023-08-14 - Summer Afternoon',
          'Summer Afternoon.mkv',
        ),
      );
    });

    it('never replaces a file already at the target', async () => {
      const taken = path.join(
        destination,
        'Bright Studio',
        '2023-08-14 - Summer Afternoon',
        '2023-08-14 - Summer Afternoon.mkv',
      );
      mkdirSync(path.dirname(taken), { recursive: true });
      writeFileSync(taken, 'someone else');
      const from = current;

      const result = await service.placeInSceneFolder('7', from, destination);
      expect(result.to).toBe(from);
      expect(result.reason).toContain(`Something is already at ${taken}`);
      expect(result.reason).toContain(`It stayed at ${from}`);
      expect(stash.moveFile).not.toHaveBeenCalled();
      expect(prisma.organizerRename.create).not.toHaveBeenCalled();
    });

    it('leaves it when the pattern needs details the scene doesn’t have', async () => {
      stash.getOrganizerScene.mockImplementation(() =>
        Promise.resolve({ ...matchedScene(), title: null }),
      );
      const result = await service.placeInSceneFolder(
        '7',
        current,
        destination,
      );
      expect(result.reason).toContain('needs details the scene doesn’t have');
      expect(stash.moveFile).not.toHaveBeenCalled();
    });

    it('does nothing when it’s already in its folder', async () => {
      current = path.join(
        destination,
        'Bright Studio',
        '2023-08-14 - Summer Afternoon',
        '2023-08-14 - Summer Afternoon.mkv',
      );
      await expect(
        service.placeInSceneFolder('7', current, destination),
      ).resolves.toEqual({ to: current, reason: null });
      expect(stash.moveFile).not.toHaveBeenCalled();
    });

    it('says plainly when Stash doesn’t list the file any more', async () => {
      const result = await service.placeInSceneFolder(
        '7',
        path.join(destination, 'other.mkv'),
        destination,
      );
      expect(result.reason).toContain('Stash doesn’t list the file');
      expect(stash.moveFile).not.toHaveBeenCalled();
    });
  });

  describe('sendMissingDaily', () => {
    it('sends scenes you have that Whisparr added since, when Send matches is on', async () => {
      settings.sendToWhisparr = true;
      handoff.missingInWhisparr.mockResolvedValue(['a', 'b']);
      const start = jest
        .spyOn(service, 'startSendAll')
        .mockReturnValue(service.status());

      await service.sendMissingDaily();

      expect(start).toHaveBeenCalledWith(true, null);
    });

    it('with “Also add scenes Whisparr doesn’t have” on, adds the last two days’ new scenes too', async () => {
      settings.sendToWhisparr = true;
      settings.addToWhisparr = true;
      handoff.missingInWhisparr.mockResolvedValue([]);
      const start = jest
        .spyOn(service, 'startSendAll')
        .mockReturnValue(service.status());

      await service.sendMissingDaily();

      expect(start).toHaveBeenCalledWith(false, expect.any(Date));
      const since = start.mock.calls[0][1] as Date;
      expect(Date.now() - since.getTime()).toBeGreaterThan(47 * 3600_000);
      expect(Date.now() - since.getTime()).toBeLessThan(49 * 3600_000);
    });

    it('does nothing when it is off or nothing is missing', async () => {
      const start = jest
        .spyOn(service, 'startSendAll')
        .mockReturnValue(service.status());
      settings.sendToWhisparr = false;
      handoff.missingInWhisparr.mockResolvedValue(['a']);
      await service.sendMissingDaily();

      settings.sendToWhisparr = true;
      handoff.missingInWhisparr.mockResolvedValue([]);
      await service.sendMissingDaily();

      expect(start).not.toHaveBeenCalled();
    });
  });

  it('finds a fingerprint match first', async () => {
    const [result] = await service.lookup(['7']);
    expect(stashdb.findScenesByFingerprints).toHaveBeenCalledWith(
      { baseUrl: 'https://stashdb.org', apiKey: 'k' },
      [[{ hash: 'abc', algorithm: 'PHASH' }]],
      true,
    );
    expect(stashdb.searchScenesByText).not.toHaveBeenCalled();
    expect(result.candidates[0]).toMatchObject({
      id: 's0-remote-1',
      source: 'StashDB',
      confidence: 'exact',
      // The text it would fill in, for copying only some of it by hand.
      details: 'About',
      director: null,
      urls: ['https://example.com/scene'],
    });
  });

  it('searches by file name when no fingerprint matches', async () => {
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    stashdb.searchScenesByText.mockResolvedValue([remote]);
    const [result] = await service.lookup(['7']);
    expect(stashdb.searchScenesByText).toHaveBeenCalledWith(
      expect.anything(),
      'bright studio summer afternoon',
      8,
      true,
    );
    expect(result.searchedFor).toBe('bright studio summer afternoon');
    expect(result.candidates[0].confidence).toBe('strong');
  });

  it('lists a likely match before a weak one that scored a little higher', async () => {
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    // Same length and studio, nothing else: 0.50 but weak.
    const weak = {
      ...remote,
      id: 'weak',
      title: 'Kitchen Party',
      date: '2020-01-01',
      performers: [],
    };
    // Same length and part of the title: 0.49, likely.
    const likely = {
      ...remote,
      id: 'likely',
      title: 'Summer Afternoon Extra Long Special',
      date: '2020-01-01',
      studio: { id: 'o', name: 'Other Place', imageUrl: null },
      performers: [],
    };
    stashdb.searchScenesByText.mockResolvedValue([weak, likely]);

    const [result] = await service.lookup(['7']);

    expect(result.candidates.map((candidate) => candidate.confidence)).toEqual([
      'likely',
      'weak',
    ]);
  });

  it('searches your own words when given', async () => {
    stashdb.searchScenesByText.mockResolvedValue([remote]);
    const [result] = await service.lookup(
      ['7', '8'],
      'summer afternoon bright',
    );
    expect(stashdb.findScenesByFingerprints).not.toHaveBeenCalled();
    expect(stash.getOrganizerScene).toHaveBeenCalledTimes(1);
    expect(stashdb.searchScenesByText).toHaveBeenCalledWith(
      expect.anything(),
      'summer afternoon bright',
      8,
      true,
    );
    expect(result.candidates[0].id).toBe('s0-remote-1');
  });

  it('saves a match with studio, performers, tags, cover and StashDB id', async () => {
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(stash.ensureStudio).toHaveBeenCalledWith(expect.anything(), {
      name: 'Bright Studio',
      stashId: 'rs',
      endpoint: 'https://stashdb.org/graphql',
      imageUrl: 'https://cdn.example/studio.png',
      create: true,
    });
    expect(stash.ensurePerformer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: 'Jane Doe',
        imageUrl: 'https://cdn.example/jane.jpg',
        create: true,
      }),
    );
    expect(stash.ensurePerformer).toHaveBeenCalledTimes(2);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({
        title: 'Summer Afternoon',
        studioId: 'studio-1',
        performerIds: ['performer-1'],
        tagIds: ['t-old', 'tag-1'],
        coverImageUrl: 'https://cdn.example/cover.jpg',
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' },
        ],
      }),
    );
    expect(stash.moveFile).not.toHaveBeenCalled();
  });

  it('sends the fingerprints of a match you picked, only when that’s switched on', async () => {
    await service.lookup(['7']);
    await expect(service.apply('7', 's0-remote-1')).resolves.toMatchObject({
      fingerprintsSent: false,
      fingerprintNote: null,
    });
    expect(stash.submitFingerprints).not.toHaveBeenCalled();

    settings.submitFingerprints = true;
    await service.lookup(['7']);
    await expect(service.apply('7', 's0-remote-1')).resolves.toMatchObject({
      fingerprintsSent: true,
    });
    expect(stash.submitFingerprints).toHaveBeenCalledWith(
      expect.anything(),
      ['7'],
      'https://stashdb.org/graphql',
    );
  });

  it('still saves the match when the fingerprints can’t be sent, and says why', async () => {
    settings.submitFingerprints = true;
    stash.submitFingerprints.mockRejectedValue(
      new Error("Stash doesn't have stashdb.org set up."),
    );
    await service.lookup(['7']);

    await expect(service.apply('7', 's0-remote-1')).resolves.toMatchObject({
      fingerprintsSent: false,
      fingerprintNote: "Stash doesn't have stashdb.org set up.",
    });
    expect(stash.applySceneMatch).toHaveBeenCalled();
  });

  it('sends a linked scene’s fingerprints to each stash-box it’s linked to, when asked', async () => {
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'a' },
          { endpoint: 'https://fansdb.cc/graphql', stashId: 'b' },
        ],
      }),
    );
    stash.submitFingerprints
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('FansDB didn’t take the fingerprints.'));

    const result = await service.submitSceneFingerprints('7');

    expect(result.sent).toHaveLength(1);
    expect(result.failed).toEqual([
      {
        name: expect.any(String),
        reason: 'FansDB didn’t take the fingerprints.',
      },
    ]);
    expect(stash.submitFingerprints.mock.calls.map((call) => call[2])).toEqual([
      'https://stashdb.org/graphql',
      'https://fansdb.cc/graphql',
    ]);
  });

  it('says so, and sends nothing, for a scene whose file has no fingerprints yet', async () => {
    const bare = localScene({
      stashIds: [{ endpoint: 'https://stashdb.org/graphql', stashId: 'a' }],
      files: [{ ...localScene().files[0], fingerprints: [] }],
    });
    stash.getOrganizerScene.mockResolvedValue(bare);

    await expect(service.submitSceneFingerprints('7')).rejects.toThrow(
      /has no fingerprints yet/,
    );

    settings.submitFingerprints = true;
    stash.getOrganizerScene.mockResolvedValue(localScene());
    await service.lookup(['7']);
    // By the time it's saved, Stash has no fingerprints for the file.
    stash.getOrganizerScene.mockResolvedValue(
      localScene({ files: [{ ...localScene().files[0], fingerprints: [] }] }),
    );
    await expect(service.apply('7', 's0-remote-1')).resolves.toMatchObject({
      fingerprintsSent: false,
      fingerprintNote: expect.stringMatching(/has no fingerprints yet/),
    });
    // The match itself is kept.
    expect(stash.applySceneMatch).toHaveBeenCalled();
    expect(stash.submitFingerprints).not.toHaveBeenCalled();
  });

  it('won’t send the fingerprints of a scene that isn’t matched', async () => {
    await expect(service.submitSceneFingerprints('7')).rejects.toThrow(
      'This scene isn’t linked to a stash-box yet. Match it first.',
    );
    expect(stash.submitFingerprints).not.toHaveBeenCalled();
  });

  it('follows Stash’s Identify settings: no male performers, nothing new created', async () => {
    stash.getIdentifyDefaults.mockResolvedValue({
      includeMalePerformers: false,
      createMissing: { performers: false, studio: false, tags: false },
    });
    stash.ensureStudio.mockResolvedValue(null);
    stash.ensurePerformer.mockResolvedValue(null);
    stash.ensureTag.mockResolvedValue(null);
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(stash.ensurePerformer).toHaveBeenCalledTimes(1);
    expect(stash.ensurePerformer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'Jane Doe', create: false }),
    );
    expect(stash.ensureStudio).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ create: false }),
    );
    expect(stash.ensureTag).toHaveBeenCalledWith(
      expect.anything(),
      'Outdoors',
      false,
    );
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({
        studioId: null,
        performerIds: [],
        tagIds: ['t-old'],
      }),
    );
  });

  it('adds only the performer genders Stash’s Identify lists, as Stash does', async () => {
    stashdb.findScenesByFingerprints.mockResolvedValue([
      [
        {
          ...remote,
          performers: [
            ...remote.performers,
            {
              id: 'rt',
              name: 'Tess Poe',
              as: null,
              disambiguation: null,
              gender: 'TRANSGENDER_FEMALE',
              imageUrl: null,
            },
            {
              id: 'ru',
              name: 'Sam Moe',
              as: null,
              disambiguation: null,
              gender: null,
              imageUrl: null,
            },
          ],
        },
      ],
    ]);
    // Saved by a recent Stash: the old switch unset, the list in its place.
    stash.getIdentifyDefaults.mockResolvedValue({
      includeMalePerformers: null,
      performerGenders: ['FEMALE'],
      createMissing: { performers: null, studio: null, tags: null },
    });
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    // One with no gender is kept, as Stash keeps them.
    expect(
      stash.ensurePerformer.mock.calls.map(([, performer]) => performer.name),
    ).toEqual(['Jane Doe', 'Sam Moe']);
  });

  it('uses Stash’s gender list over the old "Include male performers" switch', async () => {
    stash.getIdentifyDefaults.mockResolvedValue({
      includeMalePerformers: false,
      performerGenders: ['MALE'],
      createMissing: { performers: null, studio: null, tags: null },
    });
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(
      stash.ensurePerformer.mock.calls.map(([, performer]) => performer.name),
    ).toEqual(['John Roe']);
  });

  it('marks a matched scene organized when Stash’s Identify does', async () => {
    stash.getIdentifyDefaults.mockResolvedValue({
      includeMalePerformers: null,
      createMissing: { performers: null, studio: null, tags: null },
      setOrganized: true,
      setOrganizedFor: {},
    });
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ organized: true }),
    );
  });

  it('follows a source’s own "Set organized" over the default', async () => {
    stash.getIdentifyDefaults.mockResolvedValue({
      includeMalePerformers: null,
      createMissing: { performers: null, studio: null, tags: null },
      setOrganized: true,
      setOrganizedFor: { 'https://stashdb.org/graphql': false },
    });
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ organized: false }),
    );
  });

  it('renames right after matching when that is on', async () => {
    settings.renameAfterMatch = true;
    await service.lookup(['7']);
    const matchedScene = localScene({
      title: 'Summer Afternoon',
      date: '2023-08-14',
      studio: { id: '1', name: 'Bright Studio' },
      stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
    });
    stash.getOrganizerScene
      .mockResolvedValueOnce(matchedScene)
      .mockResolvedValueOnce(matchedScene)
      .mockResolvedValue({
        ...matchedScene,
        files: [
          {
            ...matchedScene.files[0],
            path: '/data/Bright Studio/2023-08-14 - Summer Afternoon.mp4',
          },
        ],
      });
    const result = await service.apply('7', 's0-remote-1');
    expect(stash.moveFile).toHaveBeenCalledWith(
      expect.anything(),
      'f7',
      '/data/Bright Studio',
      '2023-08-14 - Summer Afternoon.mp4',
    );
    expect(prisma.organizerRename.create).toHaveBeenCalled();
    expect(result.renamedTo).toBe(
      '/data/Bright Studio/2023-08-14 - Summer Afternoon.mp4',
    );
  });

  it('also asks the other stash-boxes and ThePornDB, and saves with that site’s id', async () => {
    settings.tpdbApiKey = 'tpdb-key';
    stash.listStashBoxes.mockResolvedValue([
      { name: 'StashDB', endpoint: 'https://stashdb.org/graphql', apiKey: 'k' },
      { name: 'FansDB', endpoint: 'https://fansdb.cc/graphql', apiKey: 'f' },
    ]);
    stashdb.findScenesByFingerprints
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ ...remote, id: 'tp-9' }]]);
    const [result] = await service.lookup(['7']);
    expect(stashdb.findScenesByFingerprints).toHaveBeenCalledTimes(3);
    expect(stashdb.findScenesByFingerprints.mock.calls[1][0]).toEqual({
      baseUrl: 'https://fansdb.cc/graphql',
      apiKey: 'f',
    });
    expect(stashdb.findScenesByFingerprints.mock.calls[2][0]).toEqual({
      baseUrl: 'https://theporndb.net/graphql',
      apiKey: 'tpdb-key',
    });
    expect(stashdb.findScenesByFingerprints.mock.calls[2][2]).toBe(false);
    expect(result.candidates[0]).toMatchObject({
      id: 's2-tp-9',
      source: 'ThePornDB',
      confidence: 'exact',
    });

    await service.apply('7', 's2-tp-9');
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({
        stashIds: [
          { endpoint: 'https://theporndb.net/graphql', stashId: 'tp-9' },
        ],
      }),
    );
  });

  it('asks every source for the fingerprint at once, and saves StashDB’s when it has the scene too', async () => {
    settings.tpdbApiKey = 'tpdb-key';
    stash.listStashBoxes.mockResolvedValue([
      { name: 'StashDB', endpoint: 'https://stashdb.org/graphql', apiKey: 'k' },
      { name: 'FansDB', endpoint: 'https://fansdb.cc/graphql', apiKey: 'f' },
    ]);
    stashdb.findScenesByFingerprints.mockImplementation(
      (api: { baseUrl: string }) =>
        Promise.resolve(
          api.baseUrl.includes('theporndb')
            ? [[{ ...remote, id: 'tp-9' }]]
            : api.baseUrl.includes('fansdb')
              ? [[]]
              : [[remote]],
        ),
    );

    const [result] = await service.lookup(['7']);
    expect(stashdb.findScenesByFingerprints).toHaveBeenCalledTimes(3);
    expect(result.candidates.map((candidate) => candidate.source)).toEqual([
      'StashDB',
      'ThePornDB',
    ]);
    // A fingerprint match: names aren't looked up.
    expect(stashdb.searchScenesByText).not.toHaveBeenCalled();

    // On its own, the StashDB match is the one saved.
    const identified = await service.identifyNewScenes(['7']);
    expect(identified.matched).toEqual(['7']);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'remote-1' },
        ],
      }),
    );
  });

  it('looks names up on every source, StashDB first among equally sure matches', async () => {
    settings.tpdbApiKey = 'tpdb-key';
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    stashdb.searchScenesByText.mockImplementation((api: { baseUrl: string }) =>
      Promise.resolve(
        api.baseUrl.includes('theporndb')
          ? [{ ...remote, id: 'tp-9' }]
          : // A little off on length: still a strong match, scored lower.
            [{ ...remote, duration: 1830 }],
      ),
    );

    const [result] = await service.lookup(['7']);
    const searched = stashdb.searchScenesByText.mock.calls.map(
      ([api]) => (api as { baseUrl: string }).baseUrl,
    );
    expect(searched).toEqual(
      expect.arrayContaining([
        'https://stashdb.org',
        'https://theporndb.net/graphql',
      ]),
    );
    expect(result.candidates[0].confidence).toBe(
      result.candidates[1].confidence,
    );
    expect(result.candidates[0].score).toBeLessThan(result.candidates[1].score);
    expect(result.candidates.map((candidate) => candidate.source)).toEqual([
      'StashDB',
      'ThePornDB',
    ]);
  });

  it('lists a scene found by both its fingerprint and its name once', async () => {
    // A little off on length: a likely fingerprint match, so names are looked up too.
    const longer = { ...remote, duration: 1830 };
    stashdb.findScenesByFingerprints.mockResolvedValue([[longer]]);
    stashdb.searchScenesByText.mockResolvedValue([longer]);

    const [result] = await service.lookup(['7']);

    const ids = result.candidates.map((candidate) => candidate.id);
    expect(ids).toEqual([...new Set(ids)]);
    const [only] = result.candidates;
    expect(only.reasons).toEqual(
      expect.arrayContaining(['Same video fingerprint']),
    );
  });

  it('saves the details it showed when the name result is the one kept', async () => {
    // The fingerprint finds it a little off on length (likely); the name
    // search, answering a moment later, has a newer title (strong).
    const byPrint = { ...remote, duration: 1830, title: 'Old Title' };
    stashdb.findScenesByFingerprints.mockResolvedValue([[byPrint]]);
    stashdb.searchScenesByText.mockResolvedValue([remote]);

    const [result] = await service.lookup(['7']);
    const [shown] = result.candidates;
    expect(shown.confidence).toBe('strong');
    expect(shown.title).toBe('Summer Afternoon');

    await service.apply('7', shown.id);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ title: 'Summer Afternoon' }),
    );
  });

  it('matches against ThePornDB set up in Integrations, without a key in Match scenes', async () => {
    catalog.getProvider = jest.fn().mockResolvedValue({
      baseUrl: 'https://api.theporndb.net',
      apiKey: 'from-integrations',
    });
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    await service.lookup(['7']);
    expect(stashdb.findScenesByFingerprints).toHaveBeenCalledWith(
      { baseUrl: 'https://theporndb.net/graphql', apiKey: 'from-integrations' },
      expect.anything(),
      false,
    );
  });

  it('finds matches for you to check and saves only the ones you pick', async () => {
    settings.useStashScrapers = true;
    stash.listFragmentSceneScrapers.mockResolvedValue([
      { id: 'siteA', name: 'Site A' },
    ]);

    service.startAutoMatch();
    await waitUntilIdle(service);

    // Nothing is saved, and Stash's scrapers aren't run over the backlog.
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(stash.identifyWithScrapers).not.toHaveBeenCalled();
    expect(service.status().message).toMatch(/found matches for 1 to check/);
    const [proposal] = await service.matchProposals();
    expect(proposal).toMatchObject({
      scene: { id: '7' },
      match: { id: 's0-remote-1', confidence: 'exact' },
    });
    await expect(service.proposalCount()).resolves.toBe(1);

    settings.submitFingerprints = true;
    await service.startSaveProposals(['7']);
    await waitUntilIdle(service);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ title: remote.title }),
    );
    // Saving the matches you checked sends their fingerprints too.
    expect(stash.submitFingerprints).toHaveBeenCalledWith(
      expect.anything(),
      ['7'],
      'https://stashdb.org/graphql',
    );
    await expect(service.matchProposals()).resolves.toEqual([]);
    expect(proposalRows.size).toBe(0);
    expect(service.status().message).toMatch(/^Saved 1 match/);
  });

  it('shows the other matches with photos and tags, and saves the one you pick', async () => {
    const other: StashdbMatchScene = {
      ...remote,
      id: 'remote-2',
      title: 'Another Scene',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, other]]);

    service.startAutoMatch();
    await waitUntilIdle(service);
    const [proposal] = await service.matchProposals();
    expect(proposal.match).toMatchObject({
      cast: expect.any(Array),
      tags: remote.tags.map((tag) => tag.name),
    });
    expect(proposal.alternatives.map((entry) => entry.title)).toEqual([
      'Another Scene',
    ]);

    const chosen = await service.chooseProposal(
      '7',
      proposal.alternatives[0].id,
    );
    expect(chosen.match.title).toBe('Another Scene');
    expect(chosen.alternatives.map((entry) => entry.title)).toEqual([
      remote.title,
    ]);
    await service.startSaveProposals(['7']);
    await waitUntilIdle(service);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ title: 'Another Scene' }),
    );
  });

  it('forgets found matches you dismiss', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    await expect(sayNo(service)).resolves.toEqual({
      left: 0,
    });
    await expect(service.startSaveProposals(['7'])).rejects.toThrow(/gone/);
    expect(proposalRows.size).toBe(0);
  });

  it('doesn’t offer a match you dismissed for that scene again', async () => {
    const other: StashdbMatchScene = {
      ...remote,
      id: 'remote-2',
      title: 'Another Scene',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, other]]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    await sayNo(service);

    service.startAutoMatch();
    await waitUntilIdle(service);
    await expect(service.matchProposals()).resolves.toEqual([]);

    // A match it hasn't offered before still is.
    const newer: StashdbMatchScene = {
      ...remote,
      id: 'remote-3',
      title: 'Newer',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, newer]]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const proposals = await service.matchProposals();
    expect(proposals.map((entry) => entry.match.title)).toEqual(['Newer']);
    expect(proposals[0].alternatives).toEqual([]);
  });

  it('never saves a match you dismissed when identifying new scenes', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    await sayNo(service);

    const result = await service.identifyNewScenes(['7']);

    expect(result.matched).toEqual([]);
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
  });

  it('offers a seventh match once you’ve said no to the first six', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      ...remote,
      id: `remote-${i + 1}`,
      title: `Scene ${i + 1}`,
    }));
    stashdb.findScenesByFingerprints.mockResolvedValue([many]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const [first] = await service.matchProposals();
    expect(1 + first.alternatives.length).toBe(6);
    await sayNo(service);

    service.startAutoMatch();
    await waitUntilIdle(service);

    const [next] = await service.matchProposals();
    expect(next.match.title).toBe('Scene 7');
  });

  it('looks further when the sure match it found is one you dismissed', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    await sayNo(service);
    const other: StashdbMatchScene = {
      ...remote,
      id: 'remote-9',
      title: 'Found By Name',
    };
    stashdb.searchScenesByText.mockResolvedValue([other]);

    service.startAutoMatch();
    await waitUntilIdle(service);

    const proposals = await service.matchProposals();
    expect(proposals.map((entry) => entry.match.title)).toEqual([
      'Found By Name',
    ]);
  });

  it('doesn’t bring back a match you dismiss while a run is going', async () => {
    // The run looks the scene up, then you say no before it lists the match.
    prisma.dismissedMatch.findMany.mockResolvedValueOnce([]);
    dismissedRows.add(
      JSON.stringify(['7', 'https://stashdb.org/graphql|remote-1']),
    );

    service.startAutoMatch();
    await waitUntilIdle(service);

    await expect(service.matchProposals()).resolves.toEqual([]);
  });

  it('doesn’t bring back a match you dismiss while a run is listing it', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);

    // The next run reads what you've dismissed, and you say no to the card
    // before that read comes back.
    let reached!: () => void;
    const atRead = new Promise<void>((resolve) => (reached = resolve));
    let release!: (rows: Array<{ candidateId: string }>) => void;
    prisma.dismissedMatch.findMany
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => {
        reached();
        return new Promise((resolve) => (release = resolve));
      });
    const shown = await shownOnPage(service, ['7']);
    service.startAutoMatch();
    await atRead;
    const dismissing = service.dismissProposals(['7'], shown);
    release([]);
    await dismissing;
    await waitUntilIdle(service);

    await expect(service.matchProposals()).resolves.toEqual([]);
    expect(proposalRows.size).toBe(0);
  });

  it('doesn’t bring back a match whose dismissal is still being saved when a run lists it', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);

    // You say no, and while that's being saved a run starts. Its last read
    // of what you've dismissed happens before the save lands.
    let saved!: () => void;
    const saving = new Promise<void>((resolve) => (saved = resolve));
    const save = prisma.dismissedMatch.createMany.getMockImplementation()!;
    prisma.dismissedMatch.createMany.mockImplementationOnce(async (args) => {
      await saving;
      return save(args);
    });
    const answer: { dismissing?: Promise<unknown> } = {};
    const read = prisma.dismissedMatch.findMany.getMockImplementation()!;
    prisma.dismissedMatch.findMany
      .mockImplementationOnce(read)
      .mockImplementationOnce(async (args) => {
        const before = await read(args);
        // The read comes back only after your answer is fully saved.
        saved();
        await answer.dismissing;
        return before;
      });
    answer.dismissing = sayNo(service);
    service.startAutoMatch();
    // If the run waits its turn, that read never comes first.
    const fallback = setTimeout(() => saved(), 200);
    await answer.dismissing;
    await waitUntilIdle(service);
    clearTimeout(fallback);

    await expect(service.matchProposals()).resolves.toEqual([]);
    expect(proposalRows.size).toBe(0);
  });

  it('asks the next site when everything the first found is a match you dismissed', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    await sayNo(service);
    stash.listStashBoxes.mockResolvedValue([
      { name: 'StashDB', endpoint: 'https://stashdb.org/graphql', apiKey: 'k' },
      { name: 'FansDB', endpoint: 'https://fansdb.cc/graphql', apiKey: 'f' },
    ]);
    stashdb.findScenesByFingerprints
      .mockResolvedValueOnce([[remote]])
      .mockResolvedValueOnce([
        [{ ...remote, id: 'fans-1', title: 'On FansDB' }],
      ]);

    service.startAutoMatch();
    await waitUntilIdle(service);

    const proposals = await service.matchProposals();
    expect(proposals.map((entry) => entry.match.title)).toEqual(['On FansDB']);
  });

  it('only remembers the matches on the card you said no to', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);

    // A run replaces the card with one that has another match while your
    // answer waits its turn.
    const added: StashdbMatchScene = {
      ...remote,
      id: 'remote-2',
      title: 'Added While You Answered',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, added]]);
    let reached!: () => void;
    const atRead = new Promise<void>((resolve) => (reached = resolve));
    let release!: (rows: Array<{ candidateId: string }>) => void;
    prisma.dismissedMatch.findMany
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => {
        reached();
        return new Promise((resolve) => (release = resolve));
      });
    const shown = await shownOnPage(service, ['7']);
    service.startAutoMatch();
    await atRead;
    const dismissing = service.dismissProposals(['7'], shown);
    release([]);
    await dismissing;
    await waitUntilIdle(service);

    expect(
      [...dismissedRows].map((row) => JSON.parse(row) as string[]),
    ).toEqual([['7', 'https://stashdb.org/graphql|remote-1']]);
  });

  it('doesn’t save a match you said no to while new scenes were being identified', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);

    // Identifying reads what you've dismissed, then you say no before it
    // saves the match.
    let reached!: () => void;
    const atRead = new Promise<void>((resolve) => (reached = resolve));
    let release!: (rows: Array<{ candidateId: string }>) => void;
    prisma.dismissedMatch.findMany.mockImplementationOnce(() => {
      reached();
      return new Promise((resolve) => (release = resolve));
    });
    const shown = await shownOnPage(service, ['7']);
    const identifying = service.identifyNewScenes(['7']);
    await atRead;
    const dismissing = service.dismissProposals(['7'], shown);
    release([]);
    await dismissing;
    const result = await identifying;

    expect(result.matched).toEqual([]);
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
  });

  it('only remembers the matches the page showed on the card', async () => {
    const other: StashdbMatchScene = {
      ...remote,
      id: 'remote-2',
      title: 'Not On Your Screen',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, other]]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const [card] = await service.matchProposals();
    const shownId = [card.match, ...card.alternatives].find(
      (candidate) => candidate.title !== 'Not On Your Screen',
    )!.id;

    await service.dismissProposals(
      ['7'],
      [{ sceneId: '7', foundAt: card.foundAt, candidateIds: [shownId] }],
    );

    expect(
      [...dismissedRows].map((row) => JSON.parse(row) as string[]),
    ).toEqual([['7', 'https://stashdb.org/graphql|remote-1']]);
  });

  it('won’t forget a card without the matches the page showed on it', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);

    await expect(service.dismissProposals(['7'], [])).rejects.toThrow(
      /Reload the page/,
    );

    expect(dismissedRows.size).toBe(0);
    await expect(service.proposalCount()).resolves.toBe(1);
  });

  it('keeps a card that changed since the page showed it', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    const shown = await shownOnPage(service, ['7']);

    // A run replaces the card with one that no longer has the match you saw.
    stashdb.findScenesByFingerprints.mockResolvedValue([
      [{ ...remote, id: 'remote-2', title: 'Found Later' }],
    ]);
    stashdb.searchScenesByText.mockResolvedValue([]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const [card] = await service.matchProposals();
    expect(card.match.title).toBe('Found Later');

    await expect(service.dismissProposals(['7'], shown)).rejects.toThrow(
      /changed/,
    );

    expect(dismissedRows.size).toBe(0);
    await expect(service.proposalCount()).resolves.toBe(1);
  });

  it('links ThePornDB matches under Stash’s own address when ThePornDB is the main catalog', async () => {
    catalog.getInstanceCatalogProvider.mockResolvedValue({
      baseUrl: 'https://api.theporndb.net',
      apiKey: 't',
    });
    stash.listStashBoxes.mockResolvedValue([
      {
        name: 'ThePornDB',
        endpoint: 'https://theporndb.net/graphql',
        apiKey: 't',
      },
      { name: 'StashDB', endpoint: 'https://stashdb.org/graphql', apiKey: 'k' },
    ]);

    const sources = await (
      service as unknown as {
        buildSources(
          config: unknown,
          settings: unknown,
        ): Promise<
          Array<{
            name: string;
            endpoint: string;
            primary: boolean;
            api: { baseUrl: string };
          }>
        >;
      }
    ).buildSources({}, { tpdbApiKey: null });

    // Once, as the main catalog, still searched through its REST API.
    expect(
      sources.map((source) => [source.name, source.endpoint, source.primary]),
    ).toEqual([
      ['ThePornDB', 'https://theporndb.net/graphql', true],
      ['StashDB', 'https://stashdb.org/graphql', false],
    ]);
    expect(sources[0].api.baseUrl).toBe('https://api.theporndb.net');
  });

  it('keeps a card whose match ids now mean another site’s matches', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    const shown = await shownOnPage(service, ['7']);

    // The main catalog becomes FansDB, which has a scene with the same id,
    // so the new card's match has the same id as the one you saw.
    catalog.getInstanceCatalogProvider.mockResolvedValue({
      baseUrl: 'https://fansdb.cc',
      apiKey: 'f',
    });
    stash.listStashBoxes.mockResolvedValue([
      { name: 'FansDB', endpoint: 'https://fansdb.cc/graphql', apiKey: 'f' },
      { name: 'StashDB', endpoint: 'https://stashdb.org/graphql', apiKey: 'k' },
    ]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const [card] = await service.matchProposals();
    expect(card.match.id).toBe(shown[0].candidateIds[0]);
    expect(card.match.source).toBe('FansDB');

    await expect(service.dismissProposals(['7'], shown)).rejects.toThrow(
      /changed/,
    );

    expect(dismissedRows.size).toBe(0);
  });

  it('still takes your answer when a run found the very same card again', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    const shown = await shownOnPage(service, ['7']);

    service.startAutoMatch();
    await waitUntilIdle(service);
    await service.dismissProposals(['7'], shown);

    expect(
      [...dismissedRows].map((row) => JSON.parse(row) as string[]),
    ).toEqual([['7', 'https://stashdb.org/graphql|remote-1']]);
  });

  it('keeps the card when the dismissal can’t be saved', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    prisma.dismissedMatch.createMany.mockRejectedValueOnce(new Error('down'));

    await expect(sayNo(service)).rejects.toThrow(/Try again/);

    await expect(service.proposalCount()).resolves.toBe(1);
  });

  it('leaves a scene for next time when its dismissed matches can’t be read', async () => {
    prisma.dismissedMatch.findMany.mockRejectedValue(new Error('down'));

    service.startAutoMatch();
    await waitUntilIdle(service);

    await expect(service.matchProposals()).resolves.toEqual([]);
  });

  it('keeps found matches through a restart, without any API key', async () => {
    const other: StashdbMatchScene = {
      ...remote,
      id: 'remote-2',
      title: 'Another Scene',
    };
    stashdb.findScenesByFingerprints.mockResolvedValue([[remote, other]]);
    service.startAutoMatch();
    await waitUntilIdle(service);
    const [proposal] = await service.matchProposals();
    await service.chooseProposal('7', proposal.alternatives[0].id);

    // Nothing secret is written down.
    expect(proposalRows.size).toBe(1);
    expect(JSON.stringify([...proposalRows.values()])).not.toMatch(
      /apiKey|"k"/,
    );

    // A fresh start reads the same list back, the picked match included.
    service.onModuleDestroy();
    service = makeService();
    const [restored] = await service.matchProposals();
    expect(restored).toEqual({ ...proposal, ...restored });
    expect(restored.match.title).toBe('Another Scene');
    await expect(service.proposalCount()).resolves.toBe(1);

    // Saving looks the source up again, API key and all.
    await service.startSaveProposals(['7']);
    await waitUntilIdle(service);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ title: 'Another Scene' }),
    );
    expect(proposalRows.size).toBe(0);
  });

  it('fails a kept match whose source is gone', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    service.onModuleDestroy();
    service = makeService();
    stash.listStashBoxes.mockResolvedValue([
      { name: 'Other box', endpoint: 'https://other.box/graphql', apiKey: 'x' },
    ]);
    catalog.getInstanceCatalogProvider.mockResolvedValue(null);

    await service.startSaveProposals(['7']);
    await waitUntilIdle(service);
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(service.status().message).toMatch(/1 failed/);
    await expect(service.proposalCount()).resolves.toBe(1);
  });

  it('forgets a found match once the scene is matched by hand', async () => {
    service.startAutoMatch();
    await waitUntilIdle(service);
    await service.lookup(['7']);
    await service.apply('7', 's0-remote-1');
    expect(proposalRows.size).toBe(0);
    await expect(service.proposalCount()).resolves.toBe(0);
  });

  it('sends a StashDB match to Whisparr instead of renaming it', async () => {
    settings.sendToWhisparr = true;
    settings.renameAfterMatch = true;
    handoff.send.mockResolvedValue({
      sent: [{ sceneId: '7', title: 'Summer Afternoon' }],
      skipped: {},
      failed: [],
    });
    await service.lookup(['7']);
    const result = await service.apply('7', 's0-remote-1');
    expect(handoff.send).toHaveBeenCalledWith(
      expect.anything(),
      [expect.objectContaining({ id: '7' })],
      expect.objectContaining({ sendToWhisparr: true }),
    );
    expect(result).toMatchObject({ sentToWhisparr: true, renamedTo: null });
    expect(stash.moveFile).not.toHaveBeenCalled();
  });

  it('sends every scene Whisparr is missing', async () => {
    handoff.missingInWhisparr.mockResolvedValue(['remote-1']);
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [localScene()],
    });
    handoff.send.mockResolvedValue({
      sent: [{ sceneId: '7', title: 'x' }],
      skipped: {},
      failed: [],
    });
    service.startSendAll();
    await waitUntilIdle(service);
    expect(stash.findOrganizerScenes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        sceneFilter: {
          stash_id_endpoint: {
            endpoint: 'https://stashdb.org/graphql',
            stash_id: 'remote-1',
            modifier: 'EQUALS',
          },
        },
      }),
    );
    expect(service.status()).toMatchObject({
      running: false,
      kind: 'whisparr',
    });
    expect(service.status().message).toBe('Sent 1 to Whisparr.');
  });

  it('won’t call Send all done when old ThePornDB links couldn’t be moved', async () => {
    handoff.catalogLinksRepaired.mockResolvedValueOnce(false);
    handoff.missingInWhisparr.mockResolvedValue(['remote-1']);
    service.startSendAll();
    await waitUntilIdle(service);
    expect(handoff.send).not.toHaveBeenCalled();
    expect(service.status().message).toContain(
      'Couldn’t move old ThePornDB links',
    );
  });

  it('sends the file of a scene you said is the same as another, to Whisparr’s entry', async () => {
    handoff.missingInWhisparr.mockResolvedValue(['sdb-whisparr']);
    prisma.sceneStashAlias.findMany.mockResolvedValue([
      { stashId: 'sdb-whisparr', aliasOf: 'sdb-stash' },
    ]);
    const inStash = localScene({
      id: '31',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-stash' },
      ],
    });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config: unknown,
        query: { sceneFilter: { stash_id_endpoint: { stash_id: string } } },
      ) =>
        Promise.resolve(
          query.sceneFilter.stash_id_endpoint.stash_id === 'sdb-stash'
            ? { total: 1, items: [inStash] }
            : { total: 0, items: [] },
        ),
    );
    handoff.send.mockResolvedValue({ sent: [], skipped: {}, failed: [] });

    service.startSendAll();
    await waitUntilIdle(service);

    const [, sent] = handoff.send.mock.calls[0] as [
      unknown,
      Array<{ id: string; stashIds: unknown[] }>,
    ];
    expect(sent).toHaveLength(1);
    expect(sent[0].id).toBe('31');
    expect(sent[0].stashIds).toEqual([
      { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-whisparr' },
    ]);
  });

  it('keeps each scene Whisparr is missing when two are one file in Stash', async () => {
    handoff.missingInWhisparr.mockResolvedValue(['sdb-a', 'sdb-b']);
    prisma.sceneStashAlias.findMany.mockResolvedValue([
      { stashId: 'sdb-b', aliasOf: 'sdb-a' },
    ]);
    const inStash = localScene({
      id: '31',
      stashIds: [{ endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-a' }],
    });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config: unknown,
        query: { sceneFilter: { stash_id_endpoint: { stash_id?: string } } },
      ) =>
        Promise.resolve(
          query.sceneFilter.stash_id_endpoint.stash_id === 'sdb-a'
            ? { total: 1, items: [inStash] }
            : { total: 0, items: [] },
        ),
    );
    const sentTo = () =>
      (
        handoff.send.mock.calls[0] as [
          unknown,
          Array<{ stashIds: Array<{ stashId: string }> }>,
        ]
      )[1].map((scene) => scene.stashIds[0].stashId);

    // Copied: the file goes to both.
    settings.whisparrImportMode = 'copy';
    service.startSendAll();
    await waitUntilIdle(service);
    expect(sentTo()).toEqual(['sdb-a', 'sdb-b']);

    // Moved: to the first, and the other says why not, by how it went.
    handoff.send.mockClear();
    settings.whisparrImportMode = 'move';
    handoff.send.mockResolvedValue({
      sent: [{ sceneId: '31', title: 'Scene' }],
      skipped: {},
      failed: [],
    });
    service.startSendAll();
    await waitUntilIdle(service);
    expect(sentTo()).toEqual(['sdb-a']);
    expect(handoff.noteSharedFile).toHaveBeenCalledWith('sdb-b', 'sdb-a', true);

    // The first didn't go (failed or skipped): the other doesn't say it did.
    handoff.send.mockClear();
    handoff.noteSharedFile.mockClear();
    handoff.send.mockResolvedValue({
      sent: [],
      skipped: {},
      failed: [{ sceneId: '31', title: 'Scene', reason: 'Whisparr said no' }],
    });
    service.startSendAll();
    await waitUntilIdle(service);
    expect(handoff.noteSharedFile).toHaveBeenCalledWith(
      'sdb-b',
      'sdb-a',
      false,
    );

    // Whisparr already had a file for the first: nothing moved, so the file
    // goes to the other one.
    handoff.send.mockReset();
    handoff.noteSharedFile.mockClear();
    handoff.send
      .mockResolvedValueOnce({
        sent: [],
        skipped: { 'already-has-file': 1 },
        failed: [],
        alreadyHad: ['sdb-a'],
      })
      .mockResolvedValueOnce({
        sent: [{ sceneId: '31', title: 'Scene' }],
        skipped: {},
        failed: [],
      });
    service.startSendAll();
    await waitUntilIdle(service);
    const second = handoff.send.mock.calls[1] as [
      unknown,
      Array<{ stashIds: Array<{ stashId: string }> }>,
    ];
    expect(second[1].map((scene) => scene.stashIds[0].stashId)).toEqual([
      'sdb-b',
    ]);
    expect(handoff.noteSharedFile).not.toHaveBeenCalled();
  });

  it('with new scenes added too, keeps a missing scene’s partner file over its own fileless scene', async () => {
    settings.addToWhisparr = true;
    handoff.missingInWhisparr.mockResolvedValue(['sdb-a']);
    prisma.sceneStashAlias.findMany.mockResolvedValue([
      { stashId: 'sdb-a', aliasOf: 'sdb-b' },
    ]);
    const fileless = localScene({
      id: '30',
      files: [],
      stashIds: [{ endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-a' }],
    });
    const withFile = localScene({
      id: '31',
      stashIds: [{ endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-b' }],
    });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config: unknown,
        query: {
          sceneFilter: {
            stash_id_endpoint: { stash_id?: string; modifier: string };
          };
        },
      ) => {
        const { stash_id: id, modifier } = query.sceneFilter.stash_id_endpoint;
        return Promise.resolve(
          modifier === 'NOT_NULL'
            ? { total: 1, items: [fileless] }
            : id === 'sdb-a'
              ? { total: 1, items: [fileless] }
              : id === 'sdb-b'
                ? { total: 1, items: [withFile] }
                : { total: 0, items: [] },
        );
      },
    );

    service.startSendAll();
    await waitUntilIdle(service);

    const [, sent] = handoff.send.mock.calls[0] as [
      unknown,
      Array<{ id: string; stashIds: Array<{ stashId: string }> }>,
    ];
    expect(sent.map((scene) => scene.id)).toEqual(['31']);
    expect(sent[0].stashIds[0].stashId).toBe('sdb-a');
  });

  it('with new scenes added too, keeps a scene going to the missing one it was matched to', async () => {
    settings.addToWhisparr = true;
    handoff.missingInWhisparr.mockResolvedValue(['sdb-whisparr']);
    prisma.sceneStashAlias.findMany.mockResolvedValue([
      { stashId: 'sdb-whisparr', aliasOf: 'sdb-stash' },
    ]);
    const inStash = localScene({
      id: '31',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-stash' },
      ],
    });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config: unknown,
        query: {
          sceneFilter: {
            stash_id_endpoint: { stash_id?: string; modifier: string };
          };
        },
      ) =>
        Promise.resolve(
          query.sceneFilter.stash_id_endpoint.modifier === 'NOT_NULL' ||
            query.sceneFilter.stash_id_endpoint.stash_id === 'sdb-stash'
            ? { total: 1, items: [inStash] }
            : { total: 0, items: [] },
        ),
    );

    service.startSendAll();
    await waitUntilIdle(service);

    const [, sent] = handoff.send.mock.calls[0] as [
      unknown,
      Array<{ id: string; stashIds: Array<{ stashId: string }> }>,
    ];
    expect(sent).toHaveLength(1);
    expect(sent[0].stashIds[0].stashId).toBe('sdb-whisparr');
  });

  it('finds the file the other way round too, when Whisparr has the main scene of the pair', async () => {
    handoff.missingInWhisparr.mockResolvedValue(['sdb-main']);
    prisma.sceneStashAlias.findMany.mockResolvedValue([
      { stashId: 'sdb-other', aliasOf: 'sdb-main' },
    ]);
    const inStash = localScene({
      id: '32',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-other' },
      ],
    });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config: unknown,
        query: { sceneFilter: { stash_id_endpoint: { stash_id: string } } },
      ) =>
        Promise.resolve(
          query.sceneFilter.stash_id_endpoint.stash_id === 'sdb-other'
            ? { total: 1, items: [inStash] }
            : { total: 0, items: [] },
        ),
    );
    handoff.send.mockResolvedValue({ sent: [], skipped: {}, failed: [] });

    service.startSendAll();
    await waitUntilIdle(service);

    const [, sent] = handoff.send.mock.calls[0] as [
      unknown,
      Array<{ id: string; stashIds: unknown[] }>,
    ];
    expect(sent.map((scene) => scene.id)).toEqual(['32']);
    expect(sent[0].stashIds).toEqual([
      { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-main' },
    ]);
  });

  it('leaves scenes the rename can name out of Unmatched, so the two don’t undo each other', async () => {
    const file = (id: string, path: string) => ({
      ...localScene().files[0],
      id,
      path,
      basename: path.split('/').pop()!,
    });
    stash.findOrganizerScenes.mockResolvedValue({
      total: 3,
      items: [
        // A scraper gave it a title and studio, but no stash-box link.
        localScene({
          id: '1',
          title: 'Scraped',
          studio: { id: 's', name: 'Studio' },
          date: '2022-01-02',
          files: [file('f1', '/data/Studio/2022-01-02 - Scraped.mp4')],
        }),
        // A title but no studio: nothing to name it by.
        localScene({
          id: '2',
          title: 'Half',
          files: [file('f2', '/data/inbox/half.mp4')],
        }),
        localScene({ id: '3', files: [file('f3', '/data/inbox/junk.mp4')] }),
      ],
    });
    service.startMoveUnmatched();
    await waitUntilIdle(service);
    const moved = stash.moveFile.mock.calls.map((call) => call[1]);
    expect(moved.sort()).toEqual(['f2', 'f3']);
  });

  it('moves unmatched files into the Unmatched folder through Stash, with undo', async () => {
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        id: '1',
        files: [
          {
            ...localScene().files[0],
            id: 'f1',
            path: '/data/Unmatched/junk one.mp4',
          },
        ],
      }),
    );
    stash.findOrganizerScenes.mockResolvedValue({
      total: 2,
      items: [
        localScene({
          id: '1',
          files: [
            {
              ...localScene().files[0],
              id: 'f1',
              path: '/data/inbox/junk one.mp4',
            },
          ],
        }),
        localScene({
          id: '2',
          files: [
            {
              ...localScene().files[0],
              id: 'f2',
              path: '/data/Unmatched/already.mp4',
            },
          ],
        }),
      ],
    });
    service.startMoveUnmatched();
    await waitUntilIdle(service);
    expect(stash.moveFile).toHaveBeenCalledTimes(1);
    expect(stash.moveFile).toHaveBeenCalledWith(
      expect.anything(),
      'f1',
      '/data/Unmatched',
      'junk one.mp4',
    );
    expect(prisma.organizerRename.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fileId: 'f1',
        fromPath: '/data/inbox/junk one.mp4',
        toPath: '/data/Unmatched/junk one.mp4',
      }),
    });
    expect(service.status()).toMatchObject({
      running: false,
      kind: 'unmatched',
      message: 'Moved 1 file to Unmatched.',
    });
  });

  it('moves a file’s subtitles and funscripts with it, and back on undo', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'inbox'));
    mkdirSync(path.join(library, 'Unmatched'));
    const from = path.join(library, 'inbox', 'junk one.mp4');
    const to = path.join(library, 'Unmatched', 'junk one.mp4');
    writeFileSync(from, 'x');
    writeFileSync(path.join(library, 'inbox', 'junk one.en.srt'), 'x');
    writeFileSync(path.join(library, 'inbox', 'junk one.funscript'), 'x');
    stash.getLibraryRoots.mockResolvedValue([library]);
    // Stash moves only the video, as it does.
    stash.moveFile.mockImplementation(
      (_config: unknown, _id: string, folder: string, basename: string) => {
        const target = path.join(folder, basename);
        renameSync(target === to ? from : to, target);
        return Promise.resolve();
      },
    );
    const file = (filePath: string) =>
      localScene({
        id: '1',
        files: [{ ...localScene().files[0], id: 'f1', path: filePath }],
      });
    // Wherever the video is on disk now, as Stash would say.
    stash.getOrganizerScene.mockImplementation(() =>
      Promise.resolve(file(existsSync(to) ? to : from)),
    );
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [file(from)],
    });
    service.startMoveUnmatched();
    await waitUntilIdle(service);
    expect(existsSync(path.join(library, 'Unmatched', 'junk one.en.srt'))).toBe(
      true,
    );
    expect(
      existsSync(path.join(library, 'Unmatched', 'junk one.funscript')),
    ).toBe(true);
    expect(existsSync(path.join(library, 'inbox', 'junk one.en.srt'))).toBe(
      false,
    );

    prisma.organizerRename.findMany.mockResolvedValue([
      {
        id: 1,
        batchId: 'b1',
        sceneId: '1',
        fileId: 'f1',
        fromPath: from,
        toPath: to,
      },
    ]);
    await service.undoBatch('b1');
    await waitUntilIdle(service);
    expect(existsSync(path.join(library, 'inbox', 'junk one.en.srt'))).toBe(
      true,
    );
    expect(existsSync(path.join(library, 'inbox', 'junk one.funscript'))).toBe(
      true,
    );
  });

  it('on undo takes the subtitles from where the video is now, after a later rename', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    for (const folder of ['A', 'B', 'C']) {
      mkdirSync(path.join(library, folder));
    }
    const a = path.join(library, 'A', 'one.mp4');
    const b = path.join(library, 'B', 'one.mp4');
    const c = path.join(library, 'C', 'one.mp4');
    // Batch 1 moved it A → B; a later batch moved it on to C.
    writeFileSync(c, 'x');
    writeFileSync(path.join(library, 'C', 'one.srt'), 'x');
    // Something else reuses B's name: not this video's subtitle.
    writeFileSync(b, 'other');
    writeFileSync(path.join(library, 'B', 'one.srt'), 'other');
    stash.getLibraryRoots.mockResolvedValue([library]);
    let at = c;
    stash.getOrganizerScene.mockImplementation(() =>
      Promise.resolve(
        localScene({
          id: '1',
          files: [{ ...localScene().files[0], id: 'f1', path: at }],
        }),
      ),
    );
    stash.moveFile.mockImplementation(
      (_config: unknown, _id: string, folder: string, basename: string) => {
        const target = path.join(folder, basename);
        renameSync(at, target);
        at = target;
        return Promise.resolve();
      },
    );
    prisma.organizerRename.findMany.mockResolvedValue([
      {
        id: 1,
        batchId: 'b1',
        sceneId: '1',
        fileId: 'f1',
        fromPath: a,
        toPath: b,
      },
    ]);
    await service.undoBatch('b1');
    await waitUntilIdle(service);
    expect(existsSync(path.join(library, 'A', 'one.srt'))).toBe(true);
    expect(existsSync(path.join(library, 'C', 'one.srt'))).toBe(false);
    // The other file's subtitle stays where it is.
    expect(existsSync(path.join(library, 'B', 'one.srt'))).toBe(true);
  });

  it('on undo moves no subtitles when it can’t tell where the video is now', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'A'));
    mkdirSync(path.join(library, 'B'));
    const a = path.join(library, 'A', 'one.mp4');
    const b = path.join(library, 'B', 'one.mp4');
    writeFileSync(b, 'x');
    // Not known to be this video's: left alone.
    writeFileSync(path.join(library, 'B', 'one.srt'), 'other');
    stash.getLibraryRoots.mockResolvedValue([library]);
    let at = b;
    stash.getOrganizerScene
      .mockRejectedValueOnce(new Error('Stash is busy'))
      .mockImplementation(() =>
        Promise.resolve(
          localScene({
            id: '1',
            files: [{ ...localScene().files[0], id: 'f1', path: at }],
          }),
        ),
      );
    stash.moveFile.mockImplementation(
      (_config: unknown, _id: string, folder: string, basename: string) => {
        const target = path.join(folder, basename);
        renameSync(at, target);
        at = target;
        return Promise.resolve();
      },
    );
    prisma.organizerRename.findMany.mockResolvedValue([
      {
        id: 1,
        batchId: 'b1',
        sceneId: '1',
        fileId: 'f1',
        fromPath: a,
        toPath: b,
      },
    ]);
    await service.undoBatch('b1');
    await waitUntilIdle(service);
    expect(existsSync(a)).toBe(true);
    expect(existsSync(path.join(library, 'B', 'one.srt'))).toBe(true);
    expect(existsSync(path.join(library, 'A', 'one.srt'))).toBe(false);
  });

  it('tidies leftovers after Match all when that is on', async () => {
    settings.moveUnmatched = true;
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    stash.getOrganizerScene
      .mockResolvedValueOnce(localScene())
      .mockResolvedValue(
        localScene({
          files: [
            {
              ...localScene().files[0],
              path: '/data/Unmatched/BrightStudio.23.08.14.Summer.Afternoon.mp4',
            },
          ],
        }),
      );
    service.startAutoMatch();
    await waitUntilIdle(service);
    expect(stash.moveFile).toHaveBeenCalledWith(
      expect.anything(),
      'f7',
      '/data/Unmatched',
      'BrightStudio.23.08.14.Summer.Afternoon.mp4',
    );
    expect(service.status().message).toMatch(/moved 1 unmatched to Unmatched/);
  });

  it('reports where Stash really put a file when it isn’t where it was asked', async () => {
    const scene = localScene({
      title: 'T',
      date: '2020-01-02',
      studio: { id: 's', name: 'S' },
      stashIds: [{ endpoint: 'e', stashId: 'x' }],
    });
    stash.getOrganizerScene.mockResolvedValueOnce(scene).mockResolvedValue({
      ...scene,
      files: [{ ...scene.files[0], path: '/data/inbox/2020-01-02 - T.mp4' }],
    });
    settings.renamePattern = 'scenes/{studio}/{date} - {title}';
    const result = await service.renameScenes(['7'], 'b1');
    expect(stash.moveFile).toHaveBeenCalledWith(
      expect.anything(),
      'f7',
      '/data/scenes/S',
      '2020-01-02 - T.mp4',
    );
    expect(result.moved).toHaveLength(0);
    expect(result.failed[0].reason).toMatch(
      /Stash put it at \/data\/inbox\/2020-01-02 - T\.mp4 instead of \/data\/scenes\/S\/2020-01-02 - T\.mp4/,
    );
    // Recorded, so Undo can put it back.
    expect(prisma.organizerRename.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        toPath: '/data/inbox/2020-01-02 - T.mp4',
      }),
    });
  });

  it('shows where a finished download in a folder would be filed', async () => {
    stash.findOrganizerScenes.mockResolvedValue({
      total: 2,
      items: [
        // Its file went: the next one shows the example.
        localScene({ id: '6', title: 'Gone', files: [] }),
        localScene({
          title: 'Summer Afternoon',
          date: '2023-08-14',
          studio: { id: 's', name: 'Bright Studio' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
        }),
      ],
    });
    // Whisparr tracking that scene doesn't matter: the download is a new file.
    handoff.trackedStashIds.mockResolvedValue(new Set(['x']));

    await expect(
      service.downloadFilingExample('/data/downloads/'),
    ).resolves.toEqual({
      title: 'Summer Afternoon',
      landsAt: '/data/downloads/BrightStudio.23.08.14.Summer.Afternoon.mp4',
      // Inside the downloads folder, the scene in a folder of its own.
      filedAt:
        '/data/downloads/Bright Studio/2023-08-14 - Summer Afternoon/2023-08-14 - Summer Afternoon.mp4',
      state: 'ready',
      pattern: '{studio}/{date} - {title}',
    });
    const [[, options]] = stash.findOrganizerScenes.mock.calls as Array<
      [unknown, { sceneFilter: Record<string, unknown> }]
    >;
    expect(options.sceneFilter).toMatchObject({
      studios: { modifier: 'NOT_NULL' },
      file_count: { modifier: 'GREATER_THAN', value: 0 },
    });

    // Nothing matched yet: nothing to show.
    stash.findOrganizerScenes.mockResolvedValue({ total: 0, items: [] });
    await expect(
      service.downloadFilingExample('/data/downloads'),
    ).resolves.toBeNull();
    await expect(service.downloadFilingExample('  ')).resolves.toBeNull();
  });

  it('never renames a scene Whisparr tracks, even if Stashboard’s own index is out of date', async () => {
    handoff.trackedStashIds.mockResolvedValue(new Set(['x']));
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
        }),
      ],
    });
    const preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(1);
    expect(preview.counts.ready).toBe(0);
  });

  it('never renames a movie in a movie’s folder, even with “Leave Whisparr’s files alone” off', async () => {
    settings.skipWhisparrFiles = false;
    handoff.movieFolders.mockResolvedValue(['/data/movies/Film']);
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
          files: [
            { ...localScene().files[0], path: '/data/movies/Film/film.mp4' },
          ],
        }),
      ],
    });
    const preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(1);
    expect(preview.counts.ready).toBe(0);
  });

  it('renames a file in a folder whose name only differs in case from a movie’s folder', async () => {
    settings.skipWhisparrFiles = false;
    handoff.movieFolders.mockResolvedValue(['/data/movies/Film']);
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
          files: [
            { ...localScene().files[0], path: '/data/Movies/Film/film.mp4' },
          ],
        }),
      ],
    });
    const preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(0);
  });

  it('trusts Whisparr’s own answer over an index that’s a sync behind, and the index when Whisparr isn’t set up', async () => {
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
        }),
      ],
    });
    // The index still says Whisparr has a file; Whisparr says it hasn't.
    prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'x' }]);
    handoff.trackedStashIds.mockResolvedValue(new Set());
    let preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(0);

    // No Whisparr to ask: what the index last knew still protects it.
    handoff.trackedStashIds.mockResolvedValue(null);
    preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(1);
  });

  it('renames with Whisparr’s own naming when Whisparr is set up, not your pattern', async () => {
    settings.renamePattern = '{title}';
    handoff.namingConfig.mockResolvedValue({
      folderFormat: '{Studio Title}',
      fileFormat: '{Release Date} - {Scene Title}',
    });
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          date: '2020-01-02',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'y' }],
        }),
      ],
    });

    const preview = await service.renamePreview();
    expect(preview.pattern).toBe(
      '{Studio Title}/{Release Date} - {Scene Title}',
    );
    await expect(service.getSettingsDto()).resolves.toMatchObject({
      naming: {
        source: 'whisparr',
        pattern: '{Studio Title}/{Release Date} - {Scene Title}',
        problem: null,
      },
    });

    // Without a usable file format, your own pattern, saying why.
    handoff.namingConfig.mockResolvedValue({
      folderFormat: '{Studio Title}',
      fileFormat: null,
    });
    await expect(service.getSettingsDto()).resolves.toMatchObject({
      naming: {
        source: 'own',
        pattern: '{title}',
        problem: 'Whisparr has no Standard Scene Format set.',
      },
    });

    // A format that has the title in it twice isn't copied.
    handoff.namingConfig.mockResolvedValue({
      folderFormat: '{Scene Title} - {Release Date}',
      fileFormat:
        '{Scene Title} - {Release Date} {Quality Title}{Scene Title}{Performers}- {Scene Title} - {Release Date} - {Performers} [{Quality Full}]',
    });
    await expect(service.getSettingsDto()).resolves.toMatchObject({
      naming: {
        source: 'own',
        problem: expect.stringContaining('title in it more than once'),
      },
    });
  });

  it('always leaves Whisparr’s files alone, whatever was saved before', async () => {
    settings.skipWhisparrFiles = false;
    handoff.trackedStashIds.mockResolvedValue(new Set(['x']));
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'T',
          studio: { id: 's', name: 'S' },
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
        }),
      ],
    });
    const preview = await service.renamePreview();
    expect(preview.counts.whisparr).toBe(1);
    await expect(service.getSettingsDto()).resolves.toMatchObject({
      skipWhisparrFiles: true,
    });
  });

  it('renames nothing when it can’t ask Whisparr which files are its own', async () => {
    handoff.trackedStashIds.mockRejectedValue(
      new Error('Failed to reach Whisparr provider endpoint.'),
    );
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        title: 'T',
        studio: { id: 's', name: 'S' },
        stashIds: [{ endpoint: 'e', stashId: 'x' }],
      }),
    );

    await expect(service.renamePreview()).rejects.toThrow(
      /Couldn’t ask Whisparr which files it manages/,
    );
    await expect(service.renameScenes(['7'], 'b')).rejects.toThrow(
      /nothing was renamed/,
    );
    expect(stash.moveFile).not.toHaveBeenCalled();
  });

  it('lists what a Whisparr repair would do to each scene, as Stash sees the folders', async () => {
    settings.whisparrPathFrom = '/data';
    settings.whisparrPathTo = '/mnt/media';
    handoff.repairPlan.mockResolvedValue({
      whisparrDestination: '/mnt/media/scenes',
      whisparrRoot: '/mnt/media',
      withFiles: [
        {
          id: 11,
          title: 'Moved',
          path: '/mnt/media/scenes/scenes/S',
          target: '/mnt/media/scenes/S/2020 - Moved',
        },
      ],
      missing: [
        {
          id: 13,
          title: 'Path only',
          path: '/mnt/media/S',
          target: '/mnt/media/scenes/S/2021 - Path only',
        },
      ],
      lost: [
        {
          movieId: 12,
          stashId: 'gone',
          title: 'Lost',
          path: '/mnt/media/scenes/L',
        },
      ],
      total: 3,
    });

    const repair = await service.whisparrRepairCount();

    expect(repair?.count).toBe(3);
    expect(repair?.scenes).toEqual([
      {
        title: 'Moved',
        action: 'move',
        from: '/data/scenes/scenes/S',
        to: '/data/scenes/S/2020 - Moved',
      },
      {
        title: 'Path only',
        action: 'path',
        from: '/data/S',
        to: '/data/scenes/S/2021 - Path only',
      },
      {
        title: 'Lost',
        action: 'reimport',
        from: '/data/scenes/L',
        to: null,
      },
    ]);
  });

  it('checks Whisparr’s folders against its own Scene Folder Format, not the file name pattern', async () => {
    settings.renamePattern = '{studioslug}.{title}.{date}';
    handoff.namingConfig.mockResolvedValue({
      folderFormat: 'scenes/{Studio Title}/{Release Date} - {Scene Title}',
      fileFormat:
        '{Studio CleanTitleSlug}.{Scene.CleanTitle}.{Release Date}{.Quality.Title}{-Release Group}',
    });
    handoff.repairPlan.mockResolvedValue({
      whisparrDestination: '/data/scenes',
      whisparrRoot: '/data',
      withFiles: [],
      missing: [],
      lost: [],
      total: 0,
    });

    const repair = await service.whisparrRepairCount();

    expect(repair?.folderFormat).toBe(
      'scenes/{Studio Title}/{Release Date} - {Scene Title}',
    );
    const [, , destination, , folderFor] = handoff.repairPlan.mock.calls[0] as [
      unknown,
      unknown,
      string,
      unknown,
      (movie: Record<string, unknown>) => string | null,
    ];
    expect(destination).toBe('/data/scenes');
    expect(
      folderFor({
        title: 'Summer Afternoon',
        studio: 'Bright Studio',
        date: '2023-08-14',
        stashId: 'x',
      }),
    ).toBe('/data/scenes/Bright Studio/2023-08-14 - Summer Afternoon');
  });

  it('turns Whisparr’s folder and file formats into one pattern', async () => {
    handoff.namingConfig.mockResolvedValue({
      folderFormat: 'scenes/{Studio Title}/{Release Date} - {Scene Title}',
      fileFormat:
        '{Studio CleanTitleSlug}.{Scene.CleanTitle}.{Release Date}{.Quality.Title}{-Release Group}',
    });

    await expect(service.whisparrNaming()).resolves.toMatchObject({
      pattern:
        'scenes/{Studio Title}/{Release Date} - {Scene Title}/{Studio CleanTitleSlug}.{Scene.CleanTitle}.{Release Date}{.Quality.Title}{-Release Group}',
      problem: null,
    });
  });

  it('skips a file Stash lists but that was moved away, and has Stash rescan its folder', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'Studio'));
    writeFileSync(path.join(library, 'Studio', 'here.mp4'), 'x');
    stash.getLibraryRoots.mockResolvedValue([library]);
    const scene = (id: string, file: string) =>
      localScene({
        id,
        title: `Scene ${id}`,
        date: '2023-08-14',
        studio: { id: '1', name: 'Bright Studio' },
        stashIds: [{ endpoint: 'e', stashId: `remote-${id}` }],
        files: [
          {
            ...localScene().files[0],
            id: `f${id}`,
            path: path.join(library, 'Studio', file),
            basename: file,
          },
        ],
      });
    stash.findOrganizerScenes.mockResolvedValue({
      total: 2,
      items: [scene('1', 'here.mp4'), scene('2', 'moved-by-whisparr.mp4')],
    });

    const preview = await service.renamePreview();

    expect(preview.counts.ready).toBe(1);
    expect(preview.counts.gone).toBe(1);
    expect(preview.skipped[0]).toMatchObject({ sceneId: '2', state: 'gone' });
    expect(stash.scanPaths).toHaveBeenCalledWith(expect.anything(), [
      path.join(library, 'Studio'),
    ]);
    // Not asked again straight away when the preview reloads.
    await service.renamePreview();
    expect(stash.scanPaths).toHaveBeenCalledTimes(1);
  });

  it('skips a file whose new name another file already has (Whisparr’s copy, say)', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'inbox'));
    mkdirSync(path.join(library, 'Bright Studio'));
    writeFileSync(path.join(library, 'inbox', 'download.mp4'), 'x');
    writeFileSync(
      path.join(library, 'Bright Studio', '2023-08-14 - Summer Afternoon.mp4'),
      'x',
    );
    stash.getLibraryRoots.mockResolvedValue([library]);
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'Summer Afternoon',
          date: '2023-08-14',
          studio: { id: '1', name: 'Bright Studio' },
          stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
          files: [
            {
              ...localScene().files[0],
              path: path.join(library, 'inbox', 'download.mp4'),
              basename: 'download.mp4',
            },
          ],
        }),
      ],
    });

    const preview = await service.renamePreview();

    expect(preview.counts.ready).toBe(0);
    expect(preview.counts.taken).toBe(1);
    expect(preview.skipped[0]).toMatchObject({
      state: 'taken',
      to: path.join(
        library,
        'Bright Studio',
        '2023-08-14 - Summer Afternoon.mp4',
      ),
    });
    expect(stash.scanPaths).toHaveBeenCalledWith(expect.anything(), [
      path.join(library, 'Bright Studio'),
    ]);
    // Stash doesn't know the other file: the fix is a scan, not Duplicates.
    expect(preview.skipped[0].taken).toMatchObject({
      otherSceneId: null,
      sameSize: true,
      fix: 'scan',
    });
  });

  it('merges a taken name’s other scene into this one and deletes this copy', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'Bright Studio'));
    const target = path.join(
      library,
      'Bright Studio',
      '2023-08-14 - Summer Afternoon.mp4',
    );
    const copy = path.join(
      library,
      'Bright Studio',
      '2023-08-14 - Summer Afternoon (2).mp4',
    );
    writeFileSync(target, 'same');
    writeFileSync(copy, 'same');
    stash.getLibraryRoots.mockResolvedValue([library]);
    const matched = localScene({
      title: 'Summer Afternoon',
      date: '2023-08-14',
      studio: { id: '1', name: 'Bright Studio' },
      stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
      files: [
        {
          ...localScene().files[0],
          path: copy,
          basename: path.basename(copy),
        },
      ],
    });
    const other = localScene({
      id: '9',
      files: [
        {
          ...localScene().files[0],
          id: 'f9',
          path: target,
          basename: path.basename(target),
        },
      ],
    });
    let mergedYet = false;
    stash.getOrganizerScene.mockImplementation((_config, id: string) =>
      Promise.resolve(
        id === '9'
          ? other
          : mergedYet
            ? { ...matched, files: [...matched.files, ...other.files] }
            : matched,
      ),
    );
    stash.sceneIdsForPaths.mockResolvedValue(['9']);
    stash.mergeScenes.mockImplementation(() => {
      mergedYet = true;
      return Promise.resolve();
    });

    // Agreed to a scan, but Stash has the other file now: nothing merged.
    const changed = await service.fixTaken(['7'], 'scan');
    expect(stash.mergeScenes).not.toHaveBeenCalled();
    expect(stash.removeExtraFile).not.toHaveBeenCalled();
    expect(changed.skipped[0].reason).toMatch(/changed since the preview/);

    const result = await service.fixTaken(['7'], 'merge');

    expect(stash.mergeScenes).toHaveBeenCalledWith(
      expect.anything(),
      ['9'],
      '7',
    );
    expect(stash.removeExtraFile).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      'f9',
      'f7',
    );
    expect(result).toEqual({ scanned: 0, merged: 1, skipped: [] });
  });

  it('leaves a taken name alone when the files differ in size', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'Bright Studio'));
    const target = path.join(
      library,
      'Bright Studio',
      '2023-08-14 - Summer Afternoon.mp4',
    );
    const copy = path.join(library, 'Bright Studio', 'other.mp4');
    writeFileSync(target, 'a bigger file');
    writeFileSync(copy, 'small');
    stash.getLibraryRoots.mockResolvedValue([library]);
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        title: 'Summer Afternoon',
        date: '2023-08-14',
        studio: { id: '1', name: 'Bright Studio' },
        stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
        files: [
          {
            ...localScene().files[0],
            path: copy,
            basename: 'other.mp4',
          },
        ],
      }),
    );
    stash.sceneIdsForPaths.mockResolvedValue(['9']);

    const result = await service.fixTaken(['7'], 'merge');

    expect(stash.mergeScenes).not.toHaveBeenCalled();
    expect(stash.removeExtraFile).not.toHaveBeenCalled();
    expect(result.skipped[0].reason).toMatch(/different sizes/);
  });

  it('finds extra copies of a scene and removes them, keeping the correctly named file', async () => {
    const named = localScene({
      title: 'Summer Afternoon',
      date: '2023-08-14',
      studio: { id: '1', name: 'Bright Studio' },
      stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
      files: [
        {
          ...localScene().files[0],
          id: 'old',
          path: '/data/inbox/download.mp4',
        },
        {
          ...localScene().files[0],
          id: 'whisparr',
          path: '/data/Bright Studio/2023-08-14 - Summer Afternoon.mp4',
        },
      ],
    });
    stash.findOrganizerScenes.mockResolvedValue({ total: 1, items: [named] });

    const preview = await service.renamePreview();
    expect(preview.counts.copy).toBe(1);
    expect(preview.counts.ready).toBe(0);
    expect(preview.skipped[0]).toMatchObject({
      state: 'copy',
      fileId: 'old',
      keepFileId: 'whisparr',
    });

    await expect(service.removeExtraCopies()).resolves.toEqual({
      removed: 1,
      failed: [],
    });
    expect(stash.removeExtraFile).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      'whisparr',
      'old',
    );
  });

  it('syncs with Whisparr: rescans, waits, removes extra copies, links waiting scenes', async () => {
    const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
    mkdirSync(path.join(library, 'Studio'));
    stash.getLibraryRoots.mockResolvedValue([library]);
    const file = (id: string, filePath: string, oshash: string) => ({
      ...localScene().files[0],
      id,
      path: filePath,
      basename: path.basename(filePath),
      fingerprints: [{ type: 'oshash', value: oshash }],
    });
    // Stash lists a file Whisparr moved away.
    const gone = localScene({
      id: '1',
      title: 'Gone',
      date: '2023-08-14',
      studio: { id: '1', name: 'Bright Studio' },
      stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
      files: [file('f1', path.join(library, 'Studio', 'gone.mp4'), 'a')],
    });
    // Whisparr's copy attached to the scene that already had the same video.
    const doubled = localScene({
      id: '2',
      title: 'Doubled',
      stashIds: [{ endpoint: 'e', stashId: 'sdb-2' }],
      files: [
        file('old', '/downloads/doubled.mp4', 'same'),
        file('w2', '/data/whisparr/Doubled/doubled.mp4', 'same'),
      ],
    });
    // Two different versions merged by hand: left alone.
    const versions = localScene({
      id: '3',
      title: 'Versions',
      files: [
        file('v1', '/data/x/v-1080.mp4', 'one'),
        file('w3', '/data/whisparr/V/v-2160.mp4', 'two'),
      ],
    });
    stash.findOrganizerScenes.mockImplementation(
      (_config, options: { sceneFilter: Record<string, unknown> }) =>
        Promise.resolve(
          options.sceneFilter.file_count
            ? { total: 2, items: [doubled, versions] }
            : options.sceneFilter.path
              ? { total: 0, items: [] }
              : { total: 1, items: [gone] },
        ),
    );
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'sdb-2',
        filePath: '/data/whisparr/Doubled/doubled.mp4',
        folder: '/data/whisparr/Doubled',
        movieId: 2,
      },
      {
        stashId: 'sdb-3',
        filePath: '/data/whisparr/V/v-2160.mp4',
        folder: '/data/whisparr/V',
        movieId: 3,
      },
      {
        stashId: 'sdb-9',
        filePath: '/data/whisparr/New/new.mp4',
        folder: '/data/whisparr/New',
        movieId: 9,
      },
    ]);
    prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'sdb-9' }]);
    const link = jest
      .spyOn(service, 'linkWaitingScenes')
      .mockResolvedValue(['44']);

    const result = await service.syncWithWhisparr();

    expect(stash.scanPaths).toHaveBeenCalledTimes(1);
    expect(stash.scanPaths.mock.calls[0][1]).toEqual(
      expect.arrayContaining([
        '/data/whisparr/New',
        path.join(library, 'Studio'),
      ]),
    );
    expect(stash.waitForJob).toHaveBeenCalledWith(
      expect.anything(),
      'scan-job',
      expect.anything(),
    );
    expect(stash.removeExtraFile).toHaveBeenCalledTimes(1);
    expect(stash.removeExtraFile).toHaveBeenCalledWith(
      expect.anything(),
      '2',
      'w2',
      'old',
    );
    expect(link).toHaveBeenCalledWith(['sdb-9']);
    expect(result).toMatchObject({ rescanned: 2, removed: 1, linked: 1 });
    expect(result.message).toBe(
      'Rescanned 2 folders, removed 1 extra copy, linked 1 scene.',
    );
    expect(service.status()).toMatchObject({
      running: false,
      kind: 'sync',
      message: result.message,
    });
    expect(settings.lastRunKind).toBe('sync');
  });

  it('warns when Stash’s scan didn’t finish, even though the sync went on', async () => {
    stash.findOrganizerScenes.mockResolvedValue({ total: 0, items: [] });
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'sdb-9',
        filePath: '/data/whisparr/New/new.mp4',
        folder: '/data/whisparr/New',
        movieId: 9,
      },
    ]);
    prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'sdb-9' }]);
    jest.spyOn(service, 'linkWaitingScenes').mockResolvedValue([]);
    stash.waitForJob.mockResolvedValueOnce('TIMED_OUT');
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const result = await service.syncWithWhisparr();

    expect(result.problems?.length).toBeGreaterThan(0);
    // The activity log agrees: partial, not done.
    const activity = { record: jest.fn(), registerUndo: jest.fn() };
    Object.assign(service, { activity });
    stash.waitForJob.mockResolvedValueOnce('TIMED_OUT');
    await service.syncWithWhisparr();
    expect(activity.record).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'partial' }),
    );
    // Every problem is in the summary, not only the first.
    for (const problem of result.problems ?? []) {
      expect(result.message.toLowerCase()).toContain(
        problem
          .replace(/[.\s]+$/, '')
          .toLowerCase()
          .slice(0, 20),
      );
    }
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^Organizer sync: .*Stash’s scan/),
    );
    warn.mockRestore();
  });

  it('says so when Stash and Whisparr already agree, and needs Whisparr', async () => {
    stash.findOrganizerScenes.mockResolvedValue({ total: 0, items: [] });
    await expect(service.syncWithWhisparr()).resolves.toMatchObject({
      message: 'Stash and Whisparr already agree. Nothing to tidy up.',
    });
    expect(stash.scanPaths).not.toHaveBeenCalled();

    handoff.isAvailable.mockResolvedValue(false);
    await expect(service.syncWithWhisparr()).rejects.toThrow(/Whisparr/);
    expect(settings.lastRunStatus).toBe('FAILED');
  });

  it('matches only the picked scenes, without the whole-library extras', async () => {
    settings.moveUnmatched = true;
    stash.getOrganizerScene.mockImplementation((_config, id: string) =>
      Promise.resolve(localScene({ id })),
    );

    service.startAutoMatch('manual', ['7', '8', '7']);
    await waitUntilIdle(service);

    // Neither the unmatched backlog nor the waiting list is looked at.
    expect(stash.findOrganizerScenes).not.toHaveBeenCalled();
    expect(prisma.sceneIndex.findMany).not.toHaveBeenCalled();
    expect(
      stash.getOrganizerScene.mock.calls.map((call) => call[1]).sort(),
    ).toEqual(['7', '8']);
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(
      (await service.matchProposals()).map((entry) => entry.scene.id),
    ).toEqual(['7']);
    expect(stash.moveFile).not.toHaveBeenCalled();
    expect(service.status().message).toMatch(/^Checked 2/);
  });

  it('moves only the picked unmatched files to Unmatched', async () => {
    stash.getOrganizerScene.mockImplementation((_config, id: string) =>
      Promise.resolve(
        id === '8'
          ? localScene({
              id,
              title: 'Matched',
              stashIds: [{ endpoint: 'e', stashId: 'x' }],
            })
          : localScene({ id }),
      ),
    );

    service.startMoveUnmatched(['7', '8']);
    await waitUntilIdle(service);

    expect(stash.findOrganizerScenes).not.toHaveBeenCalled();
    expect(stash.moveFile).toHaveBeenCalledTimes(1);
    expect(stash.moveFile).toHaveBeenCalledWith(
      expect.anything(),
      'f7',
      '/data/Unmatched',
      'BrightStudio.23.08.14.Summer.Afternoon.mp4',
    );
  });

  it('explains a move Stash refused because the new name is taken', async () => {
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'Summer Afternoon',
          date: '2023-08-14',
          studio: { id: '1', name: 'Bright Studio' },
          stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
        }),
      ],
    });
    stash.moveFile.mockRejectedValue(
      new Error(
        'file /data/Bright Studio/2023-08-14 - Summer Afternoon.mp4 already exists',
      ),
    );

    const result = await service.renameScenes(null, 'batch');

    expect(result.failed[0].reason).toContain('may be a duplicate');
  });

  it('explains a move Stash refused because the file is gone, and rescans', async () => {
    const scene = localScene({
      title: 'Summer Afternoon',
      date: '2023-08-14',
      studio: { id: '1', name: 'Bright Studio' },
      stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
    });
    stash.findOrganizerScenes.mockResolvedValue({ total: 1, items: [scene] });
    stash.moveFile.mockRejectedValue(
      new Error(
        "renaming file failed previously with: 'rename /data/inbox/a.mp4 /data/x/a.mp4: no such file or directory'",
      ),
    );

    const result = await service.renameScenes(null, 'batch');

    expect(result.failed[0].reason).toContain("isn't there anymore");
    expect(stash.scanPaths).toHaveBeenCalledWith(expect.anything(), [
      '/data/inbox',
    ]);
  });

  it('renames with Whisparr’s own format the way Whisparr would name the file', async () => {
    settings.renamePattern =
      'scenes/{Studio Title}/{Release Date} - {Scene Title}/{Studio CleanTitleSlug}.{Scene.CleanTitle}.{Release Date}{.Quality.Title}{-Release Group}';
    stash.findOrganizerScenes.mockResolvedValue({
      total: 1,
      items: [
        localScene({
          title: 'Who’s Next? Part 2',
          date: '2023-08-14',
          studio: { id: '1', name: 'Mr. Anal' },
          stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
        }),
      ],
    });

    const preview = await service.renamePreview();

    expect(preview.changes[0]?.to).toBe(
      '/data/scenes/Mr. Anal/2023-08-14 - Who’s Next! Part 2/Mr.Anal.Whos.Next.Part.2.2023-08-14.WEBDL-1080p.mp4',
    );
  });

  it('stops the Whisparr repair before moving any file when old ThePornDB links can’t be moved', async () => {
    handoff.repairPlan.mockResolvedValue({
      whisparrDestination: '/data/scenes',
      withFiles: [
        { id: 11, path: '/data/scenes/scenes/S', target: '/data/scenes/S/x' },
      ],
      missing: [],
      lost: [],
      total: 1,
    });
    handoff.catalogLinksRepaired.mockResolvedValueOnce(false);
    service.startWhisparrRepair();
    await waitUntilIdle(service);
    expect(handoff.resetPaths).not.toHaveBeenCalled();
    expect(service.status().message).toContain(
      'Couldn’t move old ThePornDB links',
    );
  });

  it('repairs scenes Whisparr lost: resets paths, rescans, re-imports the rest', async () => {
    handoff.repairPlan.mockResolvedValue({
      whisparrDestination: '/data/scenes',
      withFiles: [
        { id: 11, path: '/data/scenes/scenes/S', target: '/data/scenes/S/x' },
      ],
      missing: [{ id: 13, path: '/data/S', target: '/data/scenes/S/y' }],
      lost: [
        { movieId: 11, stashId: 'remote-1' },
        { movieId: 12, stashId: 'gone' },
      ],
      total: 3,
    });
    handoff.resetPaths.mockResolvedValue({ stillWrong: 0, errors: [] });
    stash.findOrganizerScenes.mockImplementation(
      (
        _config,
        options: { sceneFilter: { stash_id_endpoint?: { stash_id?: string } } },
      ) =>
        Promise.resolve(
          options.sceneFilter.stash_id_endpoint?.stash_id === 'remote-1'
            ? { total: 1, items: [localScene()] }
            : { total: 0, items: [] },
        ),
    );
    handoff.send.mockResolvedValue({
      sent: [{ sceneId: '7', title: 'x' }],
      skipped: {},
      failed: [],
    });
    service.startWhisparrRepair();
    await waitUntilIdle(service);
    expect(handoff.resetPaths).toHaveBeenCalled();
    expect(handoff.send).toHaveBeenCalledWith(
      expect.anything(),
      [expect.objectContaining({ id: '7' })],
      expect.objectContaining({ whisparrImportMode: 'move' }),
      expect.any(Function),
    );
    expect(service.status().message).toBe(
      'Put 2 scenes in their folders in /data; Whisparr has 1 of 2 files back. 1 aren’t in Stash.',
    );
    expect(handoff.scanWhereWhisparrPut).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      [11],
    );
  });

  it('cleans up folders of only pictures unless Stash has a gallery there', async () => {
    const lib = mkdtempSync(path.join(tmpdir(), 'lib-'));
    mkdirSync(path.join(lib, 'Old shots'));
    writeFileSync(path.join(lib, 'Old shots', '1.jpg'), 'x');
    mkdirSync(path.join(lib, 'Gallery'));
    writeFileSync(path.join(lib, 'Gallery', '1.jpg'), 'x');
    stash.getLibraryRoots.mockResolvedValue([lib]);
    handoff.rootFoldersAsStashSees.mockResolvedValue([]);
    stash.listGalleryFolders.mockResolvedValue([path.join(lib, 'Gallery')]);
    const found = await service.emptyFolders();
    expect(found.folders).toEqual([path.join(lib, 'Old shots')]);
    expect(found.galleries).toBe(1);
    const result = await service.cleanEmptyFolders();
    expect(result.removed).toBe(1);
    expect(existsSync(path.join(lib, 'Gallery', '1.jpg'))).toBe(true);
    expect(existsSync(path.join(lib, 'Old shots'))).toBe(false);
  });

  it('removes the folders a rename left empty, but never library or Whisparr folders', async () => {
    const lib = mkdtempSync(path.join(tmpdir(), 'lib-'));
    const oldFolder = path.join(lib, 'scenes', 'scenes', 'S');
    mkdirSync(oldFolder, { recursive: true });
    mkdirSync(path.join(lib, 'whisparr-root'));
    writeFileSync(path.join(oldFolder, 'a.mp4'), 'x');
    settings.cleanEmptyFolders = true;
    settings.renamePattern = 'scenes/{studio}/{title}';
    stash.getLibraryRoots.mockResolvedValue([lib]);
    handoff.rootFoldersAsStashSees.mockResolvedValue([
      path.join(lib, 'whisparr-root'),
    ]);
    const scene = localScene({
      title: 'T',
      studio: { id: 's', name: 'S' },
      stashIds: [{ endpoint: 'e', stashId: 'x' }],
      files: [
        { ...localScene().files[0], path: path.join(oldFolder, 'a.mp4') },
      ],
    });
    const target = path.join(lib, 'scenes', 'S', 'T.mp4');
    stash.getOrganizerScene.mockResolvedValueOnce(scene).mockResolvedValue({
      ...scene,
      files: [{ ...scene.files[0], path: target }],
    });
    // Pretend Stash moved it: the real file goes away from the old folder.
    stash.moveFile.mockImplementation(async () => {
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(path.join(oldFolder, 'a.mp4'), target);
    });
    const result = await service.renameScenes(['7'], 'b');
    expect(result.moved).toHaveLength(1);
    expect(existsSync(path.join(lib, 'scenes', 'scenes'))).toBe(false);
    expect(existsSync(target)).toBe(true);
    expect(existsSync(path.join(lib, 'whisparr-root'))).toBe(true);
  });

  it('never removes the Finished downloads destination or a folder kept in settings', async () => {
    const lib = mkdtempSync(path.join(tmpdir(), 'lib-'));
    const destination = path.join(lib, 'fansdb');
    const kept = path.join(lib, 'Keep me');
    mkdirSync(destination);
    mkdirSync(path.join(kept, 'Empty inside'), { recursive: true });
    writeFileSync(path.join(destination, 'a.mp4'), 'x');
    settings.cleanEmptyFolders = true;
    settings.renamePattern = '{studio}/{title}';
    settings.keepFolders = [kept];
    prisma.downloadHandoffSettings = {
      findUnique: jest.fn().mockResolvedValue({ destination }),
    };
    stash.getLibraryRoots.mockResolvedValue([lib]);
    handoff.rootFoldersAsStashSees.mockResolvedValue([]);
    const scene = localScene({
      title: 'T',
      studio: { id: 's', name: 'S' },
      stashIds: [{ endpoint: 'e', stashId: 'x' }],
      files: [
        { ...localScene().files[0], path: path.join(destination, 'a.mp4') },
      ],
    });
    const target = path.join(lib, 'S', 'T.mp4');
    stash.getOrganizerScene.mockResolvedValueOnce(scene).mockResolvedValue({
      ...scene,
      files: [{ ...scene.files[0], path: target }],
    });
    stash.moveFile.mockImplementation(async () => {
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(path.join(destination, 'a.mp4'), target);
    });

    await service.renameScenes(['7'], 'b');
    // Moved on, and the now-empty destination is still there for the next one.
    expect(existsSync(target)).toBe(true);
    expect(existsSync(destination)).toBe(true);

    // "Clean up" leaves the kept folder, and what's inside it, alone too.
    const found = await service.emptyFolders();
    expect(found.folders).not.toContain(destination);
    expect(found.folders.some((folder) => folder.startsWith(kept))).toBe(false);
    await service.cleanEmptyFolders();
    expect(existsSync(path.join(kept, 'Empty inside'))).toBe(true);
    expect(existsSync(destination)).toBe(true);
  });

  it('saves folders to keep as full paths, once each, and refuses anything else', () => {
    expect(
      checkKeepFolders(['/data/fansdb/', '/data/fansdb', '  ', 'D:\\Media']),
    ).toEqual(['/data/fansdb', 'D:\\Media']);
    expect(() => checkKeepFolders(['fansdb'])).toThrow(
      'isn’t a full folder path',
    );
    expect(() => checkKeepFolders(['/data/../etc'])).toThrow(
      'isn’t a full folder path',
    );
  });

  it('removes no folders when it can’t ask Whisparr for its root folders', async () => {
    const lib = mkdtempSync(path.join(tmpdir(), 'lib-'));
    mkdirSync(path.join(lib, 'whisparr-root'));
    stash.getLibraryRoots.mockResolvedValue([lib]);
    handoff.rootFoldersAsStashSees.mockRejectedValue(
      new Error('Failed to reach Whisparr provider endpoint.'),
    );

    await expect(service.cleanEmptyFolders()).rejects.toThrow(
      /no folders were removed/,
    );
    expect(existsSync(path.join(lib, 'whisparr-root'))).toBe(true);
  });

  it('removes the folders a rename made when it is undone', async () => {
    const lib = mkdtempSync(path.join(tmpdir(), 'lib-'));
    const madeFolder = path.join(lib, 'S', '2020');
    mkdirSync(madeFolder, { recursive: true });
    writeFileSync(path.join(madeFolder, 'T.mp4'), 'x');
    settings.cleanEmptyFolders = true;
    stash.getLibraryRoots.mockResolvedValue([lib]);
    const row = {
      id: 1,
      batchId: 'b',
      fileId: 'f7',
      fromPath: path.join(lib, 'inbox', 'a.mp4'),
      toPath: path.join(madeFolder, 'T.mp4'),
    };
    prisma.organizerRename.findFirst.mockResolvedValue(row);
    prisma.organizerRename.findMany.mockResolvedValue([row]);
    stash.moveFile.mockImplementation(async () => {
      mkdirSync(path.join(lib, 'inbox'), { recursive: true });
      renameSync(row.toPath, row.fromPath);
    });

    await service.undoLast();
    await waitUntilIdle(service);

    expect(service.status().message).toBe('Put 1 file back.');
    expect(existsSync(row.fromPath)).toBe(true);
    expect(existsSync(path.join(lib, 'S'))).toBe(false);
  });

  describe('one scene, for “Why is it like this?”', () => {
    it('plans one scene’s rename like the preview, without rescanning', async () => {
      const library = mkdtempSync(path.join(tmpdir(), 'stashboard-lib-'));
      mkdirSync(path.join(library, 'inbox'));
      mkdirSync(path.join(library, 'Bright Studio'));
      const from = path.join(library, 'inbox', 'download.mp4');
      const to = path.join(
        library,
        'Bright Studio',
        '2023-08-14 - Summer Afternoon.mp4',
      );
      writeFileSync(from, 'x');
      writeFileSync(to, 'x');
      stash.getLibraryRoots.mockResolvedValue([library]);
      stash.getOrganizerScene.mockResolvedValue(
        localScene({
          title: 'Summer Afternoon',
          date: '2023-08-14',
          studio: { id: '1', name: 'Bright Studio' },
          stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
          files: [
            { ...localScene().files[0], path: from, basename: 'download.mp4' },
          ],
        }),
      );
      const before = new Date('2026-10-01T09:00:00Z');
      prisma.organizerRename.findMany.mockResolvedValue([
        { fileId: 'f7', fromPath: from, toPath: to, createdAt: before },
      ]);

      const result = await service.renamePlansFor(['7']);

      expect(result.pattern).toBe('{studio}/{date} - {title}');
      expect(result.plans).toEqual([
        expect.objectContaining({
          sceneId: '7',
          state: 'taken',
          from,
          to,
          renamedBefore: before.toISOString(),
          taken: expect.objectContaining({ fix: 'scan', sameSize: true }),
        }),
      ]);
      expect(stash.scanPaths).not.toHaveBeenCalled();
    });

    it('finds Whisparr’s file by catalog id, or by where Stash has it', async () => {
      handoff.filesAsStashSees = jest.fn().mockResolvedValue([
        {
          stashId: 'sdb-a',
          filePath: '/data/a/a.mp4',
          folder: null,
          movieId: 3,
        },
        {
          stashId: 'sdb-b',
          filePath: '/data/b/b.mp4',
          folder: null,
          movieId: 4,
        },
      ]);

      await expect(service.whisparrFileFor(['sdb-b'])).resolves.toMatchObject({
        movieId: 4,
      });
      await expect(
        service.whisparrFileFor([], ['/DATA/A/A.mp4']),
      ).resolves.toMatchObject({ movieId: 3 });
      await expect(service.whisparrFileFor(['sdb-x'])).resolves.toBeNull();
    });

    it('says when Whisparr can’t be asked, rather than finding nothing', async () => {
      handoff.filesAsStashSees = jest
        .fn()
        .mockRejectedValue(new Error('connect ECONNREFUSED'));
      await expect(service.whisparrFileFor(['sdb-a'])).rejects.toThrow(
        'connect ECONNREFUSED',
      );

      handoff.isAvailable.mockResolvedValue(false);
      await expect(service.whisparrFileFor(['sdb-a'])).rejects.toThrow(
        'Whisparr isn’t set up',
      );
    });

    it('explains one waiting scene without asking Whisparr to look again', async () => {
      handoff.filesAsStashSees = jest.fn().mockResolvedValue([
        {
          stashId: 'sdb-a',
          filePath: '/data/a/a.mp4',
          folder: null,
          movieId: 3,
        },
      ]);
      stash.findOrganizerScenes.mockResolvedValue({ total: 0, items: [] });

      const explained = await service.explainWaitingScene({
        stashId: 'sdb-a',
        title: 'A',
      });

      expect(explained).toMatchObject({
        kind: 'not-in-stash',
        path: '/data/a/a.mp4',
        reason: expect.stringContaining('Stash has nothing there'),
      });
      expect(handoff.refreshMovies).not.toHaveBeenCalled();
    });

    it('lists the Stash scenes linked to a catalog scene, once each', async () => {
      const scene = localScene({
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-a' },
        ],
      });
      stash.findOrganizerScenes.mockResolvedValue({ total: 1, items: [scene] });

      const found = await service.stashScenesLinkedTo(['sdb-a', 'sdb-old']);

      expect(found).toEqual([scene]);
      expect(stash.findOrganizerScenes).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          sceneFilter: {
            stash_id_endpoint: { stash_id: 'sdb-old', modifier: 'EQUALS' },
          },
        }),
      );
    });

    it('names the main catalog as Stash links scenes to it', async () => {
      await expect(service.primaryCatalog()).resolves.toEqual({
        name: 'StashDB',
        endpoint: 'https://stashdb.org/graphql',
      });
    });
  });

  describe('activity log', () => {
    let activity: {
      record: jest.Mock;
      markUndone: jest.Mock;
      registerUndo: jest.Mock;
    };

    beforeEach(() => {
      activity = {
        record: jest.fn().mockResolvedValue(undefined),
        markUndone: jest.fn().mockResolvedValue(undefined),
        registerUndo: jest.fn(),
      };
      Object.assign(service, { activity });
    });

    it('adds a rename after matching, with an undo for its batch', async () => {
      settings.renameAfterMatch = true;
      await service.lookup(['7']);
      const matchedScene = localScene({
        title: 'Summer Afternoon',
        date: '2023-08-14',
        studio: { id: '1', name: 'Bright Studio' },
        stashIds: [{ endpoint: 'e', stashId: 'remote-1' }],
      });
      stash.getOrganizerScene
        .mockResolvedValueOnce(matchedScene)
        .mockResolvedValueOnce(matchedScene)
        .mockResolvedValue({
          ...matchedScene,
          files: [
            {
              ...matchedScene.files[0],
              path: '/data/Bright Studio/2023-08-14 - Summer Afternoon.mp4',
            },
          ],
        });

      await service.apply('7', 's0-remote-1');

      const batchId = (
        prisma.organizerRename.create.mock.calls[0][0] as {
          data: { batchId: string };
        }
      ).data.batchId;
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'rename',
          title: 'Renamed 1 file after matching',
          status: 'done',
          count: 1,
          undo: { type: 'rename-batch', batchId },
        }),
      );
    });

    it('lets the log undo one batch, and marks it undone', async () => {
      const row = {
        id: 4,
        batchId: 'older',
        fileId: 'f7',
        fromPath: '/data/inbox/a.mp4',
        toPath: '/data/S/T.mp4',
      };
      prisma.organizerRename.findMany.mockResolvedValue([row]);
      await service.onModuleInit();
      const [type, handler] = activity.registerUndo.mock.calls[0] as [
        string,
        (undo: { type: string; batchId: string }) => Promise<unknown>,
      ];
      expect(type).toBe('rename-batch');

      await handler({ type, batchId: 'older' });
      await waitUntilIdle(service);

      expect(prisma.organizerRename.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { batchId: 'older', undoneAt: null },
        }),
      );
      expect(stash.moveFile).toHaveBeenCalledWith(
        expect.anything(),
        'f7',
        '/data/inbox',
        'a.mp4',
      );
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'undo',
          title: 'Put 1 file back.',
          status: 'done',
        }),
      );
      expect(activity.markUndone).toHaveBeenCalledWith(
        'rename-batch',
        'batchId',
        'older',
      );
    });

    it('says so when a batch was already put back', async () => {
      prisma.organizerRename.findMany.mockResolvedValue([]);
      await expect(service.undoBatch('gone')).rejects.toThrow(
        /already put back/,
      );
    });

    it('logs finished runs but not progress', async () => {
      service.startRenameAll();
      await waitUntilIdle(service);
      const kinds = activity.record.mock.calls.map(
        ([entry]) => (entry as { kind: string }).kind,
      );
      expect(kinds).toEqual(['rename']);
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({ undo: null, count: 0 }),
      );
    });
  });

  it('won’t rename or clean up from the page while a background run moves files', async () => {
    stash.findOrganizerScenes.mockReturnValue(new Promise(() => undefined));
    service.startRenameAll();

    expect(() => service.renameSelected(['7'])).toThrow(/already busy/);
    expect(() => service.cleanEmptyFoldersNow()).toThrow(/already busy/);
  });

  it('leaves a movie in a movie’s folder unmatched, even when Whisparr or a fingerprint points at a scene', async () => {
    handoff.movieFolders.mockResolvedValue([
      '/data/movies/Deep Desires (2026)',
    ]);
    const movie = localScene({
      files: [
        {
          ...localScene().files[0],
          path: '/data/movies/Deep Desires (2026)/Deep Desires (2026).mp4',
        },
      ],
    });
    stash.getOrganizerScene.mockResolvedValue(movie);
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'some-scene',
        filePath: movie.files[0].path,
        folder: '/data/movies/Deep Desires (2026)',
      },
    ]);
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(
        new Map([['some-scene', { ...remote, id: 'some-scene' }]]),
      );

    const result = await service.identifyNewScenes(['7'], { trustNames: true });

    expect(result).toEqual({
      linked: [],
      matched: [],
      proposed: [],
      byName: [],
      left: ['7'],
    });
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(stashdb.getMatchScenesById).not.toHaveBeenCalled();
  });

  it('links a scene Whisparr imported straight to the StashDB scene it was downloaded for', async () => {
    const scenes: Record<string, StashOrganizerScene> = {
      '7': localScene(),
      '8': localScene({
        id: '8',
        stashIds: [{ endpoint: 'https://stashdb.org/graphql', stashId: 'old' }],
      }),
      '9': localScene({
        id: '9',
        files: [
          {
            ...localScene().files[0],
            id: 'f9',
            path: '/data/inbox/other.mp4',
          },
        ],
      }),
    };
    stash.getOrganizerScene.mockImplementation((_config, id: string) =>
      Promise.resolve(scenes[id] ?? null),
    );
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'from-whisparr',
        // Whisparr's path through the mapping; case and slashes may differ.
        filePath: '/DATA/inbox/BrightStudio.23.08.14.Summer.Afternoon.mp4',
        folder: '/data/inbox',
      },
    ]);
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(
        new Map([['from-whisparr', { ...remote, id: 'from-whisparr' }]]),
      );

    const result = await service.identifyNewScenes(['7', '8', '9']);

    expect(result).toEqual({
      linked: ['7'],
      matched: ['9'],
      proposed: [],
      byName: [],
      left: [],
    });
    expect(stashdb.getMatchScenesById).toHaveBeenCalledWith(
      { baseUrl: 'https://stashdb.org', apiKey: 'k' },
      ['from-whisparr'],
    );
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'from-whisparr' },
        ],
      }),
    );
    // Scene 8 was already linked: left alone.
    expect(stash.applySceneMatch).not.toHaveBeenCalledWith(
      expect.anything(),
      '8',
      expect.anything(),
    );
  });

  it('leaves a scene saved from another source matched, rather than finding it again to check', async () => {
    // You saved a FansDB match for it; a stale found match was left over.
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        stashIds: [
          { endpoint: 'https://fansdb.cc/graphql', stashId: 'fans-1' },
        ],
      }),
    );
    proposalRows.set('7', {
      dto: {
        scene: { id: '7', fileName: 'clip.mp4' },
        match: { id: 'fans-1', confidence: 'likely' },
        alternatives: [],
        others: 0,
        foundAt: '2026-11-26T00:00:00.000Z',
      },
      choices: {},
    });
    // It's in the list to check, before the look.
    await expect(service.proposalCount()).resolves.toBe(1);
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([]);
    stashdb.searchScenesByText.mockResolvedValue([remote]);

    const result = await service.identifyNewScenes(['7'], {
      trustNames: true,
    });

    expect(result).toEqual({
      linked: [],
      matched: [],
      proposed: [],
      byName: [],
      left: [],
    });
    expect(stashdb.findScenesByFingerprints).not.toHaveBeenCalled();
    expect(stashdb.searchScenesByText).not.toHaveBeenCalled();
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(proposalRows.has('7')).toBe(false);
    await expect(service.proposalCount()).resolves.toBe(0);
  });

  it('stops loading scenes once Stash stops answering, and says so once', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    stash.getOrganizerScene.mockRejectedValue(
      new Error('Failed to reach Stash provider endpoint.'),
    );
    const ids = Array.from({ length: 20 }, (_, i) => String(i + 1));

    const result = await service.identifyNewScenes(ids);

    expect(stash.getOrganizerScene).toHaveBeenCalledTimes(4);
    expect(result.left).toEqual(ids);
    const said = warn.mock.calls
      .map(([text]) => String(text))
      .filter((text) => text.includes('Stash'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('20 left for the next run');
  });

  it('still matches new scenes when Whisparr can’t be asked', async () => {
    handoff.filesAsStashSees = jest
      .fn()
      .mockRejectedValue(new Error('Whisparr is down'));

    const result = await service.identifyNewScenes(['7']);

    expect(result).toEqual({
      linked: [],
      matched: ['7'],
      proposed: [],
      byName: [],
      left: [],
    });
  });

  it('saves a sure name match for files you brought in, and only proposes it otherwise', async () => {
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([]);
    // No fingerprint match; the name, date and length agree.
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    stashdb.searchScenesByText.mockResolvedValue([remote]);

    const asked = await service.identifyNewScenes(['7']);
    expect(asked.matched).toEqual([]);
    expect(asked.proposed).toEqual(['7']);

    const trusted = await service.identifyNewScenes(['7'], {
      trustNames: true,
    });
    expect(trusted).toMatchObject({
      matched: ['7'],
      byName: ['7'],
      left: [],
    });
  });

  it('won’t save a name match whose length is different', async () => {
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([]);
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    // A cut of it, or another scene from that day: 10 minutes shorter.
    stashdb.searchScenesByText.mockResolvedValue([
      { ...remote, duration: 1200 },
    ]);

    const result = await service.identifyNewScenes(['7'], {
      trustNames: true,
    });
    expect(result.matched).toEqual([]);
    expect(result.left).toEqual(['7']);
  });

  it('searches other ways of putting a long name until one finds it', async () => {
    stashdb.findScenesByFingerprints.mockResolvedValue([[]]);
    stash.getOrganizerScene.mockResolvedValue(
      localScene({
        files: [
          {
            ...localScene().files[0],
            basename:
              'BrightStudio.23.08.14.Jane.Doe.Summer.Afternoon.Extra.Words.XXX.1080p.mp4',
          },
        ],
      }),
    );
    // The whole name finds nothing; the words after the date find it.
    stashdb.searchScenesByText
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([remote]);

    const [result] = await service.lookup(['7']);

    expect(
      stashdb.searchScenesByText.mock.calls.map((call) => call[1]),
    ).toEqual([
      'bright studio jane doe summer afternoon extra words',
      'jane doe summer afternoon extra',
    ]);
    expect(result.candidates[0]).toMatchObject({
      id: 's0-remote-1',
      confidence: 'strong',
    });
  });

  it('counts the unmatched files the mover would move, and nothing else', async () => {
    const file = (id: string, path: string) => ({
      ...localScene().files[0],
      id,
      path,
    });
    stash.findOrganizerScenes.mockResolvedValue({
      total: 4,
      items: [
        // Already moved.
        localScene({ id: '1', files: [file('f1', '/data/Unmatched/a.mp4')] }),
        // Two files: the first is moved, the second copy stays put.
        localScene({
          id: '2',
          files: [
            file('f2', '/data/Unmatched/b.mp4'),
            file('f2b', '/data/inbox/b-copy.mp4'),
          ],
        }),
        // Outside Stash's library folders: can't be moved.
        localScene({ id: '3', files: [file('f3', '/elsewhere/c.mp4')] }),
        // Still to move.
        localScene({ id: '4', files: [file('f4', '/data/inbox/d.mp4')] }),
      ],
    });

    const first = await service.unmatched(1);
    const second = await service.unmatched(2);

    expect(first.total).toBe(4);
    expect(first.toMove).toBe(1);
    expect(second.toMove).toBeUndefined();
  });

  it('searches and sorts the Match list, and only counts moves for the plain list', async () => {
    const result = await service.unmatched(1, {
      q: ' summer ',
      sort: 'title',
      scope: 'unlinked',
    });

    expect(stash.findOrganizerScenes).toHaveBeenCalledWith(expect.anything(), {
      page: 1,
      perPage: expect.any(Number),
      sceneFilter: { is_missing: 'stash_id' },
      sort: 'title',
      direction: 'ASC',
      q: 'summer',
    });
    expect(result.toMove).toBeUndefined();
  });

  it('links scenes stuck at "waiting for import" by Whisparr’s file path', async () => {
    const stuck = localScene({
      id: '21',
      title: 'Scraped title',
      files: [
        { ...localScene().files[0], id: 'f21', path: '/data/scenes/A/a.mp4' },
      ],
    });
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'sdb-a',
        filePath: '/data/scenes/A/a.mp4',
        folder: '/data/scenes/A',
      },
      { stashId: 'sdb-other', filePath: '/data/scenes/B/b.mp4', folder: null },
    ]);
    stash.findOrganizerScenes.mockImplementation(
      (_config, options: { sceneFilter: { path?: { value: string } } }) =>
        Promise.resolve(
          options.sceneFilter.path?.value === '/data/scenes/A/a.mp4'
            ? { total: 1, items: [stuck] }
            : { total: 0, items: [] },
        ),
    );
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(new Map([['sdb-a', { ...remote, id: 'sdb-a' }]]));

    await expect(service.linkWaitingScenes(['sdb-a'])).resolves.toEqual(['21']);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '21',
      expect.objectContaining({
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-a' },
        ],
      }),
    );
  });

  it('links a waiting scene whose file Stash has under another folder', async () => {
    const moved = localScene({
      id: '22',
      files: [
        { ...localScene().files[0], id: 'f22', path: '/data/Unmatched/A.MP4' },
      ],
    });
    handoff.filesAsStashSees = jest
      .fn()
      .mockResolvedValue([
        { stashId: 'sdb-a', filePath: '/data/scenes/A/a.mp4', folder: null },
      ]);
    stash.findOrganizerScenes.mockImplementation(
      (
        _config,
        options: {
          sceneFilter: { path?: { value: string; modifier: string } };
        },
      ) =>
        Promise.resolve(
          options.sceneFilter.path?.modifier === 'INCLUDES' &&
            options.sceneFilter.path.value === 'a.mp4'
            ? { total: 1, items: [moved] }
            : { total: 0, items: [] },
        ),
    );
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(new Map([['sdb-a', { ...remote, id: 'sdb-a' }]]));

    await expect(service.linkWaitingScenes(['sdb-a'])).resolves.toEqual(['22']);
  });

  it('never links a movie found by name for a waiting scene', async () => {
    handoff.movieFolders.mockResolvedValue(['/data/movies/Film']);
    const movie = localScene({
      id: '23',
      files: [
        {
          ...localScene().files[0],
          id: 'f23',
          path: '/data/movies/Film/a.mp4',
        },
      ],
    });
    handoff.filesAsStashSees = jest
      .fn()
      .mockResolvedValue([
        { stashId: 'sdb-a', filePath: '/data/scenes/A/a.mp4', folder: null },
      ]);
    stash.findOrganizerScenes.mockImplementation(
      (
        _config,
        options: {
          sceneFilter: { path?: { value: string; modifier: string } };
        },
      ) =>
        Promise.resolve(
          options.sceneFilter.path?.modifier === 'INCLUDES' &&
            options.sceneFilter.path.value === 'a.mp4'
            ? { total: 1, items: [movie] }
            : { total: 0, items: [] },
        ),
    );
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(new Map([['sdb-a', { ...remote, id: 'sdb-a' }]]));

    await expect(service.linkWaitingScenes(['sdb-a'])).resolves.toEqual([]);
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
  });

  it('says why each scene is still waiting for import', async () => {
    const rows = [
      { stashId: 'sdb-gone', title: 'Gone' },
      { stashId: 'sdb-nofile', title: 'No file' },
      { stashId: 'sdb-merged', title: 'Merged' },
      { stashId: 'sdb-fresh', title: 'Fresh' },
    ];
    // Still waiting before and after the refresh, except the stale one.
    prisma.sceneIndex.findMany = jest
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValue(rows.slice(0, 3));
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'sdb-nofile',
        filePath: '/data/b/b.mp4',
        folder: null,
        movieId: 7,
      },
      {
        stashId: 'sdb-merged',
        filePath: '/data/c/c.mp4',
        folder: null,
        movieId: 8,
      },
    ]);
    const merged = localScene({
      id: '31',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-new' },
      ],
      files: [{ ...localScene().files[0], id: 'f31', path: '/data/c/c.mp4' }],
    });
    stash.findOrganizerScenes.mockImplementation(
      (_config, options: { sceneFilter: { path?: { value: string } } }) =>
        Promise.resolve(
          options.sceneFilter.path?.value === '/data/c/c.mp4'
            ? { total: 1, items: [merged] }
            : { total: 0, items: [] },
        ),
    );

    // A different StashDB scene, not one merged into Stash's.
    stashdb.getMatchScenesById = jest
      .fn()
      .mockResolvedValue(
        new Map([['sdb-merged', { ...remote, id: 'sdb-merged' }]]),
      );

    const result = await service.checkWaitingScenes();

    expect(result.checked).toBe(4);
    expect(result.fixed).toBe(1);
    expect(
      result.left.map((scene) => [scene.stashId, scene.kind, scene.reason]),
    ).toEqual([
      [
        'sdb-gone',
        'no-whisparr-file',
        expect.stringContaining('lists no file for it now'),
      ],
      [
        'sdb-nofile',
        'not-in-stash',
        expect.stringContaining('Stash has nothing there'),
      ],
      [
        'sdb-merged',
        'other-scene',
        expect.stringContaining('different StashDB scene (sdb-new)'),
      ],
    ]);
    expect(result.left[2].linkedTo).toBe('sdb-new');
    // Stash has no file for sdb-nofile: Whisparr is asked to look again.
    expect(handoff.refreshMovies).toHaveBeenCalledWith([7]);
  });

  it('says when Whisparr is still importing a finished download', async () => {
    const rows = [
      {
        stashId: 'sdb-q',
        title: 'Queued',
        whisparrQueueStatus: 'completed',
        whisparrQueueState: 'importPending',
      },
    ];
    prisma.sceneIndex.findMany = jest.fn().mockResolvedValue(rows);
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([]);

    const result = await service.checkWaitingScenes();

    expect(result.left).toEqual([
      expect.objectContaining({
        stashId: 'sdb-q',
        kind: 'importing',
        reason: expect.stringContaining('Whisparr says: import pending'),
      }),
    ]);
  });

  it('has Whisparr look again for files deleted from here', async () => {
    jest.useFakeTimers();
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      { stashId: 'sdb-a', filePath: '/data/a/a.mp4', folder: null, movieId: 3 },
      { stashId: 'sdb-b', filePath: '/data/b/b.mp4', folder: null, movieId: 4 },
    ]);

    await service.forgetDeletedFiles(['/data/A/A.mp4']);
    jest.advanceTimersByTime(20_000);
    jest.useRealTimers();

    expect(handoff.refreshMovies).toHaveBeenCalledWith([3]);
    expect(indexing.requestImmediateRefresh).toHaveBeenCalledWith(
      ['sdb-a'],
      'whisparr-refresh',
    );
  });

  it('links a scene StashDB merged into another, remembering the old id', async () => {
    const stuck = localScene({
      id: '23',
      stashIds: [],
      files: [{ ...localScene().files[0], id: 'f23', path: '/data/a/a.mp4' }],
    });
    const mergedAway = localScene({
      id: '24',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-new' },
      ],
      files: [{ ...localScene().files[0], id: 'f24', path: '/data/b/b.mp4' }],
    });
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      { stashId: 'sdb-old', filePath: '/data/a/a.mp4', folder: null },
      { stashId: 'sdb-old2', filePath: '/data/b/b.mp4', folder: null },
    ]);
    stash.findOrganizerScenes.mockImplementation(
      (_config, options: { sceneFilter: { path?: { value: string } } }) =>
        Promise.resolve({
          total: 1,
          items: [
            options.sceneFilter.path?.value === '/data/a/a.mp4'
              ? stuck
              : mergedAway,
          ],
        }),
    );
    // StashDB answers each old id with the scene it was merged into.
    stashdb.getMatchScenesById = jest.fn().mockResolvedValue(
      new Map([
        ['sdb-old', { ...remote, id: 'sdb-canon' }],
        ['sdb-old2', { ...remote, id: 'sdb-new' }],
      ]),
    );

    await expect(
      service.linkWaitingScenes(['sdb-old', 'sdb-old2']),
    ).resolves.toEqual(['23', '24']);
    expect(stash.applySceneMatch).toHaveBeenCalledWith(
      expect.anything(),
      '23',
      expect.objectContaining({
        // Stash allows one StashDB link per scene: only the new id.
        stashIds: [
          { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-canon' },
        ],
      }),
    );
    expect(prisma.sceneStashAlias.upsert).toHaveBeenCalledWith({
      where: { stashId: 'sdb-old' },
      create: { stashId: 'sdb-old', aliasOf: 'sdb-canon' },
      update: { aliasOf: 'sdb-canon' },
    });
    expect(prisma.sceneStashAlias.upsert).toHaveBeenCalledWith({
      where: { stashId: 'sdb-old2' },
      create: { stashId: 'sdb-old2', aliasOf: 'sdb-new' },
      update: { aliasOf: 'sdb-new' },
    });
  });

  it('counts Whisparr’s scene as the one Stash links when told they are the same', async () => {
    const scene = localScene({
      id: '25',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-other' },
      ],
      files: [{ ...localScene().files[0], id: 'f25', path: '/data/c/c.mp4' }],
    });
    handoff.filesAsStashSees = jest
      .fn()
      .mockResolvedValue([
        { stashId: 'sdb-mine', filePath: '/data/c/c.mp4', folder: null },
      ]);
    stash.findOrganizerScenes.mockResolvedValue({ total: 1, items: [scene] });

    await service.markSameScene('sdb-mine');

    expect(prisma.sceneStashAlias.upsert).toHaveBeenCalledWith({
      where: { stashId: 'sdb-mine' },
      create: { stashId: 'sdb-mine', aliasOf: 'sdb-other' },
      update: { aliasOf: 'sdb-other' },
    });
    expect(stash.applySceneMatch).not.toHaveBeenCalled();
    expect(indexing.requestImmediateRefresh).toHaveBeenCalledWith(
      ['sdb-mine'],
      'waiting-link',
    );
  });

  it('links Stash’s scene to Whisparr’s instead when Stash has it under the wrong one', async () => {
    const scene = localScene({
      id: '26',
      stashIds: [
        { endpoint: 'https://stashdb.org/graphql', stashId: 'sdb-wrong' },
      ],
      files: [{ ...localScene().files[0], id: 'f26', path: '/data/d/d.mp4' }],
    });
    handoff.filesAsStashSees = jest
      .fn()
      .mockResolvedValue([
        { stashId: 'sdb-mine', filePath: '/data/d/d.mp4', folder: null },
      ]);
    stash.findOrganizerScenes.mockResolvedValue({ total: 1, items: [scene] });
    catalog.getInstanceCatalogProvider.mockResolvedValue({
      providerKey: 'STASHDB',
      baseUrl: 'https://stashdb.org',
      apiKey: 'k',
    });
    const link = jest
      .spyOn(service, 'linkDownloadedScene')
      .mockResolvedValue({ title: 'Mine' });

    await service.linkToWaitingScene('sdb-mine');

    expect(link).toHaveBeenCalledWith('26', {
      provider: 'STASHDB',
      sceneId: 'sdb-mine',
    });
    // Not remembered as the same scene: the wrong link is replaced instead.
    expect(prisma.sceneStashAlias.upsert).not.toHaveBeenCalled();
    expect(indexing.requestImmediateRefresh).toHaveBeenCalledWith(
      ['sdb-mine'],
      'waiting-link',
    );
  });

  it('never moves Whisparr’s own files to Unmatched, and refuses when Whisparr can’t be asked', async () => {
    const file = (id: string, path: string) => ({
      ...localScene().files[0],
      id,
      path,
    });
    stash.findOrganizerScenes.mockResolvedValue({
      total: 2,
      items: [
        localScene({
          id: '1',
          files: [file('f1', '/data/scenes/Whisparr Owned.mp4')],
        }),
        localScene({ id: '2', files: [file('f2', '/data/inbox/junk.mp4')] }),
      ],
    });
    handoff.filesAsStashSees = jest.fn().mockResolvedValue([
      {
        stashId: 'w',
        filePath: '/data/scenes/whisparr owned.mp4',
        folder: null,
      },
    ]);

    await expect(service.unmatched(1)).resolves.toMatchObject({ toMove: 1 });

    handoff.filesAsStashSees = jest.fn().mockRejectedValue(new Error('down'));
    service.startMoveUnmatched();
    await waitUntilIdle(service);
    expect(stash.moveFile).not.toHaveBeenCalled();
    expect(service.status().message).toMatch(
      /Couldn’t ask Whisparr which files are its own/,
    );
  });

  it('refuses an expired or unknown match', async () => {
    await expect(service.apply('7', 'nope')).rejects.toThrow(/expired/);
  });

  it('rejects a bad pattern', async () => {
    await expect(
      service.updateSettings({ renamePattern: '../{title}' }),
    ).rejects.toThrow(/up a folder/);
  });

  it('previews only files that would change', async () => {
    stash.findOrganizerScenes.mockResolvedValue({
      total: 2,
      items: [
        localScene({
          id: '1',
          title: 'A',
          studio: { id: 's', name: 'S' },
          date: '2020-01-02',
          stashIds: [{ endpoint: 'e', stashId: 'x' }],
        }),
        localScene({
          id: '2',
          title: 'B',
          studio: { id: 's', name: 'S' },
          date: '2020-01-02',
          stashIds: [{ endpoint: 'e', stashId: 'y' }],
          files: [
            {
              ...localScene().files[0],
              id: 'f2',
              path: '/data/S/2020-01-02 - B.mp4',
            },
          ],
        }),
      ],
    });
    const preview = await service.renamePreview();
    expect(preview.counts.ready).toBe(1);
    expect(preview.counts.same).toBe(1);
    expect(preview.changes[0].to).toBe('/data/S/2020-01-02 - A.mp4');
  });
});

describe('nested scenes folders', () => {
  const pattern = 'scenes/{studio}/{date} - {title}';
  const scene = (path: string) =>
    localScene({
      title: 'T',
      date: '2020-01-02',
      studio: { id: 's', name: 'S' },
      stashIds: [{ endpoint: 'e', stashId: 'x' }],
      files: [{ ...localScene().files[0], path }],
    });

  it('never adds scenes/ twice when the library folder already is scenes', () => {
    const roots = ['/data/stash content', '/data/stash content/scenes'];
    expect(
      planRename(
        scene('/data/stash content/scenes/S/old.mp4'),
        roots,
        pattern,
        new Set(),
      ).to,
    ).toBe('/data/stash content/scenes/S/2020-01-02 - T.mp4');
    expect(
      planRename(
        scene('/data/stash content/x.mp4'),
        roots,
        pattern,
        new Set(),
        '/data/stash content/scenes',
      ).to,
    ).toBe('/data/stash content/scenes/S/2020-01-02 - T.mp4');
  });

  it('moves files that ended up in scenes/scenes/scenes back to scenes/', () => {
    const roots = ['/data/stash content'];
    const plan = planRename(
      scene('/data/stash content/scenes/scenes/scenes/S/2020-01-02 - T.mp4'),
      roots,
      pattern,
      new Set(),
      '/data/stash content',
    );
    expect(plan).toMatchObject({
      state: 'ready',
      to: '/data/stash content/scenes/S/2020-01-02 - T.mp4',
    });
  });

  it('trims repeated prefixes from a root', () => {
    expect(
      withoutRepeatedPrefix('/data/x/scenes/scenes', [], ['scenes']).root,
    ).toBe('/data/x');
    expect(withoutRepeatedPrefix('/data/x', [], ['scenes']).root).toBe(
      '/data/x',
    );
    expect(withoutRepeatedPrefix('/data/x/scenes', [], []).root).toBe(
      '/data/x/scenes',
    );
  });
});

describe('staticPrefix', () => {
  it('takes the fixed folders at the start of a pattern', () => {
    expect(staticPrefix('scenes/{studio}/{date} - {title}')).toEqual([
      'scenes',
    ]);
    expect(staticPrefix('media/scenes/{studio}/{title}')).toEqual([
      'media',
      'scenes',
    ]);
    expect(staticPrefix('{studio}/{title}')).toEqual([]);
    expect(staticPrefix('{title}')).toEqual([]);
  });
});

describe('planUnmatchedMove', () => {
  it('keeps the file name and uses the chosen library folder if there is one', () => {
    const scene = localScene({
      files: [{ ...localScene().files[0], path: '/data/stash content/x.mp4' }],
    });
    const roots = ['/data/stash content', '/data/scenes'];
    expect(planUnmatchedMove(scene, roots, null).to).toBe(
      '/data/stash content/Unmatched/x.mp4',
    );
    expect(planUnmatchedMove(scene, roots, '/data/scenes').to).toBe(
      '/data/scenes/Unmatched/x.mp4',
    );
    expect(planUnmatchedMove(scene, ['/elsewhere'], null).state).toBe(
      'outside',
    );
  });
});

describe('rename destination', () => {
  const matched = localScene({
    title: 'T',
    date: '2020-01-02',
    studio: { id: 's', name: 'S' },
    stashIds: [{ endpoint: 'e', stashId: 'x' }],
    files: [
      { ...localScene().files[0], path: '/data/stash content/messy.mp4' },
    ],
  });
  const roots = ['/data/stash content', '/data/scenes/'];

  it('keeps each file in its own library folder by default', () => {
    expect(
      planRename(matched, roots, '{studio}/{date} - {title}', new Set()).to,
    ).toBe('/data/stash content/S/2020-01-02 - T.mp4');
  });

  it('moves files into the chosen library folder', () => {
    const target = pickTargetRoot('/data/scenes', roots);
    expect(target).toBe('/data/scenes');
    expect(
      planRename(matched, roots, '{studio}/{date} - {title}', new Set(), target)
        .to,
    ).toBe('/data/scenes/S/2020-01-02 - T.mp4');
  });

  it('ignores a folder Stash no longer has as a library', () => {
    expect(pickTargetRoot('/elsewhere', roots)).toBeNull();
    expect(pickTargetRoot('', roots)).toBeNull();
  });
});

describe('planRename', () => {
  const matched = localScene({
    title: 'T',
    studio: { id: 's', name: 'S' },
    stashIds: [{ endpoint: 'e', stashId: 'x' }],
  });

  it('skips Whisparr files', () => {
    expect(
      planRename(matched, ['/data'], '{studio}/{title}', new Set(['x'])).state,
    ).toBe('whisparr');
    // A file in one of Whisparr's scene folders is Whisparr's, whatever
    // StashDB scene Stash has it linked to.
    const inFolder = {
      ...matched,
      stashIds: [{ endpoint: 'e', stashId: 'other' }],
      files: [{ ...matched.files[0], path: '/data/scenes/S/2020 - T/t.mp4' }],
    };
    expect(
      planRename(inFolder, ['/data'], '{studio}/{title}', new Set(), null, [
        '/DATA/scenes/S/2020 - T/',
      ]).state,
    ).toBe('whisparr');
    expect(
      planRename(inFolder, ['/data'], '{studio}/{title}', new Set(), null, [
        '/data/scenes/S/2020',
      ]).state,
    ).not.toBe('whisparr');
  });

  it('skips files outside the library folders', () => {
    expect(
      planRename(matched, ['/elsewhere'], '{studio}/{title}', new Set()).state,
    ).toBe('outside');
  });

  it('needs a title', () => {
    expect(
      planRename(
        localScene({ title: null }),
        ['/data'],
        '{studio}/{title}',
        new Set(),
      ).state,
    ).toBe('missing');
  });

  it('numbers clashing names', () => {
    const plans = dedupeTargets([
      {
        sceneId: '1',
        fileId: 'a',
        title: 'T',
        from: '/data/x.mp4',
        to: '/data/S/T.mp4',
        state: 'ready',
      },
      {
        sceneId: '2',
        fileId: 'b',
        title: 'T',
        from: '/data/y.mp4',
        to: '/data/S/T.mp4',
        state: 'ready',
      },
    ]);
    expect(plans.map((plan) => plan.to)).toEqual([
      '/data/S/T.mp4',
      '/data/S/T (2).mp4',
    ]);
  });
});

describe('pickSure', () => {
  const base: MatchCandidateDto = {
    id: 's0-a',
    title: null,
    date: null,
    studio: null,
    performers: [],
    cast: [],
    studioImageUrl: null,
    tags: [],
    imageUrl: null,
    duration: null,
    code: null,
    details: null,
    director: null,
    urls: [],
    source: 'StashDB',
    score: 1,
    confidence: 'exact',
    reasons: [],
  };

  it('takes a single fingerprint match', () => {
    expect(pickSure([base])?.id).toBe('s0-a');
  });

  it('won’t guess between two fingerprint matches', () => {
    expect(pickSure([base, { ...base, id: 's0-b' }])).toBeNull();
  });

  it('takes the first source’s fingerprint match when another source has the scene too', () => {
    expect(
      pickSure([base, { ...base, id: 's2-b', source: 'ThePornDB' }])?.id,
    ).toBe('s0-a');
  });

  it('takes a strong name match only when it is well ahead', () => {
    const strong = { ...base, confidence: 'strong' as const, score: 0.85 };
    expect(
      pickSure([
        strong,
        { ...base, id: 's0-b', confidence: 'likely' as const, score: 0.5 },
      ])?.id,
    ).toBe('s0-a');
    expect(
      pickSure([
        strong,
        { ...base, id: 's0-b', confidence: 'strong' as const, score: 0.8 },
      ]),
    ).toBeNull();
  });

  it('tells sources apart by their key, not their name', () => {
    // Two stash-boxes both called "Catalog": the first one's match wins.
    expect(
      pickSure([
        { ...base, source: 'Catalog' },
        { ...base, id: 's1-b', source: 'Catalog' },
      ])?.id,
    ).toBe('s0-a');
  });

  it('ignores the same scene found on another site', () => {
    const strong = { ...base, confidence: 'strong' as const, score: 0.85 };
    expect(
      pickSure([
        strong,
        { ...strong, id: 's2-b', source: 'ThePornDB', score: 0.84 },
      ])?.id,
    ).toBe('s0-a');
  });
});
