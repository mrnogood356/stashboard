import { BadRequestException, Logger } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DownloadHandoff } from '@prisma/client';
import type { ActivityService } from '../activity/activity.service';
import type { OrganizerService } from '../organizer/organizer.service';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  SabnzbdAdapter,
  SabnzbdHistoryEntry,
} from '../providers/sabnzbd/sabnzbd.adapter';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import {
  clientMayHaveIt,
  DownloadHandoffService,
  insideLibrary,
  releaseKeyOf,
  SAB_DOWNLOAD_FAILED,
} from './download-handoff.service';

describe('DownloadHandoffService', () => {
  let root: string;
  /** SABnzbd's completed folder for the category, as Stashboard sees it. */
  let sabFolder: string;
  let library: string;
  let destination: string;
  let rows: DownloadHandoff[];
  let settings: Record<string, unknown>;
  let integrations: Record<string, Record<string, unknown> | null>;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let transaction: jest.Mock;
  let sabnzbd: Record<string, jest.Mock>;
  let stash: Record<string, jest.Mock>;
  let organizer: Record<string, jest.Mock>;
  let activity: { record: jest.Mock };
  let service: DownloadHandoffService;

  const write = async (file: string, bytes = 100) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.alloc(bytes, 1));
  };
  const exists = (file: string) =>
    fs.lstat(file).then(
      () => true,
      () => false,
    );
  const handoff = (
    overrides: Partial<DownloadHandoff> = {},
  ): DownloadHandoff => ({
    id: `h${rows.length + 1}`,
    nzoId: 'SABnzbd_nzo_ours',
    client: 'SABNZBD',
    source: 'stashboard',
    sceneId: 'fdb-scene-1',
    provider: 'FANSDB',
    releaseTitle: 'Jane.Doe.Beach.Day.1080p',
    status: 'sent',
    sabPath: null,
    finalPath: null,
    stashSceneId: null,
    replacesStashSceneId: null,
    upgradeTo: null,
    stashFileId: null,
    rematchTriedAt: null,
    placePending: false,
    matchedBy: null,
    stashWaitSince: null,
    verdict: null,
    verdictDetail: null,
    actualSceneId: null,
    actualTitle: null,
    reviewedAt: null,
    reviewClaimedAt: null,
    reviewAnswer: null,
    reviewFileId: null,
    requestedBy: null,
    releaseSize: null,
    error: null,
    attempts: 0,
    finishedAt: null,
    clearedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
  const historyEntry = (
    overrides: Partial<SabnzbdHistoryEntry> = {},
  ): SabnzbdHistoryEntry => ({
    nzoId: 'SABnzbd_nzo_ours',
    name: 'Jane.Doe.Beach.Day.1080p',
    category: 'stashboard',
    status: 'Completed',
    storage:
      '/downloads/complete/stashboard-downloads/Jane.Doe.Beach.Day.1080p',
    failMessage: null,
    ...overrides,
  });
  const row = (id = 'h1') => rows.find((entry) => entry.id === id)!;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'handoff-svc-'));
    sabFolder = path.join(root, 'sab', 'complete', 'stashboard-downloads');
    library = path.join(root, 'library');
    destination = path.join(library, 'downloads');
    await fs.mkdir(sabFolder, { recursive: true });
    await fs.mkdir(destination, { recursive: true });

    rows = [];
    settings = {
      key: 'GLOBAL',
      enabled: true,
      category: 'stashboard',
      destination,
      sabPathFrom: '/downloads',
      sabPathTo: path.join(root, 'sab'),
      importMode: 'move',
    };
    integrations = {
      SABNZBD: {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://sab:8080',
        apiKey: 'sab-key',
      },
      STASH: {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://stash:9999',
        apiKey: null,
      },
    };
    const matches = (
      entry: DownloadHandoff,
      where: { status?: string | { in: string[] } },
    ) =>
      where.status === undefined ||
      (typeof where.status === 'string'
        ? entry.status === where.status
        : where.status.in.includes(entry.status));
    prisma = {
      downloadHandoff: {
        findMany: jest.fn(
          ({
            where,
          }: {
            where: {
              status?: string | { in: string[] };
              error?: { startsWith: string };
            };
          }) =>
            Promise.resolve(
              rows.filter(
                (entry) =>
                  matches(entry, where ?? {}) &&
                  (!where?.error ||
                    (entry.error ?? '').startsWith(where.error.startsWith)),
              ),
            ),
        ),
        findUnique: jest.fn(
          ({ where }: { where: { id?: string; nzoId?: string } }) =>
            Promise.resolve(
              rows.find((entry) =>
                where.id ? entry.id === where.id : entry.nzoId === where.nzoId,
              ) ?? null,
            ),
        ),
        update: jest.fn(
          ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<DownloadHandoff>;
          }) => {
            const found = rows.find((entry) => entry.id === where.id)!;
            Object.assign(found, data);
            return Promise.resolve({ ...found });
          },
        ),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: Record<string, unknown>;
            data: Partial<DownloadHandoff>;
          }) => {
            // Equality on each field asked for (null included), plus the
            // OR and lt the review claim uses.
            const holds = (
              entry: Record<string, unknown>,
              clause: Record<string, unknown>,
            ): boolean =>
              Object.entries(clause).every(([key, value]) => {
                if (key === 'OR') {
                  return (value as Record<string, unknown>[]).some((option) =>
                    holds(entry, option),
                  );
                }
                if (value && typeof value === 'object' && 'lt' in value) {
                  const at = entry[key] as Date | null;
                  return !!at && at < (value as { lt: Date }).lt;
                }
                return (entry[key] ?? null) === value;
              });
            const hits = rows.filter((entry) => holds(entry, where));
            hits.forEach((entry) => Object.assign(entry, data));
            return Promise.resolve({ count: hits.length });
          },
        ),
        create: jest.fn(({ data }: { data: Partial<DownloadHandoff> }) => {
          // The job id is unique, as in the database.
          if (data.nzoId && rows.some((entry) => entry.nzoId === data.nzoId)) {
            return Promise.reject(
              Object.assign(new Error('Unique constraint failed'), {
                code: 'P2002',
              }),
            );
          }
          const created = handoff(data);
          rows.push(created);
          return Promise.resolve(created);
        }),
      },
      smallerCopyTry: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      downloadHandoffSettings: {
        findUnique: jest.fn(() => Promise.resolve({ ...settings })),
        upsert: jest.fn(() => Promise.resolve({ ...settings })),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          Object.assign(settings, data);
          return Promise.resolve({ ...settings });
        }),
      },
      integrationConfig: {
        findUnique: jest.fn(({ where }: { where: { type: string } }) =>
          Promise.resolve(integrations[where.type] ?? null),
        ),
      },
      libraryAutomationSettings: {
        findUnique: jest.fn().mockResolvedValue({ generateNew: true }),
      },
    };
    sabnzbd = {
      addNzb: jest.fn().mockResolvedValue('SABnzbd_nzo_new'),
      history: jest.fn().mockResolvedValue([]),
      queue: jest.fn().mockResolvedValue([]),
      // By id, from the same lists: SABnzbd answers for those ids only.
      jobs: jest.fn(async (_config: unknown, ids: string[]) => {
        const pick = <T extends { nzoId: string }>(items: T[]) =>
          items.filter((item) => ids.includes(item.nzoId));
        return {
          queue: pick(
            (await sabnzbd.queue()) as unknown as Array<{ nzoId: string }>,
          ),
          history: pick(
            (await sabnzbd.history()) as unknown as Array<{ nzoId: string }>,
          ),
        };
      }),
      deleteFailed: jest.fn().mockResolvedValue(undefined),
      categoryFolders: jest.fn().mockResolvedValue({
        completed: '/downloads/complete',
        category: '/downloads/complete/stashboard-downloads',
      }),
    };
    stash = {
      getLibraryRoots: jest.fn().mockResolvedValue([library]),
      scanLibraryFolders: jest.fn().mockResolvedValue('job-1'),
      requestFolderScan: jest.fn().mockResolvedValue('job-1'),
      forgetFolderScan: jest.fn(),
      findScenesByStashId: jest.fn().mockResolvedValue([]),
      getOrganizerScene: jest.fn().mockResolvedValue(null),
      // Stash has no such file (deleted).
      fileInStash: jest.fn().mockResolvedValue(null),
      waitForJob: jest.fn().mockResolvedValue('FINISHED'),
      sceneIdsForPaths: jest.fn().mockResolvedValue(['77']),
      startLibraryTask: jest.fn().mockResolvedValue('job-2'),
      deleteScene: jest.fn().mockResolvedValue(undefined),
      removeExtraFile: jest.fn().mockResolvedValue(undefined),
    };
    organizer = {
      linkDownloadedScene: jest.fn().mockResolvedValue({ title: 'Beach Day' }),
      unlinkDownloadedScene: jest.fn().mockResolvedValue(undefined),
      checkDownloadedScene: jest.fn().mockResolvedValue({
        verdict: 'confirmed',
        detail: 'FansDB knows this file as the scene it was grabbed for.',
        actual: null,
      }),
      placeInSceneFolder: jest.fn((_sceneId: string, file: string) =>
        Promise.resolve({ to: file, reason: null }),
      ),
    };
    activity = { record: jest.fn().mockResolvedValue(undefined) };
    transaction = jest.fn((ops: Array<Promise<unknown>>) => Promise.all(ops));
    Object.assign(prisma, { $transaction: transaction });
    service = new DownloadHandoffService(
      prisma as unknown as PrismaService,
      sabnzbd as unknown as SabnzbdAdapter,
      stash as unknown as StashAdapter,
      organizer as unknown as OrganizerService,
    );
    Object.assign(service, {
      activity: activity as unknown as ActivityService,
    });
    service.sleep = () => Promise.resolve();
    service.later = () => undefined;
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  describe('settings', () => {
    it('saves a destination inside one of Stash’s library folders', async () => {
      const saved = await service.updateSettings({
        destination: `${destination}/`,
        importMode: 'copy',
        sabPathFrom: ' /downloads/ ',
      });
      expect(saved).toMatchObject({
        destination,
        importMode: 'copy',
        sabPathFrom: '/downloads',
        libraryRoots: [library],
        sabnzbdReady: true,
      });
    });

    it('turns drop-ins on, showing the folder they come from as Stashboard sees it', async () => {
      settings.dropIns = false;
      const saved = await service.updateSettings({ dropIns: true });
      expect(saved).toMatchObject({ dropIns: true, dropInFolder: sabFolder });
      expect(sabnzbd.categoryFolders).toHaveBeenCalledWith(
        expect.anything(),
        'stashboard',
      );
    });

    it('refuses a destination outside Stash’s library', async () => {
      await expect(
        service.updateSettings({ destination: '/somewhere/else' }),
      ).rejects.toThrow(/inside one of Stash’s library folders/);
      expect(prisma.downloadHandoffSettings.update).not.toHaveBeenCalled();
    });

    it('refuses a destination that steps out with “..” or isn’t a full path', async () => {
      await expect(
        service.updateSettings({ destination: `${library}/../escape` }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.updateSettings({ destination: 'downloads' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to turn on without a destination, or with every category', async () => {
      settings.destination = null;
      settings.enabled = false;
      await expect(service.updateSettings({ enabled: true })).rejects.toThrow(
        'Pick the folder finished downloads go to first.',
      );
      await expect(
        service.updateSettings({ category: '*' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('knows what is inside a library folder', () => {
      expect(insideLibrary('/data/scenes', ['/data/scenes/'])).toBe(true);
      expect(insideLibrary('/data/scenes/dl', ['/data/scenes'])).toBe(true);
      expect(insideLibrary('/data/scenesx', ['/data/scenes'])).toBe(false);
    });
  });

  describe('sending', () => {
    it('keeps trying to remember one SABnzbd took through a database blip', async () => {
      const create = prisma.downloadHandoff.create.getMockImplementation()!;
      prisma.downloadHandoff.create
        .mockRejectedValueOnce(new Error('connection reset'))
        .mockImplementationOnce(create);
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
        replacesStashSceneId: '12',
        releaseSize: 2048,
      });
      expect(rows[0]).toMatchObject({
        nzoId: 'SABnzbd_nzo_new',
        replacesStashSceneId: '12',
        releaseSize: 2048,
      });
    });

    it('keeps a new job whose id NZBGet handed out again after a reinstall', async () => {
      rows.push(
        handoff({
          id: 'old',
          nzoId: 'SABnzbd_nzo_new',
          status: 'imported',
          releaseTitle: 'Old.Release',
          sceneId: 'fdb-scene-9',
        }),
      );
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
      });
      expect(rows.find((row) => row.id === 'old')?.nzoId).toBe(
        'SABnzbd_nzo_new~before-old',
      );
      expect(rows.find((row) => row.nzoId === 'SABnzbd_nzo_new')).toMatchObject(
        {
          releaseTitle: 'Jane.Doe.Beach.Day',
          sceneId: 'fdb-scene-1',
        },
      );
    });

    it('sets aside an old row under a reused id even when it was for the same release', async () => {
      rows.push(
        handoff({
          id: 'old',
          nzoId: 'SABnzbd_nzo_new',
          status: 'sent',
          releaseTitle: 'Jane.Doe.Beach.Day',
          sceneId: 'fdb-scene-1',
        }),
      );
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
        replacesStashSceneId: '12',
      });
      expect(rows.find((row) => row.id === 'old')?.nzoId).toBe(
        'SABnzbd_nzo_new~before-old',
      );
      expect(rows.find((row) => row.nzoId === 'SABnzbd_nzo_new')).toMatchObject(
        {
          replacesStashSceneId: '12',
        },
      );
    });

    it('keeps its own row when an earlier save went through but its answer was lost', async () => {
      const create = prisma.downloadHandoff.create.getMockImplementation()!;
      prisma.downloadHandoff.create.mockImplementationOnce(
        async (args: { data: Partial<DownloadHandoff> }) => {
          await create(args);
          throw new Error('connection reset');
        },
      );
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
      });
      expect(
        rows.filter((row) => row.releaseTitle === 'Jane.Doe.Beach.Day'),
      ).toHaveLength(1);
      expect(rows.some((row) => row.nzoId.includes('~before-'))).toBe(false);
    });

    it('says the client may have it when it took the job but it couldn’t be written down', async () => {
      prisma.downloadHandoff.create.mockRejectedValue(new Error('db down'));
      const error: unknown = await service
        .send({
          nzb: { content: new Uint8Array([1]), fileName: null },
          releaseTitle: 'Jane.Doe.Beach.Day',
          scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
        })
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(Error);
      expect(clientMayHaveIt(error)).toBe(true);
      expect(clientMayHaveIt(new Error('db down'))).toBe(false);
    });

    it('keeps an upgrade target only with the scene it replaces', async () => {
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day.2160p',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
        replacesStashSceneId: '12',
        upgradeTo: '2160p',
      });
      await service.send({
        nzb: { content: new Uint8Array([1]), fileName: null },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: null },
        upgradeTo: '2160p',
      });
      expect(rows.map((row) => row.upgradeTo)).toEqual(['2160p', null]);
    });

    it('adds the NZB to Stashboard’s category and remembers it', async () => {
      const result = await service.send({
        nzb: { content: new Uint8Array([1, 2]), fileName: 'x/y.nzb' },
        releaseTitle: 'Jane.Doe.Beach.Day',
        scene: { id: 'fdb-scene-1', provider: 'FANSDB', title: 'Beach Day' },
      });

      expect(sabnzbd.addNzb).toHaveBeenCalledWith(
        {
          baseUrl: 'http://sab:8080',
          apiKey: 'sab-key',
          client: 'SABNZBD',
          username: null,
        },
        expect.objectContaining({
          category: 'stashboard',
          name: 'Jane.Doe.Beach.Day',
          fileName: 'x y.nzb',
        }),
      );
      expect(result).toMatchObject({
        sceneId: 'fdb-scene-1',
        provider: 'FANSDB',
        status: 'sent',
      });
      expect(rows[0].nzoId).toBe('SABnzbd_nzo_new');
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'download',
          title: 'Sent “Beach Day” to SABnzbd',
        }),
      );
    });

    it('is only active when turned on, with a destination and SABnzbd ready', async () => {
      await expect(service.isActive()).resolves.toBe(true);
      settings.enabled = false;
      await expect(service.isActive()).resolves.toBe(false);
      settings.enabled = true;
      integrations.SABNZBD = { ...integrations.SABNZBD, status: 'ERROR' };
      await expect(service.isActive()).resolves.toBe(false);
    });
  });

  describe('watching', () => {
    const video = () =>
      path.join(
        sabFolder,
        'Jane.Doe.Beach.Day.1080p',
        'Jane.Doe.Beach.Day.1080p.mkv',
      );

    it('does nothing at all without open downloads', async () => {
      await service.checkOpen();
      expect(sabnzbd.history).not.toHaveBeenCalled();
    });

    it('only touches its own downloads, never others in SABnzbd', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video(), 5_000);
      // Someone else's download in the same category, and one in Whisparr's.
      const theirs = path.join(sabFolder, 'Other.Release', 'Other.Release.mkv');
      await write(theirs, 9_000);
      const whisparrs = path.join(root, 'sab', 'complete', 'xxx', 'X', 'X.mkv');
      await write(whisparrs, 9_000);
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          nzoId: 'SABnzbd_nzo_theirs',
          storage: '/downloads/complete/stashboard-downloads/Other.Release',
        }),
        historyEntry({
          nzoId: 'SABnzbd_nzo_whisparr',
          category: 'xxx',
          storage: '/downloads/complete/xxx/X',
        }),
        historyEntry(),
      ]);

      await service.checkOpen();

      expect(sabnzbd.history).toHaveBeenCalledWith(
        {
          baseUrl: 'http://sab:8080',
          apiKey: 'sab-key',
          client: 'SABNZBD',
          username: null,
        },
        'stashboard',
        0,
      );
      expect(await exists(theirs)).toBe(true);
      expect(await exists(whisparrs)).toBe(true);
      expect(await fs.readdir(destination)).toEqual([
        'Jane.Doe.Beach.Day.1080p.mkv',
      ]);
      expect(row()).toMatchObject({
        status: 'imported',
        stashSceneId: '77',
        finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
        sabPath:
          '/downloads/complete/stashboard-downloads/Jane.Doe.Beach.Day.1080p',
      });
    });

    it('waits for a busy Stash without queuing more scans or using up tries', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.waitForJob.mockResolvedValue('TIMEOUT');
      stash.getJobQueue = jest
        .fn()
        .mockResolvedValue([{ id: 'job-1', status: 'READY' }]);

      await service.checkOpen();
      await service.checkOpen();
      await service.checkOpen();

      expect(stash.requestFolderScan).toHaveBeenCalledTimes(1);
      expect(row()).toMatchObject({ status: 'completed', attempts: 0 });
      expect(row().error).toContain('busy with other jobs');

      // Stash gets to it: the scene turns up and it's linked.
      stash.getJobQueue.mockResolvedValue([]);
      stash.sceneIdsForPaths.mockResolvedValue(['77']);
      await service.checkOpen();
      expect(row()).toMatchObject({ status: 'imported', error: null });
      expect(stash.requestFolderScan).toHaveBeenCalledTimes(1);
    });

    it('gives up on one Stash has been too busy to scan for a week, counted from the first wait', async () => {
      // Sent long ago, but Stash only now too busy: it waits.
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
          createdAt: new Date(Date.now() - 30 * 24 * 3600_000),
        }),
      );
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue('waiting');

      await service.checkOpen();
      expect(row().status).toBe('completed');
      expect(row().stashWaitSince).toBeInstanceOf(Date);

      // A week of waiting since then: given up on.
      row().stashWaitSince = new Date(Date.now() - 8 * 24 * 3600_000);
      await service.checkOpen();
      expect(row().status).toBe('failed');
      expect(row().error).toContain('too busy to scan it for a week');
    });

    it('starts the count again once Stash has scanned', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
          stashWaitSince: new Date(Date.now() - 3 * 24 * 3600_000),
        }),
      );
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue(null);

      await service.checkOpen();
      expect(row().stashWaitSince).toBeNull();
    });

    it('counts nothing until noting that Stash answered is saved', async () => {
      const since = new Date(Date.now() - 3 * 24 * 3600_000);
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
          stashWaitSince: since,
        }),
      );
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue(null);
      const update = prisma.downloadHandoff.update;
      const real = update.getMockImplementation()!;
      update.mockImplementation((args: { data: Record<string, unknown> }) =>
        Object.keys(args.data).length === 1 && 'stashWaitSince' in args.data
          ? Promise.reject(new Error('database blip'))
          : real(args),
      );

      await service.checkOpen();
      // Stopped there: no try used, and the next check tries again.
      expect(row()).toMatchObject({ attempts: 0, stashWaitSince: since });

      update.mockImplementation(real);
      await service.checkOpen();
      expect(row()).toMatchObject({ attempts: 1, stashWaitSince: null });
    });

    it('starts a new wait when Stash is busy again before the old one could be cleared', async () => {
      // Waiting for over a week, then Stash answers, but that can't be saved.
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
          stashWaitSince: new Date(Date.now() - 8 * 24 * 3600_000),
        }),
      );
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue(null);
      const update = prisma.downloadHandoff.update;
      const real = update.getMockImplementation()!;
      update.mockImplementation((args: { data: Record<string, unknown> }) =>
        Object.keys(args.data).length === 1 && 'stashWaitSince' in args.data
          ? Promise.reject(new Error('database blip'))
          : real(args),
      );
      await service.checkOpen();
      update.mockImplementation(real);

      // Busy again on the next check, and saving the new start fails too.
      stash.requestFolderScan.mockResolvedValue('waiting');
      update.mockImplementation((args: { data: Record<string, unknown> }) =>
        'error' in args.data && 'stashWaitSince' in args.data
          ? Promise.reject(new Error('database blip'))
          : real(args),
      );
      await service.checkOpen();
      update.mockImplementation(real);
      // Still busy: a new wait, not the old week.
      await service.checkOpen();
      expect(row().status).toBe('completed');
      expect(row().stashWaitSince!.getTime()).toBeGreaterThan(
        Date.now() - 60_000,
      );
    });

    it('clears the wait when it gives up after its last try', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          finalPath: path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'),
          attempts: 4,
          stashWaitSince: new Date(Date.now() - 3 * 24 * 3600_000),
        }),
      );
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue('waiting');
      // A week of waiting: given up on, and nothing left to count against a Retry.
      row().stashWaitSince = new Date(Date.now() - 8 * 24 * 3600_000);

      await service.checkOpen();
      expect(row()).toMatchObject({ status: 'failed', stashWaitSince: null });
    });

    it('says Stash is busy while its folder scan waits its turn, without waiting on it', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan.mockResolvedValue('waiting');
      const config = { baseUrl: 'http://stash', apiKey: 'k' };

      await expect(
        service.findInStash(config, path.join(destination, 'First.mkv')),
      ).rejects.toThrow('busy with other jobs');
      expect(stash.waitForJob).not.toHaveBeenCalled();
    });

    it('counts a try once its queued scan has run without finding the file', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      stash.sceneIdsForPaths.mockResolvedValue([]);
      // Waits its turn, then has run: never found.
      stash.requestFolderScan
        .mockResolvedValueOnce('waiting')
        .mockResolvedValueOnce('job-2');
      stash.waitForJob.mockResolvedValue('FINISHED');

      await service.checkOpen();
      expect(row()).toMatchObject({ attempts: 0 });
      await service.checkOpen();
      expect(row().attempts).toBe(1);
    });

    it('counts a try when its folder scan couldn’t be started', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.requestFolderScan
        .mockResolvedValueOnce('waiting')
        .mockRejectedValueOnce(
          new Error('Stash couldn’t start the scan: scan already running'),
        );

      await service.checkOpen();
      expect(row()).toMatchObject({ attempts: 0 });
      await service.checkOpen();
      expect(row().attempts).toBe(1);
      expect(row().error).toContain('couldn’t start the scan');
    });

    it('lets each file look for itself once the scan they shared has finished', async () => {
      const second = path.join(destination, 'Other.mkv');
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.waitForJob.mockResolvedValue('TIMEOUT');
      stash.getJobQueue = jest
        .fn()
        .mockResolvedValue([{ id: 'job-1', status: 'RUNNING' }]);
      const config = { baseUrl: 'http://stash', apiKey: 'k' };
      await expect(
        service.findInStash(config, path.join(destination, 'First.mkv')),
      ).rejects.toThrow('busy with other jobs');

      // Stash finished that scan and has dropped it from its queue: the
      // second file isn't told "busy" by the first one's leftover entry.
      stash.getJobQueue.mockResolvedValue([]);
      stash.sceneIdsForPaths
        .mockResolvedValueOnce([]) // not known before the scan's result is read
        .mockResolvedValue(['91']);
      await expect(service.findInStash(config, second)).resolves.toBe('91');
    });

    it('keeps waiting on a shared scan while Stash can’t say how it stands', async () => {
      const second = path.join(destination, 'Other.mkv');
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.waitForJob.mockResolvedValue('TIMEOUT');
      stash.getJobQueue = jest
        .fn()
        .mockResolvedValue([{ id: 'job-1', status: 'RUNNING' }]);
      const config = { baseUrl: 'http://stash', apiKey: 'k' };
      await expect(
        service.findInStash(config, path.join(destination, 'First.mkv')),
      ).rejects.toThrow('busy with other jobs');

      stash.getJobQueue.mockRejectedValue(new Error('Stash is down'));
      await expect(service.findInStash(config, second)).rejects.toThrow(
        'busy with other jobs',
      );
      expect(stash.forgetFolderScan).not.toHaveBeenCalled();
    });

    it('keeps waiting on its own scan on a later check while Stash can’t say how it stands', async () => {
      const file = path.join(destination, 'First.mkv');
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.waitForJob.mockResolvedValue('TIMEOUT');
      stash.getJobQueue = jest
        .fn()
        .mockResolvedValue([{ id: 'job-1', status: 'RUNNING' }]);
      const config = { baseUrl: 'http://stash', apiKey: 'k' };
      await expect(service.findInStash(config, file)).rejects.toThrow(
        'busy with other jobs',
      );

      stash.getJobQueue.mockRejectedValue(new Error('Stash is down'));
      stash.requestFolderScan.mockClear();
      await expect(service.findInStash(config, file)).rejects.toThrow(
        'busy with other jobs',
      );
      expect(stash.requestFolderScan).not.toHaveBeenCalled();
    });

    it('doesn’t wait again for a scan another download in the folder is waiting on', async () => {
      const second = path.join(destination, 'Other.mkv');
      stash.sceneIdsForPaths.mockResolvedValue([]);
      stash.waitForJob.mockResolvedValue('TIMEOUT');
      stash.getJobQueue = jest
        .fn()
        .mockResolvedValue([{ id: 'job-1', status: 'READY' }]);
      const config = { baseUrl: 'http://stash', apiKey: 'k' };

      await expect(
        service.findInStash(config, path.join(destination, 'First.mkv')),
      ).rejects.toThrow('busy with other jobs');
      // Stash hands the same queued scan back for the second file.
      await expect(service.findInStash(config, second)).rejects.toThrow(
        'busy with other jobs',
      );
      expect(stash.waitForJob).toHaveBeenCalledTimes(1);
    });

    it('scans the folder, finds the scene by path and links the stored scene', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      const inFolder = path.join(
        destination,
        'Jane Studio',
        '2024-05-01 - Beach Day',
        '2024-05-01 - Beach Day.mkv',
      );
      organizer.placeInSceneFolder.mockResolvedValue({
        to: inFolder,
        reason: null,
      });
      // Not in Stash until it has scanned the folder.
      stash.sceneIdsForPaths.mockResolvedValueOnce([]);

      await service.checkOpen();

      const finalPath = path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv');
      expect(stash.requestFolderScan).toHaveBeenCalledWith(
        expect.anything(),
        destination,
      );
      expect(stash.sceneIdsForPaths).toHaveBeenCalledWith(expect.anything(), [
        finalPath,
      ]);
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
      expect(stash.startLibraryTask).toHaveBeenCalledWith(
        expect.anything(),
        'generate',
        ['77'],
      );
      // Once linked, into its own folder inside the destination.
      expect(organizer.placeInSceneFolder).toHaveBeenCalledWith(
        '77',
        finalPath,
        destination,
      );
      expect(row()).toMatchObject({ status: 'imported', finalPath: inFolder });
      const imported = activity.record.mock.calls
        .map(([entry]) => entry as { title: string; detail: string })
        .find((entry) => entry.title.startsWith('Downloaded'));
      expect(imported?.title).toBe('Downloaded “Beach Day” into your library');
      expect(imported?.detail).toContain(`→ ${finalPath}`);
      expect(imported?.detail).toContain(`Put in its folder: ${inFolder}`);
      expect(imported?.detail).toContain('Linked to FansDB scene fdb-scene-1.');
    });

    it('links a download that turns out to be another scene as that scene, and remembers it', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      organizer.checkDownloadedScene.mockResolvedValue({
        verdict: 'different',
        detail:
          'FansDB knows this file as “Pool Day”, not the scene it was grabbed for.',
        actual: { sceneId: 'fdb-other', title: 'Pool Day' },
      });

      await service.checkOpen();

      // Filed as what it is, so the scene you wanted isn't shown as yours.
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-other',
      });
      expect(row()).toMatchObject({
        status: 'imported',
        verdict: 'different',
        actualSceneId: 'fdb-other',
        actualTitle: 'Pool Day',
      });
      // The same release is then marked when searching for that scene again.
      const failed = await service.failedReleases(
        [row().releaseTitle],
        'fdb-scene-1',
      );
      expect([...failed.values()][0]).toContain('“Pool Day”');
    });

    it('links nothing when the download’s length is far off and the catalog doesn’t know it', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      organizer.checkDownloadedScene.mockResolvedValue({
        verdict: 'held',
        detail:
          'FansDB doesn’t know this file yet, and it runs 8 min where the scene runs 34 min.',
        actual: null,
      });

      await service.checkOpen();

      // A link to the wanted scene it may already carry comes off.
      expect(organizer.unlinkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: expect.any(String),
        sceneId: expect.any(String),
      });
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(organizer.placeInSceneFolder).not.toHaveBeenCalled();
      expect(row()).toMatchObject({
        status: 'imported',
        stashSceneId: '77',
        verdict: 'held',
      });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining('may be the wrong scene') as unknown,
          status: 'partial',
        }),
      );
    });

    it('finds a moved download by the Stash file it saved, renamed or not', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          stashFileId: 'f1',
          finalPath: path.join(destination, 'gone', 'Old.Name.mkv'),
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/Studio/Beach Day (2026).mkv' }],
      });

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).toHaveBeenCalledWith(
        '77',
        expect.anything(),
        '/library/Studio/Beach Day (2026).mkv',
      );
    });

    it('never takes another file, the only one left on the saved scene, for the download', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          finalPath: path.join(destination, 'gone', 'Old.Name.mkv'),
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f9', path: '/library/Other/Something.Else.mkv' }],
      });

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        '/library/Other/Something.Else.mkv',
      );
    });

    it('takes no other file for a download whose saved file is gone, even the only scene for its catalog entry', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          stashFileId: 'f1',
          finalPath: path.join(destination, 'gone', 'Old.Name.mkv'),
        }),
      );
      stash.findScenesByStashId.mockResolvedValue([{ id: '88' }]);
      stash.getOrganizerScene.mockImplementation(
        (_config: unknown, id: string) =>
          Promise.resolve(
            id === '77'
              ? { id: '77', files: [] }
              : {
                  id: '88',
                  createdAt: new Date(Date.now() + 60_000).toISOString(),
                  files: [{ id: 'f9', path: '/library/Other/Renamed.mkv' }],
                },
          ),
      );

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        '/library/Other/Renamed.mkv',
      );
    });

    it('follows its saved file, not another file now at its old path', async () => {
      const oldPath = path.join(destination, 'Old.Name.mkv');
      // Another file took the old path since.
      await write(oldPath);
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          stashFileId: 'f1',
          finalPath: oldPath,
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/Studio/Renamed.mkv' }],
      });

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).toHaveBeenCalledWith(
        '77',
        expect.anything(),
        '/library/Studio/Renamed.mkv',
      );
      expect(organizer.checkDownloadedScene).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        oldPath,
      );
    });

    it('prefers the Stash scene it saved over another one for the same catalog scene', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          finalPath: path.join(destination, 'gone', 'Old.Name.mkv'),
        }),
      );
      // Another, newer scene in Stash is linked to the wanted catalog scene.
      stash.findScenesByStashId.mockResolvedValue([{ id: '88' }]);
      stash.getOrganizerScene.mockImplementation(
        (_config: unknown, id: string) =>
          Promise.resolve(
            id === '77'
              ? {
                  id: '77',
                  files: [{ id: 'f1', path: '/library/Studio/Old.Name.mkv' }],
                }
              : {
                  id: '88',
                  createdAt: new Date(Date.now() + 60_000).toISOString(),
                  files: [{ id: 'f9', path: '/library/Other/Old.Name.mkv' }],
                },
          ),
      );

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).toHaveBeenCalledWith(
        '77',
        expect.anything(),
        '/library/Studio/Old.Name.mkv',
      );
      expect(stash.findScenesByStashId).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ status: 'imported', stashSceneId: '77' });
    });

    it.each([
      ['held', null],
      ['different', { sceneId: 'fdb-other', title: 'Pool Day' }],
    ] as const)(
      'leaves the old copy’s scene alone when a %s replacement lands on it',
      async (verdict, actual) => {
        rows.push(handoff({ id: 'h1', replacesStashSceneId: '77' }));
        prisma.smallerCopyAttempt = {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        };
        await write(video());
        sabnzbd.history.mockResolvedValue([historyEntry()]);
        organizer.checkDownloadedScene.mockResolvedValue({
          verdict,
          detail: 'It may not be the scene.',
          actual,
        });

        await service.checkOpen();

        // The old copy's links stay as they are.
        expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
        // Kept-both is noted on the attempt and its try together.
        expect(transaction).toHaveBeenCalledWith([
          expect.anything(),
          expect.anything(),
        ]);
        expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
        // Checked, so it never takes a place on the Downloads cards.
        expect(row()).toMatchObject({
          status: 'imported',
          stashSceneId: '77',
          verdict,
          reviewedAt: expect.any(Date) as unknown,
        });
      },
    );

    it('finds a download an earlier pass moved, through the Stash scene it saved', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'completed',
          stashSceneId: '77',
          finalPath: path.join(destination, 'gone', 'Old.Name.mkv'),
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/Studio/Old.Name.mkv' }],
      });

      await service.checkOpen();

      expect(organizer.checkDownloadedScene).toHaveBeenCalledWith(
        '77',
        expect.anything(),
        '/library/Studio/Old.Name.mkv',
      );
      expect(row()).toMatchObject({ status: 'imported', stashSceneId: '77' });
    });

    it('says why when it couldn’t go into its own folder, leaving it in place', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      const finalPath = path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv');
      organizer.placeInSceneFolder.mockResolvedValue({
        to: finalPath,
        reason: `Something is already at /x.mkv, and nothing is replaced. It stayed at ${finalPath}.`,
      });

      await service.checkOpen();

      expect(row()).toMatchObject({ status: 'imported', finalPath });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Downloaded “Beach Day” into your library',
          status: 'partial',
          detail: expect.stringContaining('Something is already at /x.mkv'),
        }),
      );
    });

    it('removes SABnzbd’s emptied folder with its leftovers after a move', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video(), 5_000);
      const job = path.dirname(video());
      await write(path.join(job, 'release.nfo'));
      await write(path.join(job, 'release.vol00+01.par2'));
      await write(path.join(job, 'Sample', 'sample.mkv'));
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(row().status).toBe('imported');
      expect(await exists(job)).toBe(false);
      // Never the category's folder itself.
      expect(await exists(sabFolder)).toBe(true);
    });

    it('leaves SABnzbd’s folder when another video is still in it, for drop-ins to bring in', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video(), 5_000);
      const job = path.dirname(video());
      const other = path.join(job, 'Bonus.Scene.mkv');
      await write(other, 100);
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(row().status).toBe('imported');
      expect(await exists(other)).toBe(true);
      // Not a problem to report: the other video is brought in next.
      expect(activity.record).not.toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Left SABnzbd’s folder for “Jane.Doe.Beach.Day.1080p”',
        }),
      );
    });

    it('leaves SABnzbd’s folder when SABnzbd doesn’t say where its downloads go', async () => {
      sabnzbd.categoryFolders.mockResolvedValue({
        completed: null,
        category: null,
      });
      rows.push(handoff({ id: 'h1' }));
      await write(video(), 5_000);

      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();

      expect(row().status).toBe('imported');
      expect(await exists(path.dirname(video()))).toBe(true);
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Left SABnzbd’s folder for “Jane.Doe.Beach.Day.1080p”',
        }),
      );
    });

    it('skips previews when Automation doesn’t make them', async () => {
      prisma.libraryAutomationSettings.findUnique.mockResolvedValue({
        generateNew: false,
      });
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(row().status).toBe('imported');
      expect(stash.startLibraryTask).not.toHaveBeenCalled();
    });

    it('copies instead of moving when set to copy', async () => {
      settings.importMode = 'copy';
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(await exists(video())).toBe(true);
      expect(
        await exists(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv')),
      ).toBe(true);
      expect(row().status).toBe('imported');
      // A copy leaves SABnzbd's folder as it was, without a word.
      expect(sabnzbd.categoryFolders).not.toHaveBeenCalled();
    });

    it('marks a failed SABnzbd download failed, with SABnzbd’s reason', async () => {
      rows.push(handoff({ id: 'h1' }));
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          status: 'Failed',
          storage: null,
          failMessage: 'Out of retention',
        }),
      ]);

      await service.checkOpen();

      expect(row()).toMatchObject({
        status: 'failed',
        error: 'SABnzbd couldn’t download it: Out of retention.',
      });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'download', status: 'failed' }),
      );
      expect(stash.requestFolderScan).not.toHaveBeenCalled();
    });

    it('has SABnzbd remove a failed download and its leftover files, and carries on if it can’t', async () => {
      rows.push(handoff({ id: 'h1' }));
      const failed = historyEntry({
        status: 'Failed',
        storage: null,
        failMessage: 'Aborted',
      });
      sabnzbd.history.mockResolvedValue([failed]);
      sabnzbd.deleteFailed.mockRejectedValueOnce(new Error('offline'));

      await service.checkOpen();

      expect(sabnzbd.deleteFailed).toHaveBeenCalledWith(
        expect.anything(),
        failed.nzoId,
      );
      expect(row()).toMatchObject({ status: 'failed' });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining('Couldn’t clear away'),
          detail: expect.stringContaining('SABnzbd: offline'),
        }),
      );
    });

    it('removes the _FAILED_ folder SABnzbd leaves in the category folder, and nothing else', async () => {
      rows.push(handoff({ id: 'h1' }));
      const failedFolder = path.join(sabFolder, '_FAILED_Jane.Doe.Beach.Day');
      await write(path.join(failedFolder, 'Jane.part01.rar'), 50);
      await write(path.join(sabFolder, 'Other.Release', 'Other.mkv'), 50);
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          status: 'Failed',
          storage:
            '/downloads/complete/stashboard-downloads/_FAILED_Jane.Doe.Beach.Day',
          failMessage: 'Unpacking failed',
        }),
      ]);

      await service.checkOpen();

      expect(await exists(failedFolder)).toBe(false);
      expect(
        await exists(path.join(sabFolder, 'Other.Release', 'Other.mkv')),
      ).toBe(true);
      expect(activity.record).not.toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining('Couldn’t clear away'),
        }),
      );
    });

    it('leaves a failed download’s folder alone when it isn’t a _FAILED_ folder', async () => {
      rows.push(handoff({ id: 'h1' }));
      const folder = path.join(sabFolder, 'Jane.Doe.Beach.Day');
      await write(path.join(folder, 'Jane.mkv'), 50);
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          status: 'Failed',
          storage:
            '/downloads/complete/stashboard-downloads/Jane.Doe.Beach.Day',
          failMessage: 'Aborted',
        }),
      ]);

      await service.checkOpen();

      expect(await exists(path.join(folder, 'Jane.mkv'))).toBe(true);
    });

    it('never grabs a failed release again, keeps it in Better copies’ tried list, and takes it off Downloads', async () => {
      rows.push(handoff({ id: 'h1', replacesStashSceneId: '12' }));
      const attempt = {
        stashSceneId: '12',
        releaseGuid: 'g1',
        grabbedGuids: ['g0', 'g1'],
        outcome: 'grabbed',
      };
      const update = jest.fn().mockResolvedValue(undefined);
      prisma.smallerCopyAttempt = {
        findFirst: jest.fn().mockResolvedValue(attempt),
        update,
      };
      const tried = jest.fn().mockResolvedValue({ count: 1 });
      prisma.smallerCopyTry = { updateMany: tried };
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          status: 'Failed',
          storage: null,
          failMessage: 'Out of retention',
        }),
      ]);

      await service.checkOpen();

      expect(prisma.smallerCopyAttempt.findFirst).toHaveBeenCalledWith({
        where: { handoffId: 'h1' },
      });
      // Noted before the download shows as failed.
      expect(update.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.downloadHandoff.update.mock.invocationCallOrder.at(-1)!,
      );
      const data = (
        update.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0].data;
      expect(data).toMatchObject({ outcome: 'failed' });
      // Due again straight away, so another release is looked for next.
      expect((data.retryAfter as Date).getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      // The release stays on the grabbed list: it isn't tried again.
      expect(data).not.toHaveProperty('grabbedGuids');
      expect(tried).toHaveBeenCalledWith({
        where: { handoffId: 'h1' },
        data: expect.objectContaining({
          outcome: 'failed',
          detail: expect.stringContaining('won’t be grabbed again') as unknown,
        }) as unknown,
      });
      expect(rows[0]).toMatchObject({ status: 'failed' });
      expect(rows[0].clearedAt).toBeInstanceOf(Date);
    });

    it('leaves an ordinary failed download on the Downloads list to look at', async () => {
      rows.push(handoff({ id: 'h1' }));
      sabnzbd.history.mockResolvedValue([
        historyEntry({
          status: 'Failed',
          storage: null,
          failMessage: 'Out of retention',
        }),
      ]);
      await service.checkOpen();
      expect(rows[0]).toMatchObject({ status: 'failed' });
      expect(rows[0].clearedAt ?? null).toBeNull();
    });

    it('keeps a smaller copy’s release skipped when the file is already in the library', async () => {
      const placed = handoff({
        id: 'h1',
        replacesStashSceneId: '12',
        finalPath: '/lib/new.mkv',
      });
      rows.push(placed);
      const update = jest.fn();
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      prisma.smallerCopyAttempt = { findFirst: jest.fn(), update, updateMany };
      await (
        service as unknown as {
          fail: (row: DownloadHandoff, reason: string) => Promise<void>;
        }
      ).fail(placed, 'Stash never found it');
      expect(prisma.smallerCopyAttempt.findFirst).not.toHaveBeenCalled();
      // Not made due again (that would grab another copy)...
      expect(update).not.toHaveBeenCalled();
      // ...but the scene's row says what happened, not "Sent to SABnzbd".
      expect(updateMany).toHaveBeenCalledWith({
        where: { handoffId: 'h1', outcome: 'grabbed' },
        data: expect.objectContaining({ outcome: 'failed' }) as unknown,
      });
      // The tried list doesn't stay at "on its way".
      expect(prisma.smallerCopyTry.updateMany).toHaveBeenCalledWith({
        where: { handoffId: 'h1' },
        data: expect.objectContaining({
          outcome: 'failed',
          detail: expect.stringContaining('Downloads list') as unknown,
        }) as unknown,
      });
      // Still listed, to look at.
      expect(placed.clearedAt ?? null).toBeNull();
    });

    it('leaves a download moved to another category alone', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry({ category: 'xxx' })]);

      await service.checkOpen();

      expect(await exists(video())).toBe(true);
      expect(row().status).toBe('failed');
      expect(row().error).toContain('“xxx” category');
    });

    it('leaves the download alone when something is already at the target', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(video(), 5_000);
      const taken = path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv');
      await write(taken, 3);
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(await exists(video())).toBe(true);
      expect((await fs.stat(taken)).size).toBe(3);
      expect(row().status).toBe('failed');
      expect(row().error).toContain('already at');
    });

    it('refuses when the destination is no longer in Stash’s library', async () => {
      stash.getLibraryRoots.mockResolvedValue(['/other/library']);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(await exists(video())).toBe(true);
      expect(row().status).toBe('failed');
      expect(row().error).toContain(
        'isn’t inside one of Stash’s library folders',
      );
    });

    it('waits when Stash can’t be asked, without moving anything', async () => {
      stash.getLibraryRoots.mockRejectedValue(new Error('down'));
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(await exists(video())).toBe(true);
      expect(row().status).toBe('sent');
    });

    it('says plainly when there’s no video to move', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(
        path.join(sabFolder, 'Jane.Doe.Beach.Day.1080p', 'readme.nfo'),
      );
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();

      expect(row().status).toBe('failed');
      expect(row().error).toContain('No video file in');
    });

    it('marks downloads still in progress as downloading', async () => {
      rows.push(handoff({ id: 'h1' }));
      rows.push(handoff({ id: 'h2', nzoId: 'SABnzbd_nzo_queued' }));
      sabnzbd.history.mockResolvedValue([
        historyEntry({ status: 'Extracting' }),
      ]);
      sabnzbd.queue.mockResolvedValue([
        {
          nzoId: 'SABnzbd_nzo_queued',
          category: 'stashboard',
          status: 'Downloading',
        },
        {
          nzoId: 'SABnzbd_nzo_someone',
          category: 'stashboard',
          status: 'Queued',
        },
      ]);

      await service.checkOpen();

      expect(row('h1').status).toBe('downloading');
      expect(row('h2').status).toBe('downloading');
      expect(rows).toHaveLength(2);
    });

    it('stops watching a download SABnzbd forgot about', async () => {
      rows.push(
        handoff({
          id: 'h1',
          createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
        }),
      );

      await service.checkOpen();

      expect(row().status).toBe('ignored');
    });

    it('leaves a SABnzbd download alone while NZBGet is the client set up', async () => {
      integrations.SABNZBD = { ...integrations.SABNZBD, enabled: false };
      integrations.NZBGET = {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://nzbget:6789',
        apiKey: 'secret',
        config: { username: 'nzbget' },
      };
      rows.push(
        handoff({
          id: 'h1',
          createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
        }),
      );

      await service.checkOpen();

      // NZBGet doesn't list it, but it isn't NZBGet's: still watched.
      expect(row().status).toBe('sent');
      expect(sabnzbd.history).not.toHaveBeenCalled();
    });

    it('reads only the set-up client’s waiting downloads, before the page limit', async () => {
      integrations.SABNZBD = { ...integrations.SABNZBD, enabled: false };
      integrations.NZBGET = {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://nzbget:6789',
        apiKey: 'secret',
        config: { username: 'nzbget' },
      };
      rows.push(handoff({ id: 'h1' }));

      await service.checkOpen();

      // Filtered in the query, so 500 old SABnzbd ones can't hide NZBGet's.
      expect(prisma.downloadHandoff.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ client: 'NZBGET' }),
          take: 500,
        }),
      );
    });

    it('sends nothing to NZBGet when SABnzbd is on but failed its test, and says why', async () => {
      integrations.SABNZBD = { ...integrations.SABNZBD, status: 'ERROR' };
      integrations.NZBGET = {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://nzbget:6789',
        apiKey: 'secret',
        config: { username: 'nzbget' },
      };
      await expect(
        service.send({
          scene: { id: 'scene-1', provider: 'STASHDB', title: 'Scene' },
          releaseTitle: 'Some.Release.1080p',
          nzb: { content: Buffer.from('<nzb/>'), fileName: 'x.nzb' },
        } as never),
      ).rejects.toThrow(
        'SABnzbd’s last test in Settings → Integrations failed',
      );
      expect(sabnzbd.addNzb).not.toHaveBeenCalled();
    });

    it('names the client turned on that failed its test, for sends that would go elsewhere', async () => {
      integrations.SABNZBD = { ...integrations.SABNZBD, status: 'ERROR' };
      await expect(service.failingClient()).resolves.toBe('SABnzbd');
      integrations.SABNZBD = { ...integrations.SABNZBD, status: 'CONFIGURED' };
      await expect(service.failingClient()).resolves.toBeNull();
    });

    it('remembers which client a download was sent to', async () => {
      integrations.SABNZBD = { ...integrations.SABNZBD, enabled: false };
      integrations.NZBGET = {
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://nzbget:6789',
        apiKey: 'secret',
        config: { username: 'nzbget' },
      };
      sabnzbd.addNzb.mockResolvedValue('42');
      const sent = await service.send({
        scene: { id: 'scene-1', provider: 'STASHDB', title: 'Scene' },
        releaseTitle: 'Some.Release.1080p',
        nzb: { content: Buffer.from('<nzb/>'), fileName: 'x.nzb' },
      } as never);
      expect(sent.client).toBe('NZBGet');
      expect(rows.at(-1)).toMatchObject({ nzoId: '42', client: 'NZBGET' });
    });

    it('finds a download past the first page of SABnzbd’s history, not taking it for forgotten', async () => {
      rows.push(
        handoff({
          id: 'h1',
          createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
        }),
      );
      // A full first page of other downloads; ours is on the second.
      const others = Array.from({ length: 200 }, (_, index) =>
        historyEntry({ nzoId: `other-${index}` }),
      );
      sabnzbd.history.mockImplementation(
        (_config: unknown, _category: string, start = 0) =>
          Promise.resolve(
            start === 0 ? others : [historyEntry({ status: 'Failed' })],
          ),
      );

      await service.checkOpen();

      expect(sabnzbd.history).toHaveBeenCalledWith(
        expect.anything(),
        'stashboard',
        200,
      );
      expect(row().status).toBe('failed');
    });

    it('takes none for forgotten when part of SABnzbd’s history can’t be read', async () => {
      rows.push(
        handoff({
          id: 'h1',
          createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
        }),
      );
      const others = Array.from({ length: 200 }, (_, index) =>
        historyEntry({ nzoId: `other-${index}` }),
      );
      sabnzbd.history.mockImplementation(
        (_config: unknown, _category: string, start = 0) =>
          start === 0
            ? Promise.resolve(others)
            : Promise.reject(new Error('timeout')),
      );

      await service.checkOpen();

      expect(row().status).toBe('sent');
    });

    it('keeps watching when SABnzbd’s queue can’t be read', async () => {
      sabnzbd.queue.mockRejectedValue(new Error('timeout'));
      rows.push(
        handoff({
          id: 'h1',
          createdAt: new Date(Date.now() - 4 * 24 * 3600_000),
        }),
      );

      await service.checkOpen();

      expect(row().status).toBe('sent');
    });

    it('tries linking again later, then gives up with the reason', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await service.checkOpen();
      expect(row()).toMatchObject({ status: 'completed', attempts: 1 });
      expect(row().error).toContain('Stash hasn’t picked it up');

      for (let index = 0; index < 4; index += 1) {
        await service.checkOpen();
      }
      expect(row().status).toBe('failed');
      expect(row().error).toContain('Link it in Library Tools.');
      // The file stays where it was moved to.
      expect(
        await exists(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv')),
      ).toBe(true);
    });

    it('finds the scene in Stash by its catalog link once the file was moved, without scanning again', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();
      expect(row()).toMatchObject({ status: 'completed', attempts: 1 });

      // Renamed into its own folder meanwhile, and linked in Stash.
      const movedTo = path.join(destination, 'Studio', 'Beach Day.mkv');
      await fs.rm(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'));
      stash.findScenesByStashId.mockResolvedValue([{ id: '88' }]);
      stash.getOrganizerScene.mockResolvedValue({
        files: [{ path: movedTo }],
        createdAt: new Date().toISOString(),
      });
      stash.requestFolderScan.mockClear();

      await service.checkOpen();
      expect(stash.requestFolderScan).not.toHaveBeenCalled();
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith(
        '88',
        expect.anything(),
      );
      expect(row()).toMatchObject({ status: 'imported', stashSceneId: '88' });
    });

    it('never takes a scene Stash had before the download was sent', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();

      // Renamed before Stash scanned it; the only scene for the catalog entry
      // is an older copy, even one with the same file name.
      await fs.rm(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'));
      stash.findScenesByStashId.mockResolvedValue([{ id: '70' }]);
      stash.getOrganizerScene.mockResolvedValue({
        files: [{ path: '/library/old/Jane.Doe.Beach.Day.1080p.mkv' }],
        createdAt: new Date(Date.now() - 30 * 24 * 3600_000).toISOString(),
      });
      await service.checkOpen();
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(row().status).not.toBe('imported');
    });

    it('never takes the older copy a Better copies download replaces for the download', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1', replacesStashSceneId: '70' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();

      // Moved and renamed before Stash scanned it: the catalog only finds the
      // old copy, under another name.
      await fs.rm(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'));
      stash.findScenesByStashId.mockResolvedValue([{ id: '70' }]);
      stash.getOrganizerScene.mockResolvedValue({
        files: [{ path: '/library/old-copy.mp4' }],
      });
      await service.checkOpen();
      expect(row().status).not.toBe('imported');
      expect(row().stashSceneId).not.toBe('70');
    });

    it('takes neither when two scenes have a file of the download’s name', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();

      await fs.rm(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'));
      stash.findScenesByStashId.mockResolvedValue([{ id: '70' }, { id: '88' }]);
      stash.getOrganizerScene.mockImplementation(
        (_config: unknown, id: string) =>
          Promise.resolve({
            files: [{ path: `/library/${id}/Jane.Doe.Beach.Day.1080p.mkv` }],
            createdAt: new Date().toISOString(),
          }),
      );
      await service.checkOpen();
      expect(row().status).not.toBe('imported');
    });

    it('with an older copy in Stash too, links the scene that has this download’s file', async () => {
      stash.sceneIdsForPaths.mockResolvedValue([]);
      rows.push(handoff({ id: 'h1' }));
      await write(video());
      sabnzbd.history.mockResolvedValue([historyEntry()]);
      await service.checkOpen();

      const movedTo = path.join(
        destination,
        'Studio',
        'Jane.Doe.Beach.Day.1080p.mkv',
      );
      await fs.rm(path.join(destination, 'Jane.Doe.Beach.Day.1080p.mkv'));
      stash.findScenesByStashId.mockResolvedValue([{ id: '70' }, { id: '88' }]);
      stash.getOrganizerScene.mockImplementation(
        (_config: unknown, id: string) =>
          Promise.resolve({
            files: [{ path: id === '70' ? '/library/old-copy.mp4' : movedTo }],
            createdAt: new Date().toISOString(),
          }),
      );

      await service.checkOpen();
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith(
        '88',
        expect.anything(),
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalledWith(
        '70',
        expect.anything(),
      );
    });

    it('does nothing while turned off', async () => {
      settings.enabled = false;
      rows.push(handoff({ id: 'h1' }));

      await service.checkOpen();

      expect(sabnzbd.history).not.toHaveBeenCalled();
      expect(row().status).toBe('sent');
    });

    it('never throws out of the interval', async () => {
      prisma.downloadHandoff.findMany.mockRejectedValue(new Error('db down'));
      await expect(service.watch()).resolves.toBeUndefined();

      prisma.downloadHandoff.findMany.mockResolvedValue([handoff()]);
      sabnzbd.history.mockRejectedValue(new Error('sab down'));
      await expect(service.watch()).resolves.toBeUndefined();
    });
  });

  describe('replacing a smaller copy', () => {
    const config = { baseUrl: 'http://stash:9999', apiKey: null };
    let attempts: jest.Mock;
    let oldCopy: string;
    const file = (
      id: string,
      filePath: string,
      duration: number,
      size = 1,
      shape: { width?: number; height?: number; phash?: string } = {},
    ) => ({
      id,
      path: filePath,
      duration,
      size,
      width: shape.width ?? 1920,
      height: shape.height ?? 1080,
      fingerprints: shape.phash ? [{ type: 'phash', value: shape.phash }] : [],
    });
    const replace = (newPath = '/lib/new.mkv') =>
      (
        service as unknown as {
          replaceOldCopy: (
            c: unknown,
            r: DownloadHandoff,
            s: string,
            p: string,
          ) => Promise<void>;
        }
      ).replaceOldCopy(config, row(), '88', newPath);
    const outcome = () =>
      (
        attempts.mock.calls.at(-1)?.[0] as {
          data: { outcome: string; detail: string };
        }
      ).data;

    beforeEach(() => {
      rows.push(
        handoff({ id: 'h1', replacesStashSceneId: '12', status: 'imported' }),
      );
      oldCopy = 'delete';
      attempts = jest.fn().mockResolvedValue({ count: 1 });
      prisma.smallerCopyAttempt = { updateMany: attempts };
      prisma.smallerCopySettings = {
        findUnique: jest.fn(() =>
          Promise.resolve({
            oldCopy,
            targetResolution: '1080p',
            minSavingsPercent: 10,
            studioNames: [],
          }),
        ),
        upsert: jest.fn().mockResolvedValue({}),
      };
      const scenes: Record<
        string,
        { files: ReturnType<typeof file>[] } | null
      > = {
        '88': { files: [file('f-new', '/lib/new.mkv', 1800, 2e9)] },
        '12': {
          files: [
            file('f-old', '/lib/old.mkv', 1805, 9e9, {
              width: 3840,
              height: 2160,
            }),
          ],
        },
      };
      stash.getOrganizerScene = jest.fn((_c: unknown, id: string) =>
        Promise.resolve(scenes[id] ?? null),
      );
      stash.mergeScenes = jest.fn(() => {
        scenes['12'] = {
          files: [...scenes['12']!.files, ...scenes['88']!.files],
        };
        scenes['88'] = null;
        return Promise.resolve();
      });
      stash.removeExtraFile = jest.fn().mockResolvedValue(undefined);
      organizer.syncReplacedScene = jest
        .fn()
        .mockResolvedValue({ status: 'sent' });
    });

    it('keeps both when an upgrade’s new file falls short of its target', async () => {
      rows[0] = { ...rows[0], upgradeTo: '2160p' };
      stash.getOrganizerScene = jest.fn((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? { files: [file('f-new', '/lib/new.mkv', 1800, 6e9)] }
            : {
                files: [
                  file('f-old', '/lib/old.mkv', 1805, 3e9, {
                    width: 1280,
                    height: 720,
                  }),
                ],
              },
        ),
      );
      await replace();
      // 1080p is better than the old 720p, but not the 2160p asked for.
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
      expect(outcome().detail).toContain('not the 2160p the upgrade was for');
    });

    it('takes an upgrade Find missing asked for at its own target, not the rules’', async () => {
      rows[0] = { ...rows[0], upgradeTo: '2160p' };
      stash.getOrganizerScene = jest.fn((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? {
                files: [
                  file('f-new', '/lib/new.mkv', 1800, 9e9, {
                    width: 3840,
                    height: 2160,
                  }),
                ],
              }
            : { files: [file('f-old', '/lib/old.mkv', 1805, 3e9)] },
        ),
      );
      // Better copies' own cap on new copies doesn't apply to an upgrade.
      prisma.smallerCopySettings.findUnique.mockResolvedValue({
        oldCopy,
        targetResolution: '1080p',
        minSavingsPercent: 10,
        maxNewGbPerHour: 8,
        studioNames: [],
      });
      await replace();
      // A 2160p file for a 1080p one at a 1080p target: an upgrade, so swapped.
      expect(stash.mergeScenes).toHaveBeenCalled();
    });

    it('has Stash make previews for the scene that stays, once its file is the new one', async () => {
      stash.startLibraryTask = jest.fn().mockResolvedValue('9');
      await replace();
      expect(stash.startLibraryTask).toHaveBeenCalledWith(config, 'generate', [
        '12',
      ]);
    });

    it('adds the space given back to the running total', async () => {
      await replace();

      expect(prisma.smallerCopySettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: {
            savedBytes: { increment: 7e9 },
            replacedCount: { increment: 1 },
          },
        }),
      );
    });

    it('still replaces when the total can’t be saved', async () => {
      prisma.smallerCopySettings.upsert.mockRejectedValue(new Error('db'));

      await replace();

      expect(outcome().outcome).toBe('replaced');
    });

    it('says which old file is left when it can’t be deleted, not that both are kept', async () => {
      stash.removeExtraFile = jest
        .fn()
        .mockRejectedValue(new Error('permission denied'));
      await replace();

      expect(outcome().outcome).toBe('kept-both');
      expect(outcome().detail.startsWith('Couldn’t delete /lib/old.mkv')).toBe(
        true,
      );
      expect(outcome().detail).toContain('permission denied');
      // Said in Activity too, before any long list of what was deleted.
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'partial',
          detail: expect.stringMatching(
            /^Kept [^\n]+\nCouldn’t delete \/lib\/old\.mkv/,
          ) as unknown,
        }),
      );
      // Still the scene that stays, with previews for it.
      expect(row().stashSceneId).toBe('12');
      expect(prisma.smallerCopySettings.upsert).not.toHaveBeenCalled();
    });

    it('leaves the old copy alone once you answered for the download on Downloads', async () => {
      row().reviewedAt = new Date();
      await replace();
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
    });

    it('leaves the old copy alone while an answer on Downloads is still being applied', async () => {
      // A slow answer: its claim in the database may have lapsed, but this
      // server is still applying it.
      (service as unknown as { answering: Set<string> }).answering.add('h1');
      await replace();
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
      expect(row().reviewedAt).toBeNull();
    });

    it('leaves the old copy alone while a delete you started is unfinished', async () => {
      row().reviewAnswer = 'wrong-delete';
      await replace();
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(row().reviewedAt).toBeNull();
    });

    it('marks the download checked as it takes the old copy’s place', async () => {
      await replace();
      expect(row().reviewedAt).toEqual(expect.any(Date));
    });

    it('gives the claim back when the merge fails, so it can still be answered', async () => {
      stash.mergeScenes.mockRejectedValueOnce(new Error('Stash said no'));
      await replace();
      expect(row().reviewedAt).toBeNull();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
    });

    it('marks a download Stash put on the old copy’s scene as checked', async () => {
      await (
        service as unknown as {
          replaceOldCopy: (
            c: unknown,
            r: DownloadHandoff,
            s: string,
            p: string,
          ) => Promise<void>;
        }
      ).replaceOldCopy(config, row(), '12', '/lib/new.mkv');
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(row().reviewedAt).toEqual(expect.any(Date));
    });

    it('merges the new scene into the old one and deletes the old file', async () => {
      await replace();

      expect(stash.mergeScenes).toHaveBeenCalledWith(config, ['88'], '12');
      expect(stash.removeExtraFile).toHaveBeenCalledWith(
        config,
        '12',
        'f-new',
        'f-old',
      );
      expect(row().stashSceneId).toBe('12');
      expect(outcome()).toMatchObject({ outcome: 'replaced', newSize: 2e9 });
      expect(outcome().detail).toContain('/lib/old.mkv');
      // The tried list says the same.
      expect(prisma.smallerCopyTry.updateMany).toHaveBeenCalledWith({
        where: { handoffId: 'h1' },
        data: expect.objectContaining({ outcome: 'replaced' }) as unknown,
      });
      // Whisparr is told straight away, not left showing the scene missing.
      expect(organizer.syncReplacedScene).toHaveBeenCalledWith('12');
      expect(outcome().detail).toContain('Whisparr has the new file');
    });

    it('says how to finish when Whisparr doesn’t take the new file', async () => {
      organizer.syncReplacedScene.mockRejectedValue(
        new Error('Whisparr is down'),
      );
      await replace();
      expect(outcome().outcome).toBe('replaced');
      expect(outcome().detail).toContain('Whisparr is down');
      expect(outcome().detail).toContain('In Stash, not in Whisparr');
    });

    it('asks Whisparr again a few times when it doesn’t take the new file at once', async () => {
      const queued: Array<{ task: () => void; ms: number }> = [];
      service.later = (task, ms) => queued.push({ task, ms });
      organizer.syncReplacedScene
        .mockResolvedValueOnce({
          status: 'failed',
          reason: 'Whisparr still listed the old file.',
        })
        .mockResolvedValueOnce({ status: 'failed', reason: 'Still there.' })
        .mockResolvedValueOnce({ status: 'sent' });
      await replace();
      expect(outcome().detail).toContain('asking again');

      // A minute later: still not; it asks again three minutes after that.
      expect(queued.map((entry) => entry.ms)).toEqual([60_000]);
      queued.shift()!.task();
      await new Promise((resolve) => setImmediate(resolve));
      expect(queued.map((entry) => entry.ms)).toEqual([180_000]);
      queued.shift()!.task();
      await new Promise((resolve) => setImmediate(resolve));

      // Whisparr took it: no more asking.
      expect(organizer.syncReplacedScene).toHaveBeenCalledTimes(3);
      expect(queued).toHaveLength(0);
    });

    it('stops asking, and says why, when Whisparr no longer has the scene', async () => {
      const queued: Array<() => void> = [];
      service.later = (task) => queued.push(task);
      const log = jest.spyOn(Logger.prototype, 'log');
      organizer.syncReplacedScene
        .mockResolvedValueOnce({ status: 'failed', reason: 'Old file listed.' })
        .mockResolvedValueOnce({
          status: 'skipped',
          reason: 'Whisparr doesn’t have this scene.',
        });
      await replace();
      queued.shift()!();
      await new Promise((resolve) => setImmediate(resolve));

      expect(queued).toHaveLength(0);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('Whisparr doesn’t have this scene.'),
      );
      log.mockRestore();
    });

    it('stops asking after a quarter of an hour, leaving it to the daily run', async () => {
      const queued: Array<() => void> = [];
      service.later = (task) => queued.push(task);
      organizer.syncReplacedScene.mockResolvedValue({
        status: 'failed',
        reason: 'Whisparr is down.',
      });
      await replace();
      for (let tries = 0; tries < 10 && queued.length > 0; tries += 1) {
        queued.shift()!();
        await new Promise((resolve) => setImmediate(resolve));
      }
      // Once at the swap, then three more.
      expect(organizer.syncReplacedScene).toHaveBeenCalledTimes(4);
      expect(queued).toHaveLength(0);
    });

    it('doesn’t touch Whisparr when both files stay', async () => {
      oldCopy = 'keep';
      await replace();
      expect(organizer.syncReplacedScene).not.toHaveBeenCalled();
      expect(prisma.smallerCopySettings.upsert).not.toHaveBeenCalled();
    });

    it('keeps both files on the scene when the rules say to keep the old one', async () => {
      oldCopy = 'keep';
      await replace();

      expect(stash.mergeScenes).toHaveBeenCalled();
      expect(stash.removeExtraFile).not.toHaveBeenCalled();
      expect(outcome().outcome).toBe('kept-both');
    });

    it('keeps both, unmerged, when the lengths are far apart', async () => {
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? { files: [file('f-new', '/lib/new.mkv', 600)] }
            : { files: [file('f-old', '/lib/old.mkv', 1800)] },
        ),
      );
      await replace();

      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome().outcome).toBe('kept-both');
      expect(outcome().detail).toContain('10 min');
    });

    it('keeps both when the picture fingerprints say it’s another video', async () => {
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? {
                files: [
                  file('f-new', '/lib/new.mkv', 1800, 2e9, {
                    phash: '0f0f0f0f0f0f0f0f',
                  }),
                ],
              }
            : {
                files: [
                  file('f-old', '/lib/old.mkv', 1800, 9e9, {
                    width: 3840,
                    height: 2160,
                    phash: 'f0f0f0f0f0f0f0f0',
                  }),
                ],
              },
        ),
      );
      await replace();
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
      expect(outcome().detail).toContain('different video');
    });

    it('keeps both when the real file isn’t what the release name promised', async () => {
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? {
                files: [
                  file('f-new', '/lib/new.mkv', 1800, 2e9, {
                    width: 1280,
                    height: 720,
                  }),
                ],
              }
            : {
                files: [
                  file('f-old', '/lib/old.mkv', 1800, 9e9, {
                    width: 3840,
                    height: 2160,
                  }),
                ],
              },
        ),
      );
      await replace();
      expect(stash.mergeScenes).not.toHaveBeenCalled();
      expect(outcome().detail).toContain('720p, not the 1080p');
    });

    it('keeps the new scene when the old one is gone, or the new file reads as 0 s', async () => {
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88' ? { files: [file('f-new', '/lib/new.mkv', 0)] } : null,
        ),
      );
      await replace();
      expect(outcome().detail).toContain('old scene is gone');

      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve({
          files: [
            file(
              `f-${id}`,
              id === '88' ? '/lib/new.mkv' : '/lib/old.mkv',
              id === '88' ? 0 : 1800,
            ),
          ],
        }),
      );
      await replace();
      expect(outcome().detail).toContain('0 seconds');
      expect(stash.mergeScenes).not.toHaveBeenCalled();
    });

    it('keeps both, saying why, when Stash fails partway', async () => {
      stash.mergeScenes.mockRejectedValue(new Error('Stash said no'));
      await replace();

      expect(stash.removeExtraFile).not.toHaveBeenCalled();
      expect(outcome()).toMatchObject({ outcome: 'kept-both' });
      expect(outcome().detail).toContain('Stash said no');
    });
  });

  it('knows which releases SABnzbd failed before, whatever their case or spacing', async () => {
    rows.push(
      handoff({
        id: 'h1',
        releaseTitle: 'BangBus.25.06.11  XXX.1080p',
        status: 'failed',
        error: `${SAB_DOWNLOAD_FAILED} RAR files failed to verify.`,
      }),
      // Failed while being brought in, not in SABnzbd: the release is fine.
      handoff({
        id: 'h2',
        releaseTitle: 'Fine.Release.1080p',
        status: 'failed',
        error: 'No destination is set, so it was left in SABnzbd’s folder.',
      }),
      handoff({
        id: 'h3',
        releaseTitle: 'Other.Release.1080p',
        status: 'imported',
      }),
    );
    const failed = await service.failedReleases([
      'bangbus.25.06.11 XXX.1080p',
      'Fine.Release.1080p',
      'Other.Release.1080p',
    ]);
    expect([...failed]).toEqual([
      ['bangbus.25.06.11 xxx.1080p', 'RAR files failed to verify.'],
    ]);
    expect(releaseKeyOf('  BangBus.25.06.11\tXXX.1080p ')).toBe(
      'bangbus.25.06.11 xxx.1080p',
    );
    await expect(service.failedReleases([])).resolves.toEqual(new Map());
  });

  it('stops watching one download when asked, touching nothing else', async () => {
    rows.push(handoff({ id: 'h1' }));
    await expect(service.ignore('h1')).resolves.toMatchObject({
      status: 'ignored',
    });
    expect(sabnzbd.history).not.toHaveBeenCalled();
  });

  describe('holding a download back', () => {
    const hold = (knownPath: boolean) =>
      (
        service as unknown as {
          holdForCheck: (
            c: unknown,
            r: DownloadHandoff,
            s: string,
            p: string,
            why: string,
            v: Record<string, string | null>,
            k: boolean,
          ) => Promise<void>;
        }
      ).holdForCheck(
        {},
        row(),
        '77',
        '/library/renamed.mkv',
        'Length is far off.',
        { verdict: 'held' },
        knownPath,
      );

    beforeEach(() => {
      rows.push(handoff({ id: 'h1', status: 'completed' }));
    });

    it('saves where the file is before it takes the link off', async () => {
      prisma.downloadHandoff.update
        .mockImplementationOnce(
          ({ data }: { data: Partial<DownloadHandoff> }) => {
            Object.assign(row(), data);
            return Promise.resolve({ ...row() });
          },
        )
        .mockRejectedValueOnce(new Error('database went away'));
      await expect(hold(true)).rejects.toThrow('database went away');
      expect(organizer.unlinkDownloadedScene).toHaveBeenCalled();
      // A retry starts from the file's new path and scene.
      expect(row()).toMatchObject({
        finalPath: '/library/renamed.mkv',
        stashSceneId: '77',
      });
    });

    it('keeps the link when where the file is isn’t known', async () => {
      await hold(false);
      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ status: 'imported', verdict: 'held' });
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.stringContaining('link to the wanted scene was kept'),
        }),
      );
    });
  });

  describe('checking a download that may be the wrong scene', () => {
    const imported = (overrides: Partial<DownloadHandoff> = {}) =>
      handoff({
        id: 'h1',
        status: 'imported',
        stashSceneId: '77',
        finishedAt: new Date(),
        ...overrides,
      });

    beforeEach(() => {
      // The download is still on its Stash scene.
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/x.mkv' }],
      });
    });

    it('relinks one the catalog called another scene when you say it is the wanted one', async () => {
      rows.push(
        imported({
          verdict: 'different',
          actualSceneId: 'fdb-other',
          actualTitle: 'Pool Day',
        }),
      );

      await service.review('h1', 'right');

      expect(organizer.unlinkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-other',
      });
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
      expect(row()).toMatchObject({
        verdict: 'confirmed',
        actualSceneId: null,
        reviewedAt: expect.any(Date) as unknown,
      });
    });

    it('links a held download when you say it’s right', async () => {
      rows.push(imported({ verdict: 'held' }));
      await service.review('h1', 'right');
      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
    });

    it('takes the wanted scene’s link off one you say is wrong, and remembers the release', async () => {
      rows.push(imported({ verdict: 'unconfirmed' }));

      await service.review('h1', 'wrong');

      expect(organizer.unlinkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
      expect(stash.deleteScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ verdict: 'different', stashSceneId: '77' });
      const failed = await service.failedReleases(
        [row().releaseTitle],
        'fdb-scene-1',
      );
      expect(failed.size).toBe(1);
    });

    it('follows a download Stash moved to a new scene and answers there', async () => {
      rows.push(
        imported({
          verdict: 'different',
          actualSceneId: 'fdb-other',
          stashFileId: 'f1',
          finalPath: '/library/x.mkv',
        }),
      );
      // Its saved scene is gone; Stash has the same file at a new path, on
      // a scene of its own.
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? { id: '88', files: [{ id: 'f1', path: '/library/moved/x.mkv' }] }
            : null,
        ),
      );
      stash.fileInStash.mockResolvedValue('/library/moved/x.mkv');
      stash.sceneIdsForPaths.mockResolvedValue(['88']);

      await service.review('h1', 'right');

      expect(stash.sceneIdsForPaths).toHaveBeenCalledWith(
        expect.anything(),
        ['/library/moved/x.mkv'],
        true,
      );
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('88', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
      expect(row()).toMatchObject({
        verdict: 'confirmed',
        stashSceneId: '88',
        finalPath: '/library/moved/x.mkv',
      });
    });

    it('takes a download deleted from Stash off the list when you say it’s wrong', async () => {
      rows.push(
        imported({
          verdict: 'different',
          actualSceneId: 'fdb-other',
          stashFileId: 'f1',
          finalPath: '/library/x.mkv',
        }),
      );
      stash.getOrganizerScene.mockResolvedValue(null);
      stash.fileInStash.mockResolvedValue(null);

      await service.review('h1', 'wrong');

      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({
        verdict: 'different',
        stashSceneId: null,
        clearedAt: expect.any(Date) as unknown,
        reviewedAt: expect.any(Date) as unknown,
      });
      const failed = await service.failedReleases(
        [row().releaseTitle],
        'fdb-scene-1',
      );
      expect(failed.size).toBe(1);
    });

    it('takes a download deleted from Stash off the list when you say it’s right', async () => {
      rows.push(
        imported({ verdict: 'held', stashFileId: 'f1', finalPath: '/x.mkv' }),
      );
      stash.getOrganizerScene.mockResolvedValue(null);
      stash.fileInStash.mockResolvedValue(null);

      await service.review('h1', 'right');

      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({
        verdict: 'confirmed',
        stashSceneId: null,
        clearedAt: expect.any(Date) as unknown,
      });
    });

    it('changes nothing when Stash can’t be asked where the download is', async () => {
      rows.push(imported({ verdict: 'different', finalPath: '/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue(null);
      stash.sceneIdsForPaths.mockRejectedValue(new Error('Stash is down'));

      await expect(service.review('h1', 'wrong')).rejects.toThrow(
        'couldn’t say where the download is now',
      );
      expect(row()).toMatchObject({ stashSceneId: '77', reviewedAt: null });
    });

    it('takes the wanted link off the scene it was on when it’s gone but the scene stays', async () => {
      rows.push(
        imported({
          verdict: 'unconfirmed',
          stashFileId: 'f1',
          finalPath: '/x.mkv',
        }),
      );
      // Its file is deleted; its scene stays with another file.
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f9', path: '/other.mkv' }],
      });
      stash.fileInStash.mockResolvedValue(null);

      await service.review('h1', 'wrong');

      expect(organizer.unlinkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
      expect(row()).toMatchObject({
        verdict: 'different',
        stashSceneId: null,
        clearedAt: expect.any(Date) as unknown,
      });
    });

    it('leaves a download merged into a scene with other files alone', async () => {
      rows.push(
        imported({
          verdict: 'different',
          stashFileId: 'f1',
          finalPath: '/x.mkv',
        }),
      );
      stash.getOrganizerScene.mockImplementation((_c: unknown, id: string) =>
        Promise.resolve(
          id === '88'
            ? {
                id: '88',
                files: [
                  { id: 'f0', path: '/library/old.mkv' },
                  { id: 'f1', path: '/x.mkv' },
                ],
              }
            : null,
        ),
      );
      stash.fileInStash.mockResolvedValue('/x.mkv');
      stash.sceneIdsForPaths.mockResolvedValue(['88']);

      await expect(service.review('h1', 'right')).rejects.toThrow(
        'merged into Stash scene 88',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ stashSceneId: '77', reviewedAt: null });
    });

    it('deletes the file when you say it’s wrong and to delete it', async () => {
      rows.push(imported({ verdict: 'held', finalPath: '/library/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/x.mkv' }],
      });

      await service.review('h1', 'wrong-delete');

      // Held, so never linked: nothing to take off.
      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      expect(stash.deleteScene).toHaveBeenCalledWith(
        expect.anything(),
        '77',
        true,
      );
      expect(row()).toMatchObject({
        verdict: 'different',
        stashSceneId: null,
        clearedAt: expect.any(Date) as unknown,
      });
    });

    it('removes only the download’s file when its scene holds others too', async () => {
      rows.push(
        imported({ verdict: 'unconfirmed', finalPath: '/library/new.mkv' }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'old', path: '/library/old.mkv' },
          { id: 'new', path: '/library/new.mkv' },
        ],
      });
      await service.review('h1', 'wrong-delete');
      expect(stash.deleteScene).not.toHaveBeenCalled();
      expect(stash.removeExtraFile).toHaveBeenCalledWith(
        expect.anything(),
        '77',
        'old',
        'new',
      );
      // The scene stays with its other file, so its link stays too.
      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ verdict: 'different', stashSceneId: '77' });
    });

    it('deletes nothing when the scene’s file isn’t the download any more', async () => {
      const onDisk = path.join(destination, 'x.mkv');
      await fs.mkdir(destination, { recursive: true });
      await fs.writeFile(onDisk, 'video');
      rows.push(imported({ verdict: 'held', finalPath: onDisk }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/other.mkv' }],
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'nothing was deleted',
      );
      expect(stash.deleteScene).not.toHaveBeenCalled();
      // The claim was given back, so it can be answered again.
      expect(row()).toMatchObject({ reviewedAt: null, verdict: 'held' });
    });

    it('takes the wanted link off even when an earlier answer linked it halfway', async () => {
      rows.push(imported({ verdict: 'held' }));
      await service.review('h1', 'wrong');
      expect(organizer.unlinkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
    });

    it('deletes nothing when the only file differs from the download just in case', async () => {
      const onDisk = path.join(destination, 'x.mkv');
      await fs.mkdir(destination, { recursive: true });
      await fs.writeFile(onDisk, 'video');
      rows.push(imported({ verdict: 'held', finalPath: onDisk }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: path.join(destination, 'X.mkv') }],
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'nothing was deleted',
      );
      expect(stash.deleteScene).not.toHaveBeenCalled();
    });

    it('links the wanted scene again when you say an unconfirmed one is right', async () => {
      rows.push(imported({ verdict: 'unconfirmed' }));
      await service.review('h1', 'right');
      expect(organizer.linkDownloadedScene).toHaveBeenCalledWith('77', {
        provider: 'FANSDB',
        sceneId: 'fdb-scene-1',
      });
    });

    it('finishes a delete whose file an earlier try already removed', async () => {
      rows.push(
        imported({
          verdict: 'unconfirmed',
          finalPath: path.join(destination, 'already-gone.mkv'),
          // An earlier try set out to delete this file.
          reviewAnswer: 'wrong-delete',
          reviewFileId: 'gone',
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'old', path: '/library/old.mkv' }],
      });
      await service.review('h1', 'wrong-delete');
      expect(stash.removeExtraFile).not.toHaveBeenCalled();
      expect(stash.deleteScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ verdict: 'different', stashSceneId: '77' });
    });

    it('doesn’t count a file as deleted when no delete was started for it', async () => {
      rows.push(
        imported({
          verdict: 'unconfirmed',
          finalPath: path.join(destination, 'moved-away.mkv'),
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'old', path: '/library/old.mkv' }],
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'nothing was deleted',
      );
      expect(row()).toMatchObject({ reviewedAt: null, verdict: 'unconfirmed' });
    });

    it('finishes deleting the file it picked, renamed since, on a second try', async () => {
      rows.push(imported({ verdict: 'held', finalPath: '/library/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'f1', path: '/library/old.mkv' },
          { id: 'f2', path: '/library/x.mkv' },
        ],
      });
      stash.removeExtraFile.mockImplementationOnce(() => {
        throw new Error('Stash went away');
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'Stash went away',
      );
      expect(row()).toMatchObject({
        reviewAnswer: 'wrong-delete',
        reviewFileId: 'f2',
      });
      // Renamed in Stash before the second try: the old path is gone.
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'f1', path: '/library/old.mkv' },
          { id: 'f2', path: '/library/Studio/Renamed.mkv' },
        ],
      });
      await service.review('h1', 'wrong-delete');
      expect(stash.removeExtraFile).toHaveBeenLastCalledWith(
        expect.anything(),
        '77',
        'f1',
        'f2',
      );
      expect(row()).toMatchObject({ verdict: 'different' });
    });

    it('only finishes a delete it started, not another answer', async () => {
      rows.push(imported({ verdict: 'held', finalPath: '/library/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'f1', path: '/library/old.mkv' },
          { id: 'f2', path: '/library/x.mkv' },
        ],
      });
      // The file is taken off, then noting the answer fails.
      prisma.downloadHandoff.updateMany.mockImplementationOnce(
        prisma.downloadHandoff.updateMany.getMockImplementation()!,
      );
      stash.removeExtraFile.mockImplementationOnce(() => {
        throw new Error('Stash went away');
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'Stash went away',
      );
      expect(row()).toMatchObject({
        reviewedAt: null,
        reviewAnswer: 'wrong-delete',
      });
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'again to finish',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
    });

    it('refuses an answer read before a delete was started', async () => {
      rows.push(imported({ verdict: 'held', reviewAnswer: 'wrong-delete' }));
      // Read just before another tab started deleting it.
      prisma.downloadHandoff.findUnique.mockResolvedValueOnce({
        ...row(),
        reviewAnswer: null,
        reviewFileId: null,
        requestedBy: null,
      });
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'being checked',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
    });

    it('changes nothing in Stash once another answer took its claim', async () => {
      rows.push(imported({ verdict: 'held' }));
      const real = prisma.downloadHandoff.updateMany.getMockImplementation()!;
      prisma.downloadHandoff.updateMany.mockImplementationOnce(
        (args: never) => {
          const result = real(args);
          // Claimed; then the claim lapses and another answer takes it.
          row().reviewClaimedAt = new Date(Date.now() + 1000);
          return result;
        },
      );
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'another answer took over',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
    });

    it('doesn’t link the wanted scene once another answer took over after the unlink', async () => {
      rows.push(
        imported({
          verdict: 'different',
          actualSceneId: 'fdb-other',
          actualTitle: 'Pool Day',
        }),
      );
      organizer.unlinkDownloadedScene.mockImplementationOnce(() => {
        // Meanwhile, the claim lapsed and another answer took it.
        row().reviewClaimedAt = new Date(Date.now() + 1000);
        return Promise.resolve();
      });
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'another answer took over',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
    });

    it('doesn’t write over an answer that took over after its claim lapsed', async () => {
      rows.push(imported({ verdict: 'held' }));
      organizer.linkDownloadedScene.mockImplementationOnce(() => {
        // Meanwhile, the claim lapsed and another answer took it.
        row().reviewClaimedAt = new Date(Date.now() + 1000);
        return Promise.resolve();
      });
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'another answer took over',
      );
      expect(row()).toMatchObject({ reviewedAt: null, verdict: 'held' });
    });

    it('doesn’t count a file moved to another scene as deleted', async () => {
      rows.push(
        imported({
          verdict: 'held',
          reviewAnswer: 'wrong-delete',
          reviewFileId: 'f2',
        }),
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/old.mkv' }],
      });
      stash.fileInStash.mockResolvedValue('/library/Other/x.mkv');
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'still in Stash',
      );
      expect(row()).toMatchObject({ reviewedAt: null });
      // Stash can't say: not counted either.
      stash.fileInStash.mockRejectedValue(new Error('Stash is down'));
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'couldn’t say',
      );
    });

    it('deletes the download by its saved file id, not another file at its old path', async () => {
      rows.push(
        imported({
          verdict: 'held',
          finalPath: '/library/x.mkv',
          stashFileId: 'f1',
        }),
      );
      // Renamed by Stash; another file took the old path.
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'f1', path: '/library/Studio/Renamed.mkv' },
          { id: 'f2', path: '/library/x.mkv' },
        ],
      });
      await service.review('h1', 'wrong-delete');
      expect(stash.removeExtraFile).toHaveBeenCalledWith(
        expect.anything(),
        '77',
        'f2',
        'f1',
      );
    });

    it('finishes a delete that went through when only writing it down failed', async () => {
      rows.push(imported({ verdict: 'held', finalPath: '/library/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [
          { id: 'f1', path: '/library/old.mkv' },
          { id: 'f2', path: '/library/x.mkv' },
        ],
      });
      // The file goes; noting the answer then fails.
      const real = prisma.downloadHandoff.updateMany.getMockImplementation()!;
      let writes = 0;
      prisma.downloadHandoff.updateMany.mockImplementation((args: never) => {
        const data = (args as { data: { reviewedAt?: unknown } }).data;
        if (data.reviewedAt && writes++ === 0) {
          return Promise.reject(new Error('database went away'));
        }
        return real(args);
      });
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'database went away',
      );
      expect(stash.removeExtraFile).toHaveBeenCalledTimes(1);
      // Another answer is refused; finishing the delete doesn't delete again.
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'again to finish',
      );
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f1', path: '/library/old.mkv' }],
      });
      await service.review('h1', 'wrong-delete');
      expect(stash.removeExtraFile).toHaveBeenCalledTimes(1);
      expect(row()).toMatchObject({
        verdict: 'different',
        reviewedAt: expect.any(Date) as unknown,
      });
    });

    it('finishes a delete whose scene is already gone', async () => {
      rows.push(
        imported({
          verdict: 'held',
          reviewAnswer: 'wrong-delete',
          reviewFileId: 'f1',
        }),
      );
      stash.getOrganizerScene.mockResolvedValue(null);
      await service.review('h1', 'wrong-delete');
      expect(stash.deleteScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ stashSceneId: null });
    });

    it('refuses a second answer once one was given', async () => {
      rows.push(imported({ verdict: 'held' }));
      await service.review('h1', 'right');
      await expect(service.review('h1', 'wrong-delete')).rejects.toThrow(
        'already been checked',
      );
      expect(stash.deleteScene).not.toHaveBeenCalled();
    });

    it('refuses an answer while another is being applied, and lets a lapsed claim go', async () => {
      rows.push(imported({ verdict: 'held', reviewClaimedAt: new Date() }));
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'being checked',
      );
      // A claim stranded long ago (its give-back failed) no longer blocks.
      row().reviewClaimedAt = new Date(Date.now() - 10 * 60_000);
      await service.review('h1', 'right');
      expect(row()).toMatchObject({
        verdict: 'confirmed',
        reviewClaimedAt: null,
        reviewAnswer: null,
        reviewFileId: null,
        requestedBy: null,
        reviewedAt: expect.any(Date) as unknown,
      });
    });

    it('gives the claim back when the change in Stash fails', async () => {
      rows.push(imported({ verdict: 'held' }));
      organizer.linkDownloadedScene.mockRejectedValueOnce(new Error('down'));
      await expect(service.review('h1', 'right')).rejects.toThrow('down');
      expect(row()).toMatchObject({
        reviewedAt: null,
        reviewClaimedAt: null,
        verdict: 'held',
      });
      // Answered again straight away: no lapsed claim to wait for.
      await service.review('h1', 'right');
      expect(row()).toMatchObject({ verdict: 'confirmed' });
    });

    it('refuses a second answer while this server is still applying the first, claim lapsed or not', async () => {
      rows.push(imported({ verdict: 'held' }));
      let finish!: () => void;
      organizer.linkDownloadedScene.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const first = service.review('h1', 'right');
      await new Promise((resolve) => setImmediate(resolve));
      // Stash is slow: the claim in the database looks lapsed to a second
      // answer (put back before the first one finishes).
      const claimedAt = row().reviewClaimedAt;
      row().reviewClaimedAt = new Date(Date.now() - 10 * 60_000);
      await expect(service.review('h1', 'wrong')).rejects.toThrow(
        'being checked',
      );
      expect(organizer.unlinkDownloadedScene).not.toHaveBeenCalled();
      row().reviewClaimedAt = claimedAt;
      finish();
      await first;
    });

    it('changes no link once the download has left its Stash scene', async () => {
      rows.push(imported({ verdict: 'held', finalPath: '/library/x.mkv' }));
      stash.getOrganizerScene.mockResolvedValue({
        id: '77',
        files: [{ id: 'f9', path: '/library/someone-else.mkv' }],
      });
      await expect(service.review('h1', 'right')).rejects.toThrow(
        'isn’t on its Stash scene',
      );
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ reviewedAt: null, reviewClaimedAt: null });
    });

    it('refuses a download added in SABnzbd by hand', async () => {
      rows.push(imported({ source: 'sabnzbd-manual', sceneId: null }));
      await expect(service.review('h1', 'wrong')).rejects.toThrow(
        'Only a download brought in for a scene',
      );
    });
  });

  describe('retry', () => {
    beforeEach(() => {
      // The check it starts is run by hand here.
      service.watch = jest.fn().mockResolvedValue(undefined);
    });

    it('looks for a download that couldn’t be moved in SABnzbd’s history again', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'failed',
          error: 'Something is already at …',
          attempts: 2,
          finishedAt: new Date(),
        }),
      );
      await write(
        path.join(sabFolder, 'Jane.Doe.Beach.Day.1080p', 'Jane.mkv'),
        500,
      );
      sabnzbd.history.mockResolvedValue([historyEntry()]);

      await expect(service.retry('h1')).resolves.toMatchObject({
        status: 'sent',
        error: null,
      });
      expect(service.watch).toHaveBeenCalled();
      await service.checkOpen();
      expect(row()).toMatchObject({ status: 'imported', stashSceneId: '77' });
      expect(await exists(path.join(destination, 'Jane.mkv'))).toBe(true);
    });

    it('says to find another release when SABnzbd no longer has the download', async () => {
      rows.push(handoff({ id: 'h1', status: 'failed', error: 'Aborted' }));
      sabnzbd.history.mockResolvedValue([]);
      sabnzbd.queue.mockResolvedValue([]);

      await expect(service.retry('h1')).rejects.toThrow(
        'SABnzbd doesn’t have this download any more',
      );
      expect(row().status).toBe('failed');
      expect(service.watch).not.toHaveBeenCalled();
    });

    it('says to find another release when SABnzbd couldn’t download it, though its history still lists it', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'failed',
          error:
            'SABnzbd couldn’t download it: Aborted, unwanted extension detected.',
        }),
      );
      // SABnzbd keeps failed jobs: watching again would only fail again.
      sabnzbd.jobs.mockResolvedValue({
        queue: [],
        history: [historyEntry({ status: 'Failed' })],
      });

      await expect(service.retry('h1')).rejects.toThrow(
        'SABnzbd couldn’t download this release (Aborted, unwanted extension detected), so trying it again would fail the same way.',
      );
      expect(row().status).toBe('failed');
      expect(service.watch).not.toHaveBeenCalled();
    });

    it('asks SABnzbd for the download by its id, not just the latest page', async () => {
      rows.push(handoff({ id: 'h1', status: 'failed', error: 'Aborted' }));
      // Too far back for the latest page, but SABnzbd still has it.
      sabnzbd.history.mockResolvedValue([]);
      sabnzbd.jobs.mockResolvedValueOnce({
        queue: [],
        history: [historyEntry({ status: 'Failed' })],
      });

      await expect(service.retry('h1')).resolves.toMatchObject({
        status: 'sent',
      });
      expect(sabnzbd.jobs).toHaveBeenCalledWith(expect.anything(), [
        'SABnzbd_nzo_ours',
      ]);
    });

    it('waits for Stash again for one already moved', async () => {
      rows.push(
        handoff({
          id: 'h1',
          status: 'failed',
          finalPath: path.join(destination, 'Jane.mkv'),
          attempts: 5,
          // Given up on after a week of a busy Stash.
          stashWaitSince: new Date(Date.now() - 8 * 24 * 3600_000),
        }),
      );
      await expect(service.retry('h1')).resolves.toMatchObject({
        status: 'completed',
      });
      expect(row().attempts).toBe(0);
      // The week starts again, rather than failing it at once.
      expect(row().stashWaitSince).toBeNull();
    });

    it('leaves anything that hasn’t failed as it is', async () => {
      rows.push(handoff({ id: 'h1', status: 'imported' }));
      await expect(service.retry('h1')).resolves.toMatchObject({
        status: 'imported',
      });
      expect(prisma.downloadHandoff.update).not.toHaveBeenCalled();
      await expect(service.retry('nope')).rejects.toThrow('isn’t listed');
    });
  });

  describe('downloads added in SABnzbd by hand', () => {
    const manualFolder = () => path.join(sabFolder, 'Manual.Release');
    const manualVideo = () => path.join(manualFolder(), 'Manual.Release.mkv');
    const manualEntry = (overrides: Partial<SabnzbdHistoryEntry> = {}) =>
      historyEntry({
        nzoId: 'SABnzbd_nzo_manual',
        name: 'Manual.Release',
        storage: '/downloads/complete/stashboard-downloads/Manual.Release',
        completedAt: new Date(),
        ...overrides,
      });
    const manualRows = () =>
      rows.filter((entry) => entry.source === 'sabnzbd-manual');

    beforeEach(() => {
      settings.sabManualJobs = true;
      settings.sabManualSince = new Date(Date.now() - 3600_000);
      organizer.identifyNewScenes = jest.fn().mockResolvedValue({
        linked: [],
        matched: ['77'],
        proposed: [],
        byName: [],
        left: [],
      });
      organizer.placeInSceneFolder.mockResolvedValue({
        to: path.join(destination, 'Studio', 'Manual', 'Manual.mkv'),
        reason: null,
      });
    });

    it('picks up a finished one, moves it in, identifies it and tidies SABnzbd’s folder', async () => {
      await write(manualVideo(), 5_000);
      await write(path.join(manualFolder(), 'Manual.Release.nfo'));
      sabnzbd.history.mockResolvedValue([manualEntry()]);

      await service.checkOpen();

      expect(manualRows()).toHaveLength(1);
      const [adopted] = manualRows();
      expect(adopted).toMatchObject({
        nzoId: 'SABnzbd_nzo_manual',
        sceneId: null,
        provider: null,
        releaseTitle: 'Manual.Release',
        status: 'imported',
        stashSceneId: '77',
        sabPath: '/downloads/complete/stashboard-downloads/Manual.Release',
        finalPath: path.join(destination, 'Studio', 'Manual', 'Manual.mkv'),
      });
      const placed = path.join(destination, 'Manual.Release.mkv');
      expect(await exists(placed)).toBe(true);
      // SABnzbd's folder for it is only leftovers now: gone.
      expect(await exists(manualFolder())).toBe(false);
      // No catalog scene was asked for, so it's identified, not linked.
      expect(organizer.linkDownloadedScene).not.toHaveBeenCalled();
      expect(organizer.identifyNewScenes).toHaveBeenCalledWith(['77'], {
        trustNames: true,
      });
      expect(organizer.placeInSceneFolder).toHaveBeenCalledWith(
        '77',
        placed,
        destination,
      );
      expect(stash.startLibraryTask).toHaveBeenCalledWith(
        expect.anything(),
        'generate',
        ['77'],
      );
      const titles = activity.record.mock.calls.map(
        ([entry]) => (entry as { title: string }).title,
      );
      expect(titles).toEqual([
        'Picked up “Manual.Release” from SABnzbd',
        'Downloaded “Manual.Release” into your library',
      ]);
      expect(activity.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          detail: expect.stringContaining('Added in SABnzbd'),
        }),
      );
    });

    it('never picks up the same job twice', async () => {
      await write(manualVideo(), 5_000);
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      await service.checkOpen();
      await service.checkOpen();
      expect(prisma.downloadHandoff.create).toHaveBeenCalledTimes(1);
      expect(manualRows()).toHaveLength(1);
    });

    it('treats a job picked up meanwhile (same id) as already done', async () => {
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      prisma.downloadHandoff.create.mockRejectedValueOnce(
        Object.assign(new Error('Unique constraint failed'), {
          code: 'P2002',
        }),
      );
      await expect(
        service.adoptManualJobs({ ...settings } as never),
      ).resolves.toBe(0);
    });

    it('leaves Stashboard’s own downloads to be linked to their scene', async () => {
      rows.push(handoff({ id: 'h1' }));
      await write(
        path.join(sabFolder, 'Jane.Doe.Beach.Day.1080p', 'Jane.mkv'),
        500,
      );
      sabnzbd.history.mockResolvedValue([
        historyEntry({ completedAt: new Date() }),
      ]);
      await service.checkOpen();
      expect(manualRows()).toHaveLength(0);
      expect(row()).toMatchObject({ status: 'imported', source: 'stashboard' });
      expect(organizer.linkDownloadedScene).toHaveBeenCalled();
      expect(organizer.identifyNewScenes).not.toHaveBeenCalled();
    });

    it('leaves failed, unfinished, other-category and older jobs alone', async () => {
      const old = new Date(Date.now() - 2 * 3600_000);
      sabnzbd.history.mockResolvedValue([
        manualEntry({ nzoId: 'a', status: 'Failed', failMessage: 'CRC' }),
        manualEntry({ nzoId: 'b', status: 'Extracting' }),
        manualEntry({ nzoId: 'c', status: 'Verifying' }),
        manualEntry({ nzoId: 'd', category: 'xxx' }),
        manualEntry({ nzoId: 'e', completedAt: old }),
        manualEntry({ nzoId: 'f', completedAt: null }),
        manualEntry({ nzoId: 'g', storage: null }),
      ]);
      await write(manualVideo(), 5_000);
      await service.checkOpen();
      expect(prisma.downloadHandoff.create).not.toHaveBeenCalled();
      expect(await exists(manualVideo())).toBe(true);
    });

    it('starts from the last day on its first run, and remembers that', async () => {
      settings.sabManualSince = null;
      const recent = manualEntry({
        nzoId: 'recent',
        completedAt: new Date(Date.now() - 2 * 3600_000),
      });
      const old = manualEntry({
        nzoId: 'old',
        name: 'Old.Release',
        storage: '/downloads/complete/stashboard-downloads/Old.Release',
        completedAt: new Date(Date.now() - 30 * 3600_000),
      });
      sabnzbd.history.mockResolvedValue([recent, old]);
      await write(manualVideo(), 5_000);
      await write(path.join(sabFolder, 'Old.Release', 'Old.mkv'), 5_000);

      const before = Date.now();
      await service.checkOpen();

      const since = settings.sabManualSince as Date;
      expect(since).toBeInstanceOf(Date);
      expect(since.getTime()).toBeGreaterThanOrEqual(before - 24 * 3600_000);
      expect(since.getTime()).toBeLessThanOrEqual(Date.now() - 24 * 3600_000);
      expect(manualRows().map((entry) => entry.nzoId)).toEqual(['recent']);
      expect(await exists(path.join(sabFolder, 'Old.Release', 'Old.mkv'))).toBe(
        true,
      );
    });

    it('does nothing with the option off, or with Finished downloads off', async () => {
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      settings.sabManualJobs = false;
      await service.checkOpen();
      settings.sabManualJobs = true;
      settings.enabled = false;
      await service.checkOpen();
      expect(sabnzbd.history).not.toHaveBeenCalled();
      expect(prisma.downloadHandoff.create).not.toHaveBeenCalled();
    });

    it('takes nothing when the category shares SABnzbd’s completed folder, saying so once', async () => {
      sabnzbd.categoryFolders.mockResolvedValue({
        completed: '/downloads/complete',
        category: '/downloads/complete',
        found: true,
        ownFolder: false,
        jobFolders: true,
      });
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      await write(manualVideo(), 5_000);
      await service.checkOpen();
      await service.checkOpen();
      expect(prisma.downloadHandoff.create).not.toHaveBeenCalled();
      expect(await exists(manualVideo())).toBe(true);
      expect(activity.record).toHaveBeenCalledTimes(1);
      expect(activity.record).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Can’t bring in downloads added in SABnzbd',
          status: 'failed',
        }),
      );
    });

    it('takes the download’s folder when SABnzbd names the video inside it', async () => {
      await write(manualVideo(), 5_000);
      await write(path.join(manualFolder(), 'Manual.Release.nfo'));
      sabnzbd.history.mockResolvedValue([
        manualEntry({
          storage:
            '/downloads/complete/stashboard-downloads/Manual.Release/Manual.Release.mkv',
        }),
      ]);

      await service.checkOpen();

      expect(manualRows()[0]).toMatchObject({
        status: 'imported',
        error: null,
      });
      expect(await exists(path.join(destination, 'Manual.Release.mkv'))).toBe(
        true,
      );
      // Its folder is only leftovers now: gone.
      expect(await exists(manualFolder())).toBe(false);
    });

    it('leaves a video loose in the category’s folder alone', async () => {
      const loose = path.join(sabFolder, 'Loose.mkv');
      await write(loose, 5_000);
      sabnzbd.history.mockResolvedValue([
        manualEntry({
          storage: '/downloads/complete/stashboard-downloads/Loose.mkv',
        }),
      ]);

      await service.checkOpen();

      expect(manualRows()[0]).toMatchObject({ status: 'failed' });
      expect(manualRows()[0].error).toContain('isn’t a download’s own folder');
      expect(await exists(loose)).toBe(true);
    });

    it('never takes the category’s whole folder', async () => {
      // SABnzbd claims the job is the category folder itself.
      sabnzbd.history.mockResolvedValue([
        manualEntry({ storage: '/downloads/complete/stashboard-downloads' }),
      ]);
      await write(manualVideo(), 5_000);
      await service.checkOpen();
      expect(manualRows()[0]).toMatchObject({ status: 'failed' });
      expect(manualRows()[0].error).toContain('isn’t a download’s own folder');
      expect(await exists(manualVideo())).toBe(true);
    });

    it('tries identifying again later when it fails, instead of calling it done', async () => {
      organizer.identifyNewScenes.mockRejectedValue(
        new Error('StashDB is down'),
      );
      await write(manualVideo(), 5_000);
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      await service.checkOpen();
      expect(manualRows()[0]).toMatchObject({
        status: 'completed',
        attempts: 1,
        stashSceneId: '77',
      });
      expect(manualRows()[0].error).toContain(
        'identifying it failed: StashDB is down',
      );

      organizer.identifyNewScenes.mockResolvedValue({
        linked: [],
        matched: ['77'],
        proposed: [],
        byName: [],
        left: [],
      });
      await service.checkOpen();
      expect(manualRows()[0]).toMatchObject({
        status: 'imported',
        error: null,
      });
    });

    it('reads further back in SABnzbd’s history until it passes the cutoff', async () => {
      const recent = Array.from({ length: 200 }, (_, i) =>
        historyEntry({
          nzoId: `SABnzbd_nzo_sent_${i}`,
          status: 'Failed',
          completedAt: new Date(),
        }),
      );
      sabnzbd.history
        .mockResolvedValueOnce(recent)
        .mockResolvedValueOnce([manualEntry()])
        .mockResolvedValue([]);
      await write(manualVideo(), 5_000);
      await service.checkOpen();
      expect(sabnzbd.history).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        'stashboard',
        200,
      );
      expect(manualRows()).toHaveLength(1);
    });

    it('stops reading history once it reaches jobs older than the cutoff', async () => {
      const old = Array.from({ length: 200 }, (_, i) =>
        historyEntry({
          nzoId: `SABnzbd_nzo_old_${i}`,
          completedAt: new Date(Date.now() - 7 * 24 * 3600_000),
        }),
      );
      sabnzbd.history.mockResolvedValue(old);
      await service.checkOpen();
      const manualCalls = sabnzbd.history.mock.calls.filter(
        (call) => (call[2] ?? 0) > 0,
      );
      expect(manualCalls).toHaveLength(0);
      expect(manualRows()).toHaveLength(0);
    });

    it('leaves it unplaced when there’s only a likely match, saying so', async () => {
      organizer.identifyNewScenes.mockResolvedValue({
        linked: [],
        matched: [],
        proposed: ['77'],
        byName: [],
        left: ['77'],
      });
      await write(manualVideo(), 5_000);
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      await service.checkOpen();
      expect(manualRows()[0]).toMatchObject({
        status: 'imported',
        finalPath: path.join(destination, 'Manual.Release.mkv'),
      });
      expect(organizer.placeInSceneFolder).not.toHaveBeenCalled();
      expect(activity.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
          detail: expect.stringContaining('Check these matches'),
        }),
      );
    });

    it('can be tried again after failing', async () => {
      service.watch = jest.fn().mockResolvedValue(undefined);
      rows.push(
        handoff({
          id: 'm1',
          nzoId: 'SABnzbd_nzo_manual',
          source: 'sabnzbd-manual',
          sceneId: null,
          provider: null,
          releaseTitle: 'Manual.Release',
          status: 'failed',
          error: 'No video file in …',
        }),
      );
      sabnzbd.history.mockResolvedValue([manualEntry()]);
      await write(manualVideo(), 5_000);
      await expect(service.retry('m1')).resolves.toMatchObject({
        status: 'sent',
        source: 'sabnzbd-manual',
        sceneId: null,
      });
      await service.checkOpen();
      expect(row('m1')).toMatchObject({ status: 'imported' });
      expect(prisma.downloadHandoff.create).not.toHaveBeenCalled();
    });

    describe('the setting', () => {
      it('shows it, and starts from now when it’s turned on', async () => {
        settings.sabManualJobs = false;
        const before = Date.now();
        const saved = await service.updateSettings({ sabManualJobs: true });
        expect(saved.sabManualJobs).toBe(true);
        expect(Date.parse(saved.sabManualSince!)).toBeGreaterThanOrEqual(
          before,
        );
      });

      it('keeps the cutoff when saved while already on, and when turned off', async () => {
        const since = settings.sabManualSince as Date;
        await service.updateSettings({ importMode: 'copy' });
        expect(settings.sabManualSince).toBe(since);
        const saved = await service.updateSettings({ sabManualJobs: false });
        expect(saved).toMatchObject({
          sabManualJobs: false,
          sabManualSince: since.toISOString(),
        });
      });

      it('starts from now when Finished downloads itself is turned on', async () => {
        settings.enabled = false;
        const before = Date.now();
        await service.updateSettings({ enabled: true });
        expect(
          (settings.sabManualSince as Date).getTime(),
        ).toBeGreaterThanOrEqual(before);
      });
    });
  });
});
