import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { LibrarySceneQueryService } from '../src/library/library-scene-query.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { assertDisposableDatabase } from './disposable-database';

/**
 * Library → Movies is the scenes whose file is in the movie folder; Scenes
 * is the rest. Run in a real Postgres, since the folder is matched with
 * LIKE: a folder's own % _ and \ must match only themselves.
 */
// Before any hook: the suite deletes library rows.
assertDisposableDatabase(process.env.DATABASE_URL);

describe('Library: movies by their folder (Postgres)', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const query = new LibrarySceneQueryService(
    prisma as unknown as PrismaService,
  );
  const ours = { stashSceneId: { startsWith: 'e2e-folder-' } };
  const files: Record<string, string | null> = {
    movie: '/media/movies_hd/A Movie.mp4',
    // One character apart: "_" isn't a wildcard.
    lookalike: '/media/moviesXhd/Not a movie.mp4',
    percent: '/media/100%/B Movie.mp4',
    windows: 'D:\\movies\\C Movie.mp4',
    unknown: null,
  };

  beforeAll(async () => {
    await prisma.librarySceneIndex.deleteMany({ where: ours });
    for (const [name, filePath] of Object.entries(files)) {
      await prisma.librarySceneIndex.create({
        data: {
          stashSceneId: `e2e-folder-${name}`,
          title: name,
          viewUrl: `http://stash.local/scenes/${name}`,
          lastSyncedAt: new Date(),
          filePath,
        },
      });
    }
  });

  afterAll(async () => {
    await prisma.librarySceneIndex.deleteMany({ where: ours });
    await prisma.$disconnect();
    await pool.end();
  });

  const titles = async (filters: {
    insideFolders?: string[];
    outsideFolders?: string[];
  }) =>
    (
      await query.getScenesFeed(1, 50, {
        sort: 'TITLE',
        direction: 'ASC',
        ...filters,
      })
    ).items
      .map((item) => item.title)
      .filter((title) => title in files);

  it('matches a folder with _ in its name exactly', async () => {
    expect(await titles({ insideFolders: ['/media/movies_hd'] })).toEqual([
      'movie',
    ]);
    expect(await titles({ outsideFolders: ['/media/movies_hd'] })).toEqual([
      'lookalike',
      'percent',
      'unknown',
      'windows',
    ]);
  });

  it('matches folders with % and backslashes as they are', async () => {
    expect(await titles({ insideFolders: ['/media/100%'] })).toEqual([
      'percent',
    ]);
    expect(await titles({ insideFolders: ['D:\\movies'] })).toEqual([
      'windows',
    ]);
  });

  it('takes several movie folders together', async () => {
    expect(
      await titles({ insideFolders: ['/media/movies_hd', '/media/100%'] }),
    ).toEqual(['movie', 'percent']);
    expect(
      await titles({ outsideFolders: ['/media/movies_hd', '/media/100%'] }),
    ).toEqual(['lookalike', 'unknown', 'windows']);
  });

  it('takes the root folder as everything with a path', async () => {
    expect(await titles({ insideFolders: ['/'] })).toEqual([
      'lookalike',
      'movie',
      'percent',
    ]);
    expect(await titles({ outsideFolders: ['/'] })).toEqual([
      'unknown',
      'windows',
    ]);
  });
});
