import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { IntegrationStatus } from '@prisma/client';
import { ActivityService } from '../activity/activity.service';
import { DownloadHandoffService } from '../download-handoff/download-handoff.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { getRequestedCatalogProvider } from '../providers/catalog/catalog-provider-context';
import {
  ProwlarrAdapter,
  ProwlarrRelease,
} from '../providers/prowlarr/prowlarr.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { DownloadsService, sortProwlarrReleases } from './downloads.service';

function release(overrides: Partial<ProwlarrRelease> = {}): ProwlarrRelease {
  return {
    guid: 'g',
    indexerId: 1,
    indexer: 'Tracker',
    title: 'Some.Release',
    size: 1_000,
    protocol: 'torrent',
    seeders: 1,
    leechers: 0,
    ageHours: 10,
    publishDate: null,
    infoUrl: null,
    downloadUrl: null,
    ...overrides,
  };
}

describe('DownloadsService', () => {
  const findOne = jest.fn();
  const getSceneById = jest.fn();
  const search = jest.fn();
  const grab = jest.fn();
  const record = jest.fn();
  const fetchNzb = jest.fn();
  const handoff = {
    isActive: jest.fn(),
    failingClient: jest.fn().mockResolvedValue(null),
    send: jest.fn(),
    failedReleases: jest.fn().mockResolvedValue(new Map()),
  };
  let requestedProvider: string | null = null;

  const catalog = {
    withDetailFallback: jest.fn(
      async (load: (provider: unknown) => Promise<unknown>) => {
        requestedProvider = getRequestedCatalogProvider();
        const provider = {
          integrationType: requestedProvider ?? 'STASHDB',
          providerKey: requestedProvider ?? 'STASHDB',
          baseUrl: 'http://catalog',
          apiKey: null,
        };
        return { value: await load(provider), provider, browseOnly: true };
      },
    ),
  };

  let service: DownloadsService;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    requestedProvider = null;
    findOne.mockResolvedValue({
      enabled: true,
      status: IntegrationStatus.CONFIGURED,
      baseUrl: 'http://prowlarr:9696',
      apiKey: 'key',
    });
    getSceneById.mockResolvedValue({
      id: 'scene-1',
      title: 'Beach Day',
      studioName: 'Jane Doe',
      releaseDate: '2024-03-15',
      performers: [{ name: 'Jane Doe' }],
    });
    service = new DownloadsService(
      { findOne } as unknown as IntegrationsService,
      catalog as unknown as CatalogProviderService,
      { getSceneById } as unknown as StashdbAdapter,
      { search, grab, fetchNzb } as unknown as ProwlarrAdapter,
    );
    handoff.isActive.mockResolvedValue(false);
    handoff.failingClient.mockResolvedValue(null);
    Object.assign(service, {
      activity: { record } as unknown as ActivityService,
      handoff: handoff as unknown as DownloadHandoffService,
    });
  });

  it('says whether Prowlarr is ready', async () => {
    await expect(service.getStatus()).resolves.toEqual({
      prowlarr: { configured: true },
    });

    findOne.mockRejectedValue(new NotFoundException());
    await expect(service.getStatus()).resolves.toEqual({
      prowlarr: { configured: false },
    });

    findOne.mockResolvedValue({
      enabled: true,
      status: IntegrationStatus.ERROR,
      baseUrl: 'http://prowlarr:9696',
      apiKey: null,
    });
    await expect(service.getStatus()).resolves.toEqual({
      prowlarr: { configured: false },
    });
  });

  it('refuses to search until Prowlarr is set up', async () => {
    findOne.mockRejectedValue(new NotFoundException());

    await expect(service.searchReleases('scene-1', 'FANSDB')).rejects.toThrow(
      ConflictException,
    );
    expect(search).not.toHaveBeenCalled();
  });

  it('searches a FansDB scene with a few queries, merges by guid and ranks by match', async () => {
    search.mockImplementation((_config: unknown, query: string) =>
      Promise.resolve(
        query === 'Jane Doe 24.03.15'
          ? [
              release({ guid: 'a', title: 'Other.Creator.Random.Clip' }),
              release({ guid: 'b', title: 'Jane.Doe.24.03.15.Beach.Day' }),
            ]
          : [release({ guid: 'b', title: 'Jane.Doe.24.03.15.Beach.Day' })],
      ),
    );

    const result = await service.searchReleases(' scene-1 ', 'FANSDB');

    expect(requestedProvider).toBe('FANSDB');
    expect(getSceneById).toHaveBeenCalledWith(
      'scene-1',
      expect.objectContaining({ integrationType: 'FANSDB' }),
    );
    expect(result.queries).toEqual(['Jane Doe 24.03.15', 'Jane Doe Beach Day']);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenCalledWith(
      { baseUrl: 'http://prowlarr:9696', apiKey: 'key' },
      'Jane Doe 24.03.15',
    );
    expect(result.releases.map((entry) => entry.guid)).toEqual(['b', 'a']);
    expect(result.releases[0].match?.strength).toBe('strong');
    expect(result.releases[1].match?.strength).toBe('weak');
    expect(result.notice).toBeUndefined();
  });

  it('marks a release that failed in SABnzbd before, and lists it last', async () => {
    search.mockResolvedValue([
      release({ guid: 'b', title: 'Jane.Doe.24.03.15.Beach.Day' }),
      release({ guid: 'a', title: 'Other.Creator.Random.Clip' }),
    ]);
    handoff.failedReleases.mockResolvedValueOnce(
      new Map([['jane.doe.24.03.15.beach.day', 'RAR files failed to verify.']]),
    );

    const result = await service.searchReleases('scene-1', 'FANSDB');

    // The strong match failed before: below the weak one that hasn't.
    expect(
      result.releases.map((entry) => [entry.guid, entry.failedBefore]),
    ).toEqual([
      ['a', undefined],
      ['b', 'RAR files failed to verify.'],
    ]);
  });

  it('searches a JAVStash scene by its code, and trusts releases named by it', async () => {
    getSceneById.mockResolvedValueOnce({
      id: 'scene-1',
      title: 'A long translated title',
      code: 'SSIS-123',
      studioName: 'S1 NO.1 STYLE',
      releaseDate: '2024-03-15',
      performers: [{ name: 'Some Actress' }],
    });
    search.mockResolvedValue([release({ guid: 'j', title: 'SSIS-123.1080p' })]);

    const result = await service.searchReleases('scene-1', 'JAVSTASH');

    expect(search).toHaveBeenNthCalledWith(1, expect.anything(), 'SSIS-123');
    expect(result.queries[0]).toBe('SSIS-123');
    expect(result.releases[0]).toMatchObject({
      guid: 'j',
      match: { strength: 'strong', matched: ['scene code'] },
    });
  });

  it('searches only the indexers you picked, and says so when they find nothing', async () => {
    search.mockResolvedValue([]);

    const result = await service.searchReleases(
      'scene-1',
      'FANSDB',
      'jane doe',
      [3, 7],
    );

    expect(search).toHaveBeenCalledWith(
      expect.anything(),
      'jane doe',
      undefined,
      {
        indexerIds: [3, 7],
      },
    );
    expect(result.notice).toContain('None of the indexers you picked');
  });

  it('searches your own words as typed, instead of the built queries', async () => {
    search.mockResolvedValue([
      release({ guid: 'c', title: 'OnlyFans.Jane.Doe.Beach.Day.1080p' }),
    ]);

    const result = await service.searchReleases(
      'scene-1',
      'FANSDB',
      '  onlyfans jane doe beach ',
    );

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      expect.anything(),
      'onlyfans jane doe beach',
    );
    expect(result.queries).toEqual(['onlyfans jane doe beach']);
    expect(result.releases.map((entry) => entry.guid)).toEqual(['c']);
  });

  it('keeps going when one query fails, and fails when all do', async () => {
    search
      .mockRejectedValueOnce(new Error('indexer down'))
      .mockResolvedValueOnce([release({ guid: 'x' })]);
    await expect(service.searchReleases('scene-1')).resolves.toMatchObject({
      releases: [{ guid: 'x' }],
    });

    search.mockRejectedValue(new Error('Prowlarr took too long to answer.'));
    await expect(service.searchReleases('scene-1')).rejects.toThrow(
      'Prowlarr took too long to answer.',
    );
  });

  it('says what it searched for when nothing came back', async () => {
    search.mockResolvedValue([]);

    const result = await service.searchReleases('scene-1', 'FANSDB');

    expect(result.releases).toEqual([]);
    expect(result.notice).toBe(
      'None of Prowlarr’s indexers found anything for “Jane Doe 24.03.15”, “Jane Doe Beach Day”.',
    );
  });

  it('grabs a release and notes it in the activity log', async () => {
    grab.mockResolvedValue(undefined);

    await expect(
      service.grabRelease(
        'scene-1',
        {
          guid: 'b',
          indexerId: 4,
          title: 'Jane.Doe.24.03.15.Beach.Day',
          indexer: 'Tracker',
        },
        'FANSDB',
      ),
    ).resolves.toEqual({ accepted: true, sentTo: 'prowlarr' });

    expect(grab).toHaveBeenCalledWith(
      { baseUrl: 'http://prowlarr:9696', apiKey: 'key' },
      { guid: 'b', indexerId: 4 },
    );
    expect(record).toHaveBeenCalledWith({
      kind: 'request',
      title: 'Sent a release of “Beach Day” to download through Prowlarr',
      detail:
        'Jane.Doe.24.03.15.Beach.Day, from Tracker, for “Beach Day” (FansDB).',
    });
  });

  describe('with Finished downloads on', () => {
    const usenet = release({
      guid: 'u',
      indexerId: 7,
      title: 'Jane.Doe.24.03.15.Beach.Day.1080p',
      protocol: 'usenet',
      downloadUrl: 'http://prowlarr:9696/7/download?apikey=key&link=abc',
    });

    beforeEach(() => {
      handoff.isActive.mockResolvedValue(true);
      handoff.send.mockResolvedValue({ id: 'h1' });
      fetchNzb.mockResolvedValue({
        content: new Uint8Array([1]),
        fileName: 'x.nzb',
      });
    });

    it('keeps the download link on the server', async () => {
      search.mockResolvedValue([usenet]);
      const result = await service.searchReleases('scene-1', 'FANSDB');
      expect(result.releases[0]).not.toHaveProperty('downloadUrl');
    });

    it('refuses a smaller-copy grab that couldn’t go through Finished downloads', async () => {
      const torrent = release({
        guid: 't',
        indexerId: 7,
        title: 'x',
        protocol: 'torrent',
      });
      search.mockResolvedValue([torrent]);
      await service.searchReleases('scene-1', 'FANSDB');
      await expect(
        service.grabRelease('scene-1', { guid: 't', indexerId: 7 }, 'FANSDB', {
          replacesStashSceneId: '12',
        }),
      ).rejects.toThrow('usenet');

      handoff.isActive.mockResolvedValue(false);
      await expect(
        service.grabRelease('scene-1', { guid: 't', indexerId: 7 }, 'FANSDB', {
          replacesStashSceneId: '12',
        }),
      ).rejects.toThrow('Finished downloads');
      expect(grab).not.toHaveBeenCalled();
    });

    it('sends a usenet release’s NZB to SABnzbd for the exact scene', async () => {
      search.mockResolvedValue([usenet]);
      await service.searchReleases('scene-1', 'FANSDB');

      await expect(
        service.grabRelease(
          'scene-1',
          { guid: 'u', indexerId: 7, title: 'whatever the page said' },
          'FANSDB',
        ),
      ).resolves.toEqual({
        accepted: true,
        sentTo: 'sabnzbd',
        handoffId: 'h1',
      });

      expect(fetchNzb).toHaveBeenCalledWith(
        { baseUrl: 'http://prowlarr:9696', apiKey: 'key' },
        'http://prowlarr:9696/7/download?apikey=key&link=abc',
      );
      expect(handoff.send).toHaveBeenCalledWith({
        nzb: { content: new Uint8Array([1]), fileName: 'x.nzb' },
        releaseTitle: 'Jane.Doe.24.03.15.Beach.Day.1080p',
        scene: { id: 'scene-1', provider: 'FANSDB', title: 'Beach Day' },
        releaseSize: 1000,
      });
      expect(grab).not.toHaveBeenCalled();
    });

    it('still sends torrents through Prowlarr', async () => {
      search.mockResolvedValue([release({ guid: 't', indexerId: 3 })]);
      await service.searchReleases('scene-1', 'FANSDB');

      await expect(
        service.grabRelease('scene-1', { guid: 't', indexerId: 3 }, 'FANSDB'),
      ).resolves.toEqual({ accepted: true, sentTo: 'prowlarr' });
      expect(grab).toHaveBeenCalled();
      expect(handoff.send).not.toHaveBeenCalled();
    });

    it('sends nothing when the release found again has another name than the one checked', async () => {
      // Another search replaced what's remembered for this indexer and guid.
      search.mockResolvedValue([usenet]);
      await service.searchReleases('scene-1', 'FANSDB');
      await expect(
        service.grabRelease('scene-1', { guid: 'u', indexerId: 7 }, 'FANSDB', {
          replacesStashSceneId: '12',
          expectedTitle: 'The.Name.Checked.Before',
        }),
      ).rejects.toThrow('That search result changed.');
      expect(handoff.send).not.toHaveBeenCalled();
    });

    it('never sends a replacement through Prowlarr, even if Finished downloads turns off mid-way', async () => {
      search.mockResolvedValue([usenet]);
      await service.searchReleases('scene-1', 'FANSDB');
      handoff.isActive.mockResolvedValueOnce(true).mockResolvedValue(false);
      await service
        .grabRelease('scene-1', { guid: 'u', indexerId: 7 }, 'FANSDB', {
          replacesStashSceneId: '12',
        })
        .catch(() => undefined);
      expect(grab).not.toHaveBeenCalled();
      expect(handoff.isActive).toHaveBeenCalledTimes(1);
    });

    it('sends a grab that needs Finished downloads nowhere else', async () => {
      search.mockResolvedValue([
        usenet,
        { ...usenet, guid: 'n', downloadUrl: null },
      ]);
      await service.searchReleases('scene-1', 'FANSDB');
      // No usenet link: it can't go through Finished downloads.
      await expect(
        service.grabRelease('scene-1', { guid: 'n', indexerId: 7 }, 'FANSDB', {
          requireHandoff: true,
        }),
      ).rejects.toThrow('wasn’t sent');
      // Finished downloads turned off.
      handoff.isActive.mockResolvedValue(false);
      await expect(
        service.grabRelease('scene-1', { guid: 'u', indexerId: 7 }, 'FANSDB', {
          requireHandoff: true,
        }),
      ).rejects.toThrow('wasn’t sent');
      expect(grab).not.toHaveBeenCalled();
      expect(handoff.send).not.toHaveBeenCalled();
    });

    it('asks for a new search when the result is gone', async () => {
      await expect(
        service.grabRelease('scene-1', { guid: 'u', indexerId: 7 }, 'FANSDB'),
      ).rejects.toThrow('That search result has expired.');
      expect(grab).not.toHaveBeenCalled();
      expect(handoff.send).not.toHaveBeenCalled();
    });

    it('grabs through Prowlarr as before when it’s off', async () => {
      handoff.isActive.mockResolvedValue(false);
      search.mockResolvedValue([usenet]);
      await service.searchReleases('scene-1', 'FANSDB');

      await service.grabRelease('scene-1', { guid: 'u', indexerId: 7 });
      expect(grab).toHaveBeenCalledWith(expect.anything(), {
        guid: 'u',
        indexerId: 7,
      });
      expect(fetchNzb).not.toHaveBeenCalled();
    });

    it('refuses a grab of an unknown kind too, but still grabs a torrent, while the client fails its test', async () => {
      handoff.isActive.mockResolvedValue(false);
      handoff.failingClient.mockResolvedValue('SABnzbd');
      search.mockResolvedValue([
        { ...usenet, guid: 'x', protocol: null },
        { ...usenet, guid: 't', protocol: 'torrent' },
      ]);
      await service.searchReleases('scene-1', 'FANSDB');

      await expect(
        service.grabRelease('scene-1', { guid: 'x', indexerId: 7 }),
      ).rejects.toThrow('SABnzbd’s last test');
      expect(grab).not.toHaveBeenCalled();
      await service.grabRelease('scene-1', { guid: 't', indexerId: 7 });
      expect(grab).toHaveBeenCalledWith(expect.anything(), {
        guid: 't',
        indexerId: 7,
      });
    });

    it('refuses a usenet grab, not Prowlarr, while the client turned on fails its test', async () => {
      handoff.isActive.mockResolvedValue(false);
      handoff.failingClient.mockResolvedValue('SABnzbd');
      search.mockResolvedValue([usenet]);
      await service.searchReleases('scene-1', 'FANSDB');

      await expect(
        service.grabRelease('scene-1', { guid: 'u', indexerId: 7 }),
      ).rejects.toThrow(
        'SABnzbd’s last test in Settings → Integrations failed',
      );
      expect(grab).not.toHaveBeenCalled();
      expect(handoff.send).not.toHaveBeenCalled();
    });
  });

  it('doesn’t log a grab Prowlarr refused', async () => {
    grab.mockRejectedValue(new Error('Couldn’t find requested release'));

    await expect(
      service.grabRelease('scene-1', { guid: 'b', indexerId: 4 }),
    ).rejects.toThrow('Couldn’t find requested release');
    expect(record).not.toHaveBeenCalled();
  });

  it('still logs the grab when the scene can’t be loaded afterwards', async () => {
    grab.mockResolvedValue(undefined);
    getSceneById.mockRejectedValue(new Error('catalog down'));

    await service.grabRelease('scene-1', {
      guid: 'b',
      indexerId: 4,
      title: 'Some.Release',
    });

    expect(record).toHaveBeenCalledWith({
      kind: 'request',
      title: 'Sent a release to download through Prowlarr',
      detail: 'Some.Release.',
    });
  });
});

describe('sortProwlarrReleases', () => {
  it('puts better matches first, then more seeders, then newer', () => {
    const sorted = sortProwlarrReleases([
      {
        ...release({ guid: 'weak', seeders: 99 }),
        match: { strength: 'weak', matched: [] },
      },
      { ...release({ guid: 'old', seeders: 5, ageHours: 100 }), match: null },
      { ...release({ guid: 'new', seeders: 5, ageHours: 1 }), match: null },
      {
        ...release({ guid: 'partial', seeders: 50 }),
        match: { strength: 'partial', matched: ['title'] },
      },
    ]);
    expect(sorted.map((entry) => entry.guid)).toEqual([
      'new',
      'old',
      'partial',
      'weak',
    ]);
  });
});
