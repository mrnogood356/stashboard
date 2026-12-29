import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import type { DownloadDropIn, DownloadHandoff } from '@prisma/client';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { PrismaService } from '../prisma/prisma.service';
import type { SabnzbdAdapter } from '../providers/sabnzbd/sabnzbd.adapter';
import type { DownloadDropInService } from './download-drop-in.service';
import type { DownloadHandoffService } from './download-handoff.service';
import {
  OPEN_HANDOFF_STATUSES,
  type DropInWatchStatusDto,
} from './download-handoff.model';
import {
  DownloadProcessingService,
  handoffItem,
} from './download-processing.service';
import { oshash } from './oshash.util';
import { videoFrame } from './video-frame.util';

jest.mock('./video-frame.util', () => ({
  ...jest.requireActual<typeof import('./video-frame.util')>(
    './video-frame.util',
  ),
  videoFrame: jest.fn(),
}));

const at = new Date('2026-10-22T10:00:00Z');

function handoff(overrides: Partial<DownloadHandoff> = {}): DownloadHandoff {
  return {
    id: 'h1',
    nzoId: 'SABnzbd_nzo_1',
    client: 'SABNZBD',
    source: 'stashboard',
    sceneId: 'scene-1',
    provider: 'STASHDB',
    releaseTitle: 'Release.1080p',
    status: 'sent',
    sabPath: null,
    finalPath: null,
    stashSceneId: null,
    replacesStashSceneId: null,
    upgradeTo: null,
    stashFileId: null,
    error: null,
    attempts: 0,
    finishedAt: null,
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
    clearedAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

function dropIn(overrides: Partial<DownloadDropIn> = {}): DownloadDropIn {
  return {
    id: 'd1',
    sourcePath: '/sab/complete/stashboard-downloads/Clip.mp4',
    size: BigInt(10),
    status: 'placed',
    finalPath: '/library/Clip.mp4',
    stashSceneId: null,
    error: null,
    attempts: 0,
    finishedAt: null,
    rematchTriedAt: null,
    placePending: false,
    matchedBy: null,
    placedAt: null,
    clearedAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

const watching: DropInWatchStatusDto = {
  state: 'watching',
  reason: null,
  message: null,
  hint: null,
  category: 'stashboard',
  folder: '/sab/complete/stashboard-downloads',
  sabFolder: '/downloads/complete/stashboard-downloads',
  checking: false,
  lastCheckAt: at.toISOString(),
  lastResult: 'No new videos.',
  nextCheckAt: at.toISOString(),
  settleSeconds: 45,
  settling: [
    {
      path: '/sab/complete/stashboard-downloads/New.mp4',
      name: 'New.mp4',
      size: 5,
      firstSeenAt: at.toISOString(),
      unchangedSince: at.toISOString(),
    },
  ],
  skipped: [],
  lastError: null,
};

describe('handoffItem', () => {
  const live = {
    queue: new Map([
      [
        'q1',
        {
          nzoId: 'q1',
          name: 'A',
          category: 'stashboard',
          status: 'Downloading',
          percentage: 42.4,
          timeLeft: '0:05:00',
        },
      ],
      [
        'q2',
        {
          nzoId: 'q2',
          name: 'B',
          category: 'stashboard',
          status: 'Paused',
          percentage: 0,
          timeLeft: null,
        },
      ],
    ]),
    history: new Map([
      [
        'h-done',
        {
          nzoId: 'h-done',
          name: 'C',
          category: 'stashboard',
          status: 'Completed',
          storage: '/downloads/C',
          failMessage: null,
        },
      ],
      [
        'h-unpack',
        {
          nzoId: 'h-unpack',
          name: 'D',
          category: 'stashboard',
          status: 'Extracting',
          storage: null,
          failMessage: null,
        },
      ],
      [
        'h-failed',
        {
          nzoId: 'h-failed',
          name: 'E',
          category: 'stashboard',
          status: 'Failed',
          storage: null,
          failMessage: 'Out of retention',
        },
      ],
    ]),
  };

  it('names NZBGet for a download sent to NZBGet', () => {
    const nzbget = { client: 'NZBGET' };
    expect(
      handoffItem(handoff({ nzoId: 'q2', ...nzbget }), live),
    ).toMatchObject({ stage: 'queued', detail: 'Paused in NZBGet.' });
    expect(
      handoffItem(handoff({ nzoId: 'h-failed', ...nzbget }), live).detail,
    ).toMatch(/^NZBGet couldn’t download it/);
    expect(handoffItem(handoff(nzbget), null).detail).toBe('Sent to NZBGet.');
  });

  it('follows a download from SABnzbd’s queue to the library', () => {
    expect(handoffItem(handoff({ nzoId: 'q1' }), live)).toMatchObject({
      stage: 'downloading',
      progress: 42,
      timeLeft: '0:05:00',
      canIgnore: true,
      canRetry: false,
    });
    expect(handoffItem(handoff({ nzoId: 'q2' }), live)).toMatchObject({
      stage: 'queued',
      detail: 'Paused in SABnzbd.',
    });
    expect(
      handoffItem(handoff({ nzoId: 'h-unpack', status: 'downloading' }), live),
    ).toMatchObject({ stage: 'unpacking', detail: 'Extracting in SABnzbd.' });
    expect(handoffItem(handoff({ nzoId: 'h-done' }), live)).toMatchObject({
      stage: 'moving',
    });
    expect(handoffItem(handoff({ nzoId: 'h-failed' }), live)).toMatchObject({
      stage: 'failed',
      detail: expect.stringContaining('Out of retention'),
    });
    expect(
      handoffItem(
        handoff({ status: 'completed', finalPath: '/library/A.mp4' }),
        live,
      ),
    ).toMatchObject({
      stage: 'linking',
      detail: expect.stringContaining('/library/A.mp4'),
    });
    expect(
      handoffItem(handoff({ status: 'imported', finalPath: '/x' }), null),
    ).toMatchObject({ stage: 'done', canIgnore: false });
    expect(
      handoffItem(handoff({ status: 'failed', error: 'Nope' }), null),
    ).toMatchObject({ stage: 'failed', detail: 'Nope', canRetry: true });
  });

  it('shows a download added in SABnzbd by hand with the same steps, waiting to be identified', () => {
    const manual = handoff({
      source: 'sabnzbd-manual',
      sceneId: null,
      provider: null,
      status: 'completed',
      finalPath: '/library/M.mp4',
    });
    expect(handoffItem(manual, null)).toMatchObject({
      source: 'sabnzbd-manual',
      sceneId: null,
      provider: null,
      stage: 'linking',
      detail:
        'Moved to /library/M.mp4; waiting for Stash to pick it up and identify it.',
    });
    expect(
      handoffItem({ ...manual, status: 'failed', error: 'Nope' }, null),
    ).toMatchObject({ stage: 'failed', canRetry: true });
    expect(handoffItem(handoff(), null).source).toBe('stashboard');
  });

  it('still shows a download when SABnzbd can’t be asked', () => {
    expect(handoffItem(handoff(), null)).toMatchObject({
      stage: 'queued',
      progress: null,
    });
  });
});

describe('DownloadProcessingService', () => {
  function setup(rows: {
    open?: DownloadHandoff[];
    done?: DownloadHandoff[];
    /** Downloads waiting for you to check them. */
    pending?: DownloadHandoff[];
    placed?: DownloadDropIn[];
    recent?: DownloadDropIn[];
    watch?: DropInWatchStatusDto;
    scenes?: Array<{
      stashId: string;
      title: string;
      imageUrl: string | null;
      studioName: string | null;
    }>;
  }) {
    const prisma = {
      sceneIndex: {
        findMany: jest.fn().mockResolvedValue(rows.scenes ?? []),
      },
      downloadHandoff: {
        findMany: jest.fn(
          ({
            where,
          }: {
            where: { status: string | Record<string, unknown> };
          }) =>
            Promise.resolve(
              typeof where.status === 'string'
                ? (rows.pending ?? [])
                : 'in' in where.status
                  ? rows.open
                  : rows.done,
            ),
        ),
      },
      downloadDropIn: {
        findMany: jest.fn(({ where }: { where: { status: unknown } }) =>
          Promise.resolve(
            where.status === 'placed' ? rows.placed : rows.recent,
          ),
        ),
      },
    };
    const handoffService = {
      getSettings: jest
        .fn()
        .mockResolvedValue({ enabled: true, category: 'stashboard' }),
      sabConfig: jest
        .fn()
        .mockResolvedValue({ baseUrl: 'http://sab', apiKey: 'k' }),
    };
    const sabnzbd = {
      queue: jest.fn().mockResolvedValue([
        {
          nzoId: 'SABnzbd_nzo_1',
          name: 'Release.1080p',
          category: 'stashboard',
          status: 'Downloading',
          percentage: 10,
          timeLeft: '0:10:00',
        },
      ]),
      history: jest.fn().mockResolvedValue([]),
    };
    const dropIns = {
      status: jest.fn().mockReturnValue(rows.watch ?? watching),
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      handoffService as unknown as DownloadHandoffService,
      dropIns as unknown as DownloadDropInService,
      sabnzbd as unknown as SabnzbdAdapter,
    );
    return { service, sabnzbd, prisma, handoffService };
  }

  it('counts every failed download the client couldn’t download, listed or not', async () => {
    const { service, prisma } = setup({
      open: [],
      done: [],
      pending: [],
      placed: [],
      recent: [],
    });
    const count = jest.fn().mockResolvedValue(14);
    (prisma.downloadHandoff as Record<string, unknown>).count = count;
    await expect(service.snapshot()).resolves.toMatchObject({
      clientFailed: 14,
    });
    expect(count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: 'failed',
        clearedAt: null,
        sceneId: { not: null },
        OR: [
          { error: { startsWith: 'SABnzbd couldn’t download it:' } },
          { error: { startsWith: 'NZBGet couldn’t download it:' } },
        ],
      }),
    });
  });

  it('says the failed count is unknown when it couldn’t be read', async () => {
    const { service, prisma } = setup({
      open: [],
      done: [],
      pending: [],
      placed: [],
      recent: [],
    });
    (prisma.downloadHandoff as Record<string, unknown>).count = jest
      .fn()
      .mockRejectedValue(new Error('database busy'));
    await expect(service.snapshot()).resolves.toMatchObject({
      clientFailed: null,
    });
  });

  it('lists finished ones by when they came in, not when a later look touched them', async () => {
    const cameIn = new Date('2026-10-18T08:00:00Z');
    const { service, prisma } = setup({
      open: [],
      done: [
        handoff({
          id: 'h-old',
          status: 'imported',
          matchedBy: 'later',
          finishedAt: cameIn,
          updatedAt: at,
        }),
      ],
      placed: [],
      recent: [
        dropIn({
          id: 'd-old',
          status: 'imported',
          finishedAt: cameIn,
          updatedAt: at,
        }),
      ],
    });

    const snapshot = await service.snapshot(at.getTime());

    expect(snapshot.recentHandoffs[0]?.finishedAt).toBe(cameIn.toISOString());
    expect(snapshot.dropIns.recent[0]?.finishedAt).toBe(cameIn.toISOString());
    const byFinish = [
      { finishedAt: { sort: 'desc', nulls: 'last' } },
      { updatedAt: 'desc' },
    ];
    expect(prisma.downloadHandoff.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: byFinish }),
    );
    expect(prisma.downloadDropIn.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: byFinish }),
    );
  });

  it('puts downloads and drop-ins in one place, with counts for Home', async () => {
    const { service } = setup({
      open: [handoff()],
      done: [
        handoff({
          id: 'h2',
          status: 'failed',
          error: 'Broken',
          updatedAt: new Date(at.getTime() - 3600_000),
        }),
      ],
      placed: [dropIn()],
      recent: [
        dropIn({ id: 'd2', status: 'imported', sourcePath: '/x/Done.mp4' }),
      ],
    });

    const snapshot = await service.snapshot(at.getTime());

    expect(snapshot.handoff).toEqual({
      enabled: true,
      sabnzbdReady: true,
      category: 'stashboard',
      sabnzbdUnreachable: false,
    });
    expect(snapshot.handoffs[0]).toMatchObject({
      stage: 'downloading',
      progress: 10,
    });
    expect(snapshot.recentHandoffs[0]).toMatchObject({
      stage: 'failed',
      canRetry: true,
    });
    expect(snapshot.dropIns.active[0]).toMatchObject({
      name: 'Clip.mp4',
      canRetry: false,
    });
    expect(snapshot.dropIns.recent[0]).toMatchObject({ name: 'Done.mp4' });
    // One download, one file settling, one waiting for Stash.
    expect(snapshot.activeCount).toBe(3);
    expect(snapshot.problemCount).toBe(1);
  });

  it('names the scene each download is for, when Stashboard knows it', async () => {
    const { service } = setup({
      open: [
        handoff({ sceneId: 'scene-1' }),
        handoff({ id: 'h2', sceneId: null }),
      ],
      done: [],
      placed: [],
      recent: [],
      scenes: [
        {
          stashId: 'scene-1',
          title: 'Golden Hour',
          imageUrl: 'https://cdn.stashdb.org/images/ab/cd/abcd',
          studioName: 'Northside',
        },
      ],
    });

    const snapshot = await service.snapshot(at.getTime());

    expect(snapshot.handoffs[0].scene).toEqual({
      title: 'Golden Hour',
      imageUrl: expect.stringContaining('abcd'),
      studio: 'Northside',
    });
    expect(snapshot.handoffs[1].scene).toBeNull();
  });

  it('shows a download that may be the wrong scene with the wanted scene, a frame of the file and what it really is', async () => {
    const { prisma } = setup({ open: [], done: [], placed: [], recent: [] });
    const wrong = handoff({
      id: 'h9',
      status: 'imported',
      sceneId: 'wanted-1',
      stashSceneId: '77',
      verdict: 'different',
      actualSceneId: 'other-1',
      actualTitle: 'Pool Day',
      finishedAt: at,
    });
    const looked = handoff({
      id: 'h10',
      status: 'imported',
      sceneId: 'wanted-2',
      stashSceneId: '78',
      verdict: 'different',
      reviewedAt: at,
      finishedAt: at,
    });
    prisma.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status: string | Record<string, unknown> } }) =>
        Promise.resolve(
          typeof where.status === 'string'
            ? [wrong]
            : 'in' in where.status
              ? []
              : [wrong, looked],
        ),
    );
    const details = (id: string, title: string) => ({
      id,
      title,
      imageUrl: `https://cdn.stashdb.org/images/${id}`,
      studioName: 'Northside',
      releaseDate: '2026-11-28',
      duration: 1800,
      performers: [{ name: 'Jane Doe' }],
    });
    const stashdb = {
      getSceneById: jest.fn((id: string) =>
        Promise.resolve(
          details(id, id === 'wanted-1' ? 'Beach Day' : 'Pool Day'),
        ),
      ),
    };
    const catalog = {
      getProvider: jest
        .fn()
        .mockResolvedValue({ baseUrl: 'http://db', apiKey: null }),
    };
    const stash = {
      getOrganizerScene: jest.fn().mockResolvedValue({
        id: '77',
        screenshotVersion: '5',
        files: [
          { duration: 1795, height: 1080, basename: 'Release.1080p.mp4' },
        ],
      }),
    };
    const handoffService = {
      getSettings: jest
        .fn()
        .mockResolvedValue({ enabled: true, category: 'stashboard' }),
      sabConfig: jest.fn().mockResolvedValue(null),
      stashConfig: jest
        .fn()
        .mockResolvedValue({ baseUrl: 'http://stash', apiKey: null }),
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      handoffService as unknown as DownloadHandoffService,
      {
        status: jest.fn().mockReturnValue(watching),
      } as unknown as DownloadDropInService,
      {} as unknown as SabnzbdAdapter,
      catalog as unknown as CatalogProviderService,
      stashdb as unknown as StashdbAdapter,
      stash as unknown as StashAdapter,
    );

    const snapshot = await service.snapshot(at.getTime());

    const card = snapshot.recentHandoffs.find(
      (item) => item.id === 'h9',
    )!.review!;
    expect(card.wanted).toMatchObject({
      title: 'Beach Day',
      performers: ['Jane Doe'],
      date: '2026-11-28',
    });
    expect(card.actual).toMatchObject({ title: 'Pool Day' });
    expect(card.arrived).toEqual({
      imageUrl: '/api/media/stash/scenes/77/screenshot?v=5&w=640',
      duration: 1795,
      resolution: '1080p',
      fileName: 'Release.1080p.mp4',
    });
    // Already looked at: no card.
    expect(
      snapshot.recentHandoffs.find((item) => item.id === 'h10')!.review,
    ).toBeUndefined();
  });

  it('shows the download’s own file by its saved id, not another file at its old path', async () => {
    const { prisma } = setup({ open: [], done: [], placed: [], recent: [] });
    const held = handoff({
      id: 'h9',
      status: 'imported',
      sceneId: 'wanted-1',
      stashSceneId: '77',
      stashFileId: 'f1',
      finalPath: '/library/x.mkv',
      verdict: 'held',
      finishedAt: at,
    });
    prisma.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status: string | Record<string, unknown> } }) =>
        Promise.resolve(
          typeof where.status === 'string'
            ? [held]
            : 'in' in where.status
              ? []
              : [held],
        ),
    );
    const stash = {
      getOrganizerScene: jest.fn().mockResolvedValue({
        id: '77',
        screenshotVersion: '5',
        files: [
          {
            id: 'f1',
            path: '/library/Studio/Renamed.mkv',
            duration: 1795,
            height: 1080,
            basename: 'Renamed.mkv',
          },
          {
            id: 'f2',
            path: '/library/x.mkv',
            duration: 600,
            height: 480,
            basename: 'x.mkv',
          },
        ],
      }),
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      {
        getSettings: jest
          .fn()
          .mockResolvedValue({ enabled: true, category: 'stashboard' }),
        sabConfig: jest.fn().mockResolvedValue(null),
        stashConfig: jest
          .fn()
          .mockResolvedValue({ baseUrl: 'http://stash', apiKey: null }),
      } as unknown as DownloadHandoffService,
      {
        status: jest.fn().mockReturnValue(watching),
      } as unknown as DownloadDropInService,
      {} as unknown as SabnzbdAdapter,
      undefined,
      undefined,
      stash as unknown as StashAdapter,
    );

    const snapshot = await service.snapshot(at.getTime());

    expect(
      snapshot.recentHandoffs.find((item) => item.id === 'h9')!.review!.arrived,
    ).toMatchObject({
      fileName: 'Renamed.mkv',
      duration: 1795,
      // Stash's picture may be of the other file: a frame of this one.
      imageUrl: '/api/downloads/processing/handoffs/h9/frame?f=f1',
    });
  });

  it('shows the scene’s picture when the download’s own file isn’t on it', async () => {
    const { prisma } = setup({ open: [], done: [], placed: [], recent: [] });
    const held = handoff({
      id: 'h9',
      status: 'imported',
      sceneId: 'wanted-1',
      stashSceneId: '77',
      stashFileId: 'gone',
      finalPath: '/library/x.mkv',
      verdict: 'held',
      finishedAt: at,
    });
    prisma.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status: string | Record<string, unknown> } }) =>
        Promise.resolve(
          typeof where.status === 'string'
            ? [held]
            : 'in' in where.status
              ? []
              : [held],
        ),
    );
    const stash = {
      getOrganizerScene: jest.fn().mockResolvedValue({
        id: '77',
        screenshotVersion: '5',
        files: [
          {
            id: 'f1',
            path: '/library/Studio/Renamed.mkv',
            duration: 1795,
            height: 1080,
            basename: 'Renamed.mkv',
          },
          {
            id: 'f2',
            path: '/library/x.mkv',
            duration: 600,
            height: 480,
            basename: 'x.mkv',
          },
        ],
      }),
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      {
        getSettings: jest
          .fn()
          .mockResolvedValue({ enabled: true, category: 'stashboard' }),
        sabConfig: jest.fn().mockResolvedValue(null),
        stashConfig: jest
          .fn()
          .mockResolvedValue({ baseUrl: 'http://stash', apiKey: null }),
      } as unknown as DownloadHandoffService,
      {
        status: jest.fn().mockReturnValue(watching),
      } as unknown as DownloadDropInService,
      {} as unknown as SabnzbdAdapter,
      undefined,
      undefined,
      stash as unknown as StashAdapter,
    );

    const snapshot = await service.snapshot(at.getTime());

    expect(
      snapshot.recentHandoffs.find((item) => item.id === 'h9')!.review!.arrived,
    ).toEqual({
      // The same release came in twice: its own file can't be told, so the
      // scene's picture, as on Find missing, with nothing about a file.
      imageUrl: expect.stringContaining('scenes/77/screenshot'),
      duration: null,
      resolution: null,
      fileName: null,
    });
  });

  it('keeps a card for an older held download behind ten newer unconfirmed ones', async () => {
    const { prisma } = setup({ open: [], done: [], placed: [], recent: [] });
    const unsure = Array.from({ length: 10 }, (_, i) =>
      handoff({
        id: `u${i}`,
        status: 'imported',
        sceneId: `wanted-u${i}`,
        stashSceneId: `${100 + i}`,
        verdict: 'unconfirmed',
        finishedAt: new Date(at.getTime() + i),
      }),
    );
    const held = handoff({
      id: 'held',
      status: 'imported',
      sceneId: 'wanted-h',
      stashSceneId: '99',
      verdict: 'held',
      finishedAt: new Date(at.getTime() - 60_000),
    });
    // Answered between the two reads: the recent read already says so.
    const answered = { ...unsure[0], reviewedAt: at };
    prisma.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status: string | Record<string, unknown> } }) =>
        Promise.resolve(
          typeof where.status === 'string'
            ? // As the database orders them: held before unconfirmed.
              [held, ...unsure].slice(0, 10)
            : 'in' in where.status
              ? []
              : [...unsure.slice(1)].reverse().concat(answered),
        ),
    );
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      {
        getSettings: jest
          .fn()
          .mockResolvedValue({ enabled: true, category: 'stashboard' }),
        sabConfig: jest.fn().mockResolvedValue(null),
        stashConfig: jest.fn().mockResolvedValue(null),
      } as unknown as DownloadHandoffService,
      {
        status: jest.fn().mockReturnValue(watching),
      } as unknown as DownloadDropInService,
      {} as unknown as SabnzbdAdapter,
    );

    const snapshot = await service.snapshot(at.getTime());

    expect(
      snapshot.recentHandoffs.find((item) => item.id === 'held')!.review,
    ).toBeDefined();
    expect(
      snapshot.recentHandoffs.find((item) => item.id === 'u0')!.review,
    ).toBeUndefined();
    // Held and different first, then the limit: what keeps the card.
    expect(prisma.downloadHandoff.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ reviewedAt: null }) as unknown,
        orderBy: [
          { verdict: 'asc' },
          { finishedAt: { sort: 'desc', nulls: 'last' } },
          { updatedAt: 'desc' },
        ],
        take: 10,
      }),
    );
  });

  it('asks SABnzbd at most every few seconds, and only with downloads in flight', async () => {
    const { service, sabnzbd } = setup({
      open: [handoff()],
      done: [],
      placed: [],
      recent: [],
    });
    await service.snapshot(at.getTime());
    await service.snapshot(at.getTime() + 1_000);
    expect(sabnzbd.queue).toHaveBeenCalledTimes(1);
    await service.snapshot(at.getTime() + 10_000);
    expect(sabnzbd.queue).toHaveBeenCalledTimes(2);

    const idle = setup({ open: [], done: [], placed: [], recent: [] });
    await idle.service.snapshot();
    expect(idle.sabnzbd.queue).not.toHaveBeenCalled();
  });

  it('reads afresh when the download client changes, not from the last one’s', async () => {
    const { service, sabnzbd, handoffService } = setup({
      open: [handoff()],
      done: [],
      placed: [],
      recent: [],
    });
    await service.snapshot(at.getTime());
    handoffService.sabConfig.mockResolvedValue({
      baseUrl: 'http://nzbget:6789',
      apiKey: 'secret',
      client: 'NZBGET',
    });
    await service.snapshot(at.getTime() + 1_000);
    expect(sabnzbd.queue).toHaveBeenCalledTimes(2);
  });

  it('says when SABnzbd can’t be reached, and counts a watcher problem', async () => {
    const { service, sabnzbd } = setup({
      open: [handoff()],
      done: [],
      placed: [],
      recent: [],
      watch: {
        ...watching,
        state: 'problem',
        reason: 'folder-unreadable',
        settling: [],
      },
    });
    sabnzbd.queue.mockRejectedValue(new Error('down'));
    const snapshot = await service.snapshot(at.getTime());
    expect(snapshot.handoff.sabnzbdUnreachable).toBe(true);
    expect(snapshot.handoffs[0].stage).toBe('queued');
    expect(snapshot.problemCount).toBe(1);
  });
});

