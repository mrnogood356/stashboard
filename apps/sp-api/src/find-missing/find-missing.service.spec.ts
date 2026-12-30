import type { MatchedProwlarrRelease } from '../downloads/downloads.service';
import {
  noteClientHasIt,
  releaseKeyOf,
} from '../download-handoff/download-handoff.service';
import { FindMissingService, NOT_WRONG_SCENE } from './find-missing.service';
import type { QualityRule } from './find-missing.util';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60_000;

function release(
  overrides: Partial<MatchedProwlarrRelease> = {},
): MatchedProwlarrRelease {
  return {
    guid: 'g1',
    indexerId: 3,
    indexer: 'NZB',
    title: 'Studio.Beach.House.1080p',
    size: 2000,
    protocol: 'usenet',
    seeders: null,
    leechers: null,
    ageHours: 4,
    publishDate: null,
    infoUrl: null,
    match: { strength: 'strong', matched: ['title'] },
    ...overrides,
  };
}

function settings(overrides: Record<string, unknown> = {}) {
  return {
    key: 'GLOBAL',
    enabled: true,
    autoGrab: false,
    scenesPerHour: 6,
    maxOnTheWay: 2,
    activeFromHour: null,
    activeToHour: null,
    timeZone: null,
    ...overrides,
  };
}

/** As the database would: newest first when the query asks for it. */
function newestFirst<T extends { createdAt: Date }>(
  orderBy: unknown,
  rows: T[],
): T[] {
  const asked = Array.isArray(orderBy) ? orderBy[0] : orderBy;
  return (asked as { createdAt?: string } | undefined)?.createdAt === 'desc'
    ? [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    : rows;
}

function setup(
  options: {
    settings?: Record<string, unknown>;
    attempts?: Array<Record<string, unknown>>;
    releases?: MatchedProwlarrRelease[];
    failed?: Map<string, string>;
    openHandoffs?: number;
    /** Wanted from another catalog (CatalogWant rows). */
    wants?: Array<Record<string, unknown>>;
    /** The scene's quality profile rule (a mode other than "any"). */
    quality?: QualityRule | null | Error;
  } = {},
) {
  const attempts = new Map<string, Record<string, unknown>>(
    (options.attempts ?? []).map((row) => [row.sceneId as string, row]),
  );
  const prisma = {
    findMissingSettings: {
      upsert: jest.fn().mockResolvedValue(settings(options.settings)),
    },
    sceneIndex: {
      findMany: jest.fn().mockResolvedValue([
        { stashId: 's1', title: 'Beach House', duration: 1800 },
        { stashId: 's2', title: 'Pool Day', duration: 1800 },
      ]),
      findUnique: jest.fn().mockResolvedValue({ duration: 1800 }),
    },
    findMissingAttempt: {
      findUnique: jest.fn(({ where }: { where: { sceneId: string } }) =>
        Promise.resolve(attempts.get(where.sceneId) ?? null),
      ),
      findMany: jest.fn(
        ({
          where,
          orderBy,
          take,
        }: {
          where?: { outcome?: string };
          orderBy?: { searchedAt?: 'asc' | 'desc' };
          take?: number;
        } = {}) => {
          const rows = [...attempts.values()].filter(
            (row) => !where?.outcome || row.outcome === where.outcome,
          );
          // As the database would: newest search first, then the limit.
          if (orderBy?.searchedAt) {
            const sign = orderBy.searchedAt === 'desc' ? -1 : 1;
            rows.sort(
              (a, b) =>
                sign *
                ((a.searchedAt as Date).getTime() -
                  (b.searchedAt as Date).getTime()),
            );
          }
          return Promise.resolve(
            take === undefined ? rows : rows.slice(0, take),
          );
        },
      ),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            sceneId: { in: string[] };
            outcome?: string;
            handoffId?: string | null;
            searchedAt?: { lte: Date };
          };
          data: Record<string, unknown>;
        }) => {
          for (const id of where.sceneId.in) {
            const row = attempts.get(id);
            if (
              row &&
              (!where.outcome || row.outcome === where.outcome) &&
              (where.handoffId === undefined ||
                (row.handoffId ?? null) === where.handoffId) &&
              (!where.searchedAt ||
                (row.searchedAt as Date).getTime() <=
                  where.searchedAt.lte.getTime())
            ) {
              attempts.set(id, { ...row, ...data });
            }
          }
          return Promise.resolve({ count: where.sceneId.in.length });
        },
      ),
      upsert: jest.fn(
        ({
          where,
          create,
          update,
        }: {
          where: { sceneId: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          // As Prisma does: an existing row takes `update`, a new one `create`.
          const existing = attempts.get(where.sceneId);
          const row = existing ? { ...existing, ...update } : create;
          attempts.set(where.sceneId, row);
          return Promise.resolve(row);
        },
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { sceneId: string };
          data: Record<string, unknown>;
        }) => {
          const row = { ...attempts.get(where.sceneId), ...data };
          attempts.set(where.sceneId, row);
          return Promise.resolve(row);
        },
      ),
    },
    downloadHandoff: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(options.openHandoffs ?? 0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { releaseSize: null } }),
    },
    qualityUpgrade: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const profiles = {
    ruleFor: jest.fn(() =>
      options.quality instanceof Error
        ? Promise.reject(options.quality)
        : Promise.resolve(options.quality ?? null),
    ),
  };
  const downloads = {
    searchReleases: jest.fn().mockResolvedValue({
      releases: options.releases ?? [release()],
      queries: ['beach house'],
    }),
    grabRelease: jest.fn().mockResolvedValue({
      accepted: true,
      sentTo: 'sabnzbd',
      handoffId: 'h1',
    }),
  };
  const handoff = {
    isActive: jest.fn().mockResolvedValue(true),
    failedReleases: jest.fn().mockResolvedValue(options.failed ?? new Map()),
    failedInClient: jest.fn().mockResolvedValue([]),
    clearFailedInClientFor: jest.fn().mockResolvedValue(0),
  };
  const catalog = {
    getInstanceCatalogProvider: jest
      .fn()
      .mockResolvedValue({ providerKey: 'STASHDB' }),
  };
  const wants = {
    findMissing: null as unknown,
    wanted: jest.fn().mockResolvedValue(options.wants ?? []),
    providerOf: jest.fn((sceneId: string) =>
      Promise.resolve(
        ((options.wants ?? []).find((want) => want.sceneId === sceneId)
          ?.provider as string | undefined) ?? null,
      ),
    ),
  };
  const service = new FindMissingService(
    prisma as never,
    downloads as never,
    handoff as never,
    catalog as never,
    wants as never,
    profiles as never,
  );
  service.now = () => NOW;
  return { service, prisma, downloads, handoff, attempts, wants, profiles };
}

