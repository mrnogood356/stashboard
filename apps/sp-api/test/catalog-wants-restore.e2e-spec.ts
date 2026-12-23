import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { CatalogWantsService } from '../src/find-missing/catalog-wants.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { assertDisposableDatabase } from './disposable-database';

/**
 * Restoring the Wanted-from-other-catalogs list from a backup replaces it in
 * one transaction. Run in a real Postgres, since the guarantees are the
 * database's: a backup taken during a restore sees the list from before it,
 * and a restore that fails part way leaves the list as it was.
 */
// Before any hook: the suite empties the CatalogWant table.
assertDisposableDatabase(process.env.DATABASE_URL);

describe('Catalog wants: restoring a backup (Postgres)', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const catalog = {
    getInstanceCatalogProvider: () =>
      Promise.resolve({ providerKey: 'STASHDB' }),
  };
  const service = new CatalogWantsService(
    prisma as unknown as PrismaService,
    {} as never,
    {} as never,
    catalog as never,
    {} as never,
  );

  const listed = async () =>
    (await service.exportForBackup()).catalogWants
      .map((want) => `${want.provider}|${want.sceneId}|${want.title}`)
      .sort();

  beforeEach(async () => {
    await prisma.catalogWant.deleteMany();
    await prisma.catalogWant.createMany({
      data: [
        { provider: 'FANSDB', sceneId: 'f1', title: 'Old One' },
        { provider: 'FANSDB', sceneId: 'f2', title: 'Old Two' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.catalogWant.deleteMany();
    await prisma.$disconnect();
    await pool.end();
  });

  it('backs up the list from before a restore that is under way', async () => {
    // Another connection holds f1, so the restore waits part way through:
    // f2 already deleted and t1 maybe added, inside its transaction.
    const holder = await pool.connect();
    let restoring: Promise<void> | undefined;
    try {
      await holder.query('BEGIN');
      await holder.query(
        `SELECT 1 FROM "CatalogWant" WHERE "sceneId" = 'f1' FOR UPDATE`,
      );
      restoring = service.restoreFromBackup({
        catalogWants: [
          { provider: 'THEPORNDB', sceneId: 't1', title: 'New' },
          { provider: 'FANSDB', sceneId: 'f1', title: 'Kept' },
        ],
      });
      // Until the restore is waiting on that lock.
      for (let tries = 0; ; tries += 1) {
        const waiting = await prisma.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*) AS count FROM pg_locks WHERE NOT granted`;
        if (Number(waiting[0].count) > 0) {
          break;
        }
        if (tries > 200) {
          throw new Error('The restore never reached the held row.');
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      await expect(listed()).resolves.toEqual([
        'FANSDB|f1|Old One',
        'FANSDB|f2|Old Two',
      ]);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    await restoring;

    await expect(listed()).resolves.toEqual([
      'FANSDB|f1|Kept',
      'THEPORNDB|t1|New',
    ]);
  });

  it('leaves the list as it was when a restore fails part way', async () => {
    await expect(
      service.restoreFromBackup({
        catalogWants: [
          { provider: 'THEPORNDB', sceneId: 't1', title: 'New' },
          // Postgres refuses a NUL in text: this upsert fails, after the
          // delete and the first upsert.
          { provider: 'FANSDB', sceneId: 'f3', title: 'Bad\u0000Title' },
        ],
      }),
    ).rejects.toThrow();

    await expect(listed()).resolves.toEqual([
      'FANSDB|f1|Old One',
      'FANSDB|f2|Old Two',
    ]);
  });
});