describe('DownloadProcessingService clearing', () => {
  function setup() {
    const prisma = {
      downloadHandoff: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      downloadDropIn: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      {} as DownloadHandoffService,
      {} as DownloadDropInService,
      {} as SabnzbdAdapter,
    );
    return { service, prisma };
  }

  it('clears one finished download, never one still on its way', async () => {
    const { service, prisma } = setup();

    await service.clearHandoffs('h1');

    expect(prisma.downloadHandoff.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'h1',
        status: { notIn: OPEN_HANDOFF_STATUSES },
        clearedAt: null,
        OR: [
          { reviewAnswer: null },
          { reviewAnswer: { not: 'wrong-delete' } },
          { reviewedAt: { not: null } },
        ],
      },
      data: { clearedAt: expect.any(Date) },
    });
  });

  it('clears the whole history: downloads and drop-ins', async () => {
    const { service, prisma } = setup();

    await service.clearHistory();

    expect(prisma.downloadHandoff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: { notIn: OPEN_HANDOFF_STATUSES },
          clearedAt: null,
          OR: [
            { reviewAnswer: null },
            { reviewAnswer: { not: 'wrong-delete' } },
            { reviewedAt: { not: null } },
          ],
        },
      }),
    );
    expect(prisma.downloadDropIn.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { in: ['imported', 'failed'] }, clearedAt: null },
      }),
    );
  });

  it('marks finished and failed downloads as clearable', () => {
    expect(handoffItem(handoff({ status: 'failed' }), null).canClear).toBe(
      true,
    );
    expect(handoffItem(handoff({ status: 'imported' }), null).canClear).toBe(
      true,
    );
    expect(handoffItem(handoff({ status: 'sent' }), null).canClear).toBe(false);
  });
});

