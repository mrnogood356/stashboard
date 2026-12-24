import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { HomeService } from '../src/home/home.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { assertDisposableDatabase } from './disposable-database';

/**
 * The Home rows in a settings backup: what's on, their order, rows you made
 * and how each looks, put back as they were. Run in a real Postgres, since
 * the restore is one transaction over the HomeRail table.
 */
// Before any hook: the suite empties the HomeRail table.
assertDisposableDatabase(process.env.DATABASE_URL);

describe('Home rows: backing up and restoring (Postgres)', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const fresh = () =>
    new HomeService(
      prisma as unknown as PrismaService,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

  /** What Home shows: each row's name, whether it's on, and how it looks. */
  const layout = async (service: HomeService) =>
    (await service.getRails()).map((rail) => ({
      key: rail.key ?? null,
      title: rail.title,
      enabled: rail.enabled,
      size: rail.display.size,
      style: rail.display.style,
      name: rail.display.title,
    }));

  beforeEach(async () => {
    await prisma.homeRail.deleteMany();
  });

  afterAll(async () => {
    await prisma.homeRail.deleteMany();
    await prisma.$disconnect();
    await pool.end();
  });

  it('puts back the rows, their order and looks, and your own rows', async () => {
    const service = fresh();
    const builtIns = await service.getRails();
    const mine = await service.createRail({
      source: 'STASHDB',
      title: 'Taboo Heat, newest',
      subtitle: null,
      enabled: true,
      config: {
        sort: 'DATE',
        direction: 'DESC',
        studioIds: ['s1'],
        studioNames: ['Taboo Heat'],
        limit: 16,
      },
    });
    await service.updateRowDisplay(mine.id, {
      size: 'large',
      style: 'poster',
      title: 'Taboo',
    });
    // Yours first, then the built-ins with the first one off.
    const rails = await service.getRails();
    await service.updateRails({
      rails: [
        { id: mine.id, enabled: true },
        ...builtIns.map((rail, index) => ({
          id: rail.id,
          enabled: index === 0 ? false : rail.enabled,
        })),
      ].filter((rail) => rails.some((saved) => saved.id === rail.id)),
    });
    const before = await layout(service);
    const file = await service.exportForBackup();

    // Changed since: your row gone, another added, the first one back on.
    await service.deleteRail(mine.id);
    await service.createRail({
      source: 'STASH',
      title: 'Not in the backup',
      subtitle: null,
      enabled: true,
      config: { sort: 'CREATED_AT', direction: 'DESC', limit: 16 },
    });
    await prisma.homeRail.updateMany({
      where: { key: builtIns[0].key },
      data: { enabled: true },
    });

    await fresh().restoreFromBackup(file);

    expect(await layout(fresh())).toEqual(before);
    // Yours comes back with what it lists (it shows by the name you gave it).
    const restored = (await fresh().getRails()).find(
      (rail) => rail.kind === 'CUSTOM',
    );
    expect(restored?.config).toEqual(
      expect.objectContaining({ studioIds: ['s1'], limit: 16 }),
    );
  });

  it('changes nothing when the backup has a row this version doesn’t', async () => {
    const service = fresh();
    const before = await layout(service);
    const file = await service.exportForBackup();

    await expect(
      fresh().restoreFromBackup({
        rows: [
          ...file.rows.filter((row) => row.key),
          {
            key: 'NOT_A_ROW',
            source: 'STASH',
            title: 'Gone',
            enabled: true,
          },
        ],
      }),
    ).rejects.toThrow('There’s no Home row “NOT_A_ROW”');
    expect(await layout(fresh())).toEqual(before);
  });

  it('checks a backup without changing anything, as the row form and Customize would', async () => {
    const service = fresh();
    const file = await service.exportForBackup();
    const builtIn = file.rows.find((row) => row.key)!;
    const custom = {
      key: null,
      source: 'STASHDB' as const,
      title: 'A'.repeat(300),
      enabled: true,
      config: { sort: 'DATE', direction: 'DESC', limit: 12 },
    };

    // A long name is fine: Home keeps names of any length.
    expect(service.checkBackup({ rows: [builtIn, custom] })).toBeNull();
    expect(service.checkBackup({ rows: [builtIn, builtIn] })).toMatch(
      /is in it twice/,
    );
    expect(
      service.checkBackup({
        rows: [{ ...custom, config: { ...custom.config, tagIds: 'tag-1' } }],
      }),
    ).toMatch(/tagIds that isn’t a list/);
    // Nothing was written by checking.
    expect(await prisma.homeRail.count({ where: { kind: 'CUSTOM' } })).toBe(0);
  });

  it('drops a sort the row can’t use, and keeps one it can', async () => {
    const service = fresh();
    const file = await service.exportForBackup();
    const watching = file.rows.find((row) => row.key === 'CONTINUE_WATCHING')!;

    await fresh().restoreFromBackup({
      rows: [
        ...file.rows.filter((row) => row !== watching),
        { ...watching, display: { sort: 'TRENDING' } },
        {
          key: null,
          source: 'STASHDB',
          title: 'Mine',
          enabled: true,
          config: { sort: 'DATE', direction: 'DESC', limit: 12 },
          display: { sort: 'TITLE' },
        },
      ],
    });

    const rails = await fresh().getRails();
    expect(
      rails.find((rail) => rail.key === 'CONTINUE_WATCHING')?.display.sort,
    ).toBeNull();
    expect(rails.find((rail) => rail.kind === 'CUSTOM')?.display.sort).toBe(
      'TITLE',
    );
  });

  it('restores a layout longer than Add row allows', async () => {
    const service = fresh();
    const file = await service.exportForBackup();
    const mine = Array.from({ length: 600 }, (_, index) => ({
      key: null,
      source: 'STASHDB' as const,
      title: `Row ${index}`,
      enabled: true,
      config: { sort: 'DATE', direction: 'DESC', limit: 12 },
    }));

    await fresh().restoreFromBackup({ rows: [...file.rows, ...mine] });

    expect(await prisma.homeRail.count({ where: { kind: 'CUSTOM' } })).toBe(
      600,
    );
    // And its backup has every row, to restore again.
    expect((await fresh().exportForBackup()).rows.length).toBe(
      file.rows.length + 600,
    );
  }, 60_000);

  it('restores a row with an empty title, as an older Home could save one', async () => {
    const service = fresh();
    const file = await service.exportForBackup();
    const blank = {
      key: null,
      source: 'STASHDB' as const,
      title: '',
      enabled: true,
      config: { sort: 'DATE', direction: 'DESC', limit: 12 },
    };

    expect(service.checkBackup({ rows: [...file.rows, blank] })).toBeNull();
    await fresh().restoreFromBackup({ rows: [...file.rows, blank] });
    expect(await prisma.homeRail.count({ where: { kind: 'CUSTOM' } })).toBe(1);
  });

  it('runs two restores at once one after the other, without doubling your rows', async () => {
    const service = fresh();
    const file = await service.exportForBackup();
    const rows = [
      ...file.rows,
      ...['One', 'Two', 'Three'].map((title) => ({
        key: null,
        source: 'STASHDB' as const,
        title,
        enabled: true,
        config: { sort: 'DATE', direction: 'DESC', limit: 12 },
      })),
    ];
    await fresh().restoreFromBackup({ rows });

    await Promise.all(
      Array.from({ length: 4 }, () => fresh().restoreFromBackup({ rows })),
    );

    expect(await prisma.homeRail.count({ where: { kind: 'CUSTOM' } })).toBe(3);
  }, 60_000);
});
