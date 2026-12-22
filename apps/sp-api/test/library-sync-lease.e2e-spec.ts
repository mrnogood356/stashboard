import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { IndexingService } from '../src/indexing/indexing.service';
import { INDEXING_JOB_NAMES } from '../src/indexing/indexing.model';
import { SyncStateService } from '../src/indexing/sync-state.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { assertDisposableDatabase } from './disposable-database';

/**
 * A full library sync deletes the scenes it didn't see in Stash, but only
 * while it holds the library lease (issue #190's PR): a newer sync that took
 * the lease over saw scenes this one didn't, and found them unchanged, so it
 * didn't write them. Run in a real Postgres, since the guarantee is a row
 * lock: a new sync can't claim the lease between the check and the delete.
 */
// Before any hook: the suite deletes library rows and the library lease.
assertDisposableDatabase(process.env.DATABASE_URL);

describe('Library sync: deleting gone scenes under the lease (Postgres)', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg(
      new Pool({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const job = INDEXING_JOB_NAMES.LIBRARY_PROJECTION;
  const ours = { stashSceneId: { startsWith: 'e2e-lease-' } };
  const longAgo = new Date('2026-01-01T00:00:00.000Z');

  /** Lets a test hold the old sync's delete open, the lease row locked. */
  let gate: Promise<void> = Promise.resolve();
  let deleteStarted: () => void = () => undefined;

  // The old sync's service: its delete waits at the gate, inside the
  // transaction that locked the lease row.
  const gatedPrisma = new Proxy(prisma, {
    get(target, prop) {
      if (prop === '$transaction') {
        return (
          callback: (tx: PrismaClient) => Promise<unknown>,
          options?: unknown,
        ) =>
          target.$transaction(
            (tx) =>
              callback(
                new Proxy(tx, {
                  get(txTarget, txProp) {
                    if (txProp === 'librarySceneIndex') {
                      return {
                        deleteMany: async (
                          args: Parameters<
                            PrismaClient['librarySceneIndex']['deleteMany']
                          >[0],
                        ) => {
                          deleteStarted();
                          await gate;
                          return txTarget.librarySceneIndex.deleteMany(args);
                        },
                      };
                    }
                    return Reflect.get(txTarget, txProp) as unknown;
                  },
                }) as unknown as PrismaClient,
              ),
            options as never,
          );
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  }) as unknown as PrismaService;

  const oldSync = new IndexingService(
    gatedPrisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new SyncStateService(gatedPrisma),
  );
  const leases = new SyncStateService(prisma as unknown as PrismaService);
  /** Every library row that isn't this suite's: never a candidate here. */
  const othersSeen = async () =>
    (
      await prisma.librarySceneIndex.findMany({
        where: { NOT: ours },
        select: { stashSceneId: true },
      })
    ).map((row) => row.stashSceneId);
  const deleteGone = async (
    seen: string[],
    syncStartedAt: Date,
    leaseStartedAt: Date | null,
  ) =>
    (
      oldSync as unknown as {
        deleteGoneLibraryScenes: (
          seen: Set<string>,
          syncStartedAt: Date,
          leaseStartedAt: Date | null,
        ) => Promise<number>;
      }
    ).deleteGoneLibraryScenes(
      new Set([...seen, ...(await othersSeen())]),
      syncStartedAt,
      leaseStartedAt,
    );

  const scene = (id: string) => ({
    stashSceneId: `e2e-lease-${id}`,
    title: id,
    viewUrl: `http://stash.local/scenes/${id}`,
    lastSyncedAt: longAgo,
  });
  const remaining = async () =>
    (
      await prisma.librarySceneIndex.findMany({
        where: ours,
        select: { stashSceneId: true },
      })
    )
      .map((row) => row.stashSceneId)
      .sort();

  let savedLease: object | null = null;

  beforeAll(async () => {
    savedLease = await prisma.syncState.findUnique({ where: { jobName: job } });
  });

  beforeEach(async () => {
    gate = Promise.resolve();
    await prisma.librarySceneIndex.deleteMany({ where: ours });
    await prisma.librarySceneIndex.createMany({
      data: [scene('kept'), scene('gone')],
    });
  });

  afterAll(async () => {
    await prisma.librarySceneIndex.deleteMany({ where: ours });
    await prisma.syncState.deleteMany({ where: { jobName: job } });
    if (savedLease) {
      await prisma.syncState.create({ data: savedLease as never });
    }
    await prisma.$disconnect();
  });

  /**
   * The old sync claimed the lease a minute ago, and it has since run out.
   * Gives the old sync's claim.
   */
  const leaseRunOut = async (syncStartedAt: Date): Promise<Date> => {
    const lease = {
      status: 'RUNNING' as const,
      startedAt: new Date(syncStartedAt.getTime() - 1_000),
      leaseUntil: new Date(Date.now() - 1_000),
    };
    await prisma.syncState.upsert({
      where: { jobName: job },
      create: { jobName: job, ...lease },
      update: lease,
    });
    return lease.startedAt;
  };

  it('makes a new sync wait to claim the lease until the old one has deleted', async () => {
    const syncStartedAt = new Date(Date.now() - 60_000);
    const claim = await leaseRunOut(syncStartedAt);
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => (open = resolve));
    const started = new Promise<void>((resolve) => (deleteStarted = resolve));

    // The old sync checks the lease, then pauses before its delete.
    const deleting = deleteGone(['e2e-lease-kept'], syncStartedAt, claim);
    await started;
    // A new sync tries to take the lease over meanwhile.
    let claimed = false;
    const claiming = leases.tryAcquireLease(job, 60_000).then((lease) => {
      claimed = true;
      return lease;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(claimed).toBe(false);

    open();
    await expect(deleting).resolves.toBe(1);
    // Only now does the new sync get the lease, and the old sync's delete
    // is already done: the new one finds the library as it is and writes
    // any scene it sees that's missing.
    await expect(claiming).resolves.not.toBeNull();
    expect(await remaining()).toEqual(['e2e-lease-kept']);
  });

  it('leaves the deleting to a newer sync that took the lease over first', async () => {
    const syncStartedAt = new Date(Date.now() - 60_000);
    const claim = await leaseRunOut(syncStartedAt);
    // The new sync claims the lease before the old one gets to delete.
    await expect(leases.tryAcquireLease(job, 60_000)).resolves.not.toBeNull();

    await expect(
      deleteGone(['e2e-lease-kept'], syncStartedAt, claim),
    ).resolves.toBe(0);
    expect(await remaining()).toEqual(['e2e-lease-gone', 'e2e-lease-kept']);
  });

  it('leaves the deleting to a sync that took over while the old one read its settings', async () => {
    // The old sync claimed the lease long ago, then waited on its settings
    // until the lease ran out; a new sync claimed it meanwhile.
    const oldClaim = await leaseRunOut(new Date(Date.now() - 60_000));
    await expect(leases.tryAcquireLease(job, 60_000)).resolves.not.toBeNull();
    // Only now does the old sync note when it began: after the new claim.
    const syncStartedAt = new Date(Date.now() + 1_000);

    await expect(
      deleteGone(['e2e-lease-kept'], syncStartedAt, oldClaim),
    ).resolves.toBe(0);
    expect(await remaining()).toEqual(['e2e-lease-gone', 'e2e-lease-kept']);
  });

  it('keeps the claim it wrote, though a newer sync claims the lease before it reads it back', async () => {
    await leaseRunOut(new Date(Date.now() - 60_000));
    let open: () => void = () => undefined;
    const readBack = new Promise<void>((resolve) => (open = resolve));
    let claimed: () => void = () => undefined;
    const claimDone = new Promise<void>((resolve) => (claimed = resolve));
    // The old sync's lease service pauses between its claim and reading
    // the lease row back.
    const pausing = new Proxy(prisma, {
      get(target, prop) {
        if (prop === 'syncState') {
          return new Proxy(target.syncState, {
            get(state, method) {
              if (method === 'findUnique') {
                return async (args: object) => {
                  claimed();
                  await readBack;
                  return target.syncState.findUnique(args as never);
                };
              }
              const value = Reflect.get(state, method) as unknown;
              return typeof value === 'function'
                ? (value as (...a: unknown[]) => unknown).bind(state)
                : value;
            },
          });
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    }) as unknown as PrismaService;

    const oldClaiming = new SyncStateService(pausing).tryAcquireLease(
      job,
      60_000,
    );
    await claimDone;
    // Its lease runs out while it's paused, and a newer sync claims it.
    await prisma.syncState.update({
      where: { jobName: job },
      data: { leaseUntil: new Date(Date.now() - 1_000) },
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newLease = await leases.tryAcquireLease(job, 60_000);
    expect(newLease).not.toBeNull();
    open();
    const oldLease = await oldClaiming;

    // The old sync keeps its own claim, so its deletes see the lease taken.
    expect(oldLease?.startedAt?.getTime()).not.toBe(
      newLease?.startedAt?.getTime(),
    );
    await expect(
      deleteGone(['e2e-lease-kept'], new Date(), oldLease?.startedAt ?? null),
    ).resolves.toBe(0);
    expect(await remaining()).toEqual(['e2e-lease-gone', 'e2e-lease-kept']);
  });
});
