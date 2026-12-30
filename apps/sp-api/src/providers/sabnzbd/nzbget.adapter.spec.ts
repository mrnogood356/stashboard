import { BadGatewayException, Logger } from '@nestjs/common';
import { clientMayHaveIt } from './client-may-have-it';
import { NzbgetAdapter } from './nzbget.adapter';
import { SabnzbdAdapter } from './sabnzbd.adapter';

describe('NzbgetAdapter', () => {
  const config = {
    baseUrl: 'http://nzbget:6789/',
    apiKey: ' secret ',
    username: 'nzbget',
    client: 'NZBGET' as const,
  };
  let adapter: NzbgetAdapter;
  let originalFetch: typeof fetch;
  const fetchMock = jest.fn();

  const result = (value: unknown) =>
    new Response(JSON.stringify({ version: '1.1', result: value }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  /** Answers each JSON-RPC method with what's given for it. */
  const answer = (byMethod: Record<string, unknown>) =>
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const { method } = JSON.parse(String(init.body)) as { method: string };
      return Promise.resolve(result(byMethod[method]));
    });
  const sent = (index = 0) =>
    JSON.parse(
      String((fetchMock.mock.calls[index] as [string, RequestInit])[1].body),
    ) as { method: string; params: unknown[] };

  const settings = (values: Record<string, string>) =>
    Object.entries(values).map(([Name, Value]) => ({ Name, Value }));

  beforeAll(() => {
    originalFetch = global.fetch;
    Object.assign(global, { fetch: fetchMock });
  });

  afterAll(() => {
    Object.assign(global, { fetch: originalFetch });
  });

  beforeEach(() => {
    fetchMock.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    adapter = new NzbgetAdapter();
  });

  it('says NZBGet may have an upload whose answer stalled after it began', async () => {
    const timeout = Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
    });
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      text: () => Promise.reject(timeout),
    });
    const upload: unknown = await adapter
      .addNzb(config, {
        content: new Uint8Array([1]),
        fileName: 'x.nzb',
        category: 'stashboard',
        name: 'x',
      })
      .catch((error: unknown) => error);
    expect(upload).toBeInstanceOf(BadGatewayException);
    expect(clientMayHaveIt(upload)).toBe(true);
  });

  it('says NZBGet may have an upload whose answer timed out, but not a lookup', async () => {
    const timeout = Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
    });
    fetchMock.mockRejectedValue(timeout);
    const upload: unknown = await adapter
      .addNzb(config, {
        content: new Uint8Array([1]),
        fileName: 'x.nzb',
        category: 'stashboard',
        name: 'x',
      })
      .catch((error: unknown) => error);
    expect(upload).toBeInstanceOf(BadGatewayException);
    expect(clientMayHaveIt(upload)).toBe(true);
    const lookup: unknown = await adapter
      .history(config, 'stashboard')
      .catch((error: unknown) => error);
    expect(lookup).toBeInstanceOf(BadGatewayException);
    expect(clientMayHaveIt(lookup)).toBe(false);
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const refused: unknown = await adapter
      .addNzb(config, {
        content: new Uint8Array([1]),
        fileName: 'x.nzb',
        category: 'stashboard',
        name: 'x',
      })
      .catch((error: unknown) => error);
    expect(clientMayHaveIt(refused)).toBe(false);
  });

  it('signs in with the username and password, at /jsonrpc', async () => {
    answer({ version: '24.3' });

    await expect(adapter.getVersion(config)).resolves.toBe('24.3');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://nzbget:6789/jsonrpc');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('nzbget:secret').toString('base64')}`,
    );
    expect(sent()).toMatchObject({ method: 'version', params: [] });
  });

  it('fails the connection test when the answer has no version', async () => {
    answer({});

    await expect(adapter.testConnection(config)).rejects.toThrow(
      'not like NZBGet',
    );
  });

  it('says plainly when the username or password is wrong', async () => {
    fetchMock.mockResolvedValue(new Response('Unauthorized', { status: 401 }));

    await expect(adapter.getVersion(config)).rejects.toThrow(
      'NZBGet refused the username or password',
    );
  });

  it('passes on an error NZBGet answers with', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ error: { name: 'JSONRPCError', message: 'Bad id' } }),
        { status: 200 },
      ),
    );

    await expect(adapter.getVersion(config)).rejects.toThrow(
      new BadGatewayException('NZBGet: Bad id'),
    );
  });

  it('lists its categories and where each one’s downloads go', async () => {
    answer({
      config: settings({
        MainDir: '/downloads',
        DestDir: '${MainDir}/completed/',
        AppendCategoryDir: 'yes',
        'Category1.Name': 'movies',
        'Category1.DestDir': '',
        'Category2.Name': 'Stashboard',
        'Category2.DestDir': '/data/stash-downloads',
        'Category3.Name': 'tv',
        'Category3.DestDir': 'shows',
      }),
    });

    await expect(adapter.listCategories(config)).resolves.toEqual([
      'movies',
      'Stashboard',
      'tv',
    ]);
    // Its own folder, a full path.
    await expect(
      adapter.categoryFolders(config, 'stashboard'),
    ).resolves.toEqual({
      completed: '/downloads/completed',
      category: '/data/stash-downloads',
      found: true,
      ownFolder: true,
      jobFolders: true,
    });
    // No folder of its own: DestDir with the category's name added.
    await expect(adapter.categoryFolders(config, 'movies')).resolves.toEqual({
      completed: '/downloads/completed',
      category: '/downloads/completed/movies',
      found: true,
      ownFolder: true,
      jobFolders: true,
    });
    // A folder written without a leading slash: under DestDir.
    await expect(adapter.categoryFolder(config, 'tv')).resolves.toBe(
      '/downloads/completed/shows',
    );
  });

  it('puts a category without a folder of its own in DestDir when AppendCategoryDir is off', async () => {
    answer({
      config: settings({
        DestDir: '/completed',
        AppendCategoryDir: 'no',
        'Category1.Name': 'stashboard',
      }),
    });

    await expect(
      adapter.categoryFolders(config, 'stashboard'),
    ).resolves.toMatchObject({
      category: '/completed',
      found: true,
      ownFolder: false,
    });
    await expect(
      adapter.categoryFolders(config, 'missing'),
    ).resolves.toMatchObject({ found: false, category: '/completed' });
  });

  it('adds an NZB to a category, named after the download, and returns its id', async () => {
    answer({ append: 42 });

    await expect(
      adapter.addNzb(config, {
        content: new Uint8Array([60, 110, 122, 98, 62]),
        fileName: 'x.nzb',
        category: 'stashboard',
        name: 'Jane.Doe.Beach.Day',
      }),
    ).resolves.toBe('42');

    expect(sent()).toEqual({
      method: 'append',
      params: [
        'Jane.Doe.Beach.Day.nzb',
        Buffer.from('<nzb>').toString('base64'),
        'stashboard',
        0,
        false,
        false,
        '',
        0,
        'FORCE',
        [],
      ],
      id: 1,
    });
  });

  it('names the file without what can’t be in a file name', async () => {
    answer({ append: 43 });

    await adapter.addNzb(config, {
      content: new Uint8Array([60]),
      fileName: 'x.nzb',
      category: 'stashboard',
      name: 'Studio: Part 1/2 "Uncut"',
    });

    expect(sent().params[0]).toBe('Studio Part 1 2 Uncut.nzb');
  });

  it('says so when NZBGet doesn’t take the download', async () => {
    answer({ append: 0 });

    await expect(
      adapter.addNzb(config, {
        content: new Uint8Array([1]),
        fileName: 'x.nzb',
        category: 'stashboard',
        name: 'x',
      }),
    ).rejects.toThrow('NZBGet didn’t take the download.');
  });

  it('reads one category’s history as SABnzbd’s, newest first', async () => {
    answer({
      history: [
        {
          NZBID: 1,
          Name: 'Older',
          Category: 'stashboard',
          Status: 'SUCCESS/ALL',
          DestDir: '/completed/stashboard/Older',
          FinalDir: '',
          HistoryTime: 1_700_000_000,
        },
        {
          NZBID: 2,
          Name: 'Broken',
          Category: 'Stashboard',
          Status: 'FAILURE/PAR',
          DestDir: '/completed/stashboard/Broken',
          HistoryTime: 1_700_000_200,
        },
        {
          NZBID: 3,
          Name: 'Script failed',
          Category: 'stashboard',
          Status: 'WARNING/SCRIPT',
          DestDir: '/inter/x',
          FinalDir: '/completed/stashboard/Script failed',
          HistoryTime: 1_700_000_100,
        },
        {
          NZBID: 4,
          Name: 'Someone else’s',
          Category: 'tv',
          Status: 'SUCCESS/ALL',
          HistoryTime: 1_700_000_300,
        },
        {
          NZBID: 5,
          Name: 'Deleted',
          Category: 'stashboard',
          Status: 'DELETED/MANUAL',
          HistoryTime: 1_600_000_000,
        },
      ],
    });

    const history = await adapter.history(config, 'stashboard');

    expect(history.map((entry) => entry.nzoId)).toEqual(['2', '3', '1', '5']);
    expect(history[0]).toEqual({
      nzoId: '2',
      name: 'Broken',
      category: 'Stashboard',
      status: 'Failed',
      storage: '/completed/stashboard/Broken',
      failMessage: 'repairing it failed',
      completedAt: new Date(1_700_000_200 * 1000),
    });
    // A script that failed after it: the files are all there.
    expect(history[1]).toMatchObject({
      status: 'Completed',
      storage: '/completed/stashboard/Script failed',
      failMessage: null,
    });
    expect(history[3]).toMatchObject({
      status: 'Failed',
      failMessage: 'it was deleted in NZBGet',
    });
    expect(sent()).toMatchObject({ method: 'history', params: [false] });
  });

  it('reads the queue, with progress and time left from the download speed', async () => {
    answer({
      listgroups: [
        {
          NZBID: 7,
          NZBName: 'Going',
          Category: 'stashboard',
          Status: 'DOWNLOADING',
          FileSizeMB: 1000,
          RemainingSizeMB: 250,
        },
        {
          NZBID: 8,
          NZBName: 'Unpacking',
          Category: 'stashboard',
          Status: 'UNPACKING',
          FileSizeMB: 500,
          RemainingSizeMB: 0,
        },
        {
          NZBID: 9,
          NZBName: 'Other',
          Category: 'tv',
          Status: 'QUEUED',
          FileSizeMB: 10,
          RemainingSizeMB: 10,
        },
      ],
      // 250 MB left at 1 MB a second: 4 minutes 10 seconds.
      status: { DownloadRate: 1024 * 1024 },
    });

    await expect(adapter.queue(config, 'stashboard')).resolves.toEqual([
      {
        nzoId: '7',
        name: 'Going',
        category: 'stashboard',
        status: 'Downloading',
        percentage: 75,
        timeLeft: '0:04:10',
      },
      {
        nzoId: '8',
        name: 'Unpacking',
        category: 'stashboard',
        status: 'Unpacking',
        percentage: 100,
        timeLeft: null,
      },
    ]);
  });

  it('returns the whole queue for a category, past 200', async () => {
    answer({
      listgroups: Array.from({ length: 201 }, (_, index) => ({
        NZBID: index + 1,
        NZBName: `Job ${index + 1}`,
        Category: 'stashboard',
        Status: 'QUEUED',
        FileSizeMB: 10,
        RemainingSizeMB: 10,
      })),
      status: { DownloadRate: 0 },
    });

    const queue = await adapter.queue(config, 'stashboard');

    expect(queue).toHaveLength(201);
    expect(queue.at(-1)?.nzoId).toBe('201');
  });

  it('finds downloads by id, whatever their category', async () => {
    answer({
      listgroups: [
        { NZBID: 9, Category: 'tv', Status: 'PAUSED', FileSizeMB: 0 },
        { NZBID: 10, Category: 'tv', Status: 'QUEUED' },
      ],
      history: [{ NZBID: 11, Category: 'movies', Status: 'SUCCESS/ALL' }],
    });

    const jobs = await adapter.jobs(config, ['9', '11']);

    expect(jobs.queue).toEqual([
      expect.objectContaining({
        nzoId: '9',
        status: 'Paused',
        percentage: null,
      }),
    ]);
    expect(jobs.history).toEqual([
      expect.objectContaining({ nzoId: '11', status: 'Completed' }),
    ]);
    await expect(adapter.jobs(config, [])).resolves.toEqual({
      queue: [],
      history: [],
    });
  });

  it('finds Whisparr’s downloads by the drone id Whisparr knows them by', async () => {
    answer({
      listgroups: [
        {
          NZBID: 21,
          Category: 'whisparr',
          Status: 'DOWNLOADING',
          FileSizeMB: 100,
          RemainingSizeMB: 25,
          Parameters: [
            { Name: '*Unpack:', Value: 'yes' },
            { Name: 'drone', Value: 'a1b2c3d4e5f6' },
          ],
        },
        { NZBID: 22, Category: 'whisparr', Status: 'QUEUED', Parameters: [] },
      ],
      history: [
        {
          NZBID: 23,
          Category: 'whisparr',
          Status: 'SUCCESS/ALL',
          Parameters: [{ Name: 'drone', Value: 'f6e5d4c3b2a1' }],
        },
      ],
      status: { DownloadRate: 1024 * 1024 },
    });

    const jobs = await adapter.jobs(config, [
      'a1b2c3d4e5f6',
      'f6e5d4c3b2a1',
      '22',
    ]);

    // Each under the id it was asked by; nothing extra on it.
    expect(jobs.queue).toEqual([
      expect.objectContaining({ nzoId: 'a1b2c3d4e5f6', percentage: 75 }),
      expect.objectContaining({ nzoId: '22', status: 'Queued' }),
    ]);
    expect(jobs.queue[0]).not.toHaveProperty('drone');
    expect(jobs.history).toEqual([
      expect.objectContaining({ nzoId: 'f6e5d4c3b2a1', status: 'Completed' }),
    ]);
  });

  it('removes a failed download from the history for good', async () => {
    answer({ editqueue: true });

    await adapter.deleteFailed(config, '12');

    expect(sent()).toMatchObject({
      method: 'editqueue',
      params: ['HistoryFinalDelete', '', [12]],
    });

    answer({ editqueue: false });
    await expect(adapter.deleteFailed(config, '12')).rejects.toThrow(
      'NZBGet didn’t remove it.',
    );
    await expect(adapter.deleteFailed(config, 'not-a-number')).rejects.toThrow(
      'NZBGet has no download',
    );
  });
});

describe('SabnzbdAdapter with NZBGet', () => {
  it('hands an NZBGet config to NZBGet’s adapter, and keeps SABnzbd’s', async () => {
    const nzbget = {
      getVersion: jest.fn().mockResolvedValue('24.3'),
      queue: jest.fn().mockResolvedValue([]),
    } as unknown as NzbgetAdapter;
    const adapter = new SabnzbdAdapter(nzbget);
    const config = {
      baseUrl: 'http://nzbget:6789',
      client: 'NZBGET' as const,
      username: 'u',
    };

    await expect(adapter.getVersion(config)).resolves.toBe('24.3');
    await adapter.queue(config, 'stashboard');

    expect(nzbget.getVersion).toHaveBeenCalledWith(config);
    expect(nzbget.queue).toHaveBeenCalledWith(config, 'stashboard');
  });
});
