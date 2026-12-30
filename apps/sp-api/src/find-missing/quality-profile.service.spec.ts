import { QualityProfileService } from './quality-profile.service';
import { fileResolution, RANK } from '../smaller-copies/smaller-copies.util';

describe('QualityProfileService', () => {
  const hd = {
    id: 4,
    name: 'HD',
    allowedHeights: [1080, 720],
    cutoffHeight: 1080,
  };
  const uhd = {
    id: 7,
    name: 'UHD',
    allowedHeights: [2160],
    cutoffHeight: 2160,
  };

  function setup(
    options: {
      movieProfile?: number | null;
      defaultProfile?: number | null;
      profiles?: Array<Array<typeof hd>>;
    } = {},
  ) {
    const reads = [...(options.profiles ?? [[hd]])];
    const whisparr = {
      getQualityProfileRules: jest.fn(() =>
        Promise.resolve(reads.length > 1 ? reads.shift()! : reads[0]),
      ),
      findMovieById: jest.fn().mockResolvedValue(
        options.movieProfile === undefined || options.movieProfile === null
          ? { movieId: 9, stashId: 's1', hasFile: false }
          : {
              movieId: 9,
              stashId: 's1',
              hasFile: false,
              qualityProfileId: options.movieProfile,
            },
      ),
    };
    const prisma = {
      integrationConfig: {
        findUnique: jest.fn().mockResolvedValue({
          enabled: true,
          status: 'CONFIGURED',
          baseUrl: 'http://whisparr:6969',
          apiKey: 'k',
        }),
      },
      sceneIndex: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            options.movieProfile === undefined ? null : { whisparrMovieId: 9 },
          ),
      },
      requestSettings: {
        findUnique: jest.fn().mockResolvedValue({
          defaultQualityProfileId: options.defaultProfile ?? null,
        }),
      },
    };
    const service = new QualityProfileService(
      prisma as never,
      whisparr as never,
    );
    return { service, whisparr };
  }

  it('reads nothing for "any"', async () => {
    const { service, whisparr } = setup();
    await expect(service.ruleFor('s1', 'any')).resolves.toBeNull();
    expect(whisparr.getQualityProfileRules).not.toHaveBeenCalled();
  });

  it('uses the scene’s own profile in Whisparr', async () => {
    const { service } = setup({ movieProfile: 7, profiles: [[hd, uhd]] });
    await expect(service.ruleFor('s1', 'profile')).resolves.toEqual({
      mode: 'profile',
      name: 'UHD',
      allowed: ['2160p'],
      cutoff: '2160p',
    });
  });

  it('reads the profiles again for one added since, and never swaps in another', async () => {
    const fresh = setup({ movieProfile: 7, profiles: [[hd], [hd, uhd]] });
    await expect(fresh.service.ruleFor('s1', 'upgrade')).resolves.toMatchObject(
      {
        name: 'UHD',
      },
    );
    const gone = setup({ movieProfile: 7, profiles: [[hd]] });
    await expect(gone.service.ruleFor('s1', 'profile')).rejects.toThrow(
      'profile 7',
    );
  });

  it('uses the default profile for a scene Whisparr doesn’t have, else the first', async () => {
    const withDefault = setup({ defaultProfile: 7, profiles: [[hd, uhd]] });
    await expect(
      withDefault.service.ruleFor('s1', 'profile'),
    ).resolves.toMatchObject({
      name: 'UHD',
    });
    const without = setup({ profiles: [[hd, uhd]] });
    await expect(
      without.service.ruleFor('s1', 'profile'),
    ).resolves.toMatchObject({
      name: 'HD',
    });
  });
});