describe('FindMissingService', () => {
  describe('quality by the scene’s Whisparr profile', () => {
    const hd = (mode: QualityRule['mode']): QualityRule => ({
      mode,
      name: 'HD',
      allowed: ['1080p', '2160p'],
      cutoff: '1080p',
    });
    const sd = release({ title: 'Studio.Beach.House.720p', guid: 'sd' });

    it('reads no profile in "any", and takes whatever matches', async () => {
      const { service, downloads, profiles } = setup({
        settings: { autoGrab: true, quality: 'any' },
        releases: [sd],
      });
      await service.tick(true);
      expect(profiles.ruleFor).not.toHaveBeenCalled();
      expect(downloads.grabRelease).toHaveBeenCalled();
    });

    it('clears an upgrade left by an earlier try when it grabs in another mode', async () => {
      const { service, prisma } = setup({
        settings: { autoGrab: true, quality: 'profile' },
        quality: hd('profile'),
      });
      await service.tick(true);
      expect(prisma.qualityUpgrade.deleteMany).toHaveBeenCalledWith({
        where: { sceneId: 's1' },
      });
      expect(prisma.qualityUpgrade.upsert).not.toHaveBeenCalled();
    });

    it('takes only a quality the profile allows, and says why when there’s none', async () => {
      const { service, downloads, attempts, profiles } = setup({
        settings: { autoGrab: true, quality: 'profile' },
        releases: [sd],
        quality: hd('profile'),
      });
      await service.tick(true);
      expect(profiles.ruleFor).toHaveBeenCalledWith('s1', 'profile');
      expect(downloads.grabRelease).not.toHaveBeenCalled();
      expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
      expect(attempts.get('s1')!.detail).toContain(
        'none at a quality “HD” allows (1080p, 2160p): 720p',
      );
    });

    it('in upgrade mode grabs what there is and asks Better copies to reach the cutoff', async () => {
      const { service, downloads, prisma } = setup({
        settings: { autoGrab: true, quality: 'upgrade' },
        releases: [sd],
        quality: hd('upgrade'),
      });
      await service.tick(true);
      expect(downloads.grabRelease).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ title: 'Studio.Beach.House.720p' }),
        'STASHDB',
        expect.anything(),
      );
      expect(prisma.qualityUpgrade.upsert).toHaveBeenCalledWith({
        where: { sceneId: 's1' },
        create: { sceneId: 's1', target: '1080p' },
        update: { target: '1080p' },
      });
    });

    it('in upgrade mode takes one at the cutoff when there is, with nothing left to upgrade', async () => {
      const { service, downloads, prisma } = setup({
        settings: { autoGrab: true, quality: 'upgrade' },
        releases: [sd, release()],
        quality: hd('upgrade'),
      });
      await service.tick(true);
      expect(downloads.grabRelease).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ title: 'Studio.Beach.House.1080p' }),
        'STASHDB',
        expect.anything(),
      );
      expect(prisma.qualityUpgrade.upsert).not.toHaveBeenCalled();
      expect(prisma.qualityUpgrade.deleteMany).toHaveBeenCalledWith({
        where: { sceneId: 's1' },
      });
    });

    it('sends nothing when the upgrade wanted can’t be written, and tries again later', async () => {
      const { service, downloads, prisma, attempts } = setup({
        settings: { autoGrab: true, quality: 'upgrade' },
        releases: [sd],
        quality: hd('upgrade'),
      });
      prisma.qualityUpgrade.upsert.mockRejectedValue(new Error('db down'));
      await service.tick(true);
      expect(downloads.grabRelease).not.toHaveBeenCalled();
      expect(attempts.get('s1')).toMatchObject({ outcome: 'failed' });
    });

    it('takes the upgrade back off when the grab fails, so it doesn’t apply to a later copy', async () => {
      const { service, downloads, prisma, attempts } = setup({
        settings: { autoGrab: true, quality: 'upgrade' },
        releases: [sd],
        quality: hd('upgrade'),
      });
      downloads.grabRelease.mockRejectedValue(new Error('Prowlarr is down'));
      await service.tick(true);
      expect(prisma.qualityUpgrade.upsert).toHaveBeenCalled();
      expect(prisma.qualityUpgrade.deleteMany).toHaveBeenCalledWith({
        where: { sceneId: 's1', target: '1080p' },
      });
      expect(attempts.get('s1')).toMatchObject({ outcome: 'failed' });
    });

    it('keeps the upgrade when the client took the job and only writing it down failed', async () => {
      const { service, downloads, prisma } = setup({
        settings: { autoGrab: true, quality: 'upgrade' },
        releases: [sd],
        quality: hd('upgrade'),
      });
      const saveFailed = new Error('db down');
      noteClientHasIt(saveFailed);
      downloads.grabRelease.mockRejectedValue(saveFailed);
      await service.tick(true);
      expect(prisma.qualityUpgrade.upsert).toHaveBeenCalled();
      expect(prisma.qualityUpgrade.deleteMany).not.toHaveBeenCalled();
    });

    it('grabs nothing when the profile can’t be read, and tries again later', async () => {
      const { service, downloads, attempts } = setup({
        settings: { autoGrab: true, quality: 'profile' },
        quality: new Error('Whisparr isn’t set up.'),
      });
      await service.tick(true);
      expect(downloads.grabRelease).not.toHaveBeenCalled();
      expect(attempts.get('s1')).toMatchObject({ outcome: 'failed' });
    });
  });

  it('does nothing while it is off', async () => {
    const { service, downloads } = setup({ settings: { enabled: false } });
    await expect(service.tick(true)).resolves.toBe('Off.');
    expect(downloads.searchReleases).not.toHaveBeenCalled();
  });

  it('needs Finished downloads, which checks each download before linking it', async () => {
    const { service, handoff, downloads } = setup();
    handoff.isActive.mockResolvedValue(false);
    await expect(service.tick(true)).resolves.toContain('Finished downloads');
    expect(downloads.searchReleases).not.toHaveBeenCalled();
  });

  it('lists a sure match for you to grab by default', async () => {
    const { service, downloads, attempts } = setup();
    await expect(service.tick(false)).resolves.toBeNull();
    expect(downloads.searchReleases).toHaveBeenCalledWith('s1', 'STASHDB');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
    expect(attempts.get('s1')).toMatchObject({
      outcome: 'found',
      releaseTitle: 'Studio.Beach.House.1080p',
    });
  });

  it('grabs a sure match by itself when allowed', async () => {
    const { service, downloads, attempts } = setup({
      settings: { autoGrab: true },
    });
    await service.tick(false);
    expect(downloads.grabRelease).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ guid: 'g1', indexerId: 3 }),
      'STASHDB',
      {
        expectedTitle: 'Studio.Beach.House.1080p',
        requestedBy: 'find-missing',
        requireHandoff: true,
      },
    );
    expect(attempts.get('s1')).toMatchObject({
      outcome: 'grabbed',
      handoffId: 'h1',
    });
  });

  it('searches a scene wanted from FansDB in FansDB, and grabs it for that catalog', async () => {
    const { service, prisma, downloads } = setup({
      settings: { autoGrab: true },
      wants: [
        {
          provider: 'FANSDB',
          sceneId: 'f1',
          title: 'Fans Scene',
          imageUrl: null,
          studioName: null,
          releaseDate: null,
        },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    await service.tick(false);

    expect(downloads.searchReleases).toHaveBeenCalledWith('f1', 'FANSDB');
    expect(downloads.grabRelease).toHaveBeenCalledWith(
      'f1',
      expect.anything(),
      'FANSDB',
      expect.objectContaining({ requestedBy: 'find-missing' }),
    );
    const status = await service.status();
    expect(status.queue[0]).toMatchObject({
      sceneId: 'f1',
      provider: 'FANSDB',
    });
  });

  it('grabs a listed match for a FansDB scene from FansDB', async () => {
    const { service, prisma, downloads } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          retryAfter: new Date(NOW + 1_000),
        },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    await service.grab('f1');

    expect(downloads.searchReleases).toHaveBeenCalledWith('f1', 'FANSDB');
    expect(downloads.grabRelease).toHaveBeenCalledWith(
      'f1',
      expect.anything(),
      'FANSDB',
      expect.anything(),
    );
  });

  it('won’t grab a listed match for a scene no longer wanted, in the library since', async () => {
    const { service, prisma, downloads } = setup({
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          retryAfter: new Date(NOW + 1_000),
        },
      ],
    });
    // Its want was dropped when the library found it; nothing else wants it.
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    await expect(service.grab('f1')).rejects.toThrow('isn’t wanted any more');
    expect(downloads.searchReleases).not.toHaveBeenCalled();
    expect(downloads.grabRelease).not.toHaveBeenCalled();
  });

  it('won’t send a listed match for a scene taken off Wanted while it was searched', async () => {
    const { service, prisma, downloads, wants } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          retryAfter: new Date(NOW + 1_000),
        },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);
    downloads.searchReleases.mockImplementationOnce(() => {
      // Removed from Wanted while this search runs.
      wants.wanted.mockResolvedValue([]);
      return Promise.resolve({
        releases: [release()],
        queries: ['beach house'],
      });
    });

    await expect(service.grab('f1')).rejects.toThrow('isn’t wanted any more');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
  });

  it('sends nothing by itself for a scene taken off Wanted while it was searched', async () => {
    const { service, prisma, downloads, wants, attempts } = setup({
      settings: { autoGrab: true },
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);
    downloads.searchReleases.mockImplementationOnce(() => {
      wants.wanted.mockResolvedValue([]);
      return Promise.resolve({
        releases: [release()],
        queries: ['beach house'],
      });
    });

    await service.tick(false);

    expect(downloads.searchReleases).toHaveBeenCalledWith('f1', 'FANSDB');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
    // Not a failed search either.
    expect(attempts.get('f1')?.outcome).not.toBe('failed');
  });

  it('names the catalog of a FansDB scene’s listed match, for its link', async () => {
    const { service, prisma } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          searchedAt: new Date(NOW),
          retryAfter: new Date(NOW + 1_000),
        },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    const status = await service.status();

    expect(status.found).toEqual([
      expect.objectContaining({ sceneId: 'f1', provider: 'FANSDB' }),
    ]);
  });

  it('keeps the catalog of a FansDB scene’s search after it stops being wanted', async () => {
    const { service, prisma, attempts, wants } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    await service.tick(false);
    expect(attempts.get('f1')).toMatchObject({ provider: 'FANSDB' });

    // Removed from Wanted: its search in the history still links to FansDB.
    wants.wanted.mockResolvedValue([]);
    wants.providerOf.mockResolvedValue(null);
    const status = await service.status();

    expect(status.recent).toEqual([
      expect.objectContaining({ sceneId: 'f1', provider: 'FANSDB' }),
    ]);
  });

  it('adds up the space its grabs that came in added, not wrong scenes', async () => {
    const { service, prisma } = setup();
    expect((await service.status()).spaceAdded).toBe(0);
    prisma.downloadHandoff.aggregate.mockResolvedValue({
      _sum: { releaseSize: 6 * 1024 ** 3 },
    });
    expect((await service.status()).spaceAdded).toBe(6 * 1024 ** 3);
    expect(prisma.downloadHandoff.aggregate).toHaveBeenCalledWith({
      where: {
        AND: [
          expect.objectContaining({ OR: expect.any(Array) }),
          { status: 'imported' },
          NOT_WRONG_SCENE,
        ],
      },
      _sum: { releaseSize: true },
    });
  });

  it('never takes a release that failed or was the wrong scene for it', async () => {
    const { service, handoff, attempts } = setup({
      failed: new Map([
        [releaseKeyOf('Studio.Beach.House.1080p'), 'It was another scene.'],
      ]),
    });
    await service.tick(false);
    expect(handoff.failedReleases).toHaveBeenCalledWith(
      ['Studio.Beach.House.1080p'],
      's1',
      true,
    );
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
  });

  it('waits longer after each search that finds nothing', async () => {
    const { service, attempts, prisma } = setup({
      releases: [],
      attempts: [
        {
          sceneId: 's1',
          title: 'Beach House',
          outcome: 'none-found',
          misses: 2,
          skippedTitles: [],
          retryAfter: new Date(NOW - 1000),
          searchedAt: new Date(NOW - 3 * DAY),
        },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([
      { stashId: 's1', title: 'Beach House' },
    ]);
    await service.tick(true);
    const row = attempts.get('s1')!;
    expect(row.misses).toBe(3);
    expect((row.retryAfter as Date).getTime()).toBe(NOW + 7 * DAY);
  });

  it('searches the next due scene when the first is being grabbed or skipped', async () => {
    const { service, downloads } = setup();
    // s1 is due first, but a Grab or Skip has it right now.
    (service as unknown as { busy: Set<string> }).busy.add('s1');

    await expect(service.tick(false)).resolves.toBeNull();
    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
    expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
  });

  it('doesn’t use up the schedule’s slot when every due scene is busy', async () => {
    const { service, downloads, prisma } = setup();
    prisma.sceneIndex.findMany.mockResolvedValue([
      { stashId: 's1', title: 'Beach House', duration: 1800 },
    ]);
    const busy = (service as unknown as { busy: Set<string> }).busy;
    busy.add('s1');

    await expect(service.tick(false)).resolves.toBe(
      'Nothing is due a search right now.',
    );
    expect(downloads.searchReleases).not.toHaveBeenCalled();

    // Once it's free, the very next tick searches it: no slot was spent.
    busy.delete('s1');
    await expect(service.tick(false)).resolves.toBeNull();
    expect(downloads.searchReleases).toHaveBeenCalledWith('s1', 'STASHDB');
  });

  describe('a download it sent that failed in the download client', () => {
    const grabbed = {
      sceneId: 's2',
      title: 'Pool Day',
      outcome: 'grabbed',
      handoffId: 'h2',
      releaseTitle: 'Pool.Day.1080p',
      misses: 0,
      skippedTitles: [],
      retryAfter: new Date(NOW + 30 * DAY),
      searchedAt: new Date(NOW - DAY),
    };

    it('searches its scene again, before the others due', async () => {
      const { service, handoff, downloads, attempts } = setup({
        attempts: [grabbed],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - 2 * DAY),
          error:
            'SABnzbd couldn’t download it: Repair failed, not enough repair blocks (2627 short).',
        },
      ]);

      await service.tick(true);

      expect(handoff.failedInClient).toHaveBeenCalledWith('find-missing');
      // s1 was never searched, so it would go first; s2 lost its download.
      expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
      expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
      expect(attempts.get('s2')).not.toMatchObject({ outcome: 'grabbed' });
    });

    it('says why on Find missing until the search runs', async () => {
      const { service, handoff, attempts, prisma } = setup({
        settings: { enabled: true, activeFromHour: 0, activeToHour: 0 },
        attempts: [grabbed],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - 2 * DAY),
          error: 'NZBGet couldn’t download it: Health 12%.',
        },
      ]);
      // Waiting while its other downloads are on their way: noted, not
      // searched yet.
      prisma.downloadHandoff.count.mockResolvedValue(99);
      await service.tick(false);
      expect(prisma.findMissingAttempt.updateMany).toHaveBeenCalled();
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'none-found',
        detail:
          'The download failed (Health 12%); looking for another release.',
      });
      expect(
        (attempts.get('s2')?.retryAfter as Date).getTime(),
      ).toBeLessThanOrEqual(NOW);
    });

    it('leaves alone a scene grabbed or skipped since', async () => {
      const { service, handoff, downloads } = setup({
        attempts: [{ ...grabbed, handoffId: 'h-newer' }],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - 2 * DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await service.tick(true);
      // s1, never searched, goes first as usual.
      expect(downloads.searchReleases).toHaveBeenCalledWith('s1', 'STASHDB');
    });

    it('takes the failed one off Processing once another release is sent', async () => {
      const { service, handoff } = setup({
        settings: { autoGrab: true },
        attempts: [grabbed],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - 2 * DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await service.tick(true);
      expect(handoff.clearFailedInClientFor).toHaveBeenCalledWith(
        's2',
        expect.any(String),
      );
    });

    it('keeps its scene first after a restart, until it’s searched', async () => {
      // Put back to search before the restart: only the database knows.
      const { service, downloads } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'none-found',
            retryAfter: new Date(NOW - 1000),
          },
        ],
      });
      const status = await service.status();
      expect(status.queue[0]).toMatchObject({ sceneId: 's2', state: 'due' });
      await service.tick(true);
      expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
      // Searched: s1 (never searched) is next.
      await service.tick(true);
      expect(downloads.searchReleases).toHaveBeenLastCalledWith(
        's1',
        'STASHDB',
      );
    });

    it('says so when its scene is no longer wanted', async () => {
      const { service, handoff, attempts } = setup({
        attempts: [{ ...grabbed, sceneId: 's3', handoffId: 'h3' }],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h3',
          sceneId: 's3',
          createdAt: new Date(NOW - 2 * DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await service.tick(true);
      expect(attempts.get('s3')).toMatchObject({
        outcome: 'none-found',
        detail:
          'The download failed (Aborted). It’s no longer wanted, so no other release is looked for.',
        // Not first in turn if it's asked for again some day.
        handoffId: null,
      });
    });

    it('follows only the newest of two failed downloads left for a scene', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'found',
            handoffId: null,
            retryAfter: new Date(NOW + DAY),
          },
        ],
      });
      // Neither grab could be noted, nor the older one cleared.
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h0',
          sceneId: 's2',
          createdAt: new Date(NOW - 5000),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
        {
          id: 'h1',
          sceneId: 's2',
          createdAt: new Date(NOW - 1000),
          error: 'SABnzbd couldn’t download it: Out of retention.',
        },
      ]);
      const requeue = () =>
        (
          service as unknown as { requeueFailedDownloads: () => Promise<void> }
        ).requeueFailedDownloads();
      await requeue();
      await requeue();
      expect(attempts.get('s2')).toMatchObject({
        handoffId: 'h1',
        detail:
          'The download failed (Out of retention); looking for another release.',
      });
      // Written once, not again on every pass.
      expect(prisma.findMissingAttempt.updateMany).toHaveBeenCalledTimes(1);
    });

    it('searches for another release right away, not at the next slot', async () => {
      const { service, handoff, downloads } = setup({ attempts: [grabbed] });
      // A search just ran: a new one would wait for the next slot.
      (service as unknown as { lastSearchAt: number }).lastSearchAt = NOW;
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - 2 * DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await expect(service.tick(false)).resolves.toBeNull();
      expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
      // Only that one: a scene not waiting for a failed download still waits.
      downloads.searchReleases.mockClear();
      await expect(service.tick(false)).resolves.toBe(
        'Waiting for the next search slot.',
      );
      expect(downloads.searchReleases).not.toHaveBeenCalled();
    });

    it('lets only one failed download’s scene go ahead of the pace between two slots', async () => {
      const { service, handoff, downloads } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'none-found',
            handoffId: null,
            retryAfter: new Date(NOW + DAY),
          },
        ],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h1',
          sceneId: 's1',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await service.searchFailedAgain();
      handoff.failedInClient.mockResolvedValue([]);
      // A search just ran: the pace's next slot isn't due.
      (service as unknown as { lastSearchAt: number }).lastSearchAt = NOW;
      await expect(service.tick(false)).resolves.toBeNull();
      expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
      // The second failed one waits for the next slot.
      await expect(service.tick(false)).resolves.toBe(
        'Waiting for the next search slot.',
      );
      expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
    });

    it('puts every failed download’s wanted scene first, whoever grabbed it', async () => {
      const { service, handoff, downloads, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'none-found',
            handoffId: null,
            // Not due for a while.
            retryAfter: new Date(NOW + DAY),
          },
        ],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          // Grabbed by hand: Find missing didn't send it.
          id: 'h9',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error:
            'SABnzbd couldn’t download it: Aborted, unwanted extension detected.',
        },
        {
          id: 'h10',
          sceneId: 'gone',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);

      const status = await service.searchFailedAgain();

      expect(handoff.failedInClient).toHaveBeenCalledWith();
      expect(status.notice).toBe(
        '1 scene whose download failed is searched again first, ahead of the others, with one extra search between each of your usual ones. 1 isn’t on Wanted, so it was left; use Try again to pick a release.',
      );
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'none-found',
        handoffId: 'h9',
        detail:
          'The download failed (Aborted, unwanted extension detected); looking for another release.',
      });
      // First, and without waiting for the next slot.
      (service as unknown as { lastSearchAt: number }).lastSearchAt = NOW;
      handoff.failedInClient.mockResolvedValue([]);
      await service.tick(false);
      expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
    });

    it('leaves a scene with a match waiting, or a download on its way', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'found',
            handoffId: null,
            releaseTitle: 'Pool.Day.2160p',
          },
        ],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h9',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
        {
          id: 'h11',
          sceneId: 's1',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      // s1's replacement went out after the list was read.
      prisma.downloadHandoff.count.mockImplementation(
        (args?: { where?: { sceneId?: string } }) =>
          Promise.resolve(args?.where?.sceneId === 's1' ? 1 : 0),
      );

      const status = await service.searchFailedAgain();

      expect(status.notice).toBe(
        'No failed download’s scene is waiting to be searched again.',
      );
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'found',
        releaseTitle: 'Pool.Day.2160p',
      });
      expect(attempts.get('s1')).toBeUndefined();
    });

    it('takes the mark back when a release was sent by hand meanwhile', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [{ ...grabbed, outcome: 'none-found', handoffId: null }],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h9',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      // Nothing on its way when read; sent by hand just after.
      prisma.downloadHandoff.count
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1);

      const status = await service.searchFailedAgain();

      expect(status.notice).toBe(
        'No failed download’s scene is waiting to be searched again.',
      );
      expect(attempts.get('s2')).toMatchObject({
        handoffId: null,
        detail: 'Another release for it is on its way.',
      });
    });

    it('lets go of the mark once another download for the scene was sent later', async () => {
      const { service, prisma, downloads, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'none-found',
            handoffId: 'h2',
            retryAfter: new Date(NOW - 1000),
            detail:
              'The download failed (Aborted); looking for another release.',
          },
        ],
      });
      // h3, sent by hand after h2 failed, is the scene's newest download.
      prisma.downloadHandoff.findMany.mockImplementation(
        (args?: { select?: Record<string, boolean>; orderBy?: unknown }) =>
          Promise.resolve(
            args?.select?.id
              ? newestFirst(args.orderBy, [
                  // Oldest first: the query's own order puts h3 first.
                  { sceneId: 's2', id: 'h2', createdAt: new Date(NOW - DAY) },
                  { sceneId: 's2', id: 'h3', createdAt: new Date(NOW - 500) },
                ])
              : [],
          ),
      );
      (service as unknown as { lastSearchAt: number }).lastSearchAt = NOW;

      // Not first in turn: a normal scene waits for its slot, so nothing goes.
      await expect(service.tick(false)).resolves.toBe(
        'Waiting for the next search slot.',
      );
      expect(downloads.searchReleases).not.toHaveBeenCalled();
      expect(attempts.get('s2')).toMatchObject({
        handoffId: null,
        detail: 'Another release for it was sent.',
      });
    });

    it('doesn’t put a scene first for a failure a later download superseded', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [{ ...grabbed, outcome: 'none-found', handoffId: null }],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h2',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      // h3 came later and finished (it failed after downloading, say).
      prisma.downloadHandoff.findMany.mockImplementation(
        (args?: { select?: Record<string, boolean>; orderBy?: unknown }) =>
          Promise.resolve(
            args?.select?.id
              ? newestFirst(args.orderBy, [
                  // Oldest first: the query's own order puts h3 first.
                  { sceneId: 's2', id: 'h2', createdAt: new Date(NOW - DAY) },
                  { sceneId: 's2', id: 'h3', createdAt: new Date(NOW - 500) },
                ])
              : [],
          ),
      );

      const status = await service.searchFailedAgain();

      expect(status.notice).toBe(
        'No failed download’s scene is waiting to be searched again.',
      );
      expect(attempts.get('s2')).toMatchObject({ handoffId: null });
    });

    it('takes two failures sent at the same moment in the newest-download order', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [{ ...grabbed, outcome: 'none-found', handoffId: null }],
      });
      const at = new Date(NOW - DAY);
      // Read back lower id first; the newest-download check prefers the higher.
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h-a',
          sceneId: 's2',
          createdAt: at,
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
        {
          id: 'h-b',
          sceneId: 's2',
          createdAt: at,
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      prisma.downloadHandoff.findMany.mockImplementation(
        (args?: { select?: Record<string, boolean> }) =>
          Promise.resolve(
            args?.select?.id
              ? [
                  { sceneId: 's2', id: 'h-b', createdAt: at },
                  { sceneId: 's2', id: 'h-a', createdAt: at },
                ]
              : [],
          ),
      );

      const status = await service.searchFailedAgain();

      expect(status.notice).toContain('1 scene whose download failed');
      expect(attempts.get('s2')).toMatchObject({ handoffId: 'h-b' });
    });

    it('doesn’t list a download grabbed by hand among its own grabs', async () => {
      const { service, handoff, prisma } = setup({
        attempts: [{ ...grabbed, outcome: 'none-found', handoffId: null }],
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h9',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await service.searchFailedAgain();
      prisma.findMissingAttempt.findMany.mockClear();
      await service.status();
      // Every read of the downloads it noted keeps to its own grabs.
      const unscoped = prisma.findMissingAttempt.findMany.mock.calls.filter(
        ([args]) => {
          const where = (
            args as { where?: { handoffId?: unknown; outcome?: unknown } }
          )?.where;
          return !!where?.handoffId && where.outcome !== 'grabbed';
        },
      );
      expect(unscoped).toEqual([]);
    });

    it('still searches when checking for failed downloads fails', async () => {
      const { service, handoff, downloads } = setup();
      handoff.failedInClient.mockRejectedValue(new Error('database busy'));
      await service.tick(true);
      expect(downloads.searchReleases).toHaveBeenCalledWith('s1', 'STASHDB');
    });

    it('leaves a Skip made while it puts the scene back', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            outcome: 'found',
            handoffId: null,
            retryAfter: new Date(NOW + DAY),
          },
        ],
      });
      // A grab of it that couldn't be noted (h1), then failed.
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h1',
          sceneId: 's2',
          createdAt: new Date(NOW - 1000),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      const write =
        prisma.findMissingAttempt.updateMany.getMockImplementation()!;
      prisma.findMissingAttempt.updateMany.mockImplementationOnce((args) => {
        // Skipped between the read and the write: searchedAt unchanged.
        attempts.set('s2', {
          ...attempts.get('s2'),
          outcome: 'skipped',
          retryAfter: new Date(NOW + 7 * DAY),
        });
        return write(args);
      });
      await (
        service as unknown as { requeueFailedDownloads: () => Promise<void> }
      ).requeueFailedDownloads();
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'skipped',
        retryAfter: new Date(NOW + 7 * DAY),
      });
    });

    it('leaves a newer failure’s mark when an older grab it couldn’t note fails', async () => {
      const { service, handoff, prisma, attempts } = setup({
        attempts: [
          {
            ...grabbed,
            // Marked by Search again for all failed, for h2 (sent by hand).
            outcome: 'none-found',
            handoffId: 'h2',
            retryAfter: new Date(NOW - 1000),
            searchedAt: new Date(NOW - 2 * DAY),
          },
        ],
      });
      // An older Find missing grab (h1) that couldn't be noted, failed too.
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h1',
          sceneId: 's2',
          createdAt: new Date(NOW - DAY),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      prisma.downloadHandoff.findMany.mockImplementation(
        (args?: { select?: Record<string, boolean>; orderBy?: unknown }) =>
          Promise.resolve(
            args?.select?.id
              ? newestFirst(args.orderBy, [
                  { sceneId: 's2', id: 'h1', createdAt: new Date(NOW - DAY) },
                  { sceneId: 's2', id: 'h2', createdAt: new Date(NOW - 1000) },
                ])
              : [],
          ),
      );
      await (
        service as unknown as { requeueFailedDownloads: () => Promise<void> }
      ).requeueFailedDownloads();
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'none-found',
        handoffId: 'h2',
      });
    });

    it('takes the failed one off, and follows the new one, when noting the grab fails', async () => {
      const { service, handoff, prisma, attempts } = setup({
        settings: { autoGrab: true },
        attempts: [
          {
            ...grabbed,
            outcome: 'none-found',
            retryAfter: new Date(NOW - 1000),
          },
        ],
      });
      prisma.findMissingAttempt.upsert.mockRejectedValueOnce(
        new Error('database busy'),
      );
      await service.tick(true);
      expect(handoff.clearFailedInClientFor).toHaveBeenCalledWith('s2', 'h1');
      // Not first in turn any more (another release is on its way); when
      // the new one (h1) fails too, the scene is put back to search for it.
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'none-found',
        handoffId: null,
      });
      handoff.failedInClient.mockResolvedValue([
        {
          id: 'h1',
          sceneId: 's2',
          createdAt: new Date(NOW - 1000),
          error: 'SABnzbd couldn’t download it: Aborted.',
        },
      ]);
      await (
        service as unknown as { requeueFailedDownloads: () => Promise<void> }
      ).requeueFailedDownloads();
      expect(attempts.get('s2')).toMatchObject({
        outcome: 'none-found',
        handoffId: 'h1',
        detail: 'The download failed (Aborted); looking for another release.',
      });
    });
  });

  it('keeps to the hourly pace unless you tap Search now', async () => {
    const { service, downloads } = setup();
    await service.tick(false);
    await expect(service.tick(false)).resolves.toBe(
      'Waiting for the next search slot.',
    );
    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
    await service.tick(true);
    expect(downloads.searchReleases).toHaveBeenCalledTimes(2);
  });

  it('holds off while its own downloads are still on their way', async () => {
    const { service, downloads } = setup({
      openHandoffs: 2,
      attempts: [
        {
          sceneId: 'x',
          title: 'X',
          outcome: 'grabbed',
          handoffId: 'h9',
          misses: 0,
          skippedTitles: [],
          retryAfter: new Date(NOW + DAY),
          searchedAt: new Date(NOW),
        },
      ],
    });
    await expect(service.tick(true)).resolves.toContain('still on their way');
    expect(downloads.searchReleases).not.toHaveBeenCalled();
  });

  it('searches one scene now from Wanted, not waiting for its turn', async () => {
    const { service, prisma, downloads, attempts } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
    });
    // The schedule just searched: its next slot isn't due yet.
    await service.tick(false);
    downloads.searchReleases.mockClear();

    const status = await service.searchScene('f1');

    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
    expect(downloads.searchReleases).toHaveBeenCalledWith('f1', 'FANSDB');
    expect(attempts.get('f1')).toMatchObject({ outcome: 'found' });
    expect(status.notice ?? null).toBeNull();

    // One with a download on its way isn't searched again.
    // Only the "on its way" question (scene ids alone) answers with it.
    prisma.downloadHandoff.findMany.mockImplementation(
      (args?: { select?: Record<string, boolean> }) =>
        Promise.resolve(
          args?.select && Object.keys(args.select).join() === 'sceneId'
            ? [{ sceneId: 'f1' }]
            : [],
        ),
    );
    downloads.searchReleases.mockClear();
    await expect(service.searchScene('f1')).resolves.toMatchObject({
      notice: 'A download for it is already on its way.',
    });
    expect(downloads.searchReleases).not.toHaveBeenCalled();

    await expect(service.searchScene('nope')).rejects.toThrow(
      'isn’t on Wanted',
    );
  });

  it('searches every scene from one catalog in turn, and only that catalog', async () => {
    const { service, prisma, downloads } = setup({
      wants: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Fans One' },
        { provider: 'THEPORNDB', sceneId: 't1', title: 'Porn DB One' },
        { provider: 'FANSDB', sceneId: 'f2', title: 'Fans Two' },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);

    const status = await service.searchCatalog('fansdb');
    expect(status.notice).toBe('Searching 2 scenes, one after another.');
    // The searches carry on after it answers; it says it's busy meanwhile.
    for (let turn = 0; turn < 20; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(downloads.searchReleases.mock.calls).toEqual([
      ['f1', 'FANSDB'],
      ['f2', 'FANSDB'],
    ]);
    // Done: the schedule (or another Search) can run again.
    await expect(service.tick(true)).resolves.not.toBe(
      'Already searching; give it a moment.',
    );
    await expect(service.searchCatalog('JAVSTASH')).resolves.toMatchObject({
      notice: 'Nothing from that catalog is waiting to be searched.',
    });
  });

  it('leaves the schedule’s pace alone after a search from Wanted', async () => {
    const { service, downloads } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
    });
    await service.searchScene('f1');
    downloads.searchReleases.mockClear();

    // The schedule's slot was free before, so it still is.
    await expect(service.tick(false)).resolves.not.toBe(
      'Waiting for the next search slot.',
    );
    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
  });

  describe('searching again after a failed download (Processing’s Try again)', () => {
    const wants = [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }];

    it('grabs another release and says which, with the download it sent', async () => {
      const { service, downloads } = setup({
        settings: { autoGrab: true },
        wants,
      });
      await expect(
        service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({
        notice: `Searched again and grabbed another release: ${release().title}.`,
        handoffId: expect.any(String),
      });
      expect(downloads.grabRelease).toHaveBeenCalledTimes(1);
    });

    it('says what it found, with Grab by itself off', async () => {
      const { service, downloads } = setup({
        settings: { autoGrab: false },
        wants,
      });
      await expect(
        service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({
        notice: `Searched again and found another release: ${release().title}. Grab it from Find missing.`,
        handoffId: null,
      });
      expect(downloads.grabRelease).not.toHaveBeenCalled();
    });

    it('leaves out releases that failed in the client, and the one retried by name', async () => {
      const failedTitle = release().title;
      const inClient = setup({
        settings: { autoGrab: true },
        wants,
        failed: new Map([[failedTitle.toLowerCase(), 'f1']]),
      });
      await inClient.service.searchAgainAfterFailure('f1', 'Other.Release');
      expect(inClient.downloads.grabRelease).not.toHaveBeenCalled();

      // Failed after it downloaded (no video in it, say): not on the
      // failed list, but still not grabbed again.
      const afterDownload = setup({ settings: { autoGrab: true }, wants });
      await expect(
        afterDownload.service.searchAgainAfterFailure('f1', failedTitle),
      ).resolves.toEqual({
        notice:
          'Searched again: no other release found yet. Find missing keeps looking.',
        handoffId: null,
      });
      expect(afterDownload.downloads.grabRelease).not.toHaveBeenCalled();
    });

    it('says when it found nothing else', async () => {
      const { service, downloads } = setup({ wants });
      downloads.searchReleases.mockResolvedValueOnce({ releases: [] });
      await expect(
        service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({
        notice:
          'Searched again: no other release found yet. Find missing keeps looking.',
        handoffId: null,
      });
    });

    it('answers null for a scene off Wanted, even with Find missing off', async () => {
      const off = setup({ wants: [], settings: { enabled: false } });
      await expect(
        off.service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toBeNull();
      expect(off.downloads.searchReleases).not.toHaveBeenCalled();

      // On Wanted: why it can't search is said.
      const wanted = setup({ wants, settings: { enabled: false } });
      await expect(
        wanted.service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({ notice: expect.any(String), handoffId: null });
    });

    it('reads Wanted again once it has the search to itself', async () => {
      const { service, prisma, downloads } = setup({
        settings: { autoGrab: true },
        wants,
      });
      // Free when first read; a download sent by the schedule's search
      // that finished just then shows on the second read.
      prisma.downloadHandoff.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ sceneId: 'f1' }]);
      await expect(
        service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({
        notice: 'A download for it is already on its way.',
        handoffId: null,
      });
      expect(downloads.grabRelease).not.toHaveBeenCalled();
    });

    it('still names the download it sent when noting it failed', async () => {
      const { service, prisma } = setup({
        settings: { autoGrab: true },
        wants,
      });
      prisma.findMissingAttempt.upsert.mockRejectedValueOnce(
        new Error('database busy'),
      );
      await expect(
        service.searchAgainAfterFailure('f1', 'Failed.Release'),
      ).resolves.toEqual({
        notice: expect.stringContaining("couldn't note it: database busy"),
        handoffId: expect.any(String),
      });
    });
  });

  it('says when a search from Wanted failed, or found nothing', async () => {
    const { service, downloads } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
    });
    downloads.searchReleases.mockRejectedValueOnce(
      new Error('Prowlarr is down'),
    );
    await expect(service.searchScene('f1')).rejects.toThrow(
      'didn’t work: Prowlarr is down',
    );

    downloads.searchReleases.mockResolvedValueOnce({ releases: [] });
    await expect(service.searchScene('f1')).resolves.toMatchObject({
      notice: 'Nothing found for it yet. Find missing keeps looking.',
    });
  });

  it.each([
    ['sends nothing, with Grab by itself on', true, [release()]],
    ['notes no match, with nothing found', false, []],
    ['notes no sure match, with Grab by itself off', false, [release()]],
  ])(
    'notes nothing for a scene dropped while it was searched: %s',
    async (_label, autoGrab, releases) => {
      const { service, prisma, downloads, wants } = setup({
        settings: { autoGrab },
        wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
        attempts: [
          {
            sceneId: 'f1',
            title: 'Fans Scene',
            outcome: 'failed',
            detail: 'Prowlarr was down last week',
            skippedTitles: [],
            misses: 0,
            retryAfter: new Date(NOW - 1_000),
            searchedAt: new Date(NOW - DAY),
          },
        ],
      });
      prisma.sceneIndex.findMany.mockResolvedValue([]);
      downloads.searchReleases.mockImplementationOnce(() => {
        // Taken off Wanted while this search runs.
        wants.wanted.mockResolvedValue([]);
        return Promise.resolve({ releases, queries: ['fans scene'] });
      });

      // Not the older failure, and not "nothing found yet".
      await expect(service.searchScene('f1')).resolves.toMatchObject({
        notice: 'It isn’t wanted any more, so nothing was searched.',
      });
      expect(downloads.grabRelease).not.toHaveBeenCalled();
      expect(prisma.findMissingAttempt.upsert).not.toHaveBeenCalled();
    },
  );

  it('won’t let a Skip or Grab land while a scene is being searched', async () => {
    const { service, downloads, attempts } = setup({
      settings: { autoGrab: true },
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          retryAfter: new Date(NOW - 1_000),
          searchedAt: new Date(NOW - DAY),
        },
      ],
    });
    const original = downloads.searchReleases.getMockImplementation();
    let skipped: Promise<unknown> = Promise.resolve();
    let grabbed: Promise<unknown> = Promise.resolve();
    downloads.searchReleases.mockImplementationOnce((...args: unknown[]) => {
      // Tapped in another tab while this search runs.
      // Caught as they happen, and checked once the search is done.
      skipped = service.skip('f1').then(
        () => null,
        (error: Error) => error,
      );
      grabbed = service.grab('f1').then(
        () => null,
        (error: Error) => error,
      );
      return original!(...args);
    });

    await service.searchScene('f1');

    expect(String(await skipped)).toContain(
      'being searched or grabbed right now',
    );
    expect(String(await grabbed)).toContain(
      'being searched, sent or skipped right now',
    );
    // The search sent its own match; no Skip was half-written over it.
    expect(downloads.grabRelease).toHaveBeenCalledTimes(1);
    expect(attempts.get('f1')).toMatchObject({ outcome: 'grabbed' });
  });

  it('won’t search a scene while its match is being grabbed', async () => {
    const { service, downloads } = setup({
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'found',
          releaseTitle: 'Studio.Beach.House.1080p',
          skippedTitles: [],
          misses: 0,
          retryAfter: new Date(NOW - 1_000),
          searchedAt: new Date(NOW - DAY),
        },
      ],
    });
    const original = downloads.searchReleases.getMockImplementation();
    let searched: Promise<unknown> = Promise.resolve();
    downloads.searchReleases.mockImplementationOnce(
      async (...args: unknown[]) => {
        // Search tapped while Grab re-checks the release: Grab's check takes
        // a moment, long enough for the search to reach the scene.
        searched = service.searchScene('f1').then(
          () => null,
          (error: Error) => error,
        );
        for (let turn = 0; turn < 30; turn++) {
          await new Promise((resolve) => setImmediate(resolve));
        }
        return original!(...args);
      },
    );

    await service.grab('f1');

    expect(String(await searched)).toContain(
      'being grabbed or skipped right now',
    );
    // Only Grab's own check searched; the release was sent once.
    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
    expect(downloads.grabRelease).toHaveBeenCalledTimes(1);
  });

  it('passes over a scene being grabbed in a Search all, without calling it a failure', async () => {
    const { service, prisma, downloads } = setup({
      wants: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Fans One' },
        { provider: 'FANSDB', sceneId: 'f2', title: 'Fans Two' },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);
    const internals = service as unknown as {
      busy: Set<string>;
      logger: { warn: (message: string) => void };
    };
    const warn = jest
      .spyOn(internals.logger, 'warn')
      .mockImplementation(() => undefined);
    // f1 is being grabbed while Search all runs.
    internals.busy.add('f1');

    await service.searchCatalog('FANSDB');
    for (let turn = 0; turn < 30; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(downloads.searchReleases.mock.calls.map((call) => call[0])).toEqual([
      'f2',
    ]);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('failed'));
  });

  it('checks again before each scene of a Search all', async () => {
    const { service, prisma, downloads } = setup({
      wants: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Fans One' },
        { provider: 'FANSDB', sceneId: 'f2', title: 'Fans Two' },
        { provider: 'FANSDB', sceneId: 'f3', title: 'Fans Three' },
      ],
    });
    prisma.sceneIndex.findMany.mockResolvedValue([]);
    const flush = async () => {
      for (let turn = 0; turn < 30; turn++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };

    // While f1 is searched, f2 is grabbed by hand: it's skipped.
    const original = downloads.searchReleases.getMockImplementation();
    downloads.searchReleases.mockImplementationOnce((...args: unknown[]) => {
      prisma.downloadHandoff.findMany.mockImplementation(
        (query?: { select?: Record<string, boolean> }) =>
          Promise.resolve(
            query?.select && Object.keys(query.select).join() === 'sceneId'
              ? [{ sceneId: 'f2' }]
              : [],
          ),
      );
      return original!(...args);
    });
    await service.searchCatalog('FANSDB');
    await flush();
    expect(downloads.searchReleases.mock.calls).toEqual([
      ['f1', 'FANSDB'],
      ['f3', 'FANSDB'],
    ]);

    // Turned off partway: the rest wait.
    downloads.searchReleases.mockClear();
    downloads.searchReleases.mockImplementationOnce((...args: unknown[]) => {
      prisma.findMissingSettings.upsert.mockResolvedValue(
        settings({ enabled: false }),
      );
      return original!(...args);
    });
    await service.searchCatalog('FANSDB');
    await flush();
    expect(downloads.searchReleases).toHaveBeenCalledTimes(1);
  });

  it('won’t search now while enough of its downloads are on their way', async () => {
    const { service, downloads } = setup({
      openHandoffs: 2,
      wants: [{ provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' }],
      attempts: [
        {
          sceneId: 'x',
          title: 'X',
          outcome: 'grabbed',
          handoffId: 'h9',
          misses: 0,
          skippedTitles: [],
          retryAfter: new Date(NOW + DAY),
          searchedAt: new Date(NOW),
        },
      ],
    });
    await expect(service.searchScene('f1')).resolves.toMatchObject({
      notice: expect.stringContaining('still on their way'),
    });
    await expect(service.searchCatalog('FANSDB')).resolves.toMatchObject({
      notice: expect.stringContaining('still on their way'),
    });
    expect(downloads.searchReleases).not.toHaveBeenCalled();
  });

  it('skips a scene that already has a download on its way', async () => {
    const { service, prisma, downloads } = setup();
    prisma.downloadHandoff.findMany.mockResolvedValue([{ sceneId: 's1' }]);
    await service.tick(false);
    expect(downloads.searchReleases).toHaveBeenCalledWith('s2', 'STASHDB');
  });

  it('leaves out a release you skipped from then on', async () => {
    const { service, attempts, downloads } = setup();
    await service.tick(false);
    await service.skip('s1');
    expect(attempts.get('s1')).toMatchObject({ outcome: 'skipped' });
    attempts.set('s1', {
      ...attempts.get('s1'),
      skippedTitles: [releaseKeyOf('Studio.Beach.House.1080p')],
      retryAfter: new Date(NOW - 1),
    });
    downloads.searchReleases.mockClear();
    // s2 is due first now (never searched): searched, then s1 again.
    await service.tick(true);
    await service.tick(true);
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
  });

  it('grabs a listed match after finding it again under the same name', async () => {
    const { service, downloads, attempts } = setup();
    await service.tick(false);
    await service.grab('s1');
    expect(downloads.searchReleases).toHaveBeenCalledTimes(2);
    expect(downloads.grabRelease).toHaveBeenCalled();
    expect(attempts.get('s1')).toMatchObject({ outcome: 'grabbed' });
  });

  it('sends nothing you skipped while its grab was searching again', async () => {
    const { service, downloads, attempts } = setup();
    await service.tick(false);
    downloads.searchReleases.mockImplementationOnce(async () => {
      // Skipped meanwhile (as from another tab, before this one's guard).
      attempts.set('s1', {
        ...attempts.get('s1'),
        outcome: 'skipped',
        skippedTitles: [releaseKeyOf('Studio.Beach.House.1080p')],
      });
      return { releases: [release()], queries: [] };
    });
    await expect(service.grab('s1')).rejects.toThrow('nothing was sent');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
    expect(attempts.get('s1')).toMatchObject({ outcome: 'skipped' });
  });

  it('won’t skip a match while it’s being grabbed', async () => {
    const { service, downloads } = setup();
    await service.tick(false);
    let finish!: () => void;
    downloads.searchReleases.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ releases: [release()], queries: [] });
        }),
    );
    const grabbing = service.grab('s1');
    await new Promise((resolve) => setImmediate(resolve));
    await expect(service.skip('s1')).rejects.toThrow(
      'being searched or grabbed',
    );
    finish();
    await grabbing;
    expect(downloads.grabRelease).toHaveBeenCalled();
  });

  it('won’t grab a match while it’s being skipped', async () => {
    const { service, prisma, downloads } = setup();
    await service.tick(false);
    let finish!: () => void;
    const real = prisma.findMissingAttempt.update.getMockImplementation()!;
    prisma.findMissingAttempt.update.mockImplementationOnce(
      (args: Parameters<typeof real>[0]) =>
        new Promise((resolve) => {
          finish = () => resolve(real(args));
        }),
    );
    const skipping = service.skip('s1');
    await new Promise((resolve) => setImmediate(resolve));
    await expect(service.grab('s1')).rejects.toThrow(
      'being searched, sent or skipped',
    );
    finish();
    await skipping;
    expect(downloads.grabRelease).not.toHaveBeenCalled();
  });

  it('says so when a listed match is gone', async () => {
    const { service, downloads, attempts } = setup();
    await service.tick(false);
    downloads.searchReleases.mockResolvedValue({ releases: [], queries: [] });
    await expect(service.grab('s1')).rejects.toThrow('isn’t there any more');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
  });

  it('won’t grab a listed match that came back as a torrent', async () => {
    const { service, downloads } = setup();
    await service.tick(false);
    downloads.searchReleases.mockResolvedValue({
      releases: [release({ protocol: 'torrent' })],
      queries: [],
    });
    await expect(service.grab('s1')).rejects.toThrow('no longer fits');
    expect(downloads.grabRelease).not.toHaveBeenCalled();
  });

  it('doesn’t turn a sent grab into a failed search when noting it fails', async () => {
    const { service, prisma, attempts } = setup({
      settings: { autoGrab: true },
    });
    prisma.findMissingAttempt.upsert.mockRejectedValueOnce(
      new Error('database went away'),
    );
    await expect(service.tick(false)).resolves.toContain('couldn');
    // Nothing written as failed (that would lose the download).
    expect(attempts.get('s1')).toBeUndefined();
  });

  it('counts its own grabs as on their way from the download itself, after a restart too', async () => {
    const { service, prisma, downloads, handoff } = setup({
      settings: { autoGrab: true, maxOnTheWay: 1 },
    });
    prisma.findMissingAttempt.upsert.mockRejectedValueOnce(
      new Error('database went away'),
    );
    await service.tick(false);
    // The download says Find missing asked for it.
    expect(downloads.grabRelease).toHaveBeenCalledWith(
      's1',
      expect.anything(),
      'STASHDB',
      expect.objectContaining({ requestedBy: 'find-missing' }),
    );
    // The database has that download, open, marked as Find missing's own.
    prisma.downloadHandoff.count.mockImplementation(
      ({ where }: { where: { OR?: Array<Record<string, unknown>> } }) =>
        Promise.resolve(
          where.OR?.some((clause) => clause.requestedBy === 'find-missing')
            ? 1
            : 0,
        ),
    );
    // Restarted, and Whisparr started its own download meanwhile: that
    // scene isn't wanted any more, and nothing is remembered in memory.
    const restarted = new FindMissingService(
      prisma as never,
      downloads as never,
      handoff as never,
      {
        getInstanceCatalogProvider: jest
          .fn()
          .mockResolvedValue({ providerKey: 'STASHDB' }),
      } as never,
      { wanted: jest.fn().mockResolvedValue([]) } as never,
    );
    restarted.now = () => NOW + 2 * 60 * 60_000;
    prisma.sceneIndex.findMany.mockResolvedValue([
      { stashId: 's2', title: 'Pool Day' },
    ]);
    downloads.searchReleases.mockClear();
    // At the cap: no other scene is searched, even when asked to.
    await expect(restarted.tick(true)).resolves.toContain('still on their way');
    expect(downloads.searchReleases).not.toHaveBeenCalled();
  });

  it('counts a scene with a download on its way as not due', async () => {
    const { service, prisma } = setup();
    prisma.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status?: unknown } }) =>
        Promise.resolve(where.status ? [{ sceneId: 's1' }] : []),
    );
    const status = await service.status();
    expect(status.due).toBe(1);
    expect(
      status.queue.map((row) => [row.sceneId, row.state, row.nextSearchAt]),
    ).toEqual([
      ['s2', 'due', null],
      ['s1', 'on-the-way', null],
    ]);
  });

  it('lists what is left to search: due first, then by when each is next', async () => {
    const { service, attempts, prisma: db } = setup();
    db.sceneIndex.findMany.mockResolvedValue([
      { stashId: 's1', title: 'Beach House', imageUrl: 'https://cdn/s1.jpg' },
      { stashId: 's2', title: 'Pool Day' },
      { stashId: 's3', title: 'Lake' },
      { stashId: 's4', title: 'Garden' },
    ]);
    const searched = (sceneId: string, outcome: string, retry: number) =>
      attempts.set(sceneId, {
        sceneId,
        title: sceneId,
        outcome,
        detail: 'Nothing found.',
        misses: 1,
        skippedTitles: [],
        retryAfter: new Date(retry),
        searchedAt: new Date(NOW - DAY),
      });
    searched('s1', 'none-found', NOW + 3 * DAY);
    searched('s2', 'none-found', NOW - 1000);
    searched('s4', 'found', NOW + 30 * DAY);
    const status = await service.status();
    expect(status.queue.map((row) => [row.sceneId, row.state])).toEqual([
      // Never searched first, then the longest due.
      ['s3', 'due'],
      ['s2', 'due'],
      ['s4', 'found'],
      ['s1', 'later'],
    ]);
    const later = status.queue[3];
    expect(later).toMatchObject({
      title: 'Beach House',
      lastOutcome: 'none-found',
      lastDetail: 'Nothing found.',
      nextSearchAt: new Date(NOW + 3 * DAY).toISOString(),
    });
    expect(later.imageUrl).toContain('https://cdn/s1.jpg');
    expect(status.due).toBe(2);
  });

  it('shows the scene being searched while the search runs', async () => {
    const { service, downloads } = setup();
    let during: unknown = 'unset';
    downloads.searchReleases.mockImplementation(async () => {
      during = (await service.status()).searching;
      return { releases: [], queries: [] };
    });
    await service.tick(true);
    expect(during).toMatchObject({ sceneId: 's1', title: 'Beach House' });
    expect((await service.status()).searching).toBeNull();
  });

  it('keeps an old wrong grab listed however many came in since', async () => {
    const { service, prisma: db } = setup();
    const row = (id: string, at: number, verdict: string) => ({
      id,
      sceneId: 's1',
      releaseTitle: id,
      status: 'imported',
      verdict,
      verdictDetail: null,
      actualSceneId: null,
      actualTitle: null,
      reviewAnswer: null,
      reviewedAt: null,
      stashSceneId: null,
      error: null,
      createdAt: new Date(at),
      finishedAt: null,
    });
    const recent = Array.from({ length: 100 }, (_, i) =>
      row(`new${i}`, NOW - i * 1000, 'confirmed'),
    );
    // 100 newer ones still to check, and one old wrong scene before them.
    const held = Array.from({ length: 100 }, (_, i) =>
      row(`held${i}`, NOW - 200_000 - i * 1000, 'held'),
    );
    const old = row('old', NOW - 30 * DAY, 'different');
    db.downloadHandoff.findMany.mockImplementation(
      ({
        where,
      }: {
        where: {
          status?: unknown;
          AND?: Array<{ OR?: Array<{ verdict?: string }> }>;
        };
      }) =>
        Promise.resolve(
          where.status
            ? []
            : !where.AND
              ? recent
              : // Only a query for wrong scenes alone reaches the old one:
                // anything that also takes ones to check fills up on them.
                where.AND[1].OR?.[0]?.verdict === 'different'
                ? [old]
                : held,
        ),
    );
    db.downloadHandoff.count.mockResolvedValue(300);
    const status = await service.status();
    expect(status.grabs).toHaveLength(201);
    // More than it sent: Show more starts after the newest 100.
    expect(status.grabsAfter).toBe('new99');
    expect(status.grabs[0].id).toBe('new0');
    // Newest first, the old one last, still there.
    expect(status.grabs[200]).toMatchObject({
      id: 'old',
      state: 'wrong-scene',
    });
  });

  it('pages through older grabs under a filter, newest first', async () => {
    const { service, prisma: db } = setup();
    // 450 of its downloads, newest first: every third one another scene.
    const all = Array.from({ length: 450 }, (_, i) => ({
      id: `h${String(i).padStart(3, '0')}`,
      sceneId: 's1',
      releaseTitle: `r${i}`,
      status: 'imported',
      verdict: i % 3 === 0 ? 'different' : 'confirmed',
      verdictDetail: null,
      actualSceneId: null,
      actualTitle: null,
      reviewAnswer: null,
      reviewedAt: null,
      stashSceneId: null,
      error: null,
      createdAt: new Date(NOW - i * 1000),
      finishedAt: null,
    }));
    db.downloadHandoff.findMany.mockImplementation(
      ({
        cursor,
        skip,
        take,
      }: {
        cursor?: { id: string };
        skip?: number;
        take: number;
      }) => {
        const from = cursor
          ? all.findIndex((row) => row.id === cursor.id) + (skip ?? 0)
          : 0;
        return Promise.resolve(all.slice(from, from + take));
      },
    );
    const first = await service.moreGrabs('wrong-scene', null);
    expect(first.grabs).toHaveLength(100);
    expect(first.grabs.every((row) => row.state === 'wrong-scene')).toBe(true);
    expect(first.grabs[0].id).toBe('h000');
    const second = await service.moreGrabs('wrong-scene', first.next);
    // 150 in all: the last 50, then the end.
    expect(second.grabs).toHaveLength(50);
    expect(second.grabs[0].id).toBe('h300');
    expect(second.next).toBeNull();
    const ids = [...first.grabs, ...second.grabs].map((row) => row.id);
    expect(new Set(ids).size).toBe(150);
  });

  it('names a grab for a scene from another catalog by its search’s title', async () => {
    const { service, prisma: db } = setup({
      attempts: [
        {
          sceneId: 'f1',
          title: 'Fans Scene',
          outcome: 'grabbed',
          skippedTitles: [],
          misses: 0,
          searchedAt: new Date(NOW),
          retryAfter: new Date(NOW + 1_000),
        },
      ],
    });
    db.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status?: unknown } }) =>
        Promise.resolve(
          where.status
            ? []
            : [
                {
                  id: 'h1',
                  sceneId: 'f1',
                  provider: 'FANSDB',
                  releaseTitle: 'Fans.Scene.1080p',
                  status: 'downloading',
                  verdict: null,
                  verdictDetail: null,
                  actualSceneId: null,
                  actualTitle: null,
                  reviewAnswer: null,
                  reviewedAt: null,
                  stashSceneId: null,
                  error: null,
                  createdAt: new Date(NOW - DAY),
                  finishedAt: null,
                },
              ],
        ),
    );
    // Not in the index: FansDB isn't the instance's catalog.
    db.sceneIndex.findMany.mockResolvedValue([]);

    const status = await service.status();

    expect(status.grabs[0].wanted).toMatchObject({
      sceneId: 'f1',
      title: 'Fans Scene',
      provider: 'FANSDB',
    });
  });

  it('lists its grabs with the scene each really was', async () => {
    const { service, prisma: db } = setup();
    const grab = (overrides: Record<string, unknown>) => ({
      id: 'h1',
      sceneId: 's1',
      releaseTitle: 'Studio.Beach.House',
      status: 'imported',
      verdict: 'confirmed',
      verdictDetail: 'Its fingerprints match.',
      actualSceneId: null,
      actualTitle: null,
      reviewAnswer: null,
      reviewedAt: null,
      stashSceneId: '41',
      error: null,
      createdAt: new Date(NOW - DAY),
      finishedAt: new Date(NOW - DAY / 2),
      ...overrides,
    });
    db.downloadHandoff.findMany.mockImplementation(
      ({ where }: { where: { status?: unknown } }) =>
        Promise.resolve(
          where.status
            ? []
            : [
                grab({
                  id: 'h3',
                  status: 'downloading',
                  verdict: null,
                  stashSceneId: null,
                  finishedAt: null,
                }),
                grab({
                  id: 'h2',
                  sceneId: 's2',
                  verdict: 'different',
                  verdictDetail: 'Its fingerprints are another scene’s.',
                  actualSceneId: 'other',
                  actualTitle: 'Other Scene',
                  stashSceneId: '42',
                }),
                grab({}),
              ],
        ),
    );
    db.downloadHandoff.count.mockResolvedValue(1);
    db.sceneIndex.findMany.mockResolvedValue([
      { stashId: 's1', title: 'Beach House', imageUrl: 'https://cdn/s1.jpg' },
      { stashId: 's2', title: 'Pool Day' },
    ]);
    const status = await service.status();
    expect(status.grabs.map((row) => [row.id, row.state])).toEqual([
      ['h3', 'on-the-way'],
      ['h2', 'wrong-scene'],
      ['h1', 'linked'],
    ]);
    const wrong = status.grabs[1];
    expect(wrong.wanted).toMatchObject({ sceneId: 's2', title: 'Pool Day' });
    // Not in the index: still named, from what the check found.
    expect(wrong.actual).toMatchObject({
      sceneId: 'other',
      title: 'Other Scene',
      imageUrl: null,
    });
    expect(wrong.arrivedImageUrl).toContain('scenes/42/screenshot');
    expect(wrong.needsCheck).toBe(true);
    expect(status.grabs[2].actual).toBeNull();
    expect(status.grabs[0].arrivedImageUrl).toBeNull();
  });

  it('counts only wrong scenes still waiting for your answer', async () => {
    const { service, prisma } = setup();
    await service.status();
    const wrongCount = prisma.downloadHandoff.count.mock.calls
      .map(([args]: [{ where: unknown }]) => args.where)
      .find((where: unknown) => JSON.stringify(where).includes('different'));
    // Answered (reviewed), it's no longer counted as wrong.
    expect(JSON.stringify(wrongCount)).toContain('"reviewedAt":null');
  });

  it('lists a waiting match however many searches came after it', async () => {
    const { service, attempts } = setup();
    await service.tick(false);
    for (let i = 0; i < 400; i += 1) {
      attempts.set(`x${i}`, {
        sceneId: `x${i}`,
        title: `X${i}`,
        outcome: 'none-found',
        misses: 1,
        skippedTitles: [],
        retryAfter: new Date(NOW + DAY),
        searchedAt: new Date(NOW + i),
      });
    }
    const status = await service.status();
    expect(status.found.map((row) => row.sceneId)).toEqual(['s1']);
  });

  it('only takes a release within your size limits', async () => {
    const GB = 1024 ** 3;
    const { service, attempts } = setup({
      settings: { minGb: 0.5, maxGb: 6 },
      releases: [
        release({ guid: 'huge', title: 'Huge', size: 9 * GB, ageHours: 1 }),
        release({ guid: 'tiny', title: 'Tiny', size: 0.2 * GB, ageHours: 2 }),
        release({ guid: 'fits', title: 'Fits', size: 1.5 * GB, ageHours: 5 }),
      ],
    });
    await service.tick(true);
    // The newest two are out of bounds: the older one that fits is taken.
    expect(attempts.get('s1')).toMatchObject({
      outcome: 'found',
      releaseTitle: 'Fits',
    });
  });

  it('says when every sure match is outside the size limits', async () => {
    const GB = 1024 ** 3;
    const { service, attempts } = setup({
      settings: { minGb: null, maxGb: 6 },
      releases: [release({ size: 9.2 * GB })],
    });
    await service.tick(true);
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
    expect(attempts.get('s1')!.detail).toBe(
      'No sure match on usenet (1 found, 1 sure, but none within at most 6 GB: 9.2 GB).',
    );
  });

  it('uses limits saved while its search was running', async () => {
    const GB = 1024 ** 3;
    const {
      service,
      downloads,
      prisma: db,
      attempts,
    } = setup({
      releases: [release({ size: 9 * GB })],
    });
    // The limit is lowered while Prowlarr is being asked.
    downloads.searchReleases.mockImplementation(() => {
      db.findMissingSettings.upsert.mockResolvedValue(settings({ maxGb: 4 }));
      return Promise.resolve({
        releases: [release({ size: 9 * GB })],
        queries: [],
      });
    });
    await service.tick(true);
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
  });

  it('takes off waiting matches the new limits leave out', async () => {
    const GB = 1024 ** 3;
    const match = (sceneId: string, size: number) => ({
      sceneId,
      title: sceneId,
      outcome: 'found',
      releaseTitle: `${sceneId}.release`,
      releaseSize: size,
      misses: 0,
      skippedTitles: [],
      searchedAt: new Date(NOW - DAY),
      retryAfter: new Date(NOW + 30 * DAY),
    });
    const { service, attempts } = setup({
      attempts: [match('s1', 5 * GB), match('s2', 1 * GB)],
    });
    await service.saveSettings({
      enabled: true,
      autoGrab: false,
      scenesPerHour: 6,
      maxOnTheWay: 2,
      activeFromHour: null,
      activeToHour: null,
      minGb: null,
      maxGb: 4,
    });
    expect(attempts.get('s1')).toMatchObject({ outcome: 'none-found' });
    expect((attempts.get('s1')!.retryAfter as Date).getTime()).toBe(NOW);
    expect(attempts.get('s2')).toMatchObject({ outcome: 'found' });
  });

  it('refuses a smallest size bigger than the largest', async () => {
    const { service } = setup();
    await expect(
      service.saveSettings({
        enabled: true,
        autoGrab: false,
        scenesPerHour: 6,
        maxOnTheWay: 2,
        activeFromHour: null,
        activeToHour: null,
        minGb: 5,
        maxGb: 2,
      }),
    ).rejects.toThrow('bigger than the largest');
  });

  it('notes a failed search and tries again tomorrow', async () => {
    const { service, downloads, attempts } = setup();
    downloads.searchReleases.mockRejectedValue(new Error('Prowlarr is down'));
    await service.tick(true);
    expect(attempts.get('s1')).toMatchObject({
      outcome: 'failed',
      detail: 'Prowlarr is down',
    });
    expect((attempts.get('s1')!.retryAfter as Date).getTime()).toBe(NOW + DAY);
  });
});
