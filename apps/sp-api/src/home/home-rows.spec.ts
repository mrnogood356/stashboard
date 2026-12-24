import { libraryChanges } from '../library-changes/library-changes';
import {
  HomeRailContentType,
  HomeRailKey,
  HomeRailKind,
  HomeRailSource,
} from '@prisma/client';
import type { AcquisitionService } from '../acquisition/acquisition.service';
import type { HybridScenesService } from '../hybrid-scenes/hybrid-scenes.service';
import type { LibraryService } from '../library/library.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import type { StashAdapter } from '../providers/stash/stash.adapter';
import type { SceneStatusService } from '../scene-status/scene-status.service';
import type { ScenesService } from '../scenes/scenes.service';
import { HomeService, readRowDisplay } from './home.service';
import { rowSortChoices } from './home-row-sort';

const now = new Date('2026-10-30T00:00:00.000Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    key: null,
    kind: HomeRailKind.CUSTOM,
    source: HomeRailSource.STASH,
    contentType: HomeRailContentType.SCENES,
    title: 'My Row',
    subtitle: null,
    enabled: true,
    sortOrder: 0,
    config: null,
    display: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function setup() {
  const homeRail = {
    upsert: jest.fn((args: { create: Record<string, unknown> }) =>
      Promise.resolve(row({ id: 'stock', ...args.create })),
    ),
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(row({ sortOrder: 4 })),
    count: jest.fn().mockResolvedValue(5),
    findUnique: jest.fn(),
    update: jest.fn(
      (args: {
        where: { id?: string; key?: string };
        data: Record<string, unknown>;
      }) =>
        Promise.resolve(
          row({
            id: args.where.id ?? 'x',
            key: args.where.key ?? null,
            ...args.data,
          }),
        ),
    ),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    create: jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve(row({ id: 'created', ...args.data })),
    ),
    delete: jest.fn(),
  };
  const prisma = {
    homeRail,
    integrationConfig: {
      findUnique: jest.fn().mockResolvedValue({
        type: 'STASH',
        enabled: true,
        status: 'CONFIGURED',
        baseUrl: 'http://stash.local',
        apiKey: 'k',
      }),
    },
    $transaction: jest.fn(
      (ops: Array<Promise<unknown>> | ((tx: unknown) => unknown)): unknown =>
        typeof ops === 'function' ? ops(tx) : Promise.all(ops),
    ),
  };
  const tx = {
    homeRail,
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'row-1' }]),
  };
  const stash = {
    getLocalScenesMatching: jest.fn().mockResolvedValue([]),
  };
  const scenes = { getCalendar: jest.fn() };
  const library = { getScenesPreview: jest.fn().mockResolvedValue([]) };
  const acquisition = {
    getScenesFeed: jest.fn().mockResolvedValue({ items: [] }),
  };
  const service = new HomeService(
    prisma as unknown as PrismaService,
    library as unknown as LibraryService,
    {} as CatalogProviderService,
    {
      resolveLocalSceneIds: async () => new Map(),
    } as unknown as SceneStatusService,
    {} as HybridScenesService,
    acquisition as unknown as AcquisitionService,
    stash as unknown as StashAdapter,
    undefined,
    scenes as unknown as ScenesService,
  );
  return { service, prisma, tx, homeRail, stash, scenes, library, acquisition };
}

