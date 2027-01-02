import { SavedFiltersService } from '../saved-filters/saved-filters.service';
import { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';
import { SchedulesService } from '../schedules/schedules.service';
import { BadRequestException } from '@nestjs/common';
import { IntegrationStatus } from '@prisma/client';
import type { AppearanceService } from '../appearance/appearance.service';
import type { AutomationService } from '../automation/automation.service';
import type { DownloadHandoffService } from '../download-handoff/download-handoff.service';
import type { FollowsService } from '../follows/follows.service';
import type { HiddenContentService } from '../hidden-content/hidden-content.service';
import type { IntegrationsService } from '../integrations/integrations.service';
import type { LogsService } from '../logs/logs.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { OrganizerService } from '../organizer/organizer.service';
import type { PlaybackSettingsService } from '../playback/playback-settings.service';
import type { RequestSettingsService } from '../requests/request-settings.service';
import type { CatalogWantsService } from '../find-missing/catalog-wants.service';
import type { FindMissingService } from '../find-missing/find-missing.service';
import type { HomeService } from '../home/home.service';
import type { PrismaService } from '../prisma/prisma.service';
import { BackupService, type SettingsBackup } from './backup.service';

const TOKEN = 'a'.repeat(48);

function setup() {
  const prisma = {
    integrationConfig: {
      findMany: jest.fn().mockResolvedValue([
        {
          type: 'STASH',
          enabled: true,
          name: null,
          baseUrl: 'http://stash:9999',
          apiKey: 'stash-key',
          config: null,
        },
        {
          type: 'STASHDB',
          enabled: true,
          name: null,
          baseUrl: 'https://stashdb.org/graphql',
          apiKey: 'box-key',
          config: { catalogProviderSelection: { selected: true } },
        },
        {
          type: 'PROWLARR',
          enabled: true,
          name: null,
          baseUrl: null,
          apiKey: null,
          config: null,
        },
      ]),
    },
    libraryAutomationSettings: { update: jest.fn() },
  };
  const integrations = {
    testIntegration: jest.fn().mockResolvedValue({
      status: IntegrationStatus.CONFIGURED,
      lastErrorMessage: null,
    }),
  };
  const notifications = {
    getSettings: jest.fn().mockResolvedValue({
      enabled: true,
      channel: 'DISCORD',
      url: 'https://discord.com/api/webhooks/1/abc',
      token: null,
      userKey: null,
      notifyDownloading: false,
      notifyAvailable: true,
      notifyFailed: true,
      notifyFollowed: true,
    }),
    updateSettings: jest.fn(),
  };
  const automation = {
    getSettingsDto: jest.fn().mockResolvedValue({
      scanOnImport: true,
      identifyNew: true,
      generateNew: false,
      removeSamples: false,
      watchFolders: true,
      tidyAfterImport: true,
      webhookPath: `/api/hooks/whisparr/${TOKEN}`,
    }),
    getSettings: jest.fn().mockResolvedValue({ webhookToken: TOKEN }),
    updateSettings: jest.fn(),
  };
  const organizer = {
    getSettingsDto: jest.fn().mockResolvedValue({
      renamePattern: '{studio}/{title}',
      renameRoot: '',
      keepFolders: ['/data/keep'],
      hasTpdbKey: true,
      whisparrImportMode: 'move',
      libraryRoots: ['/data'],
    }),
    getSettings: jest.fn().mockResolvedValue({ tpdbApiKey: 'tpdb-key' }),
    updateSettings: jest.fn(),
  };
  const handoff = {
    getSettingsDto: jest.fn().mockResolvedValue({
      enabled: true,
      category: 'stashboard',
      destination: '/data/new',
      sabPathFrom: null,
      sabPathTo: null,
      importMode: 'move',
      dropIns: false,
      sabManualJobs: true,
    }),
    updateSettings: jest.fn(),
  };
  const hidden = {
    getSettings: jest.fn().mockResolvedValue({
      words: ['vr'],
      tags: [],
      studios: [{ id: 's1', name: 'Studio' }],
      performers: [],
      hideOwned: true,
    }),
    updateSettings: jest.fn(),
  };
  const appearance = {
    get: jest.fn().mockResolvedValue({
      mode: 'dark',
      lightTheme: 'light',
      darkTheme: 'nord',
      accentColor: null,
      radius: 'default',
      density: 'comfortable',
      fontScale: 'default',
      material: 'glass',
      customCss: '',
      updatedAt: '2026-10-01T00:00:00.000Z',
    }),
    update: jest.fn(),
  };
  const playback = {
    get: jest.fn().mockResolvedValue({
      enabled: true,
      feedEnabled: false,
      previewsEnabled: true,
      updatedAt: null,
    }),
    update: jest.fn(),
  };
  const logs = {
    settings: jest.fn().mockResolvedValue({
      level: 'info',
      fileEnabled: true,
      saved: true,
      envLevel: 'info',
      fileDirectory: null,
      fileError: null,
    }),
    updateSettings: jest.fn(),
  };
  const follows = {
    exportForBackup: jest.fn().mockResolvedValue({
      follows: [
        {
          kind: 'PERFORMER',
          provider: 'STASHDB',
          entityId: 'p1',
          name: 'Kaitlyn',
          imageUrl: null,
          since: '2026-11-01',
          autoRequest: true,
        },
      ],
    }),
    restoreFromBackup: jest.fn(),
  };
  const smallerCopies = {
    getSettings: jest.fn().mockResolvedValue({
      key: 'GLOBAL',
      enabled: true,
      targetResolution: '1080p',
      replaceHigher: true,
      upgradeLower: false,
      maxGbPerHour: 6,
      minGbPerHour: null,
      maxNewGbPerHour: 3,
      minNewGbPerHour: 1,
      minSavingsPercent: 10,
      codec: 'any',
      prefer: 'largest',
      matchStrength: 'strong',
      studioMode: 'all',
      studioNames: [],
      autoGrab: false,
      oldCopy: 'keep',
      scenesPerHour: 10,
      activeFromHour: null,
      activeToHour: null,
      timeZone: 'Europe/Paris',
      createdAt: new Date(),
      updatedAt: new Date(),
      replacedCount: 4,
      savedBytes: 1e9,
    }),
    saveSettings: jest.fn(),
  };
  const requests = {
    get: jest.fn().mockResolvedValue({
      defaultQualityProfileId: 7,
      movieRootFolderPath: '/data/movies',
      updatedAt: null,
    }),
    update: jest.fn(),
  };
  const schedules = {
    exportForBackup: jest.fn().mockResolvedValue({
      schedules: [
        { job: 'stash-scan', enabled: true, hour: 4, minute: 15, days: [1, 3] },
      ],
    }),
    restoreFromBackup: jest.fn(),
  };

  const findMissing = {
    getSettings: jest.fn().mockResolvedValue({
      key: 'GLOBAL',
      enabled: true,
      autoGrab: true,
      scenesPerHour: 4,
      maxOnTheWay: 3,
      maxGb: 8,
      minGb: null,
      activeFromHour: 1,
      activeToHour: 6,
      timeZone: 'America/Chicago',
      quality: 'upgrade',
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }),
    saveSettings: jest.fn(),
  };

  const home = {
    exportForBackup: jest.fn().mockResolvedValue({
      rows: [
        {
          key: 'CONTINUE_WATCHING',
          source: 'STASH',
          title: 'Continue Watching',
          subtitle: null,
          enabled: false,
          display: null,
        },
      ],
    }),
    checkBackup: jest.fn().mockReturnValue(null),
    restoreFromBackup: jest.fn(),
  };

  const catalogWants = {
    exportForBackup: jest.fn().mockResolvedValue({
      catalogWants: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' },
      ],
    }),
    restoreFromBackup: jest.fn(),
  };

  const savedFilters = {
    exportForBackup: jest.fn().mockResolvedValue({
      savedFilters: [
        { page: 'browse', name: 'Unwatched 4K', query: { res: '2160p' } },
      ],
    }),
    checkBackup: jest.fn().mockReturnValue(null),
    restoreFromBackup: jest.fn(),
  };

  const service = new BackupService(
    prisma as unknown as PrismaService,
    integrations as unknown as IntegrationsService,
    automation as unknown as AutomationService,
    notifications as unknown as NotificationsService,
    organizer as unknown as OrganizerService,
    handoff as unknown as DownloadHandoffService,
    hidden as unknown as HiddenContentService,
    appearance as unknown as AppearanceService,
    playback as unknown as PlaybackSettingsService,
    logs as unknown as LogsService,
    follows as unknown as FollowsService,
    smallerCopies as unknown as SmallerCopiesService,
    schedules as unknown as SchedulesService,
    requests as unknown as RequestSettingsService,
    catalogWants as unknown as CatalogWantsService,
    findMissing as unknown as FindMissingService,
    home as unknown as HomeService,
    savedFilters as unknown as SavedFiltersService,
  );
  return {
    service,
    savedFilters,
    home,
    findMissing,
    catalogWants,
    follows,
    smallerCopies,
    schedules,
    prisma,
    integrations,
    notifications,
    automation,
    organizer,
    handoff,
    appearance,
    requests,
  };
}

