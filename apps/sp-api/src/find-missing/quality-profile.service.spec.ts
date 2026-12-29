import { QualityProfileService } from './quality-profile.service';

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
