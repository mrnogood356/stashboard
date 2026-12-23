import { Logger } from '@nestjs/common';
import { CatalogWantsService, MAX_WANTS } from './catalog-wants.service';

const NOW = new Date('2026-12-23T12:00:00Z');

function want(overrides: Record<string, unknown> = {}) {
  return {
    id: 'w1',
    provider: 'FANSDB',
    sceneId: 'f1',
    title: 'Fans Scene',
    imageUrl: 'http://img/f1.jpg',
    studioName: 'Fan Studio',
    releaseDate: '2026-01-02',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function setup(
  options: {
    rows?: Array<ReturnType<typeof want>>;
    library?: string[][];
    attempts?: Array<Record<string, unknown>>;
    open?: string[];
    prowlarr?: boolean;
    finished?: boolean;
    findMissing?: boolean;
    /** The catalog the scene was found in. */
    foundIn?: string;
  } = {},
) {
  let rows = [...(options.rows ?? [])];
  const prisma = {
    // Run in order, as the database would.
    $transaction: jest.fn((operations: Promise<unknown>[]) =>
      Promise.all(operations),
    ),
    catalogWant: {
      findMany: jest.fn(() => Promise.resolve(rows)),
      count: jest.fn(() => Promise.resolve(rows.length)),
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: { provider_sceneId: { provider: string; sceneId: string } };
        }) =>
          Promise.resolve(
            rows.find(
              (row) =>
                row.provider === where.provider_sceneId.provider &&
                row.sceneId === where.provider_sceneId.sceneId,
            ) ?? null,
          ),
      ),
      findFirst: jest.fn(({ where }: { where: { sceneId: string } }) =>
        Promise.resolve(
          rows.find((row) => row.sceneId === where.sceneId) ?? null,
        ),
      ),
      upsert: jest.fn(
        ({ create }: { create: { provider: string; sceneId: string } }) => {
          const row = want(create);
          rows = [...rows.filter((r) => r.sceneId !== row.sceneId), row];
          return Promise.resolve(row);
        },
      ),
      deleteMany: jest.fn(
        ({ where }: { where: { id?: { in: string[] }; sceneId?: string } }) => {
          rows = rows.filter((row) =>
            where.id
              ? !where.id.in.includes(row.id)
              : row.sceneId !== where.sceneId,
          );
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    librarySceneIndex: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (options.library ?? []).map((refs) => ({ linkedCatalogRefs: refs })),
        ),
    },
    findMissingAttempt: {
      findMany: jest.fn().mockResolvedValue(options.attempts ?? []),
    },
    downloadHandoff: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (options.open ?? []).map((sceneId) => ({ sceneId })),
        ),
    },
  };
  const downloads = {
    getStatus: jest.fn().mockResolvedValue({
      prowlarr: { configured: options.prowlarr ?? true },
    }),
  };
  const handoff = {
    isActive: jest.fn().mockResolvedValue(options.finished ?? true),
  };
  const catalog = {
    getInstanceCatalogProvider: jest
      .fn()
      .mockResolvedValue({ providerKey: 'STASHDB' }),
    withDetailFallback: jest.fn((load: (config: unknown) => Promise<unknown>) =>
      load({}).then((value) => ({
        value,
        provider: { providerKey: options.foundIn ?? 'FANSDB' },
      })),
    ),
  };
  const stashdb = {
    getSceneById: jest.fn((id: string) =>
      Promise.resolve({
        id,
        title: ' Fans Scene ',
        imageUrl: 'http://img/f1.jpg',
        studioName: 'Fan Studio',
        releaseDate: '2026-01-02',
      }),
    ),
  };
  const service = new CatalogWantsService(
    prisma as never,
    downloads as never,
    handoff as never,
    catalog as never,
    stashdb as never,
  );
  service.findMissing = {
    getSettings: () =>
      Promise.resolve({ enabled: options.findMissing ?? true }),
  };
  return { service, prisma, stashdb, catalog, rows: () => rows };
}