describe('BackupService', () => {
  it('exports every page’s settings, with the catalog first and keys included', async () => {
    const { service } = setup();
    const file = await service.export(true);

    expect(file).toEqual(
      expect.objectContaining({
        format: 'stashboard-settings',
        formatVersion: 1,
        includesSecrets: true,
      }),
    );
    // Prowlarr was never set up, so it isn't in the file.
    expect(file.settings.integrations).toEqual([
      {
        type: 'STASHDB',
        enabled: true,
        baseUrl: 'https://stashdb.org/graphql',
        apiKey: 'box-key',
      },
      {
        type: 'STASH',
        enabled: true,
        baseUrl: 'http://stash:9999',
        apiKey: 'stash-key',
      },
    ]);
    expect(file.settings.organizer).toEqual({
      renamePattern: '{studio}/{title}',
      renameRoot: '',
      keepFolders: ['/data/keep'],
      tpdbApiKey: 'tpdb-key',
      whisparrImportMode: 'move',
    });
    expect(file.settings.automation).toEqual(
      expect.objectContaining({ generateNew: false, webhookToken: TOKEN }),
    );
    // Only what the page saves: not when it was saved.
    expect(file.settings.appearance).not.toHaveProperty('updatedAt');
    expect(file.settings.logs).toEqual({ level: 'info', fileEnabled: true });
    expect(file.settings.requests).toEqual({
      defaultQualityProfileId: 7,
      movieRootFolderPath: '/data/movies',
    });
    expect(file.settings.follows).toEqual({
      follows: [expect.objectContaining({ entityId: 'p1', autoRequest: true })],
    });
    // Find missing's own settings, not when they were saved.
    expect(file.settings.findMissing).toEqual({
      enabled: true,
      autoGrab: true,
      scenesPerHour: 4,
      maxOnTheWay: 3,
      maxGb: 8,
      minGb: null,
      activeFromHour: 1,
      activeToHour: 6,
      timeZone: 'America/Chicago',
      quality: 'upgrade',
    });
    // The Home rows: which are on, in order, and how each looks.
    expect(file.settings.homeRows).toEqual({
      rows: [
        expect.objectContaining({ key: 'CONTINUE_WATCHING', enabled: false }),
      ],
    });
    // Wanted from other catalogs: kept only here, so in the backup too.
    expect(file.settings.catalogWants).toEqual({
      catalogWants: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Fans Scene' },
      ],
    });
    // Better copies' rules, not its running totals.
    expect(file.settings.betterCopies).toEqual(
      expect.objectContaining({
        target: '1080p',
        maxGbPerHour: 6,
        oldCopy: 'keep',
        // The zone its active hours are in.
        timeZone: 'Europe/Paris',
      }),
    );
    expect(file.settings.betterCopies).not.toHaveProperty('savedBytes');
    expect(file.settings.schedules).toEqual({
      schedules: [
        { job: 'stash-scan', enabled: true, hour: 4, minute: 15, days: [1, 3] },
      ],
    });
    expect(file.settings.savedFilters).toEqual({
      savedFilters: [
        { page: 'browse', name: 'Unwatched 4K', query: { res: '2160p' } },
      ],
    });
  });

  it('restores Better copies’ “no limit” over limits set here', async () => {
    const { service, smallerCopies } = setup();
    const here = await smallerCopies.getSettings();
    // The file's settings have no hours or size limits …
    smallerCopies.getSettings.mockResolvedValueOnce({
      ...here,
      maxGbPerHour: null,
      minGbPerHour: null,
      maxNewGbPerHour: null,
      minNewGbPerHour: null,
      activeFromHour: null,
      activeToHour: null,
      timeZone: null,
    });
    const file = await service.export(false);
    // … and this server has all of them.
    smallerCopies.getSettings.mockResolvedValue({
      ...here,
      maxGbPerHour: 9,
      minGbPerHour: 2,
      maxNewGbPerHour: 5,
      minNewGbPerHour: 1,
      activeFromHour: 9,
      activeToHour: 17,
      timeZone: 'Asia/Tokyo',
    });

    await service.restore(file);

    expect(smallerCopies.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        maxGbPerHour: null,
        minGbPerHour: null,
        maxNewGbPerHour: null,
        minNewGbPerHour: null,
        activeFromHour: null,
        activeToHour: null,
        timeZone: null,
      }),
    );
  });

  it('restores Find missing’s settings, “any size” and “any hour” over limits set here', async () => {
    const { service, findMissing } = setup();
    const here = await findMissing.getSettings();
    findMissing.getSettings.mockResolvedValueOnce({
      ...here,
      maxGb: null,
      activeFromHour: null,
      activeToHour: null,
      timeZone: null,
    });
    const file = await service.export(false);
    findMissing.getSettings.mockResolvedValue({
      ...here,
      enabled: false,
      maxGb: 3,
      minGb: 1,
      activeFromHour: 9,
      activeToHour: 17,
    });

    await service.restore(file);

    expect(findMissing.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        autoGrab: true,
        scenesPerHour: 4,
        maxOnTheWay: 3,
        maxGb: null,
        minGb: null,
        activeFromHour: null,
        activeToHour: null,
        timeZone: null,
        quality: 'upgrade',
      }),
    );
  });

  it('restores the default quality profile “Whisparr’s first” over a profile set here', async () => {
    const { service, requests } = setup();
    // The file was made with no default: Whisparr's first profile …
    requests.get.mockResolvedValueOnce({
      defaultQualityProfileId: null,
      movieRootFolderPath: null,
      updatedAt: null,
    });
    const file = await service.export(false);
    expect(file.settings.requests).toEqual({
      defaultQualityProfileId: null,
      movieRootFolderPath: null,
    });
    // … and this server has profile 7 and a movie folder.
    requests.get.mockResolvedValue({
      defaultQualityProfileId: 7,
      movieRootFolderPath: '/data/movies',
      updatedAt: null,
    });

    await service.restore(file);

    expect(requests.update).toHaveBeenCalledWith({
      defaultQualityProfileId: null,
      movieRootFolderPath: null,
    });
  });

  it('leaves keys, tokens and webhook links out when asked', async () => {
    const { service } = setup();
    const file = await service.export(false);
    const text = JSON.stringify(file);

    expect(file.includesSecrets).toBe(false);
    for (const secret of [
      'stash-key',
      'box-key',
      'tpdb-key',
      TOKEN,
      'discord.com',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(file.settings.notifications).toEqual(
      expect.objectContaining({ enabled: true, channel: 'DISCORD' }),
    );
  });

  it('restores a file it exported: integrations tested first, then each page', async () => {
    const {
      service,
      integrations,
      notifications,
      appearance,
      prisma,
      smallerCopies,
      schedules,
      home,
      savedFilters,
    } = setup();
    const file = await service.export(true);

    const { results } = await service.restore(file);

    expect(
      integrations.testIntegration.mock.calls.map((call) => call[0]),
    ).toEqual(['STASHDB', 'STASH']);
    expect(integrations.testIntegration).toHaveBeenCalledWith(
      'STASH',
      expect.objectContaining({
        baseUrl: 'http://stash:9999',
        apiKey: 'stash-key',
      }),
    );
    expect(notifications.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://discord.com/api/webhooks/1/abc',
      }),
    );
    expect(appearance.update).toHaveBeenCalledWith(
      expect.objectContaining({ darkTheme: 'nord', material: 'glass' }),
    );
    expect(prisma.libraryAutomationSettings.update).toHaveBeenCalledWith({
      where: { key: 'GLOBAL' },
      data: { webhookToken: TOKEN },
    });
    expect(smallerCopies.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ target: '1080p', maxNewGbPerHour: 3 }),
    );
    expect(schedules.restoreFromBackup).toHaveBeenCalledWith({
      schedules: [
        expect.objectContaining({ job: 'stash-scan', hour: 4, days: [1, 3] }),
      ],
    });
    expect(home.restoreFromBackup).toHaveBeenCalledWith({
      rows: [
        expect.objectContaining({ key: 'CONTINUE_WATCHING', enabled: false }),
      ],
    });
    expect(savedFilters.restoreFromBackup).toHaveBeenCalledWith({
      savedFilters: [
        { page: 'browse', name: 'Unwatched 4K', query: { res: '2160p' } },
      ],
    });
    expect(results.every((result) => result.status === 'restored')).toBe(true);
  });

  it('keeps current values for anything the file leaves out', async () => {
    const { service, appearance } = setup();

    await service.restore({
      format: 'stashboard-settings',
      formatVersion: 1,
      settings: { appearance: { darkTheme: 'oled' } },
    });

    expect(appearance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'dark',
        darkTheme: 'oled',
        material: 'glass',
      }),
    );
  });

  it('changes nothing when any value is wrong', async () => {
    const { service, appearance, integrations } = setup();
    const file: SettingsBackup = await service.export(true);
    file.settings.appearance = { mode: 'neon' };
    file.settings.integrations = [{ type: 'PLEX', baseUrl: 'http://plex' }];

    const restoring = service.restore(file);

    await expect(restoring).rejects.toBeInstanceOf(BadRequestException);
    await expect(restoring).rejects.toThrow(/Nothing was restored/);
    await expect(restoring).rejects.toThrow(/Appearance/);
    await expect(restoring).rejects.toThrow(/“PLEX” isn’t a known service/);
    expect(appearance.update).not.toHaveBeenCalled();
    expect(integrations.testIntegration).not.toHaveBeenCalled();
  });

  it('refuses a size range or Home rows that can’t be saved before saving anything', async () => {
    const { service, appearance, findMissing, home } = setup();
    home.checkBackup.mockReturnValueOnce(
      'There’s no Home row “NOT_A_ROW” in this version.',
    );

    const restoring = service.restore({
      format: 'stashboard-settings',
      formatVersion: 1,
      settings: {
        appearance: { darkTheme: 'oled' },
        findMissing: { minGb: 8, maxGb: 3 },
        homeRows: { rows: [] },
      },
    });

    await expect(restoring).rejects.toThrow(/Nothing was restored/);
    await expect(restoring).rejects.toThrow(
      /Find missing: The smallest size is bigger than the largest/,
    );
    await expect(restoring).rejects.toThrow(/Home rows: There’s no Home row/);
    expect(appearance.update).not.toHaveBeenCalled();
    expect(findMissing.saveSettings).not.toHaveBeenCalled();
    expect(home.restoreFromBackup).not.toHaveBeenCalled();
  });

  it('refuses files that aren’t backups, or come from a newer version', async () => {
    const { service } = setup();
    await expect(service.restore({ hello: 'world' })).rejects.toThrow(
      'isn’t a Stashboard settings backup',
    );
    await expect(
      service.restore({
        format: 'stashboard-settings',
        formatVersion: 2,
        settings: {},
      }),
    ).rejects.toThrow('newer Stashboard');
  });

  it('reports a page that can’t be saved here and still restores the rest', async () => {
    const { service, handoff, integrations, appearance } = setup();
    handoff.updateSettings.mockRejectedValue(
      new BadRequestException(
        'Pick a folder inside one of Stash’s library folders.',
      ),
    );
    integrations.testIntegration.mockResolvedValue({
      status: IntegrationStatus.ERROR,
      lastErrorMessage: 'connect ECONNREFUSED',
    });
    const file = await service.export(true);

    const { results } = await service.restore(file);

    expect(results.find((result) => result.id === 'downloads')).toEqual({
      id: 'downloads',
      label: 'Finished downloads',
      status: 'failed',
      message: 'Pick a folder inside one of Stash’s library folders.',
    });
    expect(results.find((result) => result.id === 'integration-STASH')).toEqual(
      expect.objectContaining({
        status: 'warning',
        message: 'Saved, but couldn’t connect: connect ECONNREFUSED',
      }),
    );
    expect(appearance.update).toHaveBeenCalled();
  });
});
