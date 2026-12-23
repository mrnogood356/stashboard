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
