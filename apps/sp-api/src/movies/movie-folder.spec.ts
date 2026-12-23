import type { PrismaService } from '../prisma/prisma.service';
import type { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import {
  MovieFolderService,
  hasMovieFile,
  isInMovieFolder,
  movieFoldersFrom,
} from './movie-folder';

const same = (path: string) => path;

function setup(
  options: {
    movieFolders?: string[];
    sceneFolders?: string[];
    rootFolders?: string[];
    mapping?: { whisparrPathFrom?: string; whisparrPathTo?: string };
    whisparr?: boolean;
  } = {},
) {
  const prisma = {
    integrationConfig: {
      findUnique: jest.fn().mockResolvedValue(
        options.whisparr === false
          ? null
          : {
              enabled: true,
              status: 'CONFIGURED',
              baseUrl: 'http://whisparr',
              apiKey: 'key',
            },
      ),
    },
    organizerSettings: {
      findUnique: jest.fn().mockResolvedValue(options.mapping ?? {}),
    },
  };
  const whisparr = {
    listItemFolders: jest.fn().mockResolvedValue({
      movieFolders: options.movieFolders ?? [
        '/data/stash content/movies/Deep Anal Desires (2026)',
      ],
      sceneFolders: options.sceneFolders ?? [
        '/data/stash content/scenes/Glowing Desire',
      ],
    }),
    getRootFolders: jest.fn().mockResolvedValue(
      (options.rootFolders ?? ['/data/stash content']).map((path, index) => ({
        id: index + 1,
        path,
        accessible: true,
      })),
    ),
  };
  const service = new MovieFolderService(
    prisma as unknown as PrismaService,
    whisparr as unknown as WhisparrAdapter,
  );
  return { service, prisma, whisparr };
}

describe('movie folders', () => {
  it('counts each movie’s own folder under a shared root, not the root', async () => {
    const { service } = setup();
    const folders = await service.folders();
    expect(folders).toEqual([
      '/data/stash content/movies/Deep Anal Desires (2026)',
    ]);
    expect(
      hasMovieFile(
        {
          files: [{ path: '/data/stash content/scenes/Glowing Desire/a.mp4' }],
        },
        folders,
      ),
    ).toBe(false);
    expect(
      hasMovieFile(
        {
          files: [
            {
              path: '/data/stash content/movies/Deep Anal Desires (2026)/m.mp4',
            },
          ],
        },
        folders,
      ),
    ).toBe(true);
  });

  it('never trusts a movie folder that is a root folder, holds one, or holds a scene', () => {
    expect(
      movieFoldersFrom(
        {
          movieFolders: [
            '/data/stash content',
            '/data',
            '/data/stash content/movies',
            '/data/stash content/movies/A (2026)',
            '/elsewhere/B (2025)',
          ],
          sceneFolders: ['/data/stash content/movies/scene folder'],
          rootFolders: ['/data/stash content/'],
        },
        same,
      ),
    ).toEqual(['/data/stash content/movies/A (2026)']);
  });

  it('maps the folders to Stash’s paths', () => {
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/data/movies/A (2026)/'],
          sceneFolders: [],
          rootFolders: ['/data'],
        },
        (path) => path.replace('/data', '/mnt/user/data'),
      ),
    ).toEqual(['/mnt/user/data/movies/A (2026)']);
  });

  it('has no movie folders when Whisparr isn’t set up', async () => {
    const { service, whisparr } = setup({ whisparr: false });
    await expect(service.folders()).resolves.toEqual([]);
    expect(whisparr.listItemFolders).not.toHaveBeenCalled();
  });

  it('keeps what Whisparr said for a while, and asks again when told to', async () => {
    const { service, whisparr } = setup();
    let now = 1_000;
    service.now = () => now;
    await service.folders();
    await service.folders();
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(1);
    await service.folders({ fresh: true });
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(2);
    service.forget();
    await service.folders();
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(3);
    now += 10 * 60 * 1000;
    await service.folders();
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(4);
  });

  it('uses what Whisparr said last when it can’t be asked, and throws with nothing known', async () => {
    const { service, whisparr } = setup();
    whisparr.listItemFolders.mockRejectedValueOnce(new Error('down'));
    await expect(service.folders()).rejects.toThrow('down');
    await expect(service.folders()).resolves.toHaveLength(1);
    whisparr.listItemFolders.mockRejectedValueOnce(new Error('down'));
    await expect(service.folders({ fresh: true })).resolves.toHaveLength(1);
  });

  it('uses a changed folder mapping at once, without asking Whisparr again', async () => {
    const { service, prisma, whisparr } = setup();
    await service.folders();
    prisma.organizerSettings.findUnique.mockResolvedValue({
      whisparrPathFrom: '/mnt/user/data/stash content',
      whisparrPathTo: '/data/stash content',
    });
    await expect(service.folders()).resolves.toEqual([
      '/mnt/user/data/stash content/movies/Deep Anal Desires (2026)',
    ]);
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(1);
  });

  it('keeps what Whisparr said last as the fallback after a movie is requested', async () => {
    const { service, whisparr } = setup();
    await service.folders();
    service.forget();
    whisparr.listItemFolders.mockRejectedValueOnce(new Error('down'));
    await expect(service.folders()).resolves.toHaveLength(1);
  });

  it('doesn’t keep an answer asked for before a movie was requested', async () => {
    const { service, whisparr } = setup();
    let answer: (value: unknown) => void = () => undefined;
    whisparr.listItemFolders.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const early = service.folders();
    await new Promise((resolve) => setImmediate(resolve));
    service.forget();
    answer({ movieFolders: [], sceneFolders: [] });
    await expect(early).resolves.toEqual([]);
    // The next look asks again, and sees the requested movie.
    await expect(service.folders()).resolves.toHaveLength(1);
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(2);
  });

  it('never counts a folder the mapping turns into nothing or the whole disk', () => {
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/media/movies/A', '/media/movies/B'],
          sceneFolders: [],
          rootFolders: ['/media/movies'],
        },
        (path) =>
          path === '/media/movies/A'
            ? ''
            : path === '/media/movies/B'
              ? '/'
              : path,
      ),
    ).toEqual([]);
  });

  it('never counts a folder the mapping turns into a drive', () => {
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/remote/A', '/remote/B'],
          sceneFolders: [],
          rootFolders: ['/remote'],
        },
        (path) =>
          path === '/remote/A' ? 'C:' : path.replace('/remote', 'C:\\Movies'),
      ),
    ).toEqual(['C:\\Movies/B']);
  });

  it('never counts a folder the mapping turns into a network share', () => {
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/remote/A', '/remote/B', '/remote/C'],
          sceneFolders: [],
          rootFolders: ['/remote'],
        },
        (path) =>
          ({
            '/remote/A': '\\\\nas\\media',
            '/remote/B': '//nas/media/',
            '/remote/C': '\\\\nas\\media\\C',
          })[path] ?? path,
      ),
    ).toEqual(['\\\\nas\\media\\C']);
  });

  it('checks roots and scenes again once mapped', () => {
    // Whisparr's /remote/A maps to Stash's /stash, the root its scenes are in.
    const toStash = (path: string) =>
      path.startsWith('/remote/A') ? path.replace('/remote/A', '/stash') : path;
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/remote/A'],
          sceneFolders: ['/stash/B'],
          rootFolders: ['/remote', '/stash'],
        },
        toStash,
      ),
    ).toEqual([]);
    expect(
      movieFoldersFrom(
        {
          movieFolders: ['/remote/A'],
          sceneFolders: ['/elsewhere/A/B'],
          rootFolders: ['/remote'],
        },
        (path) => path.replace('/elsewhere/A', '/remote/A'),
      ),
    ).toEqual([]);
  });

  it('asks Whisparr itself on a fresh look, and keeps that answer for the next', async () => {
    const { service, whisparr } = setup();
    let answer: (value: unknown) => void = () => undefined;
    whisparr.listItemFolders.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    // A look already on its way, from before a new import.
    const early = service.folders();
    await new Promise((resolve) => setImmediate(resolve));
    whisparr.listItemFolders.mockResolvedValueOnce({
      movieFolders: [
        '/data/stash content/movies/Deep Anal Desires (2026)',
        '/data/stash content/movies/New (2026)',
      ],
      sceneFolders: [],
    });
    const fresh = await service.folders({ fresh: true });
    expect(fresh).toHaveLength(2);
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(2);
    // The older read ends last; it doesn't put its answer back.
    answer({ movieFolders: [], sceneFolders: [] });
    await early;
    await expect(service.folders()).resolves.toEqual(fresh);
    expect(whisparr.listItemFolders).toHaveBeenCalledTimes(2);
  });

  it('falls back to an answer another read brought in while a fresh one failed', async () => {
    const { service, whisparr } = setup();
    let answerFirst: (value: unknown) => void = () => undefined;
    let failFresh: (error: Error) => void = () => undefined;
    whisparr.listItemFolders
      .mockImplementationOnce(
        () => new Promise((resolve) => (answerFirst = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise((_resolve, reject) => (failFresh = reject)),
      );
    const first = service.folders();
    await new Promise((resolve) => setImmediate(resolve));
    const fresh = service.folders({ fresh: true });
    await new Promise((resolve) => setImmediate(resolve));
    answerFirst({
      movieFolders: ['/data/stash content/movies/Deep Anal Desires (2026)'],
      sceneFolders: [],
    });
    await first;
    failFresh(new Error('down'));
    await expect(fresh).resolves.toHaveLength(1);
  });

  it('throws when the settings can’t be read, rather than taking movies for scenes', async () => {
    const { service, prisma } = setup();
    prisma.integrationConfig.findUnique.mockRejectedValue(new Error('db down'));
    await expect(service.folders()).rejects.toThrow('db down');
  });

  it('tells files inside the folder from ones next to it', () => {
    expect(isInMovieFolder('/data/movies/A (2026)/a.mp4', '/data/movies')).toBe(
      true,
    );
    expect(isInMovieFolder('/data/movies/a.mp4', '/data/movies/')).toBe(true);
    expect(isInMovieFolder('/data/movies_hd/a.mp4', '/data/movies')).toBe(
      false,
    );
    expect(isInMovieFolder('/data/movies', '/data/movies')).toBe(false);
    expect(isInMovieFolder('D:\\movies\\a.mp4', 'D:\\movies')).toBe(true);
    expect(isInMovieFolder('/data/movies/a.mp4', null)).toBe(false);
  });

  it('counts a scene as a movie when any of its files is in a movie folder', () => {
    const scene = {
      files: [{ path: '/data/scenes/x.mp4' }, { path: '/data/movies/A/a.mp4' }],
    };
    expect(hasMovieFile(scene, ['/data/other', '/data/movies/A'])).toBe(true);
    expect(hasMovieFile(scene, ['/data/other'])).toBe(false);
    expect(hasMovieFile(scene, [])).toBe(false);
  });
});