describe('QualityProfileService.cutoffCheck', () => {
  const hd = {
    id: 4,
    name: 'HD',
    allowedHeights: [1080, 720],
    cutoffHeight: 1080,
  };
  const uhd = {
    id: 7,
    name: 'UHD',
    allowedHeights: [2160, 1080],
    cutoffHeight: 2160,
  };
  const sd = { id: 9, name: 'SD', allowedHeights: [480], cutoffHeight: 480 };
  const odd = { id: 11, name: 'Odd', allowedHeights: [0], cutoffHeight: null };

  function setup(options: {
    profiles: Array<typeof hd | typeof odd>;
    movies?: Array<{ stashId: string; qualityProfileId?: number }>;
    library: Array<{ linkedStashId: string; width: number; height: number }>;
    wanted?: string[];
    /** Profiles read again after the first read. */
    reread?: Array<typeof hd | typeof odd>;
    upgrades?: Array<{ sceneId: string; target: string }>;
    defaultProfile?: number | null;
    configured?: boolean;
  }) {
    const whisparr = {
      getQualityProfileRules: jest
        .fn()
        .mockResolvedValueOnce(options.profiles)
        .mockResolvedValue(options.reread ?? options.profiles),
      getMovieSnapshot: jest.fn().mockResolvedValue(
        (options.movies ?? []).map((movie, index) => ({
          movieId: index + 1,
          hasFile: true,
          ...movie,
        })),
      ),
    };
    const prisma = {
      integrationConfig: {
        findUnique: jest.fn().mockResolvedValue(
          options.configured === false
            ? null
            : {
                enabled: true,
                status: 'CONFIGURED',
                baseUrl: 'http://whisparr:6969',
                apiKey: 'k',
              },
        ),
      },
      requestSettings: {
        findUnique: jest.fn().mockResolvedValue({
          defaultQualityProfileId: options.defaultProfile ?? null,
        }),
      },
      sceneIndex: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            (options.wanted ?? []).map((stashId) => ({ stashId })),
          ),
      },
      qualityUpgrade: {
        findMany: jest.fn().mockResolvedValue(options.upgrades ?? []),
        deleteMany: jest.fn((args: unknown) => ({ op: 'delete', args })),
        createMany: jest.fn((args: unknown) => ({ op: 'create', args })),
      },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    const service = new QualityProfileService(
      prisma as never,
      whisparr as never,
    );
    // Each catalog scene's best copy, as Better copies reads it from all files.
    const best = new Map<string, number>();
    for (const row of options.library) {
      const resolution = fileResolution(row.width, row.height);
      if (resolution) {
        best.set(
          row.linkedStashId,
          Math.max(best.get(row.linkedStashId) ?? 0, RANK[resolution]),
        );
      }
    }
    return { service, prisma, whisparr, best };
  }

  it('lists scenes whose best copy is below their own profile’s cutoff, else the default’s', async () => {
    const { service, best } = setup({
      profiles: [hd, uhd],
      defaultProfile: 4,
      movies: [
        { stashId: 'a', qualityProfileId: 7 },
        { stashId: 'b', qualityProfileId: 4 },
      ],
      library: [
        // a: UHD profile, only 1080p: below.
        { linkedStashId: 'a', width: 1920, height: 1080 },
        // b: HD profile, a 720p and a 1080p copy: the best one reaches it.
        { linkedStashId: 'b', width: 1280, height: 720 },
        { linkedStashId: 'b', width: 1920, height: 1080 },
        // c: not in Whisparr, so the default (HD): 720p is below.
        { linkedStashId: 'c', width: 1280, height: 720 },
      ],
    });
    const check = await service.cutoffCheck(best);
    expect(check?.below).toEqual([
      { sceneId: 'a', target: '2160p' },
      { sceneId: 'c', target: '1080p' },
    ]);
    expect(check?.problems).toEqual([]);
  });

  it('leaves out scenes already on the upgrade list for that target, and counts them', async () => {
    const { service, best } = setup({
      profiles: [hd],
      library: [
        { linkedStashId: 'a', width: 1280, height: 720 },
        { linkedStashId: 'b', width: 1280, height: 720 },
      ],
      upgrades: [
        { sceneId: 'a', target: '1080p' },
        // Another target: the profile's cutoff now wins.
        { sceneId: 'b', target: '2160p' },
        // Not in the library: not counted.
        { sceneId: 'z', target: '1080p' },
      ],
    });
    const check = await service.cutoffCheck(best);
    expect(check?.below).toEqual([{ sceneId: 'b', target: '1080p' }]);
    expect(check?.queued).toBe(2);
  });

  it('names profiles in use whose cutoff leaves nothing to upgrade to', async () => {
    const { service, best } = setup({
      profiles: [hd, sd, odd],
      defaultProfile: 11,
      movies: [{ stashId: 'a', qualityProfileId: 9 }],
      library: [
        { linkedStashId: 'a', width: 640, height: 480 },
        { linkedStashId: 'b', width: 640, height: 480 },
      ],
    });
    const check = await service.cutoffCheck(best);
    expect(check?.below).toEqual([]);
    expect(check?.problems).toEqual([
      {
        id: 9,
        name: 'SD',
        reason: 'lowest',
        scenes: 1,
        wanted: 0,
        isDefault: false,
      },
      {
        id: 11,
        name: 'Odd',
        reason: 'none',
        scenes: 1,
        wanted: 0,
        isDefault: true,
      },
    ]);
  });

  it('reads all of Whisparr’s scenes once for a few minutes, not on every check', async () => {
    const { service, whisparr, best } = setup({
      profiles: [hd],
      library: [{ linkedStashId: 'a', width: 1280, height: 720 }],
    });
    let now = 1_000_000;
    service.now = () => now;
    await service.cutoffCheck(best);
    await service.queueBelowCutoff(best);
    expect(whisparr.getMovieSnapshot).toHaveBeenCalledTimes(1);
    now += 6 * 60_000;
    await service.cutoffCheck(best);
    expect(whisparr.getMovieSnapshot).toHaveBeenCalledTimes(2);
  });

  it('warns about a profile only wanted scenes follow', async () => {
    const { service, best } = setup({
      profiles: [hd, sd],
      defaultProfile: 4,
      movies: [{ stashId: 'w1', qualityProfileId: 9 }],
      library: [{ linkedStashId: 'a', width: 1920, height: 1080 }],
      wanted: ['w1'],
    });
    const check = await service.cutoffCheck(best);
    expect(check?.problems).toEqual([
      {
        id: 9,
        name: 'SD',
        reason: 'lowest',
        scenes: 0,
        wanted: 1,
        isDefault: false,
      },
    ]);
  });

  it('reads the profiles again for one it doesn’t know, and says what it still can’t read', async () => {
    const uhdNew = { ...uhd, id: 21, name: 'New UHD' };
    const { service, best, whisparr } = setup({
      profiles: [hd],
      reread: [hd, uhdNew],
      movies: [
        { stashId: 'a', qualityProfileId: 21 },
        { stashId: 'b', qualityProfileId: 99 },
      ],
      library: [
        { linkedStashId: 'a', width: 1920, height: 1080 },
        { linkedStashId: 'b', width: 1280, height: 720 },
      ],
    });
    const check = await service.cutoffCheck(best);
    expect(whisparr.getQualityProfileRules).toHaveBeenCalledTimes(2);
    expect(check?.below).toEqual([{ sceneId: 'a', target: '2160p' }]);
    expect(check?.unresolved).toBe(1);
  });

  it('reads nothing without Whisparr', async () => {
    const { service, best } = setup({
      profiles: [hd],
      library: [],
      configured: false,
    });
    await expect(service.cutoffCheck(best)).resolves.toBeNull();
    await expect(service.queueBelowCutoff(best)).resolves.toBeNull();
  });

  it('queues every scene below its cutoff, replacing one queued for another target', async () => {
    const { service, prisma, best } = setup({
      profiles: [hd],
      library: [
        { linkedStashId: 'a', width: 1280, height: 720 },
        { linkedStashId: 'b', width: 1920, height: 1080 },
      ],
    });
    await expect(service.queueBelowCutoff(best)).resolves.toBe(1);
    expect(prisma.qualityUpgrade.deleteMany).toHaveBeenCalledWith({
      where: { sceneId: { in: ['a'] } },
    });
    expect(prisma.qualityUpgrade.createMany).toHaveBeenCalledWith({
      data: [{ sceneId: 'a', target: '1080p' }],
      skipDuplicates: true,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
