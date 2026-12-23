import type { PrismaService } from '../prisma/prisma.service';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import type { StashOrganizerScene } from '../providers/stash/stash.types';
import type { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import type { RequestsService } from '../requests/requests.service';
import { MovieGroupsService, movieFor } from './movie-groups.service';

function movieScene(
  path = '/data/stash/movies/Deep Desires (2026)/Deep Desires (2026).mp4',
  id = '41',
): StashOrganizerScene {
  return {
    id,
    title: null,
    code: null,
    date: null,
    organized: false,
    screenshotVersion: null,
    studio: null,
    performers: [],
    tagIds: [],
    stashIds: [],
    files: [
      {
        id: `f${id}`,
        path,
        basename: path.split('/').pop()!,
        duration: 9000,
        size: 1,
        width: 1280,
        height: 720,
        fingerprints: [],
      },
    ],
  };
}

const details = {
  id: 'tpdb-1',
  title: 'Deep Desires',
  date: '2026-12-03',
  studioId: 's1',
  studioName: 'Deep Lush',
  coverUrl: 'https://cdn/front.jpg',
  imageUrl: 'https://cdn/wide.jpg',
  duration: 9660,
  performers: [],
  description: 'A long movie.',
  url: 'https://studio/movie',
  backCoverUrl: 'https://cdn/back.jpg',
  pageUrl: 'https://theporndb.net/movies/deep-lush-deep-desires',
  trailerUrl: null,
  tagNames: [],
  tags: [],
};

describe('MovieGroupsService', () => {
  let stash: Record<string, jest.Mock>;
  let whisparr: Record<string, jest.Mock>;
  let stashdb: Record<string, jest.Mock>;
  let catalog: Record<string, jest.Mock>;
  let prisma: Record<string, { findUnique: jest.Mock }>;
  let activity: { record: jest.Mock };
  let service: MovieGroupsService;
  const config = { baseUrl: 'http://stash' };

  beforeEach(() => {
    stash = {
      findUngroupedScenesIn: jest
        .fn()
        .mockResolvedValue({ total: 1, scenes: [movieScene()] }),
      findStudioByName: jest.fn().mockResolvedValue('77'),
      findGroupByUrl: jest.fn().mockResolvedValue(null),
      createGroup: jest.fn().mockResolvedValue('5'),
      addSceneToGroup: jest.fn().mockResolvedValue(undefined),
    };
    whisparr = {
      listFullMovies: jest.fn().mockResolvedValue([
        {
          id: 3,
          tpdbId: 'tpdb-1',
          title: 'Deep Desires',
          path: '/data/movies/Deep Desires (2026)',
          filePath: '/data/movies/Deep Desires (2026)/Deep Desires (2026).mp4',
        },
      ]),
    };
    stashdb = { getMovieById: jest.fn().mockResolvedValue(details) };
    catalog = {
      getProvider: jest.fn().mockResolvedValue({
        baseUrl: 'https://api.theporndb.net',
        apiKey: 'k',
      }),
    };
    prisma = {
      requestSettings: {
        // As Whisparr sees it: /data/movies is /data/stash/movies in Stash.
        findUnique: jest
          .fn()
          .mockResolvedValue({ movieRootFolderPath: '/data/movies' }),
      },
      organizerSettings: {
        findUnique: jest.fn().mockResolvedValue({
          whisparrPathFrom: '/data/stash',
          whisparrPathTo: '/data',
        }),
      },
    };
    activity = { record: jest.fn().mockResolvedValue(undefined) };
    service = new MovieGroupsService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      stashdb as unknown as StashdbAdapter,
      whisparr as unknown as WhisparrAdapter,
      catalog as unknown as CatalogProviderService,
      {
        getWhisparrConfig: jest
          .fn()
          .mockResolvedValue({ baseUrl: 'http://w', apiKey: 'k' }),
      } as unknown as RequestsService,
    );
    (service as unknown as { activity: typeof activity }).activity = activity;
  });

  it('makes a group from ThePornDB’s details and puts the movie’s scene in it', async () => {
    const result = await service.groupNewMovies(config);

    expect(result).toEqual({ grouped: ['Deep Desires'], problem: null });
    expect(stash.findUngroupedScenesIn).toHaveBeenCalledWith(
      config,
      '/data/stash/movies',
      1,
      expect.any(Number),
    );
    expect(stashdb.getMovieById).toHaveBeenCalledWith('tpdb-1', {
      baseUrl: 'https://api.theporndb.net',
      apiKey: 'k',
    });
    expect(stash.createGroup).toHaveBeenCalledWith(config, {
      name: 'Deep Desires',
      date: '2026-12-03',
      duration: 9660,
      studioId: '77',
      synopsis: 'A long movie.',
      urls: [
        'https://theporndb.net/movies/deep-lush-deep-desires',
        'https://studio/movie',
      ],
      frontImageUrl: 'https://cdn/front.jpg',
      backImageUrl: 'https://cdn/back.jpg',
    });
    expect(stash.addSceneToGroup).toHaveBeenCalledWith(config, '41', '5', {
      title: 'Deep Desires',
      date: '2026-12-03',
      studioId: '77',
      details: 'A long movie.',
      urls: [
        'https://theporndb.net/movies/deep-lush-deep-desires',
        'https://studio/movie',
      ],
      coverImageUrl: 'https://cdn/front.jpg',
    });
    expect(activity.record).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'match',
        title: 'Made a Stash group for the movie “Deep Desires”',
      }),
    );
  });

  it('uses the movie’s group, found by its ThePornDB page, rather than making another', async () => {
    stash.findGroupByUrl.mockResolvedValue('9');

    await service.groupNewMovies(config);

    expect(stash.findGroupByUrl).toHaveBeenCalledWith(
      config,
      'https://theporndb.net/movies/deep-lush-deep-desires',
    );
    expect(stash.createGroup).not.toHaveBeenCalled();
    expect(stash.addSceneToGroup).toHaveBeenCalledWith(
      config,
      '41',
      '9',
      expect.anything(),
    );
  });

  it('never joins another movie’s group for sharing a title, date or studio', async () => {
    // No group links to this movie's page: whatever else has its name, a
    // group of its own is made.
    stash.findGroupByUrl.mockResolvedValue(null);
    await service.groupNewMovies(config);
    expect(stash.createGroup).toHaveBeenCalledTimes(1);
    expect(stash.addSceneToGroup).toHaveBeenCalledWith(
      config,
      '41',
      '5',
      expect.anything(),
    );
  });

  it('makes a new group when ThePornDB gives the movie no page to tell it by', async () => {
    stashdb.getMovieById.mockResolvedValue({ ...details, pageUrl: null });
    await service.groupNewMovies(config);
    expect(stash.findGroupByUrl).not.toHaveBeenCalled();
    expect(stash.createGroup).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ urls: ['https://studio/movie'] }),
    );
  });

  it('reaches a movie past the pages one run reads, on a later run', async () => {
    // 25 pages of files Whisparr doesn't know, then the movie.
    stash.findUngroupedScenesIn.mockImplementation(
      (_config: unknown, _folder: string, page: number) =>
        Promise.resolve({
          total: 25 * 50 + 1,
          scenes:
            page <= 25
              ? Array.from({ length: 50 }, (_, index) =>
                  movieScene(
                    `/data/stash/movies/Mine ${page}-${index}/home.mp4`,
                    `w${page}-${index}`,
                  ),
                )
              : [movieScene()],
        }),
    );
    let now = 1_000;
    service.now = () => now;
    const grouped: string[] = [];
    for (let run = 0; run < 60 && grouped.length === 0; run++) {
      grouped.push(...(await service.groupNewMovies(config)).grouped);
      now += 60_000;
    }
    expect(grouped).toEqual(['Deep Desires']);
    expect(stash.findUngroupedScenesIn).toHaveBeenCalledWith(
      config,
      '/data/stash/movies',
      26,
      expect.any(Number),
    );
  });

  it('still moves on when the newest page’s scenes come due again on every run', async () => {
    // Runs more than six hours apart: page 1's unknown files are due each time.
    stash.findUngroupedScenesIn.mockImplementation(
      (_config: unknown, _folder: string, page: number) =>
        Promise.resolve({
          total: 5 * 50 + 1,
          scenes:
            page <= 5
              ? Array.from({ length: 50 }, (_, index) =>
                  movieScene(
                    `/data/stash/movies/Mine ${page}-${index}/home.mp4`,
                    `w${page}-${index}`,
                  ),
                )
              : [movieScene()],
        }),
    );
    let now = 1_000;
    service.now = () => now;
    const grouped: string[] = [];
    for (let run = 0; run < 20 && grouped.length === 0; run++) {
      grouped.push(...(await service.groupNewMovies(config)).grouped);
      now += 7 * 60 * 60 * 1000;
    }
    expect(grouped).toEqual(['Deep Desires']);
  });

  it('pages past movies waiting for a retry to reach older ones', async () => {
    const waiting = Array.from({ length: 50 }, (_, index) =>
      movieScene(`/data/stash/movies/Mine ${index}/home.mp4`, `w${index}`),
    );
    stash.findUngroupedScenesIn.mockImplementation(
      (_config: unknown, _folder: string, page: number) =>
        Promise.resolve({
          total: 51,
          scenes: page === 1 ? waiting : [movieScene()],
        }),
    );
    let now = 1_000;
    service.now = () => now;
    // The first run tries 25 of the 50 Whisparr doesn't know.
    await service.groupNewMovies(config);
    now += 60_000;
    // The next skips those, tries the other 25, and reaches the movie.
    const second = await service.groupNewMovies(config);
    now += 60_000;
    const third = await service.groupNewMovies(config);
    expect([...second.grouped, ...third.grouped]).toContain('Deep Desires');
    expect(stash.findUngroupedScenesIn).toHaveBeenCalledWith(
      config,
      '/data/stash/movies',
      2,
      expect.any(Number),
    );
  });

  it('doesn’t count a movie as grouped when Stash lost its scene', async () => {
    stash.addSceneToGroup.mockRejectedValue(
      new Error('Stash no longer has scene 41'),
    );
    const result = await service.groupNewMovies(config);
    expect(result.grouped).toEqual([]);
    expect(result.problem).toMatch(/no longer has scene 41/);
  });

  it('doesn’t ask Whisparr for its movies when ThePornDB isn’t set up', async () => {
    catalog.getProvider.mockRejectedValue(new Error('not set up'));
    await expect(service.groupNewMovies(config)).resolves.toEqual({
      grouped: [],
      problem: null,
    });
    expect(stash.findUngroupedScenesIn).toHaveBeenCalled();
    expect(whisparr.listFullMovies).not.toHaveBeenCalled();
  });

  it('says so when the settings can’t be read', async () => {
    prisma.requestSettings.findUnique.mockRejectedValue(new Error('db down'));
    const result = await service.groupNewMovies(config);
    expect(result.problem).toMatch(/db down/);
    expect(stash.findUngroupedScenesIn).not.toHaveBeenCalled();
  });

  it('leaves a file Whisparr has no movie for, and doesn’t ask again for a while', async () => {
    stash.findUngroupedScenesIn.mockResolvedValue({
      total: 1,
      scenes: [movieScene('/data/stash/movies/Mine/home.mp4', '50')],
    });
    let now = 1_000;
    service.now = () => now;

    const first = await service.groupNewMovies(config);
    expect(first.grouped).toEqual([]);
    expect(first.problem).toMatch(/Whisparr has no movie/);
    expect(stash.createGroup).not.toHaveBeenCalled();

    whisparr.listFullMovies.mockClear();
    now += 60_000;
    await service.groupNewMovies(config);
    expect(whisparr.listFullMovies).not.toHaveBeenCalled();
  });

  it('does nothing without a movie folder, or without ThePornDB', async () => {
    prisma.requestSettings.findUnique.mockResolvedValue({
      movieRootFolderPath: null,
    });
    await expect(service.groupNewMovies(config)).resolves.toEqual({
      grouped: [],
      problem: null,
    });
    expect(stash.findUngroupedScenesIn).not.toHaveBeenCalled();

    prisma.requestSettings.findUnique.mockResolvedValue({
      movieRootFolderPath: '/data/movies',
    });
    catalog.getProvider.mockRejectedValue(new Error('not set up'));
    await expect(service.groupNewMovies(config)).resolves.toEqual({
      grouped: [],
      problem: null,
    });
    expect(stash.createGroup).not.toHaveBeenCalled();
  });

  it('ignores scenes Stash’s loose path filter returned from next door', async () => {
    stash.findUngroupedScenesIn.mockResolvedValue({
      total: 1,
      scenes: [movieScene('/data/stash/movies_old/x.mp4', '60')],
    });
    const result = await service.groupNewMovies(config);
    expect(result).toEqual({ grouped: [], problem: null });
    expect(whisparr.listFullMovies).not.toHaveBeenCalled();
  });

  it('says what went wrong instead of throwing', async () => {
    stash.findUngroupedScenesIn.mockRejectedValue(
      new Error('Unknown type "GroupFilterType"'),
    );
    const result = await service.groupNewMovies(config);
    expect(result.grouped).toEqual([]);
    expect(result.problem).toMatch(/GroupFilterType/);
  });
});

describe('movieFor', () => {
  const movies = [
    {
      id: 1,
      tpdbId: 'a',
      title: 'A',
      path: '/w/movies/A (2020)',
      filePath: '/w/movies/A (2020)/a.mkv',
    },
    {
      id: 2,
      tpdbId: 'b',
      title: 'B',
      path: '/w/movies/B (2021)',
      filePath: null,
    },
  ];
  const toStash = (path: string) => path.replace(/^\/w/, '/s');

  it('finds the movie by its file, or else by the folder holding it', () => {
    expect(
      movieFor(
        movieScene('/s/movies/A (2020)/a.mkv'),
        '/s/movies',
        movies,
        toStash,
      )?.tpdbId,
    ).toBe('a');
    expect(
      movieFor(
        movieScene('/s/movies/B (2021)/renamed.mp4'),
        '/s/movies',
        movies,
        toStash,
      )?.tpdbId,
    ).toBe('b');
    expect(
      movieFor(movieScene('/s/movies/C/c.mp4'), '/s/movies', movies, toStash),
    ).toBeNull();
  });
});
