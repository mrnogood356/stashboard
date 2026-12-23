import { Logger } from '@nestjs/common';
import { PrdbAdapter } from './prdb.adapter';

describe('PrdbAdapter', () => {
  const config = { baseUrl: 'https://api.prdb.net/', apiKey: ' key ' };
  let adapter: PrdbAdapter;
  let originalFetch: typeof fetch;
  const fetchMock = jest.fn();
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  beforeAll(() => {
    originalFetch = global.fetch;
    Object.assign(global, { fetch: fetchMock });
  });

  afterAll(() => {
    Object.assign(global, { fetch: originalFetch });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    adapter = new PrdbAdapter();
  });

  it('tests the key against its request budget, in the X-Api-Key header', async () => {
    fetchMock.mockResolvedValue(reply({ isEnforced: true }));

    await adapter.testConnection(config);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.prdb.net/rate-limit');
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('key');
  });

  it('says what a refused key or a plan without API access means', async () => {
    fetchMock.mockResolvedValueOnce(reply({}, 401));
    await expect(adapter.testConnection(config)).rejects.toThrow(
      'PRDB refused the API key.',
    );
    fetchMock.mockResolvedValueOnce(reply({}, 403));
    await expect(adapter.testConnection(config)).rejects.toThrow(
      'PRDB says this account’s plan has no API access.',
    );
  });

  it('matches only the release names PRDB is sure of, to one scene each', async () => {
    fetchMock.mockResolvedValue(
      reply({
        results: [
          { ref: '0', status: 'resolved', videoIds: ['v1'] },
          { ref: '1', status: 'unmatched', videoIds: [] },
          { ref: '2', status: 'ambiguous', videoIds: ['v2', 'v3'] },
        ],
      }),
    );

    const found = await adapter.resolve(config, [
      { title: 'Known.Release', size: 1000 },
      { title: 'Unknown.Release' },
      { title: 'Two.Scenes' },
    ]);

    expect([...found]).toEqual([['Known.Release', 'v1']]);
    const body = JSON.parse(
      (fetchMock.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.releases[0]).toEqual({
      ref: '0',
      title: 'Known.Release',
      sizeBytes: 1000,
    });
  });

  it('reads scenes with their studio, cast and https images', async () => {
    fetchMock.mockResolvedValue(
      reply([
        {
          id: 'v1',
          title: ' Becca Dress ',
          releaseDate: '2026-01-02T00:00:00Z',
          site: { title: 'AVErotica' },
          actors: [{ name: 'Becca' }, { name: '' }],
          images: [
            { url: 'https://cdn/1.jpg' },
            { url: 'javascript:alert(1)' },
          ],
        },
        { id: 'v2' },
      ]),
    );

    await expect(adapter.scenes(config, ['v1', 'v2'])).resolves.toEqual([
      {
        id: 'v1',
        title: 'Becca Dress',
        studio: 'AVErotica',
        releaseDate: '2026-01-02',
        performers: ['Becca'],
        images: ['https://cdn/1.jpg'],
      },
    ]);
  });
});
