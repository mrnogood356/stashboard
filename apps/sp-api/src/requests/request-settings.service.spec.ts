import type { PrismaService } from '../prisma/prisma.service';
import {
  RequestSettingsService,
  startingMovieRootFolder,
} from './request-settings.service';

describe('RequestSettingsService', () => {
  const row = {
    key: 'GLOBAL',
    defaultQualityProfileId: 7,
    movieRootFolderPath: '/data/movies',
    createdAt: new Date('2026-12-22T15:00:00Z'),
    updatedAt: new Date('2026-12-22T16:00:00Z'),
  };

  function setup() {
    const upsert = jest.fn().mockResolvedValue(row);
    const prisma = {
      requestSettings: { upsert, findUnique: jest.fn() },
    } as unknown as PrismaService;
    return { service: new RequestSettingsService(prisma), upsert };
  }

  it('saves the movie folder alone, leaving the quality profile as it is', async () => {
    const { service, upsert } = setup();

    await expect(
      service.update({ movieRootFolderPath: ' /data/movies ' }),
    ).resolves.toEqual({
      defaultQualityProfileId: 7,
      movieRootFolderPath: '/data/movies',
      updatedAt: '2026-12-22T16:00:00.000Z',
    });
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'GLOBAL' },
      create: { key: 'GLOBAL', movieRootFolderPath: '/data/movies' },
      update: { movieRootFolderPath: '/data/movies' },
    });
  });

  it('saves the quality profile alone, and null as Whisparr’s first', async () => {
    const { service, upsert } = setup();

    await service.update({ defaultQualityProfileId: null });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { defaultQualityProfileId: null } }),
    );
  });

  it('starts a movie in the chosen folder only while Whisparr can reach it', () => {
    const folders = [
      { path: '/data/movies', accessible: true },
      { path: '/data/offline', accessible: false },
    ];
    expect(startingMovieRootFolder(folders, '/data/movies')).toBe(
      '/data/movies',
    );
    expect(startingMovieRootFolder(folders, '/data/offline')).toBeNull();
    expect(startingMovieRootFolder(folders, '/data/gone')).toBeNull();
    expect(startingMovieRootFolder(folders, null)).toBeNull();
  });
});
