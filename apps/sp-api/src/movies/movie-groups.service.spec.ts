import type { PrismaService } from '../prisma/prisma.service';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import type { StashOrganizerScene } from '../providers/stash/stash.types';
import type { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import type { RequestsService } from '../requests/requests.service';
import type { MovieFolderService } from './movie-folder';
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
  let movieFolders: jest.Mock;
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
    // As Whisparr sees it: /data/movies is /data/stash/movies in Stash.
    movieFolders = jest
      .fn()
      .mockResolvedValue(['/data/stash/movies/Deep Desires (2026)']);
    prisma = {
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
      { folders: movieFolders } as unknown as MovieFolderService,
    );
    (service as unknown as { activity: typeof activity }).activity = activity;
  });

  it('asks a Windows Stash for the movies’ folder with its own backslashes', async () => {
    movieFolders.mockResolvedValue([
      'D:\\media\\movies\\Deep Desires (2026)\\',
    ]);
    await service.groupNewMovies(config);
    expect(stash.findUngroupedScenesIn).toHaveBeenCalledWith(
      config,
      'D:\\media\\movies',
      1,
      expect.any(Number),
    );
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

  it('groups a movie whatever comes before it, page after page', async () => {
    // 60 pages of files Whisparr doesn't know, with the movie in the middle
    // of the last one: they take no turns, so the first run reaches it.
    const unknown = (page: number, index: number) =>
      movieScene(
        `/data/stash/movies/Mine ${page}-${index}/home.mp4`,
        `w${page}-${index}`,
      );
    stash.findUngroupedScenesIn.mockImplementation(
      (_config: unknown, _folder: string, page: number) =>
        Promise.resolve({
          total: 60 * 100,
          scenes: Array.from({ length: 100 }, (_, index) =>
            page === 60 && index === 50 ? movieScene() : unknown(page, index),
          ),
        }),
    );

    const result = await service.groupNewMovies(config);

    expect(result).toEqual({ grouped: ['Deep Desires'], problem: null });
    expect(stash.findUngroupedScenesIn).toHaveBeenCalledTimes(60);
  });

  it('doesn’t let movies that keep failing hold back the rest', async () => {
    const titles = Array.from({ length: 30 }, (_, index) => `Movie ${index}`);
    whisparr.listFullMovies.mockResolvedValue(
      titles.map((title, index) => ({
        id: index,
        tpdbId: `t${index}`,
        title,
        path: `/data/movies/${title}`,
        filePath: `/data/movies/${title}/film.mp4`,
      })),
    );
    stash.findUngroupedScenesIn.mockResolvedValue({
      total: 30,
      scenes: titles.map((title, index) =>
        movieScene(`/data/stash/movies/${title}/film.mp4`, `s${index}`),
      ),
    });
    // The first 25 can't be grouped (ThePornDB answers nothing for them).
    movieFolders.mockResolvedValue(
      titles.map((title) => `/data/stash/movies/${title}`),
    );
    stashdb.getMovieById.mockImplementation((id: string) =>
      Number(id.slice(1)) < 25
        ? Promise.reject(new Error('not found'))
        : Promise.resolve({ ...details, id, title: `Movie ${id.slice(1)}` }),
    );
    let now = 1_000;
    service.now = () => now;

    const first = await service.groupNewMovies(config);
    expect(first.grouped).toEqual([]);
    // Runs more than six hours apart: the failed ones are due again, but the
    // five not tried yet go first.
    now += 7 * 60 * 60 * 1000;
    const second = await service.groupNewMovies(config);
    expect(second.grouped).toEqual([
      'Movie 25',
      'Movie 26',
      'Movie 27',
      'Movie 28',
      'Movie 29',
    ]);
  });

  it('uses the group it made on a try that couldn’t put the scene in it', async () => {
    stashdb.getMovieById.mockResolvedValue({ ...details, pageUrl: null });
    stash.addSceneToGroup
      .mockRejectedValueOnce(new Error('Stash is busy'))
      .mockResolvedValue(undefined);
    let now = 1_000;
    service.now = () => now;

    const first = await service.groupNewMovies(config);
    expect(first.grouped).toEqual([]);
    now += 7 * 60 * 60 * 1000;
    const second = await service.groupNewMovies(config);

    expect(second.grouped).toEqual(['Deep Desires']);
    expect(stash.createGroup).toHaveBeenCalledTimes(1);
    expect(stash.addSceneToGroup).toHaveBeenLastCalledWith(
      config,
      '41',
      '5',
      expect.anything(),
    );
  });

  it('never uses a group remembered from another Stash server', async () => {
    stashdb.getMovieById.mockResolvedValue({ ...details, pageUrl: null });
    stash.addSceneToGroup
      .mockRejectedValueOnce(new Error('Stash is busy'))
      .mockResolvedValue(undefined);
    await service.groupNewMovies(config);
    expect(stash.createGroup).toHaveBeenCalledTimes(1);

    // Scene 41 on another Stash: a group of its own there.
    stash.createGroup.mockResolvedValue('7');
    await service.groupNewMovies({ baseUrl: 'http://other-stash' });
    expect(stash.createGroup).toHaveBeenCalledTimes(2);
    expect(stash.addSceneToGroup).toHaveBeenLastCalledWith(
      { baseUrl: 'http://other-stash' },
      '41',
      '7',
      expect.anything(),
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
    // Nothing is read: not the movie folders, not Whisparr's list.
    expect(movieFolders).not.toHaveBeenCalled();
    expect(stash.findUngroupedScenesIn).not.toHaveBeenCalled();
    expect(whisparr.listFullMovies).not.toHaveBeenCalled();
  });

  it('says so when where movies are can’t be told', async () => {
    movieFolders.mockRejectedValue(new Error('db down'));
    const result = await service.groupNewMovies(config);
    expect(result.problem).toMatch(/db down/);
    expect(stash.findUngroupedScenesIn).not.toHaveBeenCalled();
  });

  it('leaves a file Whisparr has no movie for alone, without calling it a problem', async () => {
    movieFolders.mockResolvedValue([
      '/data/stash/movies/Deep Desires (2026)',
      '/data/stash/movies/Mine',
    ]);
    stash.findUngroupedScenesIn.mockResolvedValue({
      total: 1,
      scenes: [movieScene('/data/stash/movies/Mine/home.mp4', '50')],
    });

    const result = await service.groupNewMovies(config);

    expect(result).toEqual({ grouped: [], problem: null });
    expect(stashdb.getMovieById).not.toHaveBeenCalled();
    expect(stash.createGroup).not.toHaveBeenCalled();
  });

  it('does nothing without movies in Whisparr, or without ThePornDB', async () => {
    movieFolders.mockResolvedValue([]);
    await expect(service.groupNewMovies(config)).resolves.toEqual({
      grouped: [],
      problem: null,
    });
    expect(stash.findUngroupedScenesIn).not.toHaveBeenCalled();

    movieFolders.mockResolvedValue(['/data/stash/movies/Deep Desires (2026)']);
    catalog.getProvider.mockRejectedValue(new Error('not set up'));
    await expect(service.groupNewMovies(config)).resolves.toEqual({
      grouped: [],
      problem: null,
    });
    expect(stash.createGroup).not.toHaveBeenCalled();
  });

  it('ignores scenes in the movies’ folder that aren’t in a movie’s own', async () => {
    stash.findUngroupedScenesIn.mockResolvedValue({
      total: 2,
      scenes: [
        movieScene('/data/stash/movies_old/x.mp4', '60'),
        movieScene('/data/stash/movies/loose.mp4', '61'),
      ],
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

  const folders = ['/s/movies/A (2020)', '/s/movies/B (2021)'];

  it('finds the movie by its file, or else by the folder holding it', () => {
    expect(
      movieFor(movieScene('/s/movies/A (2020)/a.mkv'), folders, movies, toStash)
        ?.tpdbId,
    ).toBe('a');
    expect(
      movieFor(
        movieScene('/s/movies/B (2021)/renamed.mp4'),
        folders,
        movies,
        toStash,
      )?.tpdbId,
    ).toBe('b');
    expect(
      movieFor(movieScene('/s/movies/C/c.mp4'), folders, movies, toStash),
    ).toBeNull();
  });

  it('never pairs a file with a movie Whisparr reports at a root folder', () => {
    const atRoot = [
      { id: 9, tpdbId: 'r', title: 'R', path: '/w', filePath: null },
      ...movies,
    ];
    expect(
      movieFor(
        movieScene('/s/movies/B (2021)/renamed.mp4'),
        folders,
        atRoot,
        toStash,
      )?.tpdbId,
    ).toBe('b');
  });
});