describe('DownloadProcessingService frames', () => {
  const held = handoff({
    id: 'h9',
    status: 'imported',
    sceneId: 'wanted-1',
    stashSceneId: '77',
    stashFileId: 'f1',
    finalPath: '/gone/Release.mkv',
    verdict: 'held',
    finishedAt: at,
  });
  let dir: string;
  let video: string;
  let videoHash: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'frames-'));
    video = join(dir, 'Renamed.mkv');
    await writeFile(video, 'not really a video');
    videoHash = (await oshash(video))!;
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));
  beforeEach(() => {
    jest.mocked(videoFrame).mockReset();
  });

  function service(
    row: DownloadHandoff | null,
    path: string,
    otherPath = '/library/other.mkv',
    size: number | null = 'not really a video'.length,
    print: string | null = videoHash,
  ) {
    return new DownloadProcessingService(
      {
        downloadHandoff: { findUnique: jest.fn().mockResolvedValue(row) },
      } as unknown as PrismaService,
      {
        stashConfig: jest
          .fn()
          .mockResolvedValue({ baseUrl: 'http://stash', apiKey: null }),
      } as unknown as DownloadHandoffService,
      {} as unknown as DownloadDropInService,
      {} as unknown as SabnzbdAdapter,
      undefined,
      undefined,
      {
        getOrganizerScene: jest.fn().mockResolvedValue({
          id: '77',
          files: [
            {
              id: 'f1',
              path,
              duration: 1800,
              size,
              basename: 'Renamed.mkv',
              fingerprints: print ? [{ type: 'oshash', value: print }] : [],
            },
            { id: 'f2', path: otherPath, duration: 600 },
          ],
        }),
      } as unknown as StashAdapter,
    );
  }

  it('takes a frame from the download’s own file, a third of the way in, once', async () => {
    jest.mocked(videoFrame).mockResolvedValue(Buffer.from('jpeg'));
    const processing = service(held, video);

    await expect(processing.reviewFrame('h9')).resolves.toEqual(
      Buffer.from('jpeg'),
    );
    await processing.reviewFrame('h9');

    expect(videoFrame).toHaveBeenCalledTimes(1);
    expect(videoFrame).toHaveBeenCalledWith(video, 600);
  });

  it('takes the frame once when it’s asked for twice at the same time', async () => {
    jest
      .mocked(videoFrame)
      .mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(Buffer.from('jpeg')), 50),
          ),
      );
    const processing = service(held, video);

    const frames = await Promise.all([
      processing.reviewFrame('h9'),
      processing.reviewFrame('h9'),
    ]);

    expect(frames).toEqual([Buffer.from('jpeg'), Buffer.from('jpeg')]);
    expect(videoFrame).toHaveBeenCalledTimes(1);
  });

  it('has no frame when the file isn’t here, or the download isn’t waiting for you', async () => {
    jest.mocked(videoFrame).mockResolvedValue(Buffer.from('jpeg'));

    await expect(
      service(held, '/somewhere/else.mkv').reviewFrame('h9'),
    ).resolves.toBeNull();
    await expect(
      service({ ...held, verdict: 'confirmed' }, video).reviewFrame('h9'),
    ).resolves.toBeNull();
    await expect(service(null, video).reviewFrame('h9')).resolves.toBeNull();
    expect(videoFrame).not.toHaveBeenCalled();
  });

  it('uses where the download was saved only when no other file of the scene is there', async () => {
    jest.mocked(videoFrame).mockResolvedValue(Buffer.from('jpeg'));
    const saved = { ...held, finalPath: video };

    await expect(
      service(saved, '/moved/away.mkv', video).reviewFrame('h9'),
    ).resolves.toBeNull();
    expect(videoFrame).not.toHaveBeenCalled();

    // Something else is there now: not the size Stash has for the file.
    await expect(
      service(saved, '/moved/away.mkv', undefined, 999).reviewFrame('h9'),
    ).resolves.toBeNull();
    await expect(
      service(saved, '/moved/away.mkv', undefined, null).reviewFrame('h9'),
    ).resolves.toBeNull();
    // The same size, but not the same file.
    await expect(
      service(
        saved,
        '/moved/away.mkv',
        undefined,
        undefined,
        'ffffffffffffffff',
      ).reviewFrame('h9'),
    ).resolves.toBeNull();
    await expect(
      service(saved, '/moved/away.mkv', undefined, undefined, null).reviewFrame(
        'h9',
      ),
    ).resolves.toBeNull();
    expect(videoFrame).not.toHaveBeenCalled();

    await expect(
      service(saved, '/moved/away.mkv').reviewFrame('h9'),
    ).resolves.toEqual(Buffer.from('jpeg'));
    expect(videoFrame).toHaveBeenCalledWith(video, 600);
  });
});

