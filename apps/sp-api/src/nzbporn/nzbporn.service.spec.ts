import { Logger, NotFoundException } from '@nestjs/common';
import { NzbpornService } from './nzbporn.service';

const release = (id: string, title: string) => ({
  id,
  title,
  size: 1000,
  postedAt: '2026-12-21T10:00:00.000Z',
  category: 'XXX > x264',
  nzbUrl: `https://api.nzbporn.org/getnzb/${id}.nzb`,
});

function setup(
  options: { prdb?: boolean; nzbporn?: boolean; total?: number | null } = {},
) {
  const integration = (type: string) => ({
    type,
    enabled: true,
    status: 'CONFIGURED',
    baseUrl:
      type === 'PRDB' ? 'https://api.prdb.net' : 'https://api.nzbporn.org',
    apiKey: 'key',
  });
  const integrations = {
    findOne: jest.fn((type: string) => {
      if (
        (type === 'PRDB' && options.prdb === false) ||
        (type === 'NZBPORN' && options.nzbporn === false)
      ) {
        return Promise.reject(new NotFoundException());
      }
      return Promise.resolve(integration(type));
    }),
  };
  const nzbporn = {
    list: jest.fn().mockResolvedValue({
      releases: [
        release('a', 'Known.Release'),
        release('b', 'Unknown.Release'),
      ],
      total: options.total === undefined ? 100 : options.total,
    }),
    fetchNzb: jest
      .fn()
      .mockResolvedValue({ content: new Uint8Array([1]), fileName: 'a.nzb' }),
  };
  const prdb = {
    resolve: jest.fn((_config: unknown, releases: Array<{ title: string }>) =>
      Promise.resolve(
        new Map(
          releases
            .filter((entry) => entry.title === 'Known.Release')
            .map((entry) => [entry.title, 'v1']),
        ),
      ),
    ),
    scenes: jest.fn().mockResolvedValue([
      {
        id: 'v1',
        title: 'Becca Dress',
        studio: 'AVErotica',
        releaseDate: '2026-01-02',
        performers: ['Becca'],
        images: ['https://cdn/1.jpg'],
      },
    ]),
  };
  const handoff = {
    sabConfig: jest.fn().mockResolvedValue({ baseUrl: 'http://sab' }),
    clientName: 'SABnzbd',
    sendUnlinked: jest.fn().mockResolvedValue({
      client: 'SABnzbd',
      category: 'stashboard',
      broughtIn: true,
    }),
  };
  const service = new NzbpornService(
    integrations as never,
    nzbporn as never,
    prdb as never,
    handoff as never,
  );
  return { service, integrations, nzbporn, prdb, handoff };
}

describe('NzbpornService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('lists releases with the scene PRDB says each is, and pages on', async () => {
    const { service, nzbporn } = setup();

    const page = await service.browse({ query: ' becca ', page: 1 });

    expect(nzbporn.list).toHaveBeenCalledWith(expect.anything(), {
      query: 'becca',
      category: 6000,
      offset: 50,
      limit: 50,
    });
    expect(page.previews).toBe('on');
    expect(page.hasMore).toBe(false);
    expect(page.releases).toEqual([
      expect.objectContaining({
        id: 'a',
        title: 'Known.Release',
        scene: {
          title: 'Becca Dress',
          studio: 'AVErotica',
          releaseDate: '2026-01-02',
          performers: ['Becca'],
          images: ['https://cdn/1.jpg'],
        },
      }),
      expect.objectContaining({ id: 'b', scene: null }),
    ]);
    // The NZB link stays on the server.
    expect(JSON.stringify(page)).not.toContain('getnzb');
  });

  it('asks PRDB only about releases it hasn’t seen in the last day', async () => {
    const { service, prdb } = setup();
    let now = Date.parse('2026-12-23T00:00:00Z');
    service.now = () => now;

    await service.browse({});
    await service.browse({});
    expect(prdb.resolve).toHaveBeenCalledTimes(1);
    expect(prdb.scenes).toHaveBeenCalledTimes(1);

    now += 25 * 3600_000;
    await service.browse({});
    expect(prdb.resolve).toHaveBeenCalledTimes(2);
  });

  it('still lists the releases when PRDB fails or isn’t set up', async () => {
    const failing = setup();
    failing.prdb.resolve.mockRejectedValue(new Error('PRDB took too long'));
    const page = await failing.service.browse({});
    expect(page.previews).toBe('failed');
    expect(page.previewsError).toBe('PRDB took too long');
    expect(page.releases).toHaveLength(2);

    const unset = await setup({ prdb: false }).service.browse({});
    expect(unset.previews).toBe('not-set-up');
    expect(unset.releases.every((entry) => entry.scene === null)).toBe(true);
  });

  it('says to set nzbporn up first', async () => {
    await expect(setup({ nzbporn: false }).service.browse({})).rejects.toThrow(
      'Set up nzbporn in Settings → Integrations to browse it.',
    );
  });

  it('refuses a category nzbporn doesn’t have', async () => {
    await expect(setup().service.browse({ category: 1234 })).rejects.toThrow(
      'That isn’t one of nzbporn’s categories.',
    );
  });

  it('sends a listed release’s NZB to the download client, with its listed link', async () => {
    const { service, nzbporn, handoff } = setup();
    await service.browse({});

    await expect(service.send('a')).resolves.toEqual({
      client: 'SABnzbd',
      category: 'stashboard',
      broughtIn: true,
    });
    expect(nzbporn.fetchNzb).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: 'a',
        nzbUrl: 'https://api.nzbporn.org/getnzb/a.nzb',
      }),
    );
    expect(handoff.sendUnlinked).toHaveBeenCalledWith({
      nzb: { content: new Uint8Array([1]), fileName: 'a.nzb' },
      releaseTitle: 'Known.Release',
      from: 'nzbporn',
    });
  });

  it('won’t send a release it never listed', async () => {
    const { service, handoff } = setup();

    await expect(service.send('never-listed')).rejects.toThrow(
      'That release isn’t in the list any more.',
    );
    expect(handoff.sendUnlinked).not.toHaveBeenCalled();
  });

  it('tells there are more when nzbporn doesn’t say how many it has', async () => {
    const { service, nzbporn } = setup({ total: null });
    nzbporn.list.mockResolvedValue({
      releases: Array.from({ length: 50 }, (_, index) =>
        release(`r${index}`, `R${index}`),
      ),
      total: null,
    });

    await expect(service.browse({})).resolves.toMatchObject({ hasMore: true });
  });
});
