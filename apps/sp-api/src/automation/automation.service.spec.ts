import { jobHeartbeats } from '../about/job-heartbeats';
import * as os from 'node:os';
import type { IndexingService } from '../indexing/indexing.service';
import type { OrganizerService } from '../organizer/organizer.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import { importedFolder } from './automation.controller';
import { AutomationService, stashTimestamp } from './automation.service';

describe('AutomationService', () => {
  let settings: Record<string, unknown>;
  let movieFolders: jest.Mock;
  let prisma: {
    libraryAutomationSettings: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    sceneIndex: { findMany: jest.Mock };
    organizerSettings: { findUnique: jest.Mock };
    integrationConfig: { findUnique: jest.Mock };
  };
  let stash: {
    startLibraryTask: jest.Mock;
    waitForJob: jest.Mock;
    findLocalScenes: jest.Mock;
    scenesWithoutPreview: jest.Mock;
    rescanForPreviews: jest.Mock;
    getJobQueue: jest.Mock;
  };
  let indexing: {
    syncLibraryProjection: jest.Mock;
    requestImmediateRefresh: jest.Mock;
  };
  let service: AutomationService;

  beforeEach(() => {
    settings = {
      key: 'GLOBAL',
      scanOnImport: true,
      identifyNew: true,
      generateNew: true,
      webhookToken: 'secret-token',
      lastRunAt: null,
      lastRunStatus: null,
      lastRunMessage: null,
      lastRunReason: null,
    };
    prisma = {
      libraryAutomationSettings: {
        findUnique: jest.fn(() => Promise.resolve(settings)),
        create: jest.fn(),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          settings = { ...settings, ...data };
          return Promise.resolve(settings);
        }),
      },
      sceneIndex: { findMany: jest.fn().mockResolvedValue([]) },
      organizerSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      integrationConfig: {
        findUnique: jest.fn().mockResolvedValue({
          type: 'STASH',
          enabled: true,
          status: 'CONFIGURED',
          baseUrl: 'http://stash.local',
          apiKey: 'k',
        }),
      },
    };
    stash = {
      startLibraryTask: jest.fn((_config, task: string) =>
        Promise.resolve(`${task}-job`),
      ),
      waitForJob: jest.fn().mockResolvedValue('FINISHED'),
      findLocalScenes: jest
        .fn()
        .mockResolvedValue({ total: 2, items: [{ id: '41' }, { id: '42' }] }),
      // Every scene has its hover preview unless a test says otherwise.
      scenesWithoutPreview: jest
        .fn()
        .mockResolvedValue({ missing: [], unanswered: [] }),
      rescanForPreviews: jest.fn().mockResolvedValue(null),
      getJobQueue: jest.fn().mockResolvedValue([]),
    };
    indexing = {
      syncLibraryProjection: jest.fn().mockResolvedValue(null),
      requestImmediateRefresh: jest.fn().mockResolvedValue(undefined),
    };
    service = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
    );
    // Whisparr has no movies, unless a test says otherwise.
    movieFolders = jest.fn().mockResolvedValue([]);
    withMovieFolders(service);
    service.sleep = () => Promise.resolve();
  });

  /** Gives a service the movie folders this test's Whisparr reports. */
  function withMovieFolders(target: AutomationService): void {
    (target as unknown as { movieFolder: unknown }).movieFolder = {
      folders: movieFolders,
    };
  }

  afterEach(() => jest.useRealTimers());

  it('keeps a webhook token it can’t unlock, and refuses every call until it’s replaced', async () => {
    settings = { ...settings, webhookToken: null };

    await expect(service.verifyToken('secret-token')).resolves.toBe(false);
    await expect(service.verifyToken('')).resolves.toBe(false);
    // Nothing overwrites the stored token: the right key may come back.
    expect(prisma.libraryAutomationSettings.update).not.toHaveBeenCalled();

    // Making a new link in Settings works again.
    const fresh = await service.regenerateToken();
    const token = fresh.webhookPath.split('/').pop() ?? '';
    await expect(service.verifyToken(token)).resolves.toBe(true);
  });

  it('logs and stops, without rejecting, when its settings can’t be read', async () => {
    // Webhooks and Run now start a run without waiting for it: a rejection
    // there would be unhandled and stop the server.
    prisma.libraryAutomationSettings.findUnique.mockRejectedValueOnce(
      new Error('database went away'),
    );

    await expect(service.run('webhook')).resolves.toBeUndefined();
    expect(service.isRunning()).toBe(false);
    expect(stash.startLibraryTask).not.toHaveBeenCalled();
  });

  it('marks folder watching failed when a run it started can’t read the settings', async () => {
    jobHeartbeats.record('folder-watch', 'ok', 'Watching 1 folder.');
    prisma.libraryAutomationSettings.findUnique.mockRejectedValueOnce(
      new Error('database went away'),
    );

    await service.run('files');
    expect(jobHeartbeats.get('folder-watch')).toMatchObject({
      status: 'failed',
    });
  });

  it('scans, identifies and generates previews for the new scenes, then refreshes Stashboard', async () => {
    await service.run('manual', ['stashdb-1']);

    expect(
      stash.startLibraryTask.mock.calls.map((call) => [call[1], call[2]]),
    ).toEqual([
      ['scan', undefined],
      ['generate', ['41', '42']],
      ['identify', ['41', '42']],
    ]);
    const filter = stash.findLocalScenes.mock.calls[0][1].sceneFilter;
    expect(filter.created_at.modifier).toBe('GREATER_THAN');
    expect(indexing.syncLibraryProjection).toHaveBeenCalled();
    expect(indexing.requestImmediateRefresh).toHaveBeenCalledWith(
      ['stashdb-1'],
      'automation',
    );
    expect(settings.lastRunStatus).toBe('DONE');
    expect(settings.lastRunMessage).toBe(
      'Found 2 new scenes, previews generated, identified.',
    );
  });

  it('keeps movies out of Stash’s Identify and puts them in their Stash group', async () => {
    movieFolders.mockResolvedValue(['/data/movies/Film (2026)']);
    Object.assign(stash, {
      getOrganizerScene: jest.fn((_config, id: string) =>
        Promise.resolve({
          id,
          files: [
            {
              path:
                id === '41'
                  ? '/data/movies/Film (2026)/film.mp4'
                  : '/data/scenes/b.mp4',
            },
          ],
        }),
      ),
    });
    const groupNewMovies = jest
      .fn()
      .mockResolvedValue({ grouped: ['Film'], problem: null });
    (service as unknown as { movieGroups: unknown }).movieGroups = {
      groupNewMovies,
    };

    await service.run('manual');

    expect(
      stash.startLibraryTask.mock.calls.map((call) => [call[1], call[2]]),
    ).toEqual([
      ['scan', undefined],
      ['generate', ['41', '42']],
      ['identify', ['42']],
    ]);
    expect(groupNewMovies).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'http://stash.local' }),
    );
    expect(settings.lastRunMessage).toContain('put 1 movie in a Stash group');
    // Asked afresh: a new import can be a movie added since the last look.
    expect(movieFolders).toHaveBeenCalledWith({ fresh: true });
  });

  it('leaves a new scene it can’t check out of Identify when Whisparr has movies', async () => {
    movieFolders.mockResolvedValue(['/data/movies/Film (2026)']);
    Object.assign(stash, {
      getOrganizerScene: jest.fn((_config, id: string) =>
        id === '41'
          ? Promise.reject(new Error('Stash is busy'))
          : Promise.resolve({ id, files: [{ path: '/data/scenes/b.mp4' }] }),
      ),
    });

    await service.run('manual');

    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      ['42'],
    );

    // The next run, with nothing new, tries it again, and now it's a scene.
    stash.startLibraryTask.mockClear();
    stash.findLocalScenes.mockResolvedValue({ total: 0, items: [] });
    (
      stash as unknown as { getOrganizerScene: jest.Mock }
    ).getOrganizerScene.mockImplementation((_config, id: string) =>
      Promise.resolve({ id, files: [{ path: '/data/scenes/a.mp4' }] }),
    );
    await service.run('manual');
    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      ['41'],
    );
  });

  it('keeps new scenes for the next run when where movies are can’t be told', async () => {
    movieFolders.mockRejectedValue(new Error('Whisparr is down'));
    Object.assign(stash, {
      getOrganizerScene: jest.fn((_config, id: string) =>
        Promise.resolve({ id, files: [{ path: '/data/scenes/a.mp4' }] }),
      ),
    });

    await service.run('manual');
    expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      expect.anything(),
    );
    // The run still finished; the scenes come back next time.
    expect(settings.lastRunStatus).toBe('DONE');

    movieFolders.mockResolvedValue([]);
    stash.startLibraryTask.mockClear();
    stash.findLocalScenes.mockResolvedValue({ total: 0, items: [] });
    await service.run('manual');
    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      ['41', '42'],
    );
  });

  it('forgets waiting scenes once Whisparr has no movies, and keeps them to their Stash', async () => {
    movieFolders.mockResolvedValue(['/data/movies/Film (2026)']);
    const getOrganizerScene = jest.fn((_config, id: string) =>
      id === '41'
        ? Promise.reject(new Error('Stash is busy'))
        : Promise.resolve({ id, files: [{ path: '/data/scenes/b.mp4' }] }),
    );
    Object.assign(stash, { getOrganizerScene });
    await service.run('manual');

    // Another Stash: scene 41 there is some other scene, not the one waiting.
    prisma.integrationConfig.findUnique.mockResolvedValue({
      type: 'STASH',
      enabled: true,
      status: 'CONFIGURED',
      baseUrl: 'http://other-stash.local',
      apiKey: 'k',
    });
    stash.findLocalScenes.mockResolvedValue({ total: 0, items: [] });
    stash.startLibraryTask.mockClear();
    await service.run('manual');
    expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      expect.anything(),
    );

    // Back on the first Stash, with Whisparr's movies gone: it's a scene
    // now, identified once, then no longer waiting.
    prisma.integrationConfig.findUnique.mockResolvedValue({
      type: 'STASH',
      enabled: true,
      status: 'CONFIGURED',
      baseUrl: 'http://stash.local',
      apiKey: 'k',
    });
    movieFolders.mockResolvedValue([]);
    await service.run('manual');
    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      ['41'],
    );
    stash.startLibraryTask.mockClear();
    await service.run('manual');
    expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      expect.anything(),
    );
  });

  it('puts a grouping problem in the run’s summary', async () => {
    (service as unknown as { movieGroups: unknown }).movieGroups = {
      groupNewMovies: jest.fn().mockResolvedValue({
        grouped: [],
        problem: 'Couldn’t put “Film” in a group: Stash said no',
      }),
    };
    await service.run('manual');
    expect(settings.lastRunMessage).toContain(
      'movie groups: Couldn’t put “Film” in a group: Stash said no',
    );
  });

  it('removes sample clips that came with an import before doing anything else with them', async () => {
    settings = { ...settings, removeSamples: true };
    const deleteScene = jest.fn().mockResolvedValue(undefined);
    Object.assign(stash, {
      findSampleScenes: jest.fn().mockResolvedValue([
        { id: '41', file: { path: '/data/scenes/A/Sample/a-sample.mkv' } },
        // An old sample, not from this import: left alone.
        { id: '7', file: { path: '/data/old/sample.mkv' } },
      ]),
      deleteScene,
    });

    await service.run('manual');

    expect(deleteScene).toHaveBeenCalledTimes(1);
    expect(deleteScene).toHaveBeenCalledWith(expect.anything(), '41', true);
    expect(
      stash.startLibraryTask.mock.calls.map((call) => [call[1], call[2]]),
    ).toEqual([
      ['scan', undefined],
      ['generate', ['42']],
      ['identify', ['42']],
    ]);
    expect(settings.lastRunMessage).toContain('removed 1 sample');
  });

  it('only scans when identify and generate are off', async () => {
    settings = { ...settings, identifyNew: false, generateNew: false };

    await service.run('manual');

    expect(stash.startLibraryTask.mock.calls.map((call) => call[1])).toEqual([
      'scan',
    ]);
  });

  it('stops and reports when the scan fails', async () => {
    stash.waitForJob.mockResolvedValueOnce('FAILED');

    await service.run('manual');

    expect(stash.findLocalScenes).not.toHaveBeenCalled();
    expect(settings.lastRunStatus).toBe('FAILED');
    expect(settings.lastRunMessage).toBe('Stash scan failed.');
  });

  it('says to restart Stash when its queue is stuck behind a job at 100%', async () => {
    stash.waitForJob.mockResolvedValueOnce('STUCK');

    await service.run('manual');

    expect(stash.findLocalScenes).not.toHaveBeenCalled();
    expect(settings.lastRunStatus).toBe('FAILED');
    expect(settings.lastRunMessage).toContain('Restart Stash');
  });

  it('stops and says to restart Stash when Identify or Generate is stuck at 100%', async () => {
    settings.identifyNew = true;
    stash.waitForJob
      .mockResolvedValueOnce('FINISHED')
      .mockResolvedValue('STUCK');

    await service.run('manual');

    expect(settings.lastRunStatus).toBe('FAILED');
    expect(settings.lastRunMessage).toContain('stuck at 100%');
    expect(settings.lastRunMessage).toContain('Restart Stash');
  });

  it('keeps going and says so when Identify cannot start', async () => {
    stash.startLibraryTask.mockImplementation((_config, task: string) =>
      task === 'identify'
        ? Promise.reject(new Error('no StashDB source'))
        : Promise.resolve(`${task}-job`),
    );

    await service.run('manual');

    expect(settings.lastRunMessage).toBe(
      'Found 2 new scenes, previews generated, identify skipped (no StashDB source).',
    );
  });

  it('never runs two scans at once when triggers arrive together', async () => {
    let scanning = 0;
    let mostAtOnce = 0;
    stash.startLibraryTask.mockImplementation(async (_config, task: string) => {
      if (task === 'scan') {
        scanning += 1;
        mostAtOnce = Math.max(mostAtOnce, scanning);
        await new Promise((resolve) => setTimeout(resolve, 5));
        scanning -= 1;
      }
      return `${task}-job`;
    });

    await Promise.all([service.run('manual'), service.run('webhook')]);
    while (service.isRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(mostAtOnce).toBe(1);
  });

  it('still does a Run now that arrives while an automatic trigger is being turned away', async () => {
    settings = { ...settings, scanOnImport: false };

    await Promise.all([service.run('webhook'), service.run('manual')]);
    while (service.isRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'scan',
    );
  });

  it('does nothing automatically when the feature is off, but Run now still works', async () => {
    settings = { ...settings, scanOnImport: false };

    await service.run('webhook');
    expect(stash.startLibraryTask).not.toHaveBeenCalled();

    await service.run('manual');
    expect(stash.startLibraryTask).toHaveBeenCalled();
  });

  it('turns a burst of Whisparr imports into one run, and ignores unrelated events', async () => {
    jest.useFakeTimers();
    const run = jest.spyOn(service, 'run').mockResolvedValue(undefined);

    expect(service.onWebhook('Grab')).toBe('ignored');
    expect(service.onWebhook('Download')).toBe('scheduled');
    expect(service.onWebhook('Download')).toBe('scheduled');
    jest.advanceTimersByTime(45_000);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('webhook');
  });

  it('checks the webhook token', async () => {
    await expect(service.verifyToken('secret-token')).resolves.toBe(true);
    await expect(service.verifyToken('wrong')).resolves.toBe(false);
  });

  it('notices scenes waiting for Stash, but does not rescan the same ones over and over', async () => {
    const run = jest.spyOn(service, 'run').mockResolvedValue(undefined);
    prisma.sceneIndex.findMany.mockResolvedValue([
      { stashId: 'a' },
      { stashId: 'b' },
    ]);

    await service.checkForWaitingScenes();
    await service.checkForWaitingScenes();

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('detected', ['a', 'b']);

    prisma.sceneIndex.findMany.mockResolvedValue([
      { stashId: 'a' },
      { stashId: 'b' },
      { stashId: 'c' },
    ]);
    await service.checkForWaitingScenes();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('still links and re-checks waiting scenes with scanning off, without scanning', async () => {
    settings = { ...settings, scanOnImport: false };
    const organizer = {
      checkWaitingScenes: jest
        .fn()
        .mockResolvedValue({ checked: 1, fixed: 1, left: [] }),
    };
    const scoped = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
      organizer as unknown as OrganizerService,
    );
    const run = jest.spyOn(scoped, 'run').mockResolvedValue(undefined);
    prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'a' }]);

    await scoped.checkForWaitingScenes();

    expect(run).not.toHaveBeenCalled();
    expect(organizer.checkWaitingScenes).toHaveBeenCalledTimes(1);
  });

  it('formats timestamps the way Stash filters expect', () => {
    expect(stashTimestamp(new Date('2026-10-16T12:34:56.789Z'))).toBe(
      '2026-10-16T12:34:56Z',
    );
  });

  describe('scanning only what Whisparr imported', () => {
    function withOrganizer(roots: string[]) {
      const organizer = {
        getSettings: jest.fn().mockResolvedValue({
          whisparrPathFrom: '/data',
          whisparrPathTo: '/mnt/media',
        }),
        afterImport: jest.fn().mockResolvedValue(0),
        identifyNewScenes: jest.fn((ids: string[]) =>
          Promise.resolve({ linked: [], matched: [], left: ids }),
        ),
        linkWaitingScenes: jest.fn().mockResolvedValue([]),
      };
      Object.assign(stash, {
        scanLibraryFolders: jest.fn().mockResolvedValue('folder-scan-job'),
        getLibraryRoots: jest.fn().mockResolvedValue(roots),
      });
      const scoped = new AutomationService(
        prisma as unknown as PrismaService,
        stash as unknown as StashAdapter,
        indexing as unknown as IndexingService,
        organizer as unknown as OrganizerService,
      );
      scoped.sleep = () => Promise.resolve();
      return scoped;
    }

    it('scans the folder Whisparr imported into, as Stash sees it', async () => {
      jest.useFakeTimers();
      const scoped = withOrganizer(['/data/scenes']);
      scoped.onWebhook('Download', '/mnt/media/scenes/Studio/Scene A');
      scoped.onWebhook('Download', '/mnt/media/scenes/Studio/Scene B');
      jest.useRealTimers();

      await scoped.run('webhook');

      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).toHaveBeenCalledWith(expect.anything(), [
        '/data/scenes/Studio/Scene A',
        '/data/scenes/Studio/Scene B',
      ]);
      expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
        expect.anything(),
        'scan',
      );
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated, identified.',
      );
    });

    it('scans only the folders where files were copied in by hand', async () => {
      const root = os.tmpdir();
      const scoped = withOrganizer([root]);
      settings = { ...settings, watchFolders: true };
      Object.assign(stash, {
        knownFilePaths: jest
          .fn()
          .mockResolvedValue(new Set([`${root}/Renamed/known.mp4`])),
      });
      scoped.folderWatcher = {
        check: jest
          .fn()
          .mockResolvedValue([
            `${root}/Studio/new.mp4`,
            `${root}/Renamed/known.mp4`,
          ]),
      } as unknown as typeof scoped.folderWatcher;

      await scoped.watchLibraryFolders();

      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).toHaveBeenCalledWith(expect.anything(), [`${root}/Studio`]);
      expect(settings.lastRunReason).toBe('files');
      expect((await scoped.getSettingsDto()).foldersVisible).toBe(true);
    });

    it('identifies and generates a file copied in by hand even when Stash’s clock disagrees', async () => {
      const root = os.tmpdir();
      const scoped = withOrganizer([root]);
      settings = { ...settings, watchFolders: true };
      Object.assign(stash, {
        knownFilePaths: jest.fn().mockResolvedValue(new Set()),
        sceneIdsForPaths: jest.fn().mockResolvedValue(['77']),
        findLocalScenes: jest.fn().mockResolvedValue({ total: 0, items: [] }),
      });
      scoped.folderWatcher = {
        check: jest.fn().mockResolvedValue([`${root}/Studio/new.mp4`]),
      } as unknown as typeof scoped.folderWatcher;

      await scoped.watchLibraryFolders();

      expect(
        (stash as unknown as { sceneIdsForPaths: jest.Mock }).sceneIdsForPaths,
      ).toHaveBeenCalledWith(expect.anything(), [`${root}/Studio/new.mp4`]);
      expect(stash.startLibraryTask).toHaveBeenCalledWith(
        expect.anything(),
        'generate',
        ['77'],
      );
      expect(settings.lastRunMessage).toMatch(/^Found 1 new scene/);
    });

    it('doesn’t watch folders when that is off, or Stashboard can’t see them', async () => {
      const hidden = withOrganizer(['/no/such/library']);
      const check = jest.fn().mockResolvedValue([]);
      hidden.folderWatcher = {
        check,
      } as unknown as typeof hidden.folderWatcher;
      settings = { ...settings, watchFolders: true };
      await hidden.watchLibraryFolders();
      expect(check).not.toHaveBeenCalled();
      expect((await hidden.getSettingsDto()).foldersVisible).toBe(false);

      settings = { ...settings, watchFolders: false };
      await hidden.watchLibraryFolders();
      expect((await hidden.getSettingsDto()).foldersVisible).toBeNull();
    });

    it('never scans the whole library on its own, even for a folder outside it or unknown', async () => {
      jest.useFakeTimers();
      const outside = withOrganizer(['/data/other']);
      outside.onWebhook('Download', '/mnt/media/scenes/Studio/Scene A');
      jest.useRealTimers();
      await outside.run('webhook');
      expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
        expect.anything(),
        'scan',
      );
      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).not.toHaveBeenCalled();

      jest.useFakeTimers();
      const unknown = withOrganizer(['/data/scenes']);
      unknown.onWebhook('Download', '/mnt/media/scenes/Studio/Scene A');
      unknown.onWebhook('Download', null);
      jest.useRealTimers();
      await unknown.run('webhook');
      expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
        expect.anything(),
        'scan',
      );
      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).toHaveBeenCalledWith(expect.anything(), [
        '/data/scenes/Studio/Scene A',
      ]);
    });

    it('scans just the folders of scenes Stash hasn’t picked up, found through Whisparr', async () => {
      const scoped = withOrganizer(['/data/scenes']);
      Object.assign(
        (scoped as unknown as { organizer: Record<string, unknown> }).organizer,
        {
          whisparrFilesFor: jest
            .fn()
            .mockResolvedValue(['/data/scenes/Studio/Scene B/b.mp4']),
          checkWaitingScenes: jest.fn().mockResolvedValue({ left: [] }),
        },
      );
      prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'b' }]);

      await scoped.checkForWaitingScenes();

      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).toHaveBeenCalledWith(expect.anything(), [
        '/data/scenes/Studio/Scene B',
      ]);
      expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
        expect.anything(),
        'scan',
      );
      expect(settings.lastRunStatus).toBe('DONE');
    });

    it('asks Whisparr again next time when it couldn’t say where the files are', async () => {
      const scoped = withOrganizer(['/data/scenes']);
      const whisparrFilesFor = jest
        .fn()
        .mockRejectedValueOnce(new Error('Whisparr is down'))
        .mockResolvedValue(['/data/scenes/Studio/Scene B/b.mp4']);
      Object.assign(
        (scoped as unknown as { organizer: Record<string, unknown> }).organizer,
        {
          whisparrFilesFor,
          checkWaitingScenes: jest.fn().mockResolvedValue({ left: [] }),
        },
      );
      prisma.sceneIndex.findMany.mockResolvedValue([{ stashId: 'b' }]);

      await scoped.checkForWaitingScenes();
      await scoped.checkForWaitingScenes();

      expect(whisparrFilesFor).toHaveBeenCalledTimes(2);
      expect(
        (stash as unknown as { scanLibraryFolders: jest.Mock })
          .scanLibraryFolders,
      ).toHaveBeenCalledWith(expect.anything(), [
        '/data/scenes/Studio/Scene B',
      ]);
    });

    it('keeps the folders for the next run when Stash’s library folders can’t be read', async () => {
      jest.useFakeTimers();
      const scoped = withOrganizer(['/data/scenes']);
      const roots = (stash as unknown as { getLibraryRoots: jest.Mock })
        .getLibraryRoots;
      roots.mockRejectedValueOnce(new Error('Stash is down'));
      scoped.onWebhook('Download', '/mnt/media/scenes/Studio/Scene A');
      jest.useRealTimers();

      await scoped.run('webhook');
      const scan = (stash as unknown as { scanLibraryFolders: jest.Mock })
        .scanLibraryFolders;
      expect(scan).not.toHaveBeenCalled();

      await scoped.run('webhook');
      expect(scan).toHaveBeenCalledWith(expect.anything(), [
        '/data/scenes/Studio/Scene A',
      ]);
    });

    it('reads the folder from Whisparr’s webhook', () => {
      expect(
        importedFolder({
          eventType: 'Download',
          movie: { folderPath: '/mnt/media/scenes/Studio/Scene A' },
        }),
      ).toBe('/mnt/media/scenes/Studio/Scene A');
      expect(
        importedFolder({
          movieFile: { path: '/mnt/media/scenes/Studio/Scene A/a.mp4' },
        }),
      ).toBe('/mnt/media/scenes/Studio/Scene A');
      expect(importedFolder({ eventType: 'Download' })).toBeNull();
      expect(importedFolder('nonsense')).toBeNull();
    });
  });

  it('links Whisparr’s imports itself and asks Stash to identify only the rest', async () => {
    const organizer = {
      identifyNewScenes: jest
        .fn()
        .mockResolvedValue({ linked: ['41'], matched: [], left: ['42'] }),
      afterImport: jest.fn().mockResolvedValue(0),
    };
    const scoped = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
      organizer as unknown as OrganizerService,
    );
    scoped.sleep = () => Promise.resolve();

    await scoped.run('manual');

    expect(organizer.identifyNewScenes).toHaveBeenCalledWith(['41', '42']);
    expect(stash.startLibraryTask).toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      ['42'],
    );
    expect(settings.lastRunMessage).toBe(
      'Found 2 new scenes, previews generated, linked 1 from Whisparr, asked Stash to identify 1 more.',
    );
  });

  it('stops retrying a scene it couldn’t check once the organizer has named it', async () => {
    movieFolders.mockResolvedValue(['/data/movies/Film (2026)']);
    const getOrganizerScene = jest.fn((_config, id: string) =>
      id === '41'
        ? Promise.reject(new Error('Stash is busy'))
        : Promise.resolve({ id, files: [{ path: '/data/scenes/b.mp4' }] }),
    );
    Object.assign(stash, { getOrganizerScene });
    const organizer = {
      identifyNewScenes: jest
        .fn()
        .mockResolvedValueOnce({ linked: [], matched: [], left: ['41', '42'] })
        .mockResolvedValue({ linked: ['41'], matched: [], left: [] }),
      afterImport: jest.fn().mockResolvedValue(0),
    };
    const scoped = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
      organizer as unknown as OrganizerService,
    );
    withMovieFolders(scoped);
    scoped.sleep = () => Promise.resolve();

    // First run: 41 couldn't be looked at, so it's kept for later.
    await scoped.run('manual');
    // Whisparr was asked afresh where its movies are before the organizer
    // matched anything: a new import can be a movie added since.
    expect(movieFolders).toHaveBeenCalledWith({ fresh: true });
    expect(movieFolders.mock.invocationCallOrder[0]).toBeLessThan(
      organizer.identifyNewScenes.mock.invocationCallOrder[0],
    );
    // Second run: the organizer names it.
    stash.findLocalScenes.mockResolvedValue({ total: 0, items: [] });
    await scoped.run('manual');
    expect(organizer.identifyNewScenes).toHaveBeenLastCalledWith(['41']);
    // Third run: nothing is waiting any more.
    organizer.identifyNewScenes.mockClear();
    await scoped.run('manual');
    expect(organizer.identifyNewScenes).not.toHaveBeenCalled();
  });

  it('skips Stash’s Identify when every new scene is already named', async () => {
    const organizer = {
      identifyNewScenes: jest
        .fn()
        .mockResolvedValue({ linked: ['41'], matched: ['42'], left: [] }),
      afterImport: jest.fn().mockResolvedValue(0),
    };
    const scoped = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
      organizer as unknown as OrganizerService,
    );
    scoped.sleep = () => Promise.resolve();

    await scoped.run('manual');

    expect(stash.startLibraryTask).not.toHaveBeenCalledWith(
      expect.anything(),
      'identify',
      expect.anything(),
    );
    expect(settings.lastRunMessage).toBe(
      'Found 2 new scenes, previews generated, linked 1 from Whisparr, matched 1.',
    );
  });

  it('links scenes waiting for an import that already happened', async () => {
    const organizer = {
      identifyNewScenes: jest
        .fn()
        .mockResolvedValue({ linked: [], matched: [], left: [] }),
      linkWaitingScenes: jest.fn().mockResolvedValue(['9']),
      afterImport: jest.fn().mockResolvedValue(0),
    };
    const scoped = new AutomationService(
      prisma as unknown as PrismaService,
      stash as unknown as StashAdapter,
      indexing as unknown as IndexingService,
      organizer as unknown as OrganizerService,
    );
    scoped.sleep = () => Promise.resolve();

    await scoped.run('detected', ['sdb-9']);

    expect(organizer.linkWaitingScenes).toHaveBeenCalledWith(['sdb-9']);
    expect(settings.lastRunMessage).toContain('linked 1 waiting for import');
  });

  describe('tidying up after Whisparr imports', () => {
    const withOrganizer = (organizer: Record<string, jest.Mock>) => {
      const scoped = new AutomationService(
        prisma as unknown as PrismaService,
        stash as unknown as StashAdapter,
        indexing as unknown as IndexingService,
        organizer as unknown as OrganizerService,
      );
      scoped.sleep = () => Promise.resolve();
      return scoped;
    };
    const organizerMock = (running = false) => ({
      identifyNewScenes: jest
        .fn()
        .mockResolvedValue({ linked: [], matched: ['41', '42'], left: [] }),
      afterImport: jest.fn().mockResolvedValue(0),
      status: jest.fn().mockReturnValue({ running }),
      syncWithWhisparr: jest.fn().mockResolvedValue({
        rescanned: 1,
        removed: 2,
        linked: 0,
        failed: 0,
        steps: ['rescanned 1 folder', 'removed 2 extra copies'],
        message: 'Rescanned 1 folder, removed 2 extra copies.',
      }),
    });

    it('syncs with Whisparr after the scan and identify steps', async () => {
      settings = { ...settings, tidyAfterImport: true };
      const organizer = organizerMock();

      await withOrganizer(organizer).run('detected');

      expect(organizer.syncWithWhisparr).toHaveBeenCalledTimes(1);
      expect(
        organizer.syncWithWhisparr.mock.invocationCallOrder[0],
      ).toBeGreaterThan(
        organizer.identifyNewScenes.mock.invocationCallOrder[0],
      );
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated, matched 2, rescanned 1 folder, removed 2 extra copies.',
      );
    });

    it('leaves it out when it is off, for files put in by hand, and while the organizer is busy', async () => {
      settings = { ...settings, tidyAfterImport: false };
      const off = organizerMock();
      await withOrganizer(off).run('detected');
      expect(off.syncWithWhisparr).not.toHaveBeenCalled();

      settings = { ...settings, tidyAfterImport: true };
      const byHand = organizerMock();
      await withOrganizer(byHand).run('files');
      expect(byHand.syncWithWhisparr).not.toHaveBeenCalled();

      const busy = organizerMock(true);
      await withOrganizer(busy).run('detected');
      expect(busy.syncWithWhisparr).not.toHaveBeenCalled();
      expect(settings.lastRunMessage).toContain(
        'tidy-up skipped (the organizer was busy)',
      );
    });

    it('saves the setting', async () => {
      settings = { ...settings, tidyAfterImport: true };
      const saved = await service.updateSettings({ tidyAfterImport: false });
      expect(saved.tidyAfterImport).toBe(false);
    });
  });

  describe('hover previews', () => {
    const lacking = (...missing: string[]) => ({ missing, unanswered: [] });
    const generateCalls = () =>
      stash.startLibraryTask.mock.calls
        .filter((call) => call[1] === 'generate')
        .map((call) => call[2] as string[]);

    it('also makes previews for recent scenes Stash found some other way', async () => {
      // 41 and 42 are new; 7 came in through Stash's own scan and has none.
      stash.findLocalScenes
        .mockResolvedValueOnce({
          total: 2,
          items: [{ id: '41' }, { id: '42' }],
        })
        .mockResolvedValueOnce({
          total: 3,
          items: [{ id: '42' }, { id: '41' }, { id: '7' }],
        });
      stash.scenesWithoutPreview.mockResolvedValueOnce(lacking('7'));
      await service.run('detected');
      expect(generateCalls()).toEqual([['41', '42', '7']]);
      // The new ones aren't asked about: they're generated anyway.
      expect(stash.scenesWithoutPreview.mock.calls[0][1]).toEqual(['7']);
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated (including 1 recent scene that had none), identified.',
      );
    });

    it('says when Stash’s Generate job fails instead of claiming previews', async () => {
      stash.waitForJob.mockImplementation((_config, job: string) =>
        Promise.resolve(job === 'generate-job' ? 'FAILED' : 'FINISHED'),
      );
      await service.run('detected');
      expect(settings.lastRunMessage).toContain(
        "previews not made: Stash's Generate job failed",
      );
      expect(settings.lastRunMessage).not.toContain('previews generated');
    });

    it('says which scenes Stash still has no preview for after generating', async () => {
      stash.scenesWithoutPreview
        .mockResolvedValueOnce(lacking()) // recent scenes: nothing else to do
        .mockResolvedValueOnce(lacking('42')); // after the job: 42 still has none
      await service.run('detected');
      expect(settings.lastRunMessage).toBe(
        "Found 2 new scenes, previews generated, Stash couldn't make previews for 1 scene (its log says why), identified.",
      );
    });

    it('checks recent scenes on its own and asks about each only so often', async () => {
      stash.findLocalScenes.mockResolvedValue({
        total: 1,
        items: [{ id: '7' }],
      });
      stash.scenesWithoutPreview.mockImplementation((_config, ids: string[]) =>
        Promise.resolve(lacking(...ids)),
      );
      for (let i = 0; i < 4; i += 1) {
        await service.sweepPreviews();
      }
      // Tried twice, then left alone.
      expect(generateCalls()).toEqual([['7'], ['7']]);

      // Another Stash's scene 7 is a different scene.
      prisma.integrationConfig.findUnique.mockResolvedValue({
        type: 'STASH',
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://other-stash:9999',
        apiKey: 'k',
      });
      await service.sweepPreviews();
      expect(generateCalls()).toHaveLength(3);
    });

    it('doesn’t count a try when Stash starts no Generate job', async () => {
      stash.findLocalScenes.mockResolvedValue({
        total: 1,
        items: [{ id: '7' }],
      });
      stash.scenesWithoutPreview.mockImplementation((_config, ids: string[]) =>
        Promise.resolve(lacking(...ids)),
      );
      stash.startLibraryTask.mockResolvedValue(null);
      await service.sweepPreviews();
      await service.sweepPreviews();
      stash.startLibraryTask.mockResolvedValue('generate-job');
      await service.sweepPreviews();
      await service.sweepPreviews();
      // Two empty starts, then the two real tries.
      expect(generateCalls()).toHaveLength(4);
    });

    it('rescans with previews when Stash’s Generate makes none (Stash #7341)', async () => {
      stash.rescanForPreviews.mockResolvedValue('rescan-job');
      stash.scenesWithoutPreview
        .mockResolvedValueOnce(lacking()) // recent scenes: nothing else to do
        .mockResolvedValueOnce(lacking('41', '42')) // Generate made none
        .mockResolvedValueOnce(lacking()); // the rescan made them
      await service.run('detected');
      expect(stash.rescanForPreviews).toHaveBeenCalledWith(expect.anything(), [
        '41',
        '42',
      ]);
      expect(stash.waitForJob).toHaveBeenCalledWith(
        expect.anything(),
        'rescan-job',
        expect.anything(),
      );
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated, identified.',
      );
    });

    it('waits for the job Stash makes a rescan’s previews in before checking', async () => {
      stash.rescanForPreviews.mockResolvedValue('rescan-job');
      const generating = {
        id: '9',
        status: 'RUNNING',
        description: 'Generating for scanned files...',
      };
      let previewsMade = false;
      stash.scenesWithoutPreview.mockImplementation((_config, ids: string[]) =>
        Promise.resolve(
          lacking(...(previewsMade ? [] : ids.filter((id) => id !== '7'))),
        ),
      );
      // The previews appear once Stash's generating job has finished.
      stash.getJobQueue.mockImplementation(() => {
        const calls = stash.getJobQueue.mock.calls.length;
        previewsMade = calls >= 3;
        return Promise.resolve(
          calls >= 3 ? [{ ...generating, status: 'FINISHED' }] : [generating],
        );
      });
      await service.run('detected');
      expect(stash.getJobQueue.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated, identified.',
      );
    });

    it('keeps waiting when Stash’s job list doesn’t answer for a moment', async () => {
      stash.rescanForPreviews.mockResolvedValue('rescan-job');
      const running = {
        id: '9',
        status: 'RUNNING',
        description: 'Generating for scanned files...',
      };
      let previewsMade = false;
      stash.getJobQueue
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce([running])
        .mockImplementation(() => {
          previewsMade = true;
          return Promise.resolve([{ ...running, status: 'FINISHED' }]);
        });
      stash.scenesWithoutPreview.mockImplementation((_config, ids: string[]) =>
        Promise.resolve(lacking(...(previewsMade ? [] : ids))),
      );
      await service.run('detected');
      expect(stash.getJobQueue.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(settings.lastRunMessage).toBe(
        'Found 2 new scenes, previews generated, identified.',
      );
    });

    it('doesn’t call previews failed when Stash’s job list never answers in time', async () => {
      stash.rescanForPreviews.mockResolvedValue('rescan-job');
      let clock = 0;
      service.now = () => clock;
      service.sleep = (ms) => {
        clock += ms;
        return Promise.resolve();
      };
      stash.getJobQueue.mockRejectedValue(new Error('timeout'));
      stash.scenesWithoutPreview
        .mockResolvedValueOnce(lacking())
        .mockResolvedValue(lacking('41', '42'));
      await service.run('detected');
      // Asked until the deadline, every lookup failing.
      expect(stash.getJobQueue.mock.calls.length).toBeGreaterThan(100);
      expect(settings.lastRunMessage).toBe(
        "Found 2 new scenes, couldn't confirm previews for 2 scenes (Stash didn't answer), identified.",
      );
    });

    it('says so when it can’t confirm the previews, rather than claiming them', async () => {
      stash.scenesWithoutPreview
        .mockResolvedValueOnce(lacking())
        .mockResolvedValueOnce({ missing: [], unanswered: ['41', '42'] });
      await service.run('detected');
      expect(settings.lastRunMessage).toBe(
        "Found 2 new scenes, couldn't confirm previews for 2 scenes (Stash didn't answer), identified.",
      );
    });

    it('credits recent scenes only with the previews they got', async () => {
      stash.findLocalScenes
        .mockResolvedValueOnce({ total: 1, items: [{ id: '41' }] })
        .mockResolvedValueOnce({
          total: 2,
          items: [{ id: '41' }, { id: '7' }],
        });
      stash.scenesWithoutPreview
        .mockResolvedValueOnce(lacking('7'))
        .mockResolvedValueOnce(lacking('7'));
      await service.run('detected');
      expect(settings.lastRunMessage).toBe(
        "Found 1 new scene, previews generated, Stash couldn't make previews for 1 scene (its log says why), identified.",
      );
    });

    it('doesn’t sweep when previews for new scenes are off', async () => {
      settings = { ...settings, generateNew: false };
      await service.sweepPreviews();
      expect(stash.findLocalScenes).not.toHaveBeenCalled();
      expect(stash.startLibraryTask).not.toHaveBeenCalled();
    });
  });
});