describe('DownloadProcessingService pictures', () => {
  it('looks up scenes the index lacks in the catalog once, and uses Stash’s screenshot for library copies', async () => {
    const rows = [
      handoff({ id: 'h1', sceneId: 'fansdb-1', provider: 'FANSDB' }),
      handoff({
        id: 'h2',
        nzoId: 'n2',
        sceneId: null,
        provider: null,
        source: 'sabnzbd-manual',
        status: 'imported',
        releaseTitle: 'Manual.Release',
        stashSceneId: '88',
      }),
    ];
    const prisma = {
      sceneIndex: { findMany: jest.fn().mockResolvedValue([]) },
      downloadHandoff: {
        findMany: jest.fn(
          ({
            where,
          }: {
            where: { status: string | Record<string, unknown> };
          }) =>
            Promise.resolve(
              typeof where.status === 'string'
                ? []
                : 'in' in where.status
                  ? [rows[0]]
                  : [rows[1]],
            ),
        ),
      },
      downloadDropIn: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const catalog = {
      getProvider: jest.fn().mockResolvedValue({
        baseUrl: 'https://fansdb.cc/graphql',
        apiKey: 'k',
      }),
    };
    const stashdb = {
      getSceneById: jest.fn().mockResolvedValue({
        title: 'Beach Day',
        imageUrl: 'https://cdn.fansdb.cc/images/a.jpg',
        studioName: 'Studio',
      }),
    };
    const service = new DownloadProcessingService(
      prisma as unknown as PrismaService,
      {
        getSettings: jest
          .fn()
          .mockResolvedValue({ enabled: true, category: 'stashboard' }),
        sabConfig: jest.fn().mockResolvedValue(null),
      } as unknown as DownloadHandoffService,
      {
        status: jest.fn().mockReturnValue(watching),
      } as unknown as DownloadDropInService,
      {} as SabnzbdAdapter,
      catalog as unknown as CatalogProviderService,
      stashdb as unknown as StashdbAdapter,
    );

    // Two overlapping loads share one lookup; a later one uses the cache.
    const [first] = await Promise.all([service.snapshot(), service.snapshot()]);
    await service.snapshot();

    expect(catalog.getProvider).toHaveBeenCalledWith('FANSDB');
    expect(stashdb.getSceneById).toHaveBeenCalledTimes(1);
    expect(first.handoffs[0].scene).toMatchObject({
      title: 'Beach Day',
      studio: 'Studio',
    });
    expect(first.handoffs[0].scene?.imageUrl).toContain('cdn.fansdb.cc');
    expect(first.recentHandoffs[0].scene).toEqual({
      title: 'Manual.Release',
      imageUrl: '/api/media/stash/scenes/88/screenshot?w=480',
      studio: null,
    });
  });
});