describe('CatalogWantsService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  it('adds a FansDB scene to Wanted, with its details from FansDB', async () => {
    const { service, rows } = setup();

    const added = await service.add('fansdb', 'f1');

    expect(added).toMatchObject({
      provider: 'FANSDB',
      providerLabel: 'FansDB',
      sceneId: 'f1',
      title: 'Fans Scene',
      state: 'searching',
    });
    expect(rows()).toEqual([
      expect.objectContaining({
        provider: 'FANSDB',
        sceneId: 'f1',
        title: 'Fans Scene',
        studioName: 'Fan Studio',
      }),
    ]);
  });

  it('says what to set up first, and adds nothing until then', async () => {
    await expect(
      setup({ prowlarr: false }).service.add('FANSDB', 'f1'),
    ).rejects.toThrow('Set up Prowlarr');
    await expect(
      setup({ finished: false }).service.add('FANSDB', 'f1'),
    ).rejects.toThrow('Turn on Finished downloads');
    const off = setup({ findMissing: false });
    await expect(off.service.add('FANSDB', 'f1')).rejects.toThrow(
      'Turn on Find missing',
    );
    expect(off.rows()).toEqual([]);
    await expect(off.service.status('FANSDB', 'f1')).resolves.toEqual({
      wanted: false,
      blockedBy: expect.stringContaining('Find missing'),
    });
  });

  it('sends the instance’s own catalog to Whisparr instead, and refuses an unknown one', async () => {
    const { service } = setup();
    await expect(service.add('STASHDB', 's1')).rejects.toThrow('Whisparr');
    await expect(service.add('NOPE', 's1')).rejects.toThrow('isn’t a catalog');
  });

  it('won’t add a scene the catalog doesn’t have, found in another instead', async () => {
    const { service, rows } = setup({ foundIn: 'STASHDB' });
    await expect(service.add('FANSDB', 'f1')).rejects.toThrow(
      'FansDB doesn’t have that scene',
    );
    expect(rows()).toEqual([]);
  });

  it('drops one once a Stash scene carries its id', async () => {
    const { service, rows } = setup({
      rows: [want(), want({ id: 'w2', provider: 'THEPORNDB', sceneId: 't1' })],
      library: [['STASHDB|s9', 'FANSDB|f1']],
    });

    const left = await service.wanted();

    expect(left.map((row) => row.sceneId)).toEqual(['t1']);
    expect(rows().map((row) => row.sceneId)).toEqual(['t1']);
  });

  it('says where each one is: searching, not found yet, a match waiting, or downloading', async () => {
    const retry = new Date('2026-12-24T12:00:00Z');
    const { service } = setup({
      rows: [
        want({ id: 'a', sceneId: 'a' }),
        want({ id: 'b', sceneId: 'b' }),
        want({ id: 'c', sceneId: 'c' }),
        want({ id: 'd', sceneId: 'd' }),
      ],
      attempts: [
        {
          sceneId: 'b',
          outcome: 'none-found',
          detail: 'Nothing found.',
          retryAfter: retry,
        },
        { sceneId: 'c', outcome: 'found', detail: null, retryAfter: retry },
      ],
      open: ['d'],
    });

    const list = await service.list();

    expect(list.map((row) => [row.sceneId, row.state])).toEqual([
      ['a', 'searching'],
      ['b', 'not-found'],
      ['c', 'found'],
      ['d', 'downloading'],
    ]);
    expect(list[1]).toMatchObject({
      detail: 'Nothing found.',
      nextSearchAt: retry.toISOString(),
    });
  });

  it('takes one off Wanted', async () => {
    const { service, rows } = setup({ rows: [want()] });
    await service.remove('FANSDB', 'f1');
    expect(rows()).toEqual([]);
  });

  it('backs up the list, and restores it as the backup has it', async () => {
    const { service, prisma } = setup({ rows: [want()] });
    await expect(service.exportForBackup()).resolves.toEqual({
      catalogWants: [
        {
          provider: 'FANSDB',
          sceneId: 'f1',
          otherIds: [],
          title: 'Fans Scene',
          imageUrl: 'http://img/f1.jpg',
          studioName: 'Fan Studio',
          releaseDate: '2026-01-02',
        },
      ],
    });

    await service.restoreFromBackup({
      catalogWants: [
        { provider: 'THEPORNDB', sceneId: 't1', title: 'Porn DB Scene' },
        { provider: 'NOPE', sceneId: 'x1' },
      ],
    });

    expect(prisma.catalogWant.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.catalogWant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          provider: 'THEPORNDB',
          sceneId: 't1',
          title: 'Porn DB Scene',
        }),
      }),
    );
    // Everything else goes: only the backup's are kept.
    expect(prisma.catalogWant.deleteMany).toHaveBeenCalledWith({
      where: {
        NOT: { OR: [{ provider: 'THEPORNDB', sceneId: 't1' }] },
      },
    });
  });

  it('restores in one transaction, taking the old ones out before adding', async () => {
    const { service, prisma } = setup({ rows: [want()] });

    await service.restoreFromBackup({
      catalogWants: [
        { provider: 'THEPORNDB', sceneId: 't1' },
        { provider: 'FANSDB', sceneId: 'f2' },
      ],
    });

    // All or nothing, and never more than the limit along the way.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(3);
    const removed = prisma.catalogWant.deleteMany.mock.invocationCallOrder[0];
    for (const added of prisma.catalogWant.upsert.mock.invocationCallOrder) {
      expect(removed).toBeLessThan(added);
    }
  });

  it('waits for an add under way before restoring', async () => {
    const { service, prisma } = setup();
    let finishCount!: () => void;
    prisma.catalogWant.count.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCount = () => resolve(0);
        }),
    );
    const adding = service.add('FANSDB', 'f1');
    while (!finishCount) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const restoring = service.restoreFromBackup({
      catalogWants: [{ provider: 'THEPORNDB', sceneId: 't1' }],
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(prisma.$transaction).not.toHaveBeenCalled();

    finishCount();
    await adding;
    await restoring;
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('keeps ThePornDB’s number with a scene, and drops it once Stash links that number', async () => {
    const { service, stashdb, rows } = setup({ foundIn: 'THEPORNDB' });
    stashdb.getSceneById.mockResolvedValueOnce({
      id: 'uuid-1',
      otherIds: ['11789276'],
      title: 'Porn DB Scene',
      imageUrl: 'http://img/t1.jpg',
      studioName: 'Studio',
      releaseDate: '2026-01-01',
    } as never);
    await service.add('THEPORNDB', 'uuid-1');
    expect(rows()[0]).toMatchObject({
      sceneId: 'uuid-1',
      otherIds: ['11789276'],
    });

    const later = setup({
      rows: [
        want({
          provider: 'THEPORNDB',
          sceneId: 'uuid-1',
          otherIds: ['11789276'],
        }),
      ],
      library: [['THEPORNDB|11789276']],
    });
    await expect(later.service.wanted()).resolves.toEqual([]);
  });

  it('searches every one, not just the oldest', async () => {
    const { service, prisma } = setup({ rows: [want()] });
    await service.wanted();
    expect(prisma.catalogWant.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
    });
  });

  it('keeps the list within what a backup holds', async () => {
    const { service, prisma } = setup();
    prisma.catalogWant.count.mockResolvedValue(20_000);
    await expect(service.add('FANSDB', 'f1')).rejects.toThrow(
      'Wanted holds up to 20,000 scenes',
    );
  });

  it('lets only one of two adds at once take the last place', async () => {
    const { service, prisma, rows } = setup({
      rows: Array.from({ length: 3 }, (_, index) =>
        want({ id: `w${index}`, sceneId: `x${index}` }),
      ),
    });
    // Three here, counted as if one short of the limit.
    prisma.catalogWant.count.mockImplementation(() =>
      Promise.resolve(MAX_WANTS - 4 + rows().length),
    );

    const results = await Promise.allSettled([
      service.add('FANSDB', 'f1'),
      service.add('FANSDB', 'f2'),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(rows()).toHaveLength(4);
  });

  it('removes one even with no catalog chosen for the instance', async () => {
    const { service, catalog, rows } = setup({ rows: [want()] });
    catalog.getInstanceCatalogProvider.mockRejectedValue(
      new Error('No catalog provider'),
    );
    await service.remove('fansdb', ' f1 ');
    expect(rows()).toEqual([]);
  });

  it('restores without the instance’s own catalog’s scenes, ids trimmed and once each', async () => {
    const { service, prisma } = setup();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await service.restoreFromBackup({
      catalogWants: [
        { provider: 'STASHDB', sceneId: 's1' },
        { provider: 'FANSDB', sceneId: ' f1 ' },
        { provider: 'FANSDB', sceneId: 'f1' },
      ],
    });

    expect(prisma.catalogWant.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.catalogWant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { provider_sceneId: { provider: 'FANSDB', sceneId: 'f1' } },
      }),
    );
    expect(prisma.catalogWant.deleteMany).toHaveBeenCalledWith({
      where: { NOT: { OR: [{ provider: 'FANSDB', sceneId: 'f1' }] } },
    });
  });

  it('changes nothing on restore when the instance’s catalog can’t be told', async () => {
    const { service, catalog, prisma } = setup({ rows: [want()] });
    catalog.getInstanceCatalogProvider.mockRejectedValue(
      new Error('No catalog provider'),
    );

    await expect(
      service.restoreFromBackup({
        catalogWants: [{ provider: 'STASHDB', sceneId: 's1' }],
      }),
    ).rejects.toThrow('Choose this instance’s catalog first');
    expect(prisma.catalogWant.upsert).not.toHaveBeenCalled();
    expect(prisma.catalogWant.deleteMany).not.toHaveBeenCalled();
  });

  it('names the catalog a wanted scene is from', async () => {
    const { service } = setup({ rows: [want()] });
    await expect(service.providerOf('f1')).resolves.toBe('FANSDB');
    await expect(service.providerOf('other')).resolves.toBeNull();
  });
});
