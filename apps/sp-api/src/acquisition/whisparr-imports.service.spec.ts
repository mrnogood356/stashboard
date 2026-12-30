import { IntegrationStatus } from '@prisma/client';
import type { IntegrationsService } from '../integrations/integrations.service';
import type {
  WhisparrAdapter,
  WhisparrImportProblem,
  WhisparrManualImportFile,
} from '../providers/whisparr/whisparr.adapter';
import { WhisparrImportsService } from './whisparr-imports.service';

function problem(
  overrides: Partial<WhisparrImportProblem> = {},
): WhisparrImportProblem {
  return {
    queueId: 7,
    downloadId: 'SABnzbd_nzo_1',
    title: 'Jane.Doe.Beach.Day.1080p',
    movieId: 42,
    movieTitle: 'Beach Day',
    state: 'importBlocked',
    status: 'completed',
    messages: ['Not an upgrade for existing movie file'],
    outputPath: '/downloads/complete/Jane.Doe.Beach.Day.1080p',
    added: '2026-11-01T10:00:00Z',
    ...overrides,
  };
}

function file(
  overrides: Partial<WhisparrManualImportFile> = {},
): WhisparrManualImportFile {
  return {
    path: '/downloads/complete/Jane.Doe.Beach.Day.1080p/scene.mp4',
    name: 'scene.mp4',
    size: 1000,
    movieId: null,
    movieTitle: null,
    quality: { quality: { id: 7 } },
    languages: [],
    releaseGroup: null,
    rejections: [],
    ...overrides,
  };
}

function setup(
  problems: WhisparrImportProblem[],
  files: WhisparrManualImportFile[] = [],
) {
  const whisparr = {
    getImportProblems: jest.fn().mockResolvedValue(problems),
    getManualImportFiles: jest.fn().mockResolvedValue(files),
    startManualImport: jest.fn().mockResolvedValue(1),
    getCommandStatus: jest
      .fn()
      .mockResolvedValue({ status: 'completed', message: null }),
    removeQueueItem: jest.fn().mockResolvedValue(undefined),
  };
  const integrations = {
    findOne: jest.fn().mockResolvedValue({
      enabled: true,
      status: IntegrationStatus.CONFIGURED,
      baseUrl: 'http://whisparr:6969/',
      apiKey: 'k',
    }),
  };
  const service = new WhisparrImportsService(
    integrations as unknown as IntegrationsService,
    whisparr as unknown as WhisparrAdapter,
  );
  service.sleep = () => Promise.resolve();
  return { service, whisparr };
}

describe('WhisparrImportsService', () => {
  it('lists stuck downloads, importable when Whisparr says where they are', async () => {
    const { service } = setup([
      problem(),
      problem({ queueId: 8, movieId: null, movieTitle: null }),
    ]);

    const result = await service.list();

    expect(result.whisparrQueueUrl).toBe('http://whisparr:6969/activity/queue');
    expect(result.items.map((item) => item.canImport)).toEqual([true, true]);
  });

  it('imports the videos Whisparr can tie to the scene, leaving samples out', async () => {
    const { service, whisparr } = setup(
      [problem()],
      [file(), file({ path: '/x/sample.mp4', rejections: ['Sample'] })],
    );

    await expect(service.import(7)).resolves.toMatchObject({
      importState: 'done',
    });

    expect(whisparr.startManualImport).toHaveBeenCalledWith(
      expect.anything(),
      [
        expect.objectContaining({
          movieId: 42,
          downloadId: 'SABnzbd_nzo_1',
          item: expect.objectContaining({ name: 'scene.mp4' }),
        }),
      ],
      'auto',
    );
  });

  it('says to pick the scene in Whisparr when it can’t tell which it is', async () => {
    const { service, whisparr } = setup([problem({ movieId: null })], [file()]);

    await expect(service.import(7)).rejects.toThrow('Manual Import');
    expect(whisparr.startManualImport).not.toHaveBeenCalled();
  });

  it('never gives several unidentified videos the queue’s scene', async () => {
    const { service, whisparr } = setup(
      [problem()],
      [file({ path: '/x/a.mp4' }), file({ path: '/x/b.mp4' })],
    );

    await expect(service.import(7)).rejects.toThrow('Manual Import');
    expect(whisparr.startManualImport).not.toHaveBeenCalled();
  });

  it('doesn’t give the queue’s scene to an unidentified video beside an identified one', async () => {
    const { service, whisparr } = setup(
      [problem()],
      [file({ path: '/x/a.mp4', movieId: 42 }), file({ path: '/x/b.mp4' })],
    );

    await service.import(7);

    // Only the video Whisparr tied to a scene; the other is another scene's, maybe.
    const [, picked] = whisparr.startManualImport.mock.calls[0];
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ movieId: 42 });
    expect(picked[0].item.path).toBe('/x/a.mp4');
  });

  it('says when Whisparr’s import failed, and when it’s still going', async () => {
    const { service, whisparr } = setup([problem()], [file()]);
    whisparr.getCommandStatus.mockResolvedValueOnce({
      status: 'failed',
      message: 'Not enough free space',
    });
    await expect(service.import(7)).rejects.toThrow('Not enough free space');

    whisparr.getCommandStatus.mockResolvedValue({
      status: 'started',
      message: null,
    });
    await expect(service.import(7)).resolves.toMatchObject({
      importState: 'importing',
    });
  });

  it('removes one from the queue, and from the download client when asked', async () => {
    const { service, whisparr } = setup([problem()]);

    await service.remove(7, true);

    expect(whisparr.removeQueueItem).toHaveBeenCalledWith(
      expect.anything(),
      7,
      true,
    );
  });
});