describe('Home rows', () => {
  it('fills in the default look for anything missing or unknown', () => {
    expect(readRowDisplay(null)).toEqual({
      title: null,
      size: 'regular',
      style: 'wide',
      showStudio: true,
      showDate: true,
      showDuration: false,
      showActions: true,
      devices: 'all',
      seeAll: true,
      limit: null,
      sort: null,
    });
    expect(
      readRowDisplay({
        size: 'huge',
        style: 'poster',
        limit: 500,
        showDate: false,
        sort: 'SIDEWAYS',
      }),
    ).toEqual(
      expect.objectContaining({
        size: 'regular',
        style: 'poster',
        limit: null,
        showDate: false,
        sort: null,
      }),
    );
  });

  it('changes only what was sent, and its own name stays its own', async () => {
    const { service, homeRail } = setup();
    homeRail.findUnique.mockResolvedValue(
      row({
        title: 'Recently Added',
        display: { size: 'large', showDate: false },
      }),
    );

    await service.updateRowDisplay('row-1', {
      style: 'poster',
      title: 'Recently Added',
    });

    expect(homeRail.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: {
        display: expect.objectContaining({
          size: 'large',
          style: 'poster',
          showDate: false,
          title: null,
        }),
      },
    });
  });

  it('shows a renamed row by its new name, and uses its own count', async () => {
    const { service, homeRail, stash } = setup();
    homeRail.findUnique.mockResolvedValue(
      row({
        key: HomeRailKey.TOP_RATED,
        kind: HomeRailKind.BUILTIN,
        title: 'Top Rated',
        display: { title: 'Best Of', limit: 8 },
      }),
    );

    await service.getRailContent('row-1');

    expect(stash.getLocalScenesMatching).toHaveBeenCalledWith(
      expect.anything(),
      {
        sort: 'rating',
        filter: { rating100: { value: 0, modifier: 'GREATER_THAN' } },
      },
      8,
    );
  });

  it('builds a kept row again after a change to the library, not only after its time', async () => {
    const { service, homeRail, stash } = setup();
    homeRail.findUnique.mockResolvedValue(
      row({ key: HomeRailKey.TOP_RATED, kind: HomeRailKind.BUILTIN }),
    );
    // A row with a scene is kept; an empty one isn't.
    stash.getLocalScenesMatching.mockResolvedValue([
      { id: '7', title: 'Kept', imageUrl: null, studioId: null },
    ]);
    await service.getRailContent('row-1');
    await service.getRailContent('row-1');
    // Kept: asked once.
    expect(stash.getLocalScenesMatching).toHaveBeenCalledTimes(1);

    libraryChanges.bump();
    await service.getRailContent('row-1');
    expect(stash.getLocalScenesMatching).toHaveBeenCalledTimes(2);
  });

  it('picks library scenes for each stock row', async () => {
    const { service, homeRail, stash } = setup();
    for (const key of [
      HomeRailKey.REDISCOVER,
      HomeRailKey.QUICK_PICKS,
      HomeRailKey.LIBRARY_4K,
    ]) {
      homeRail.findUnique.mockResolvedValue(
        row({ key, kind: HomeRailKind.BUILTIN }),
      );
      await service.getRailContent('row-1');
    }
    const picks = stash.getLocalScenesMatching.mock.calls.map(
      (call) => call[1],
    );
    expect(picks[0]).toEqual({
      sort: 'random',
      filter: expect.objectContaining({
        play_count: { value: 0, modifier: 'GREATER_THAN' },
        last_played_at: expect.objectContaining({ modifier: 'LESS_THAN' }),
      }),
    });
    expect(picks[1].filter).toEqual({
      duration: { value: 1200, modifier: 'LESS_THAN' },
    });
    expect(picks[2].filter).toEqual({
      resolution: { value: 'VR_HD', modifier: 'GREATER_THAN' },
    });
  });

  it('lists upcoming Whisparr scenes soonest first for Coming Soon', async () => {
    const { service, homeRail, scenes } = setup();
    homeRail.findUnique.mockResolvedValue(
      row({ key: HomeRailKey.COMING_SOON, kind: HomeRailKind.BUILTIN }),
    );
    const scene = (id: string, releaseDate: string) => ({
      id,
      title: id,
      description: null,
      imageUrl: null,
      cardImageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      releaseDate,
      duration: null,
      source: 'STASHDB',
      status: { state: 'REQUESTED' },
    });
    scenes.getCalendar.mockResolvedValue({
      whisparr: 'ok',
      items: [
        scene('later', '2099-02-01'),
        scene('past', '2000-01-01'),
        scene('soon', '2099-01-01'),
      ],
    });

    const content = await service.getRailContent('row-1');

    expect(scenes.getCalendar).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'ALL',
      'WHISPARR',
    );
    expect(content.items.map((item) => item.id)).toEqual(['soon', 'later']);
  });

  it('marks shown one-of-a-kind rows as added, and presets as always addable', async () => {
    const { service, homeRail } = setup();
    homeRail.findMany.mockResolvedValue([
      row({
        id: 'a',
        key: HomeRailKey.CONTINUE_WATCHING,
        kind: HomeRailKind.BUILTIN,
      }),
      row({ id: 'b', key: HomeRailKey.TOP_RATED, kind: HomeRailKind.BUILTIN }),
      row({
        id: 'c',
        key: HomeRailKey.MOST_PLAYED_LIBRARY,
        kind: HomeRailKind.BUILTIN,
        enabled: false,
      }),
    ]);

    const gallery = await service.getRowGallery();
    const byId = Object.fromEntries(gallery.map((item) => [item.id, item]));

    expect(byId.CONTINUE_WATCHING.added).toBe(true);
    expect(byId.TOP_RATED.added).toBe(true);
    expect(byId.MOST_PLAYED_LIBRARY.added).toBe(false);
    expect(byId.TRENDING).toEqual(
      expect.objectContaining({
        repeatable: true,
        added: false,
        from: 'catalog',
      }),
    );
    expect(byId.COMING_SOON.from).toBe('whisparr');
  });

  it('adds ready-made rows at the end: turns one back on, adds stock ones, starts presets', async () => {
    const { service, homeRail } = setup();

    await service.addGalleryRow('MOST_PLAYED_LIBRARY');
    expect(homeRail.update).toHaveBeenCalledWith({
      where: { key: HomeRailKey.MOST_PLAYED_LIBRARY },
      data: { enabled: true, sortOrder: 5 },
    });

    const stock = await service.addGalleryRow('QUICK_PICKS');
    expect(homeRail.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: HomeRailKey.QUICK_PICKS },
        create: expect.objectContaining({
          kind: HomeRailKind.BUILTIN,
          title: 'Quick Picks',
        }),
      }),
    );
    expect(stock.deletable).toBe(true);

    await service.addGalleryRow('TRENDING');
    expect(homeRail.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: HomeRailKind.CUSTOM,
        source: 'STASHDB',
        title: 'Trending',
        config: expect.objectContaining({ sort: 'TRENDING' }),
      }),
    });
  });

  it('removes stock rows but only turns built-in ones off', async () => {
    const { service, homeRail } = setup();
    homeRail.findUnique.mockResolvedValue(
      row({ key: HomeRailKey.QUICK_PICKS, kind: HomeRailKind.BUILTIN }),
    );
    await service.deleteRail('row-1');
    expect(homeRail.delete).toHaveBeenCalledWith({ where: { id: 'row-1' } });

    homeRail.findUnique.mockResolvedValue(
      row({ key: HomeRailKey.CONTINUE_WATCHING, kind: HomeRailKind.BUILTIN }),
    );
    await expect(service.deleteRail('row-1')).rejects.toThrow(
      'turned off, not removed',
    );
  });

  describe('two saves at once', () => {
    /** One stored row, and a lock that lets one transaction in at a time. */
    function storedRow(setupResult: ReturnType<typeof setup>) {
      const { prisma, tx, homeRail } = setupResult;
      let stored = row({ display: { size: 'large' } });
      homeRail.findUnique.mockImplementation(() => {
        // Reads the row now but answers later, so overlapping saves really
        // overlap: each sees the row as it was when it asked.
        const seen = { ...stored };
        return new Promise((resolve) => setTimeout(() => resolve(seen), 5));
      });
      homeRail.update.mockImplementation(
        (args: { data: Record<string, unknown> }) => {
          stored = { ...stored, ...args.data };
          return Promise.resolve({ ...stored });
        },
      );
      let queue: Promise<unknown> = Promise.resolve();
      prisma.$transaction.mockImplementation(
        (ops: Array<Promise<unknown>> | ((tx: unknown) => unknown)) => {
          if (typeof ops !== 'function') {
            return Promise.all(ops);
          }
          const run = queue.then(() => ops(tx));
          queue = run.catch(() => undefined);
          return run;
        },
      );
      return () => readRowDisplay(stored.display);
    }

    it('locks the row before reading it, then saves inside that lock', async () => {
      const setupResult = setup();
      storedRow(setupResult);

      await setupResult.service.updateRowDisplay('row-1', { size: 'small' });

      const [query] = setupResult.tx.$queryRaw.mock.calls[0] as [
        { sql: string },
      ];
      expect(query.sql).toContain('FOR UPDATE');
      const locked = setupResult.tx.$queryRaw.mock.invocationCallOrder[0];
      expect(locked).toBeLessThan(
        setupResult.homeRail.findUnique.mock.invocationCallOrder[0],
      );
      expect(locked).toBeLessThan(
        setupResult.homeRail.update.mock.invocationCallOrder[0],
      );
    });

    it('keeps both a form save and a Customize save made at the same time', async () => {
      const setupResult = setup();
      const display = storedRow(setupResult);

      await Promise.all([
        setupResult.service.updateRail('row-1', {
          title: 'My Row',
          subtitle: null,
          enabled: true,
          source: 'STASH',
          config: { sort: 'UPDATED_AT', direction: 'DESC', limit: 16 },
        } as never),
        setupResult.service.updateRowDisplay('row-1', { size: 'small' }),
        setupResult.service.updateRowDisplay('row-1', { title: 'Fresh' }),
      ]);

      expect(display()).toEqual(
        expect.objectContaining({ size: 'small', title: 'Fresh', sort: null }),
      );
    });

    it('says the row is gone when it was removed before the save', async () => {
      const setupResult = setup();
      setupResult.tx.$queryRaw.mockResolvedValue([]);

      await expect(
        setupResult.service.updateRowDisplay('row-1', { size: 'small' }),
      ).rejects.toThrow('Home row not found.');
      expect(setupResult.homeRail.update).not.toHaveBeenCalled();
    });
  });

  describe('sort', () => {
    const stillWaiting = () =>
      row({
        key: HomeRailKey.STILL_WAITING,
        kind: HomeRailKind.BUILTIN,
        title: 'Still Waiting',
      });

    it('offers Still Waiting its own sorts, led by download status', async () => {
      const { service, homeRail } = setup();
      homeRail.findUnique.mockResolvedValue(stillWaiting());
      homeRail.update.mockImplementation(
        (args: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...stillWaiting(), ...args.data }),
      );

      const saved = await service.updateRowDisplay('row-1', { sort: 'ADDED' });

      expect(saved.defaultSort).toBe('OWN');
      expect(saved.sortOptions.map((option) => option.value)).toEqual([
        'OWN',
        'ADDED',
        'RELEASED_NEW',
        'RELEASED_OLD',
        'TITLE',
      ]);
      expect(saved.display.sort).toBe('ADDED');
    });

    it('lists Still Waiting newest requested first once Recently added is picked', async () => {
      const { service, homeRail, acquisition } = setup();
      homeRail.findUnique.mockResolvedValue(
        row({
          key: HomeRailKey.STILL_WAITING,
          kind: HomeRailKind.BUILTIN,
          display: { sort: 'ADDED' },
        }),
      );

      await service.getRailContent('row-1');

      expect(acquisition.getScenesFeed).toHaveBeenCalledWith(1, 16, 'ANY', {
        sort: 'requested-desc',
      });
    });

    it('keeps the row’s own order as no choice, and refuses a sort it can’t use', async () => {
      const { service, homeRail } = setup();
      homeRail.findUnique.mockResolvedValue(
        row({
          key: HomeRailKey.STILL_WAITING,
          kind: HomeRailKind.BUILTIN,
          display: { sort: 'TITLE' },
        }),
      );

      await service.updateRowDisplay('row-1', { sort: 'OWN' });
      expect(homeRail.update).toHaveBeenLastCalledWith({
        where: { id: 'row-1' },
        data: { display: expect.objectContaining({ sort: null }) },
      });

      await expect(
        service.updateRowDisplay('row-1', { sort: 'TRENDING' }),
      ).rejects.toThrow('This row can’t be sorted that way.');
    });

    it('sorts a library row by release date when that is picked', async () => {
      const { service, homeRail, library } = setup();
      homeRail.findUnique.mockResolvedValue(
        row({
          key: HomeRailKey.RECENTLY_ADDED_LIBRARY,
          kind: HomeRailKind.BUILTIN,
          display: { sort: 'RELEASED_NEW' },
        }),
      );

      await service.getRailContent('row-1');

      expect(library.getScenesPreview.mock.calls[0].slice(0, 3)).toEqual([
        16,
        'RELEASE_DATE',
        'DESC',
      ]);
    });

    it('puts a picked row’s scenes in the chosen order, keeping the same scenes', async () => {
      const { service, homeRail, stash } = setup();
      homeRail.findUnique.mockResolvedValue(
        row({
          key: HomeRailKey.TOP_RATED,
          kind: HomeRailKind.BUILTIN,
          display: { sort: 'TITLE' },
        }),
      );
      stash.getLocalScenesMatching.mockResolvedValue([
        { id: '1', title: 'zebra', imageUrl: null, studioId: null },
        { id: '2', title: 'Apple', imageUrl: null, studioId: null },
      ]);

      const content = await service.getRailContent('row-1');

      expect(content.items.map((item) => item.title)).toEqual([
        'Apple',
        'zebra',
      ]);
    });

    it('lets a row of your own’s saved filters set its order again', async () => {
      const { service, homeRail } = setup();
      homeRail.findUnique.mockResolvedValue(
        row({ display: { sort: 'TITLE', size: 'large' } }),
      );

      await service.updateRail('row-1', {
        title: 'My Row',
        subtitle: null,
        enabled: true,
        source: 'STASH',
        config: { sort: 'UPDATED_AT', direction: 'DESC', limit: 16 },
      } as never);

      expect(homeRail.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            display: expect.objectContaining({ sort: null, size: 'large' }),
          }),
        }),
      );
    });

    it('keeps a catalog row saved as least trending first as its own order', () => {
      const own = rowSortChoices({
        key: null,
        source: 'STASHDB',
        config: { sort: 'TRENDING', direction: 'ASC' },
      });
      expect(own.defaultSort).toBe('OWN');
      expect(own.options[0]).toEqual({
        value: 'OWN',
        label: 'The row’s own order',
      });
      expect(
        rowSortChoices({
          key: null,
          source: 'STASHDB',
          config: { sort: 'TRENDING', direction: 'DESC' },
        }).defaultSort,
      ).toBe('TRENDING');
    });
  });
});
