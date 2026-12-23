import { hasMovieFile, isInMovieFolder, readMovieFolder } from './movie-folder';

function source(
  movieRootFolderPath: string | null,
  mapping: { whisparrPathFrom?: string; whisparrPathTo?: string } = {},
) {
  return {
    requestSettings: {
      findUnique: jest.fn().mockResolvedValue({ movieRootFolderPath }),
    },
    organizerSettings: {
      findUnique: jest.fn().mockResolvedValue(mapping),
    },
  };
}

describe('movie folder', () => {
  it('reads the movie folder as Stash sees it, through the folder mapping', async () => {
    await expect(
      readMovieFolder(
        source('/movies/', {
          whisparrPathFrom: '/data/stash content',
          whisparrPathTo: '/movies',
        }),
      ),
    ).resolves.toBe('/data/stash content');
    await expect(readMovieFolder(source('  '))).resolves.toBeNull();
  });

  it('still reads the folder when the mapping can’t be read', async () => {
    const prisma = source('/data/movies');
    prisma.organizerSettings.findUnique.mockRejectedValue(new Error('down'));
    await expect(readMovieFolder(prisma)).resolves.toBe('/data/movies');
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

  it('counts a scene as a movie when any of its files is in the folder', () => {
    const scene = {
      files: [{ path: '/data/scenes/x.mp4' }, { path: '/data/movies/A/a.mp4' }],
    };
    expect(hasMovieFile(scene, '/data/movies')).toBe(true);
    expect(hasMovieFile(scene, '/data/other')).toBe(false);
    expect(hasMovieFile(scene, null)).toBe(false);
  });
});
