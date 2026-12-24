import { ConflictException } from '@nestjs/common';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import type { ThePornDbMovie } from '../providers/theporndb/theporndb.api';
import type { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import type { RequestsService } from '../requests/requests.service';
import { MoviesService } from './movies.service';

const MOVIE_ID = '3233969a-2ff0-42ae-9398-54dc699e4f2b';
const OTHER_ID = 'e5b1f6c4-0000-4000-8000-000000000001';

function movie(id: string, title = 'A movie'): ThePornDbMovie {
  return {
    id,
    title,
    date: '2025-11-06',
    studioId: 'site-uuid',
    studioName: 'DBM Video',
    coverUrl: 'https://example.com/front.jpg',
    imageUrl: 'https://example.com/wide.jpg',
    duration: 5431,
    performers: [],
  };
}

describe('MoviesService', () => {
  const whisparrConfig = { baseUrl: 'http://whisparr.local', apiKey: 'k' };
  const tpdb = { baseUrl: 'https://api.theporndb.net', apiKey: 'token' };
  const choices = {
    defaults: { monitored: true, searchForMovie: true, qualityProfileId: 7 },
    rootFolders: [{ id: 1, path: '/movies', accessible: true }],
    qualityProfiles: [{ id: 7, name: 'HD' }],
    tags: [],
  };
  const request = {
    monitored: true,
    rootFolderPath: '/movies',
    searchForMovie: true,
    qualityProfileId: 7,
    tags: [],
  };
  let catalog: { getProvider: jest.Mock };
  let stashdb: { getMovies: jest.Mock; getMovieById: jest.Mock };
  let whisparr: {
    findTpdbMovies: jest.Mock;
    createMovie: jest.Mock;
    monitorMovies: jest.Mock;
    searchMovies: jest.Mock;
  };
  let requests: {
    getWhisparrConfig: jest.Mock;
    loadWhisparrChoices: jest.Mock;
    checkRequestChoices: jest.Mock;
  };
  let service: MoviesService;

  beforeEach(() => {
    catalog = { getProvider: jest.fn().mockResolvedValue(tpdb) };
    stashdb = {
      getMovies: jest.fn().mockResolvedValue({
        total: 60,
        movies: [movie(MOVIE_ID), movie(OTHER_ID), movie('c'.repeat(36))],
      }),
      getMovieById: jest.fn().mockImplementation((id: string) =>
        Promise.resolve({
          ...movie(id, 'Gören'),
          description: null,
          url: null,
          backCoverUrl: null,
          trailerUrl: null,
          tagNames: [],
        }),
      ),
    };
    whisparr = {
      monitorMovies: jest.fn(),
      searchMovies: jest.fn(),
      findTpdbMovies: jest.fn().mockResolvedValue(
        new Map([
          [
            MOVIE_ID,
            { movieId: 41, tpdbId: MOVIE_ID, hasFile: true, monitored: true },
          ],
          [
            OTHER_ID,
            { movieId: 42, tpdbId: OTHER_ID, hasFile: false, monitored: true },
          ],
        ]),
      ),
      createMovie: jest.fn().mockResolvedValue({ movieId: 99 }),
    };
    requests = {
      getWhisparrConfig: jest.fn().mockResolvedValue(whisparrConfig),
      loadWhisparrChoices: jest.fn().mockResolvedValue(choices),
      checkRequestChoices: jest.fn(),
    };
    service = new MoviesService(
      catalog as unknown as CatalogProviderService,
      stashdb as unknown as StashdbAdapter,
      whisparr as unknown as WhisparrAdapter,
      requests as unknown as RequestsService,
    );
  });

  it('lists ThePornDB movies with what Whisparr has of them', async () => {
    const feed = await service.getMovies({
      page: 2,
      perPage: 24,
      query: 'geil',
      studioId: 'site-uuid',
      tagIds: ['895'],
      tagMode: 'AND',
    });

    expect(catalog.getProvider).toHaveBeenCalledWith('THEPORNDB');
    expect(stashdb.getMovies).toHaveBeenCalledWith(
      { baseUrl: tpdb.baseUrl, apiKey: tpdb.apiKey },
      {
        page: 2,
        perPage: 24,
        text: 'geil',
        studioIds: ['site-uuid'],
        tagIds: ['895'],
        tagMode: 'AND',
        sort: 'DATE',
        direction: 'DESC',
      },
    );
    expect(whisparr.findTpdbMovies).toHaveBeenCalledWith(
      [MOVIE_ID, OTHER_ID, 'c'.repeat(36)],
      whisparrConfig,
    );
    expect(feed).toMatchObject({ total: 60, hasMore: true, whisparr: 'OK' });
    expect(
      feed.items.map((item) => [item.whisparrState, item.whisparrMovieId]),
    ).toEqual([
      ['IN_LIBRARY', 41],
      ['WANTED', 42],
      ['NONE', null],
    ]);
  });

  it('still lists movies when Whisparr is off or not answering, with no state', async () => {
    requests.getWhisparrConfig.mockRejectedValueOnce(
      new ConflictException('WHISPARR integration is disabled.'),
    );
    const off = await service.getMovies({});
    expect(off.whisparr).toBe('OFF');
    expect(off.items.every((item) => item.whisparrState === null)).toBe(true);

    whisparr.findTpdbMovies.mockRejectedValueOnce(new Error('timeout'));
    const down = await service.getMovies({});
    expect(down.whisparr).toBe('UNAVAILABLE');
    expect(down.items.every((item) => item.whisparrState === null)).toBe(true);
  });

  it('says to set up ThePornDB when it isn’t', async () => {
    catalog.getProvider.mockRejectedValue(
      new ConflictException('ThePornDB catalog provider is not configured.'),
    );
    await expect(service.getMovies({})).rejects.toThrow(
      'Movies come from ThePornDB: set it up in Settings → Integrations first.',
    );
  });

  it('adds a movie to Whisparr by its ThePornDB id, as a movie', async () => {
    whisparr.findTpdbMovies.mockResolvedValue(new Map());

    const result = await service.submitRequest(MOVIE_ID.toUpperCase(), request);

    expect(requests.checkRequestChoices).toHaveBeenCalledWith(request, choices);
    expect(whisparr.createMovie).toHaveBeenCalledWith(
      {
        title: 'Gören',
        studio: 'DBM Video',
        foreignId: `tpdbid:${MOVIE_ID}`,
        tpdbId: MOVIE_ID,
        itemType: 'movie',
        monitored: true,
        rootFolderPath: '/movies',
        addOptions: { searchForMovie: true },
        qualityProfileId: 7,
        tags: [],
      },
      whisparrConfig,
    );
    expect(result).toEqual({
      accepted: true,
      alreadyExists: false,
      movieId: MOVIE_ID.toUpperCase(),
      whisparrMovieId: 99,
      whisparrState: 'WANTED',
    });
  });

  it('doesn’t add a movie Whisparr already has', async () => {
    const result = await service.submitRequest(MOVIE_ID, request);

    expect(whisparr.createMovie).not.toHaveBeenCalled();
    // Whisparr already has it downloaded: it says so, not Wanted.
    expect(result).toMatchObject({
      alreadyExists: true,
      whisparrMovieId: 41,
      whisparrState: 'IN_LIBRARY',
    });
    // Downloaded already: nothing to look for.
    expect(whisparr.monitorMovies).not.toHaveBeenCalled();
    expect(whisparr.searchMovies).not.toHaveBeenCalled();
  });

  it('has Whisparr monitor and search a movie it has but isn’t looking for', async () => {
    whisparr.findTpdbMovies.mockResolvedValue(
      new Map([
        [
          MOVIE_ID,
          { movieId: 41, tpdbId: MOVIE_ID, hasFile: false, monitored: false },
        ],
      ]),
    );

    const record = jest.fn();
    (service as unknown as { activity: { record: jest.Mock } }).activity = {
      record,
    };

    const result = await service.submitRequest(MOVIE_ID, request);

    // Said in Activity, as for a new one.
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'request',
        detail: 'Whisparr monitors it now, and is searching for it.',
      }),
    );
    expect(whisparr.createMovie).not.toHaveBeenCalled();
    expect(whisparr.monitorMovies).toHaveBeenCalledWith(whisparrConfig, [41]);
    expect(whisparr.searchMovies).toHaveBeenCalledWith(whisparrConfig, [41]);
    expect(result).toMatchObject({
      alreadyExists: true,
      whisparrState: 'WANTED',
    });
  });

  it('gives the request sheet Whisparr’s choices for a movie', async () => {
    await expect(service.getRequestOptions(MOVIE_ID)).resolves.toEqual({
      movie: { id: MOVIE_ID, title: 'Gören', studio: 'DBM Video' },
      ...choices,
    });
  });
});