describe('WhisparrImportsService: downloads Whisparr can’t see have finished', () => {
  const now = Date.parse('2026-12-30T04:00:00Z');
  function setupHidden(
    history: Array<{ nzoId: string; status: string; completedAt: Date | null }>,
    mappings: Array<{
      host: string;
      remotePath: string;
      localPath: string;
    }> = [],
  ) {
    const whisparr = {
      getImportProblems: jest.fn().mockResolvedValue([]),
      getDownloadingQueue: jest.fn().mockResolvedValue([
        {
          queueId: 11,
          downloadId: 'SABnzbd_nzo_old',
          title: 'Jane.Doe.Lake.1080p',
          movieId: 50,
          movieTitle: 'Lake',
          added: null,
        },
        {
          queueId: 12,
          downloadId: 'SABnzbd_nzo_busy',
          title: 'Jane.Doe.Garden.1080p',
          movieId: 51,
          movieTitle: 'Garden',
          added: null,
        },
      ]),
      getRemotePathMappings: jest.fn().mockResolvedValue(mappings),
      getManualImportItems: jest.fn().mockResolvedValue([
        {
          path: '/data/downloads/Jane.Doe.Lake.1080p/lake.mp4',
          quality: {},
          languages: [],
          releaseGroup: null,
          rejections: [],
        },
        {
          path: '/data/downloads/Jane.Doe.Lake.1080p/sample.mp4',
          quality: {},
          languages: [],
          releaseGroup: null,
          rejections: ['Sample'],
        },
      ]),
      startManualImport: jest.fn().mockResolvedValue(3),
      getCommandStatus: jest
        .fn()
        .mockResolvedValue({ status: 'completed', message: null }),
      removeQueueItem: jest.fn().mockResolvedValue(undefined),
    };
    const integrations = {
      findOne: jest.fn().mockResolvedValue({
        enabled: true,
        status: IntegrationStatus.CONFIGURED,
        baseUrl: 'http://whisparr:6969',
        apiKey: 'k',
      }),
    };
    const prisma = {
      integrationConfig: {
        findUnique: jest.fn(({ where }: { where: { type: string } }) =>
          Promise.resolve(
            where.type === 'SABNZBD'
              ? {
                  type: 'SABNZBD',
                  enabled: true,
                  status: IntegrationStatus.CONFIGURED,
                  baseUrl: 'http://sab:8080',
                  apiKey: 'k',
                }
              : null,
          ),
        ),
      },
    };
    const sabnzbd = {
      jobs: jest.fn().mockResolvedValue({
        queue: [],
        history: history.map((job) => ({
          ...job,
          name: null,
          category: 'whisparr',
          storage: `/downloads/complete/${job.nzoId}`,
          failMessage: null,
        })),
      }),
    };
    const service = new WhisparrImportsService(
      integrations as unknown as IntegrationsService,
      whisparr as unknown as WhisparrAdapter,
      prisma as never,
      sabnzbd as never,
    );
    service.sleep = () => Promise.resolve();
    service.now = () => now;
    return { service, whisparr, sabnzbd };
  }

  it('lists one the client finished a while ago that Whisparr still shows downloading', async () => {
    const { service } = setupHidden([
      {
        nzoId: 'SABnzbd_nzo_old',
        status: 'Completed',
        completedAt: new Date(now - 45 * 60_000),
      },
      // Just finished: Whisparr may simply not have looked yet.
      {
        nzoId: 'SABnzbd_nzo_busy',
        status: 'Completed',
        completedAt: new Date(now - 2 * 60_000),
      },
    ]);
    const result = await service.list(now);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      queueId: 11,
      hidden: true,
      canImport: true,
      outputPath: '/downloads/complete/SABnzbd_nzo_old',
    });
    expect(result.items[0].messages[0]).toContain('45 minutes ago');
  });

  it('imports it from its folder as Whisparr sees it, through its path mappings', async () => {
    const { service, whisparr } = setupHidden(
      [
        {
          nzoId: 'SABnzbd_nzo_old',
          status: 'Completed',
          completedAt: new Date(now - 45 * 60_000),
        },
      ],
      [
        {
          host: 'sab',
          remotePath: '/downloads/complete/',
          localPath: '/data/downloads/',
        },
      ],
    );
    await expect(service.import(11)).resolves.toMatchObject({
      importState: 'done',
    });
    expect(whisparr.getManualImportItems).toHaveBeenCalledWith(
      expect.anything(),
      '/data/downloads/SABnzbd_nzo_old',
      50,
    );
    expect(whisparr.startManualImport).toHaveBeenCalledWith(
      expect.anything(),
      [
        expect.objectContaining({
          movieId: 50,
          downloadId: 'SABnzbd_nzo_old',
          item: expect.objectContaining({
            path: '/data/downloads/Jane.Doe.Lake.1080p/lake.mp4',
          }),
        }),
      ],
      'auto',
    );
  });

  it('removes one from Whisparr’s queue, as it does a stuck import', async () => {
    const { service, whisparr } = setupHidden([
      {
        nzoId: 'SABnzbd_nzo_old',
        status: 'Completed',
        completedAt: new Date(now - 45 * 60_000),
      },
    ]);
    await service.remove(11, false);
    expect(whisparr.removeQueueItem).toHaveBeenCalledWith(
      expect.anything(),
      11,
      false,
    );
  });

  it('lists nothing extra without a download client to ask', async () => {
    const { service, sabnzbd } = setupHidden([]);
    sabnzbd.jobs.mockRejectedValue(new Error('down'));
    await expect(service.list(now)).resolves.toMatchObject({ items: [] });
  });
});
