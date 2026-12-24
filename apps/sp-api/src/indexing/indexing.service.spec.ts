import { readSyncConfirmations } from './library-confirmed.util';
import { libraryChanges } from '../library-changes/library-changes';
import { NotificationsService } from '../notifications/notifications.service';
import {
  IntegrationStatus,
  IntegrationType,
  MetadataHydrationState,
  RequestStatus,
  SyncJobStatus,
} from '@prisma/client';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { WhisparrAdapter } from '../providers/whisparr/whisparr.adapter';
import {
  INDEXING_JOB_NAMES,
  IndexingService,
  LIBRARY_SAFETY_SYNC_MS,
} from './indexing.service';
import { SyncStateService } from './sync-state.service';

type SceneIndexRow = Record<string, unknown>;
type LibrarySceneIndexRow = Record<string, unknown>;
type TransactionOperation = Promise<unknown> | (() => Promise<unknown>);
type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
};
type TransactionCallback = (tx: {
  sceneIndex: {
    createMany: (args: {
      data: SceneIndexRow[];
      skipDuplicates?: boolean;
    }) => Promise<{ count: number }>;
    upsert: (args: {
      where: { stashId: string };
      create: SceneIndexRow;
      update: SceneIndexRow;
    }) => Promise<unknown>;
  };
  librarySceneIndex: {
    upsert: (args: {
      where: { stashSceneId: string };
      create: LibrarySceneIndexRow;
      update: LibrarySceneIndexRow;
    }) => Promise<unknown>;
    deleteMany: (args?: Record<string, unknown>) => Promise<{ count: number }>;
  };
  $queryRaw: () => Promise<Array<{ startedAt: unknown }>>;
  sceneIndexSummary: {
    update: (args: {
      where: { key: string };
      data: Record<string, unknown>;
    }) => Promise<unknown>;
  };
}) => Promise<unknown>;

function expectInteractiveTransactionsToUseIndexWriteOptions(
  prisma: PrismaService,
): void {
  const transaction = (
    prisma as unknown as {
      $transaction: jest.Mock;
    }
  ).$transaction;
  const interactiveCalls = transaction.mock.calls.filter(
    ([operation]) => typeof operation === 'function',
  );

  expect(interactiveCalls.length).toBeGreaterThan(0);
  for (const [, options] of interactiveCalls) {
    expect(options).toEqual({
      maxWait: 10_000,
      timeout: 60_000,
    });
  }
}

function buildSceneIndexRow(
  overrides: Record<string, unknown> = {},
): SceneIndexRow {
  return {
    stashId: 'scene-1',
    requestStatus: null,
    requestUpdatedAt: null,
    title: null,
    description: null,
    imageUrl: null,
    studioId: null,
    studioName: null,
    studioImageUrl: null,
    releaseDate: null,
    duration: null,
    whisparrMovieId: null,
    whisparrHasFile: null,
    whisparrQueuePosition: null,
    whisparrQueueStatus: null,
    whisparrQueueState: null,
    whisparrErrorMessage: null,
    stashAvailable: null,
    computedLifecycle: 'NOT_REQUESTED',
    lifecycleSortOrder: 100,
    metadataHydrationState: MetadataHydrationState.PENDING,
    metadataLastSyncedAt: null,
    metadataRetryAfterAt: null,
    whisparrLastSyncedAt: null,
    stashLastSyncedAt: null,
    lastSyncedAt: null,
    createdAt: new Date('2026-03-27T00:00:00.000Z'),
    updatedAt: new Date('2026-03-27T00:00:00.000Z'),
    ...overrides,
  };
}

function matchesScalar(value: unknown, filter: unknown): boolean {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return value === filter;
  }

  const record = filter as Record<string, unknown>;
  if (record.in && Array.isArray(record.in)) {
    return record.in.includes(value);
  }
  if (record.notIn && Array.isArray(record.notIn)) {
    return value !== null && !record.notIn.includes(value);
  }
  if (Object.prototype.hasOwnProperty.call(record, 'not')) {
    return value !== record.not;
  }
  if (Object.prototype.hasOwnProperty.call(record, 'gt')) {
    return String(value ?? '') > String(record.gt ?? '');
  }
  if (Object.prototype.hasOwnProperty.call(record, 'lte')) {
    if (value instanceof Date && record.lte instanceof Date) {
      return value.getTime() <= record.lte.getTime();
    }

    return (
      value !== null &&
      value !== undefined &&
      (value as number) <= (record.lte as number)
    );
  }
  if (Object.prototype.hasOwnProperty.call(record, 'gte')) {
    return (
      value instanceof Date &&
      record.gte instanceof Date &&
      value.getTime() >= record.gte.getTime()
    );
  }
  if (Object.prototype.hasOwnProperty.call(record, 'lt')) {
    if (value instanceof Date && record.lt instanceof Date) {
      return value.getTime() < record.lt.getTime();
    }

    return (
      value !== null &&
      value !== undefined &&
      (value as number) < (record.lt as number)
    );
  }

  return value === filter;
}

function matchesWhere(
  row: SceneIndexRow,
  where?: Record<string, unknown>,
): boolean {
  if (!where) {
    return true;
  }

  if (Array.isArray(where.AND)) {
    const matchesAll = where.AND.every((entry) =>
      matchesWhere(row, entry as Record<string, unknown>),
    );
    if (!matchesAll) {
      return false;
    }
  }

  if (Array.isArray(where.OR)) {
    const matchesAny = where.OR.some((entry) =>
      matchesWhere(row, entry as Record<string, unknown>),
    );
    if (!matchesAny) {
      return false;
    }
  }

  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND' || key === 'OR') {
      return true;
    }

    return matchesScalar(row[key], value);
  });
}

function sortRows(
  rows: SceneIndexRow[],
  orderBy?:
    Array<Record<string, 'asc' | 'desc'>> | Record<string, 'asc' | 'desc'>,
): SceneIndexRow[] {
  const clauses = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];

  return [...rows].sort((left, right) => {
    for (const clause of clauses) {
      const [field, direction] = Object.entries(clause)[0] ?? [];
      if (!field || !direction) {
        continue;
      }

      const leftValue = left[field] ?? null;
      const rightValue = right[field] ?? null;
      if (leftValue === rightValue) {
        continue;
      }

      if (leftValue === null) {
        return direction === 'asc' ? 1 : -1;
      }
      if (rightValue === null) {
        return direction === 'asc' ? -1 : 1;
      }

      const leftComparable =
        leftValue instanceof Date ? leftValue.getTime() : leftValue;
      const rightComparable =
        rightValue instanceof Date ? rightValue.getTime() : rightValue;

      if (leftComparable < rightComparable) {
        return direction === 'asc' ? -1 : 1;
      }
      if (leftComparable > rightComparable) {
        return direction === 'asc' ? 1 : -1;
      }
    }

    return 0;
  });
}

function applySelect(
  rows: SceneIndexRow[],
  select?: Record<string, boolean>,
): Array<Record<string, unknown>> {
  if (!select) {
    return rows;
  }

  return rows.map((row) => {
    const picked: Record<string, unknown> = {};
    for (const key of Object.keys(select)) {
      if (select[key]) {
        picked[key] = row[key];
      }
    }

    return picked;
  });
}

function createPrismaMock(config: {
  sceneIndexRows?: SceneIndexRow[];
  librarySceneIndexRows?: LibrarySceneIndexRow[];
  requestRows?: Array<{
    stashId: string;
    status: RequestStatus;
    updatedAt: Date;
  }>;
  syncStateRow?: Record<string, unknown> | null;
  syncStateRows?: Array<Record<string, unknown>>;
  sceneIndexSummaryRow?: Record<string, unknown> | null;
  aliases?: Array<{ stashId: string; aliasOf: string }>;
}) {
  const sceneIndexStore = new Map<string, SceneIndexRow>(
    (config.sceneIndexRows ?? []).map((row) => [String(row.stashId), row]),
  );
  const librarySceneIndexStore = new Map<string, LibrarySceneIndexRow>(
    (config.librarySceneIndexRows ?? []).map((row) => [
      String(row.stashSceneId),
      row,
    ]),
  );
  const requestRows = config.requestRows ?? [];
  const syncStateStore = new Map<string, Record<string, unknown>>(
    (config.syncStateRows ?? []).map((row) => [String(row.jobName), row]),
  );

  if (config.syncStateRow) {
    const jobName = config.syncStateRow.jobName
      ? String(config.syncStateRow.jobName)
      : INDEXING_JOB_NAMES.METADATA_BACKFILL;
    syncStateStore.set(jobName, {
      jobName,
      ...config.syncStateRow,
    });
  }

  const sceneIndexSummaryStore = new Map<string, Record<string, unknown>>();
  if (config.sceneIndexSummaryRow) {
    const key = config.sceneIndexSummaryRow.key
      ? String(config.sceneIndexSummaryRow.key)
      : 'GLOBAL';
    sceneIndexSummaryStore.set(key, {
      key,
      indexedScenes: 0,
      acquisitionTrackedScenes: 0,
      requestedCount: 0,
      downloadingCount: 0,
      importPendingCount: 0,
      failedCount: 0,
      metadataPendingCount: 0,
      metadataRetryableCount: 0,
      lastIndexWriteAt: null,
      createdAt: new Date('2026-03-27T00:00:00.000Z'),
      updatedAt: new Date('2026-03-27T00:00:00.000Z'),
      ...config.sceneIndexSummaryRow,
    });
  }

  const sceneIndex = {
    findMany: jest.fn(async (args: Record<string, unknown> = {}) => {
      const filtered = Array.from(sceneIndexStore.values()).filter((row) =>
        matchesWhere(row, args.where as Record<string, unknown> | undefined),
      );
      const ordered = sortRows(
        filtered,
        args.orderBy as
          | Array<Record<string, 'asc' | 'desc'>>
          | Record<string, 'asc' | 'desc'>
          | undefined,
      );
      const skipped = ordered.slice(Number(args.skip ?? 0));
      const limited =
        typeof args.take === 'number' ? skipped.slice(0, args.take) : skipped;
      return applySelect(
        limited,
        args.select as Record<string, boolean> | undefined,
      );
    }),
    count: jest.fn(async (args?: Record<string, unknown>) => {
      return Array.from(sceneIndexStore.values()).filter((row) =>
        matchesWhere(row, args?.where as Record<string, unknown> | undefined),
      ).length;
    }),
    findFirst: jest.fn(async (args?: Record<string, unknown>) => {
      const filtered = Array.from(sceneIndexStore.values()).filter((row) =>
        matchesWhere(row, args?.where as Record<string, unknown> | undefined),
      );
      const ordered = sortRows(
        filtered,
        args?.orderBy as Record<string, 'asc' | 'desc'> | undefined,
      );
      const first = ordered[0];
      if (!first) {
        return null;
      }

      return (
        applySelect(
          [first],
          args?.select as Record<string, boolean> | undefined,
        )[0] ?? null
      );
    }),
    createMany: jest.fn(
      async (args: { data: SceneIndexRow[]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const row of args.data) {
          const stashId = row.stashId as string;
          if (sceneIndexStore.has(stashId)) {
            if (!args.skipDuplicates) {
              throw new Error(`Unique constraint failed on stashId ${stashId}`);
            }
            continue;
          }
          sceneIndexStore.set(stashId, { ...row, stashId });
          count += 1;
        }
        return { count };
      },
    ),
    upsert: jest.fn(
      (args: {
        where: { stashId: string };
        create: SceneIndexRow;
        update: SceneIndexRow;
      }) =>
        async () => {
          const stashId = args.where.stashId;
          const existing = sceneIndexStore.get(stashId);
          const next = existing
            ? {
                ...existing,
                ...args.update,
                stashId,
              }
            : {
                ...args.create,
                stashId,
              };
          sceneIndexStore.set(stashId, next);
          return next;
        },
    ),
    updateMany: jest.fn(
      async (args: {
        where: Record<string, unknown>;
        data: Partial<SceneIndexRow>;
      }) => {
        const rows = Array.from(sceneIndexStore.values()).filter((row) =>
          matchesWhere(row, args.where),
        );
        for (const row of rows) {
          sceneIndexStore.set(String(row.stashId), { ...row, ...args.data });
        }
        return { count: rows.length };
      },
    ),
  };

  const request = {
    findMany: jest.fn(async (args?: Record<string, unknown>) =>
      requestRows.filter((row) =>
        matchesWhere(
          row as unknown as SceneIndexRow,
          args?.where as Record<string, unknown> | undefined,
        ),
      ),
    ),
    count: jest.fn(async () => requestRows.length),
    deleteMany: jest.fn(async (args?: Record<string, unknown>) => {
      const before = requestRows.length;
      for (let i = requestRows.length - 1; i >= 0; i -= 1) {
        if (
          matchesWhere(
            requestRows[i],
            args?.where as Record<string, unknown> | undefined,
          )
        ) {
          requestRows.splice(i, 1);
        }
      }
      return { count: before - requestRows.length };
    }),
  };

  const syncState = {
    findUnique: jest.fn(async (args?: { where?: { jobName?: string } }) => {
      const jobName = args?.where?.jobName;
      if (!jobName) {
        return config.syncStateRow ?? null;
      }

      return syncStateStore.get(jobName) ?? null;
    }),
    findMany: jest.fn(async (args?: Record<string, unknown>) => {
      const jobNames =
        (args?.where as { jobName?: { in?: string[] } })?.jobName?.in ?? null;
      const rows = Array.from(syncStateStore.values());
      if (!jobNames) {
        return rows;
      }

      return rows.filter((row) => jobNames.includes(String(row.jobName)));
    }),
  };

  const sceneIndexSummary = {
    findUnique: jest.fn(async (args?: { where?: { key?: string } }) => {
      const key = args?.where?.key;
      if (!key) {
        return null;
      }

      return sceneIndexSummaryStore.get(key) ?? null;
    }),
    update: jest.fn(
      (args: { where: { key: string }; data: Record<string, unknown> }) =>
        async () => {
          const existing = sceneIndexSummaryStore.get(args.where.key);
          if (!existing) {
            throw new Error(`Missing scene index summary: ${args.where.key}`);
          }

          const next = {
            ...existing,
            ...Object.fromEntries(
              Object.entries(args.data).map(([field, value]) => {
                if (
                  value &&
                  typeof value === 'object' &&
                  !Array.isArray(value) &&
                  Object.prototype.hasOwnProperty.call(value, 'increment')
                ) {
                  return [
                    field,
                    Number(existing[field] ?? 0) +
                      Number((value as { increment?: number }).increment ?? 0),
                  ];
                }

                return [field, value];
              }),
            ),
          };
          sceneIndexSummaryStore.set(args.where.key, next);
          return next;
        },
    ),
    upsert: jest.fn(
      async (args: {
        where: { key: string };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const existing = sceneIndexSummaryStore.get(args.where.key);
        const next = existing
          ? {
              ...existing,
              ...args.update,
            }
          : {
              key: args.where.key,
              ...args.create,
            };
        sceneIndexSummaryStore.set(args.where.key, next);
        return next;
      },
    ),
  };

  const librarySceneIndex = {
    findMany: jest.fn(async (args: Record<string, unknown> = {}) => {
      const filtered = Array.from(librarySceneIndexStore.values()).filter(
        (row) =>
          matchesWhere(row, args.where as Record<string, unknown> | undefined),
      );
      const ordered = sortRows(
        filtered,
        args.orderBy as
          | Array<Record<string, 'asc' | 'desc'>>
          | Record<string, 'asc' | 'desc'>
          | undefined,
      );
      const skipped = ordered.slice(Number(args.skip ?? 0));
      const limited =
        typeof args.take === 'number' ? skipped.slice(0, args.take) : skipped;
      return applySelect(
        limited,
        args.select as Record<string, boolean> | undefined,
      );
    }),
    count: jest.fn(async (args?: Record<string, unknown>) => {
      return Array.from(librarySceneIndexStore.values()).filter((row) =>
        matchesWhere(row, args?.where as Record<string, unknown> | undefined),
      ).length;
    }),
    upsert: jest.fn(
      (args: {
        where: { stashSceneId: string };
        create: LibrarySceneIndexRow;
        update: LibrarySceneIndexRow;
      }) =>
        async () => {
          const stashSceneId = args.where.stashSceneId;
          const existing = librarySceneIndexStore.get(stashSceneId);
          const next = existing
            ? {
                ...existing,
                ...args.update,
                stashSceneId,
              }
            : {
                ...args.create,
                stashSceneId,
              };
          librarySceneIndexStore.set(stashSceneId, next);
          return next;
        },
    ),
    updateMany: jest.fn(
      async (args: {
        where: Record<string, unknown>;
        data: Partial<LibrarySceneIndexRow>;
      }) => {
        const rows = Array.from(librarySceneIndexStore.values()).filter((row) =>
          matchesWhere(row, args.where),
        );
        for (const row of rows) {
          librarySceneIndexStore.set(String(row.stashSceneId), {
            ...row,
            ...args.data,
          });
        }
        return { count: rows.length };
      },
    ),
    deleteMany: jest.fn(async (args?: Record<string, unknown>) => {
      const matchingIds = Array.from(librarySceneIndexStore.values())
        .filter((row) =>
          matchesWhere(row, args?.where as Record<string, unknown> | undefined),
        )
        .map((row) => String(row.stashSceneId));
      for (const id of matchingIds) {
        librarySceneIndexStore.delete(id);
      }

      return { count: matchingIds.length };
    }),
  };

  return {
    prisma: {
      sceneIndex,
      sceneStashAlias: {
        findMany: jest.fn(async (args?: { where?: Record<string, unknown> }) =>
          (config.aliases ?? []).filter((alias) =>
            matchesWhere(alias as unknown as SceneIndexRow, args?.where),
          ),
        ),
      },
      librarySceneIndex,
      sceneIndexSummary,
      request,
      syncState,
      $transaction: jest.fn(
        async (
          operationsOrCallback: TransactionOperation[] | TransactionCallback,
          _options?: TransactionOptions,
        ) => {
          if (typeof operationsOrCallback === 'function') {
            return operationsOrCallback({
              sceneIndex: {
                createMany: async (args) => sceneIndex.createMany(args),
                upsert: async (args) => sceneIndex.upsert(args)(),
              },
              librarySceneIndex: {
                upsert: async (args) => librarySceneIndex.upsert(args)(),
                deleteMany: async (args) => librarySceneIndex.deleteMany(args),
              },
              // The library job's lease row, locked: its startedAt.
              $queryRaw: async () => {
                const state = syncStateStore.get(
                  'scene-index-library-projection',
                );
                return state ? [{ startedAt: state.startedAt ?? null }] : [];
              },
              sceneIndexSummary: {
                update: async (args) => sceneIndexSummary.update(args)(),
              },
            });
          }

          return Promise.all(
            operationsOrCallback.map((operation) =>
              typeof operation === 'function' ? operation() : operation,
            ),
          );
        },
      ),
    } as unknown as PrismaService,
    sceneIndexStore,
    librarySceneIndexStore,
    sceneIndexSummaryStore,
  };
}

describe('IndexingService', () => {
  const findOneMock = jest.fn();
  const getMovieSnapshotMock = jest.fn();
  const getQueueSnapshotMock = jest.fn();
  const findMovieByStashIdMock = jest.fn();
  const findMovieByIdMock = jest.fn();
  const findScenesByStashIdMock = jest.fn();
  const getLocalLibraryScenePageMock = jest.fn();
  const getSceneMetadataByIdsMock = jest.fn();
  const runWithLeaseMock = jest.fn();
  const recordSuccessMock = jest.fn();

  const integrationsService = {
    findOne: findOneMock,
  } as unknown as IntegrationsService;
  const catalogProviderService = {
    getConfiguredCatalogProviderOrNull: jest.fn(),
  } as unknown as CatalogProviderService;

  const whisparrAdapter = {
    getMovieSnapshot: getMovieSnapshotMock,
    getQueueSnapshot: getQueueSnapshotMock,
    findMovieByStashId: findMovieByStashIdMock,
    findMovieById: findMovieByIdMock,
  } as unknown as WhisparrAdapter;

  const stashAdapter = {
    findScenesByStashId: findScenesByStashIdMock,
    getLocalLibraryScenePage: getLocalLibraryScenePageMock,
  } as unknown as StashAdapter;

  const stashdbAdapter = {
    getSceneMetadataByIds: getSceneMetadataByIdsMock,
  } as unknown as StashdbAdapter;

  const syncStateService = {
    runWithLease: runWithLeaseMock,
    recordSuccess: recordSuccessMock,
  } as unknown as SyncStateService;

  const configuredWhisparrIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://whisparr.local',
    apiKey: 'wh-key',
  };

  const configuredStashIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://stash.local',
    apiKey: 'stash-key',
  };

  const configuredStashdbIntegration = {
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: 'http://stashdb.local',
    apiKey: 'stashdb-key',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    configuredWhisparrIntegration.baseUrl = 'http://whisparr.local';
    configuredWhisparrIntegration.apiKey = 'wh-key';
    configuredStashIntegration.baseUrl = 'http://stash.local';
    configuredStashIntegration.apiKey = 'stash-key';
    configuredStashdbIntegration.baseUrl = 'http://stashdb.local';
    configuredStashdbIntegration.apiKey = 'stashdb-key';
    // Runs the job under a lease whose claim isn't known.
    runWithLeaseMock.mockImplementation(
      async (
        _config: unknown,
        handler: (lease: { startedAt: Date | null }) => Promise<unknown>,
      ) => handler({ startedAt: null }),
    );
    findOneMock.mockImplementation((type: IntegrationType) => {
      if (type === IntegrationType.WHISPARR) {
        return configuredWhisparrIntegration;
      }

      if (type === IntegrationType.STASH) {
        return configuredStashIntegration;
      }

      throw new Error(`Unexpected integration type: ${type}`);
    });
    catalogProviderService.getConfiguredCatalogProviderOrNull = jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve({
          integrationType: configuredStashdbIntegration.baseUrl.includes(
            'fansdb',
          )
            ? 'FANSDB'
            : 'STASHDB',
          providerKey: configuredStashdbIntegration.baseUrl.includes('fansdb')
            ? 'FANSDB'
            : 'STASHDB',
          label: configuredStashdbIntegration.baseUrl.includes('fansdb')
            ? 'FansDB'
            : 'StashDB',
          baseUrl: configuredStashdbIntegration.baseUrl,
          apiKey: configuredStashdbIntegration.apiKey,
        }),
      );
    getMovieSnapshotMock.mockResolvedValue([]);
    getQueueSnapshotMock.mockResolvedValue([]);
    findMovieByStashIdMock.mockResolvedValue(null);
    findMovieByIdMock.mockResolvedValue(null);
    findScenesByStashIdMock.mockResolvedValue([]);
    recordSuccessMock.mockResolvedValue(undefined);
    getLocalLibraryScenePageMock.mockResolvedValue({
      total: 0,
      page: 1,
      perPage: 100,
      hasMore: false,
      items: [],
    });
    getSceneMetadataByIdsMock.mockImplementation((stashIds: string[]) =>
      Promise.resolve(
        stashIds.map((stashId) => ({
          id: stashId,
          title: `Title ${stashId}`,
          details: `Description ${stashId}`,
          imageUrl: `http://image/${stashId}`,
          studioId: 'studio-1',
          studioName: 'Studio',
          studioImageUrl: 'http://studio/image',
          releaseDate: '2026-03-27',
          duration: 720,
          performerNames: ['Ann', ' Bea ', 'Ann'],
        })),
      ),
    );
  });

  it('counts both scenes of a same-scene pair as in Stash, whichever one Stash has', async () => {
    const { prisma } = createPrismaMock({
      aliases: [{ stashId: 'scene-alias', aliasOf: 'scene-main' }],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const withAliases = (ids: string[]) =>
      (
        service as unknown as {
          withAliases: (ids: Set<string>) => Promise<Set<string>>;
        }
      ).withAliases(new Set(ids));

    await expect(withAliases(['scene-main'])).resolves.toEqual(
      new Set(['scene-main', 'scene-alias']),
    );
    await expect(withAliases(['scene-alias'])).resolves.toEqual(
      new Set(['scene-alias', 'scene-main']),
    );
  });

  it('deletes library scenes gone from Stash by id, keeping one written since the sync began', async () => {
    const longAgo = new Date('2026-01-01T00:00:00.000Z');
    const { prisma, librarySceneIndexStore } = createPrismaMock({
      librarySceneIndexRows: [
        { stashSceneId: 'kept', lastSyncedAt: longAgo },
        { stashSceneId: 'gone', lastSyncedAt: longAgo },
        // Written by a single-scene refresh while the sync was reading Stash.
        {
          stashSceneId: 'just-added',
          lastSyncedAt: new Date(Date.now() + 60_000),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const deleteGone = (seen: string[]) =>
      (
        service as unknown as {
          deleteGoneLibraryScenes: (
            seen: Set<string>,
            at: Date,
          ) => Promise<number>;
        }
      ).deleteGoneLibraryScenes(new Set(seen), new Date());

    await expect(deleteGone(['kept'])).resolves.toBe(1);

    expect([...librarySceneIndexStore.keys()].sort()).toEqual([
      'just-added',
      'kept',
    ]);
  });

  it('tells Home the library changed after each delete chunk, though a later one fails', async () => {
    const longAgo = new Date('2026-01-01T00:00:00.000Z');
    // More gone scenes than one delete chunk holds.
    const { prisma } = createPrismaMock({
      librarySceneIndexRows: Array.from({ length: 5001 }, (_, i) => ({
        stashSceneId: `gone-${i}`,
        lastSyncedAt: longAgo,
      })),
    });
    const transaction = prisma.$transaction as unknown as jest.Mock;
    const firstChunk = transaction.getMockImplementation()!;
    transaction
      .mockImplementationOnce(firstChunk)
      .mockRejectedValueOnce(new Error('connection lost'));
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const before = libraryChanges.version;

    await expect(
      (
        service as unknown as {
          deleteGoneLibraryScenes: (
            seen: Set<string>,
            at: Date,
          ) => Promise<number>;
        }
      ).deleteGoneLibraryScenes(new Set(), new Date()),
    ).rejects.toThrow('connection lost');

    // The first chunk's deletes were committed: Home must rebuild now.
    expect(libraryChanges.version).toBeGreaterThan(before);
  });

  it('leaves the deleting to a newer library sync that took over the lease', async () => {
    const longAgo = new Date('2026-01-01T00:00:00.000Z');
    const syncStartedAt = new Date();
    const { prisma, librarySceneIndexStore } = createPrismaMock({
      librarySceneIndexRows: [
        { stashSceneId: 'seen-by-newer', lastSyncedAt: longAgo },
      ],
      syncStateRows: [
        {
          jobName: 'scene-index-library-projection',
          // A newer sync claimed the lease after this one began.
          startedAt: new Date(syncStartedAt.getTime() + 60_000),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    const deleted = await (
      service as unknown as {
        deleteGoneLibraryScenes: (
          seen: Set<string>,
          at: Date,
        ) => Promise<number>;
      }
    ).deleteGoneLibraryScenes(new Set(), syncStartedAt);

    expect(deleted).toBe(0);
    expect(librarySceneIndexStore.has('seen-by-newer')).toBe(true);
  });

  it('runs the library sync with the lease it claimed', async () => {
    const { prisma } = createPrismaMock({});
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const claim = new Date('2026-12-22T12:00:00.000Z');
    runWithLeaseMock.mockImplementationOnce(
      async (
        _config: unknown,
        handler: (lease: { startedAt: Date | null }) => Promise<unknown>,
      ) => handler({ startedAt: claim }),
    );
    const perform = jest
      .spyOn(
        service as unknown as {
          performLibraryProjectionSync: (
            reason: string,
            leaseStartedAt: Date | null,
          ) => Promise<unknown>;
        },
        'performLibraryProjectionSync',
      )
      .mockResolvedValue({ processedCount: 0, updatedCount: 0 });

    await service.syncLibraryProjection('manual');

    // Its deletes check the lease still carries this claim.
    expect(perform).toHaveBeenCalledWith('manual', claim);
  });

  it('reads the sync times before the rows they vouch for', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexRows: [buildSceneIndexRow({ stashId: 'scene-1' })],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const syncStates = prisma.syncState.findMany as unknown as jest.Mock;
    const rows = prisma.sceneIndex.findMany as unknown as jest.Mock;
    syncStates.mockClear();
    rows.mockClear();

    await service.getFreshSceneIndexRows(['scene-1']);

    // Read together, a sync that changed the row and finished in between
    // would vouch for the row as it was before.
    expect(syncStates.mock.invocationCallOrder[0]).toBeLessThan(
      rows.mock.invocationCallOrder[0],
    );
  });

  it('counts a scene in the library as checked by the last full library sync, not by its row', async () => {
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60_000);
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'have',
          stashAvailable: true,
          lastSyncedAt: hoursAgo,
        }),
        buildSceneIndexRow({
          stashId: 'lack',
          stashAvailable: false,
          lastSyncedAt: hoursAgo,
        }),
      ],
      syncStateRows: [
        {
          jobName: 'scene-index-library-projection',
          lastSuccessAt: new Date(Date.now() - 60_000),
          lastDurationMs: 5_000,
          lastProcessedCount: 2,
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    const fresh = await service.getFreshSceneIndexRows(['have', 'lack']);

    // The sync confirmed the scene you have without writing it; one you
    // don't have was only checked when its row was written.
    expect([...fresh.keys()]).toEqual(['have']);
  });

  it('does not count a library sync that skipped Stash as checking anything', async () => {
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60_000);
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'have',
          stashAvailable: true,
          lastSyncedAt: hoursAgo,
        }),
      ],
      syncStateRows: [
        {
          jobName: 'scene-index-library-projection',
          lastSuccessAt: new Date(Date.now() - 60_000),
          lastDurationMs: 5,
          lastProcessedCount: 0,
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await expect(service.getFreshSceneIndexRows(['have'])).resolves.toEqual(
      new Map(),
    );
  });

  it('shows a paused download over a downloading one, and neither as failed', () => {
    const { prisma } = createPrismaMock({});
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const summarize = (statuses: string[]) =>
      (
        service as unknown as {
          summarizeQueueItems: (items: Array<Record<string, unknown>>) => {
            status: string | null;
          };
        }
      ).summarizeQueueItems(
        statuses.map((status) => ({
          movieId: 1,
          status,
          trackedDownloadState: 'downloading',
          trackedDownloadStatus: 'ok',
          errorMessage: null,
        })),
      );

    expect(summarize(['downloading', 'paused']).status).toBe('paused');
    expect(summarize(['paused', 'failed']).status).toBe('failed');
  });

  it('bootstraps a fresh request row into the local scene index', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      requestRows: [
        {
          stashId: 'scene-1',
          status: RequestStatus.REQUESTED,
          updatedAt: new Date('2026-03-27T00:00:00.000Z'),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.bootstrapIndex('test');

    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        stashId: 'scene-1',
        requestStatus: RequestStatus.REQUESTED,
        title: 'Title scene-1',
        computedLifecycle: 'REQUESTED',
      }),
    );
    expect(getSceneMetadataByIdsMock).toHaveBeenCalledWith(
      ['scene-1'],
      expect.objectContaining({
        baseUrl: 'http://stashdb.local',
      }),
    );
  });

  it('syncs Whisparr queue state into the scene index lifecycle', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          requestStatus: RequestStatus.REQUESTED,
          whisparrMovieId: 10,
          whisparrHasFile: false,
          computedLifecycle: 'REQUESTED',
          lifecycleSortOrder: 3,
        }),
      ],
    });
    getQueueSnapshotMock.mockResolvedValue([
      {
        movieId: 10,
        status: 'downloading',
        trackedDownloadState: 'Downloading',
        trackedDownloadStatus: 'Ok',
        errorMessage: null,
      },
    ]);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncWhisparrQueue('test');

    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        whisparrQueueStatus: 'downloading',
        whisparrQueueState: 'Downloading',
        computedLifecycle: 'DOWNLOADING',
      }),
    );
  });

  it('syncs Whisparr movie snapshot into durable movie fields', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      requestRows: [
        {
          stashId: 'scene-1',
          status: RequestStatus.REQUESTED,
          updatedAt: new Date('2026-03-27T00:00:00.000Z'),
        },
      ],
    });
    getMovieSnapshotMock.mockResolvedValue([
      {
        movieId: 22,
        stashId: 'scene-1',
        hasFile: true,
      },
    ]);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncWhisparrMovies('test');

    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        whisparrMovieId: 22,
        whisparrHasFile: true,
        computedLifecycle: 'IMPORT_PENDING',
      }),
    );
    expectInteractiveTransactionsToUseIndexWriteOptions(prisma);
  });

  it('does not rewrite scenes whose Whisparr movie and file are unchanged', async () => {
    const longAgo = new Date('2026-01-01T00:00:00.000Z');
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          whisparrMovieId: 22,
          whisparrHasFile: true,
          whisparrLastSyncedAt: longAgo,
          lastSyncedAt: longAgo,
        }),
      ],
    });
    getMovieSnapshotMock.mockResolvedValue([
      { movieId: 22, stashId: 'scene-1', hasFile: true },
    ]);
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const updateMany = prisma.sceneIndex.updateMany as unknown as jest.Mock;
    updateMany.mockClear();

    await service.syncWhisparrMovies('test', true);

    // The sync's own finish says it was checked (issue #190).
    expect(updateMany).not.toHaveBeenCalled();
    expect(sceneIndexStore.get('scene-1')?.whisparrLastSyncedAt).toEqual(
      longAgo,
    );
  });

  it('marks a scene Whisparr stopped monitoring as unmonitored, and back when it monitors again', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          whisparrMovieId: 22,
          whisparrHasFile: false,
          whisparrMonitored: true,
        }),
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    getMovieSnapshotMock.mockResolvedValue([
      { movieId: 22, stashId: 'scene-1', hasFile: false, monitored: false },
    ]);
    await service.syncWhisparrMovies('test', true);
    expect(sceneIndexStore.get('scene-1')).toMatchObject({
      whisparrMonitored: false,
      computedLifecycle: 'UNMONITORED',
    });

    getMovieSnapshotMock.mockResolvedValue([
      { movieId: 22, stashId: 'scene-1', hasFile: false, monitored: true },
    ]);
    await service.syncWhisparrMovies('test', true);
    expect(sceneIndexStore.get('scene-1')).toMatchObject({
      whisparrMonitored: true,
      computedLifecycle: 'REQUESTED',
    });
  });

  it('counts a scene linked to a Whisparr movie as checked by the last Whisparr sync', async () => {
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60_000);
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'linked',
          whisparrMovieId: 22,
          lastSyncedAt: hoursAgo,
        }),
        buildSceneIndexRow({
          stashId: 'unlinked',
          whisparrMovieId: null,
          lastSyncedAt: hoursAgo,
        }),
      ],
      syncStateRows: [
        {
          jobName: 'scene-index-whisparr-movies',
          lastSuccessAt: new Date(Date.now() - 60_000),
          lastDurationMs: 5_000,
          lastProcessedCount: 1,
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    const fresh = await service.getFreshSceneIndexRows(['linked', 'unlinked']);

    expect([...fresh.keys()]).toEqual(['linked']);
  });

  it('finds a scene Stash has under its partner, whichever way the pair was stored', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({ stashId: 'scene-1', stashAvailable: true }),
      ],
      // Stored with scene-1 as the one the other is the same as.
      aliases: [{ stashId: 'scene-old', aliasOf: 'scene-1' }],
    });
    findScenesByStashIdMock.mockImplementation((id: string) =>
      Promise.resolve(id === 'scene-old' ? [{ id: 'local-1' }] : []),
    );
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('whisparr-handoff', ['scene-1']);

    expect(sceneIndexStore.get('scene-1')?.stashAvailable).toBe(true);
  });

  it('tries every partner of a scene, not only the first', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({ stashId: 'scene-1', stashAvailable: true }),
      ],
      // Two scenes stored as the same as scene-1; Stash has only the second.
      aliases: [
        { stashId: 'scene-a', aliasOf: 'scene-1' },
        { stashId: 'scene-c', aliasOf: 'scene-1' },
      ],
    });
    findScenesByStashIdMock.mockImplementation((id: string) =>
      Promise.resolve(id === 'scene-c' ? [{ id: 'local-1' }] : []),
    );
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('whisparr-handoff', ['scene-1']);

    expect(sceneIndexStore.get('scene-1')?.stashAvailable).toBe(true);
  });

  it('notifies when a tracked request moves forward, but not for brand-new rows', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          title: 'Tracked Scene',
          requestStatus: RequestStatus.REQUESTED,
          computedLifecycle: 'DOWNLOADING',
          lifecycleSortOrder: 1,
          whisparrMovieId: 5,
        }),
      ],
    });
    findScenesByStashIdMock.mockResolvedValue([{ id: 'local-1' }]);
    const notifySceneChangesMock = jest.fn().mockResolvedValue(undefined);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
      {
        notifySceneChanges: notifySceneChangesMock,
      } as unknown as NotificationsService,
    );

    await service.syncStashAvailability('test', ['scene-1']);

    expect(notifySceneChangesMock).toHaveBeenCalledWith([
      { event: 'AVAILABLE', title: 'Tracked Scene' },
    ]);
  });

  it('bulk-inserts new rows and clears Whisparr links that are gone', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-gone',
          whisparrMovieId: 99,
          whisparrHasFile: false,
        }),
      ],
    });
    getMovieSnapshotMock.mockResolvedValue([
      { movieId: 1, stashId: 'new-1', hasFile: false },
      { movieId: 2, stashId: 'new-2', hasFile: true },
      { movieId: 3, stashId: 'new-3', hasFile: false },
    ]);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncWhisparrMovies('test');

    const sceneIndex = (
      prisma as unknown as {
        sceneIndex: { createMany: jest.Mock; upsert: jest.Mock };
      }
    ).sceneIndex;
    expect(sceneIndex.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ stashId: 'new-1' }),
          expect.objectContaining({ stashId: 'new-2' }),
          expect.objectContaining({ stashId: 'new-3' }),
        ]),
        skipDuplicates: true,
      }),
    );
    // Only the pre-existing row is written individually.
    expect(
      sceneIndex.upsert.mock.calls.map(([args]) => args.where.stashId),
    ).toEqual(['scene-gone']);
    expect(sceneIndexStore.get('new-2')).toEqual(
      expect.objectContaining({ whisparrMovieId: 2, whisparrHasFile: true }),
    );
    expect(sceneIndexStore.get('scene-gone')).toEqual(
      expect.objectContaining({ whisparrMovieId: null }),
    );
  });

  describe('the request sync', () => {
    const updatedAt = new Date('2026-03-27T00:00:00.000Z');
    const service = (prisma: PrismaService) =>
      new IndexingService(
        prisma,
        integrationsService,
        catalogProviderService,
        whisparrAdapter,
        stashAdapter,
        stashdbAdapter,
        syncStateService,
      );
    const syncRequestRows = (indexing: IndexingService) =>
      (
        indexing as unknown as { syncRequestRows(): Promise<string[]> }
      ).syncRequestRows();

    it('leaves requests the index already has as they are', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [
          // Equal times, not the same object: Prisma reads a new Date each time.
          buildSceneIndexRow({
            stashId: 'scene-same',
            requestStatus: RequestStatus.REQUESTED,
            requestUpdatedAt: new Date(updatedAt),
          }),
          buildSceneIndexRow({
            stashId: 'scene-changed',
            requestStatus: RequestStatus.REQUESTED,
            requestUpdatedAt: new Date(updatedAt),
          }),
          // Shows a request that's no longer there.
          buildSceneIndexRow({
            stashId: 'scene-orphan',
            requestStatus: RequestStatus.REQUESTED,
            requestUpdatedAt: new Date(updatedAt),
          }),
        ],
        requestRows: [
          { stashId: 'scene-same', status: RequestStatus.REQUESTED, updatedAt },
          {
            stashId: 'scene-changed',
            status: RequestStatus.FAILED,
            updatedAt: new Date('2026-03-28T00:00:00.000Z'),
          },
          { stashId: 'scene-new', status: RequestStatus.REQUESTED, updatedAt },
        ],
      });
      const sceneIndex = prisma.sceneIndex as unknown as {
        upsert: jest.Mock;
        createMany: jest.Mock;
      };

      await syncRequestRows(service(prisma));

      const written = [
        ...sceneIndex.upsert.mock.calls.map(
          ([args]: [{ where: { stashId: string } }]) => args.where.stashId,
        ),
        ...sceneIndex.createMany.mock.calls.flatMap(
          ([args]: [{ data: Array<{ stashId: string }> }]) =>
            args.data.map((row) => row.stashId),
        ),
      ];
      expect(written.sort()).toEqual([
        'scene-changed',
        'scene-new',
        'scene-orphan',
      ]);
      // Cleared, so this run doesn't vouch for a request that's gone.
      expect(sceneIndexStore.get('scene-orphan')).toEqual(
        expect.objectContaining({ requestStatus: null }),
      );
      // How long it took, so its confirmation is the time it read the requests.
      expect(recordSuccessMock).toHaveBeenCalledWith(
        INDEXING_JOB_NAMES.REQUEST_ROWS,
        expect.objectContaining({ processedCount: 3, updatedCount: 3 }),
      );
    });

    it('vouches for the rows from when it read the requests', async () => {
      const readAt = new Date('2026-03-27T12:00:00.000Z');
      jest.useFakeTimers({
        now: readAt,
        doNotFake: ['nextTick', 'setImmediate'],
      });
      try {
        const { prisma } = createPrismaMock({
          requestRows: [
            { stashId: 'scene-a', status: RequestStatus.REQUESTED, updatedAt },
          ],
        });
        // The run takes 5 seconds after reading the requests.
        const readRequests = prisma.request.findMany as unknown as jest.Mock;
        const read = readRequests.getMockImplementation()!;
        readRequests.mockImplementation(async (...args: unknown[]) => {
          const rows = await read(...args);
          jest.setSystemTime(readAt.getTime() + 5_000);
          return rows;
        });
        // Saved as SyncStateService saves it, after a 2-second pause.
        let saved: Record<string, unknown> | null = null;
        recordSuccessMock.mockImplementation(
          async (
            jobName: string,
            input: {
              processedCount: number;
              durationMs: number;
              finishedAt?: Date;
            },
          ) => {
            jest.setSystemTime(Date.now() + 2_000);
            if (jobName === INDEXING_JOB_NAMES.REQUEST_ROWS) {
              saved = {
                jobName,
                lastSuccessAt: input.finishedAt ?? new Date(),
                lastDurationMs: input.durationMs,
                lastProcessedCount: input.processedCount,
              };
            }
          },
        );

        await syncRequestRows(service(prisma));

        const confirmations = await readSyncConfirmations({
          syncState: {
            findMany: async () => (saved ? [saved] : []),
          },
        } as unknown as Parameters<typeof readSyncConfirmations>[0]);
        expect(confirmations.requests).toEqual(readAt);
      } finally {
        jest.useRealTimers();
      }
    });

    it('counts a request it left alone as checked by that run', () => {
      const { prisma } = createPrismaMock({});
      const row = buildSceneIndexRow({
        stashId: 'scene-requested',
        requestStatus: RequestStatus.REQUESTED,
        lastSyncedAt: new Date(Date.now() - 24 * 60 * 60_000),
      }) as unknown as Parameters<IndexingService['isIndexedStatusUsable']>[0];

      expect(
        service(prisma).isIndexedStatusUsable(row, {
          library: null,
          whisparr: null,
          requests: new Date(),
        }),
      ).toBe(true);
      expect(
        service(prisma).isIndexedStatusUsable(
          { ...row, requestStatus: null },
          { library: null, whisparr: null, requests: new Date() },
        ),
      ).toBe(false);
    });
  });

  describe('a requested scene deleted in Whisparr', () => {
    const requested = (stashId: string, extra = {}) =>
      buildSceneIndexRow({
        stashId,
        requestStatus: RequestStatus.REQUESTED,
        computedLifecycle: 'REQUESTED',
        lifecycleSortOrder: 3,
        ...extra,
      });
    const requestRow = (
      stashId: string,
      updatedAt = new Date('2026-03-27T00:00:00.000Z'),
    ) => ({ stashId, status: RequestStatus.REQUESTED, updatedAt });
    const run = async (prisma: PrismaService) =>
      new IndexingService(
        prisma,
        integrationsService,
        catalogProviderService,
        whisparrAdapter,
        stashAdapter,
        stashdbAdapter,
        syncStateService,
      ).syncWhisparrMovies('test');
    const requestIds = (prisma: PrismaService) =>
      (prisma.request.findMany as unknown as jest.Mock)({}).then(
        (rows: Array<{ stashId: string }>) => rows.map((row) => row.stashId),
      );

    it('leaves the Queue once Whisparr no longer has it', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [
          requested('scene-gone', { whisparrMovieId: 99 }),
          requested('scene-kept', { whisparrMovieId: 5 }),
        ],
        requestRows: [requestRow('scene-gone'), requestRow('scene-kept')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'scene-kept', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-kept']);
      expect(sceneIndexStore.get('scene-gone')).toEqual(
        expect.objectContaining({
          requestStatus: null,
          whisparrMovieId: null,
          computedLifecycle: 'NOT_REQUESTED',
        }),
      );
      expect(sceneIndexStore.get('scene-kept')).toEqual(
        expect.objectContaining({ computedLifecycle: 'REQUESTED' }),
      );
    });

    it('clears one an earlier version already unlinked from Whisparr', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-stuck')],
        requestRows: [requestRow('scene-stuck')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual([]);
      expect(sceneIndexStore.get('scene-stuck')).toEqual(
        expect.objectContaining({ computedLifecycle: 'NOT_REQUESTED' }),
      );
    });

    it('keeps the request when Stash has the scene, even if the index is behind', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-owned', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-owned')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      findScenesByStashIdMock.mockResolvedValue([{ id: 'local-1' }]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-owned']);
      expect(sceneIndexStore.get('scene-owned')).toEqual(
        expect.objectContaining({
          stashAvailable: true,
          computedLifecycle: 'AVAILABLE',
        }),
      );
    });

    it("doesn't ask Stash about scenes the index already shows in Stash", async () => {
      const { prisma } = createPrismaMock({
        sceneIndexRows: [
          requested('scene-owned', {
            stashAvailable: true,
            computedLifecycle: 'AVAILABLE',
            lifecycleSortOrder: 90,
          }),
        ],
        requestRows: [requestRow('scene-owned')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-owned']);
      expect(findScenesByStashIdMock).not.toHaveBeenCalled();
    });

    it("keeps the request when Stash can't be asked", async () => {
      const { prisma } = createPrismaMock({
        sceneIndexRows: [
          requested('scene-1', {
            whisparrMovieId: 99,
            stashAvailable: false,
          }),
        ],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      findScenesByStashIdMock.mockRejectedValue(new Error('Stash is down'));

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
    });

    it("doesn't count an older Stash answer when this lookup fails", async () => {
      // An answer saved no earlier than this check's lookup (the same
      // millisecond, say) mustn't pass for one Stash gave now.
      const { prisma } = createPrismaMock({
        sceneIndexRows: [
          requested('scene-1', {
            stashAvailable: false,
            stashLastSyncedAt: new Date(Date.now() + 60_000),
          }),
        ],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      findScenesByStashIdMock.mockRejectedValue(new Error('Stash is down'));

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
    });

    it('keeps the request when a library sync finds the scene in Stash just after the lookup', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-1', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      // Stash says it hasn't the scene, then a library sync finds it there
      // before the request is dropped.
      const sceneIndex = prisma.sceneIndex as unknown as {
        findMany: jest.Mock;
      };
      const findMany = sceneIndex.findMany.getMockImplementation()!;
      let ownedChecks = 0;
      sceneIndex.findMany.mockImplementation(
        async (args: { where?: { stashAvailable?: boolean } }) => {
          if (args?.where?.stashAvailable === true && ++ownedChecks === 3) {
            sceneIndexStore.set('scene-1', {
              ...sceneIndexStore.get('scene-1')!,
              stashAvailable: true,
            });
          }
          return findMany(args);
        },
      );

      await run(prisma);

      expect(findScenesByStashIdMock).toHaveBeenCalled();
      expect(await requestIds(prisma)).toEqual(['scene-1']);
    });

    it("doesn't let the check's Stash answer undo a library sync's newer one", async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-1', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      // Stash says it hasn't the scene, and a library sync then finds it there
      // before the check saves that answer.
      findScenesByStashIdMock.mockImplementation(async () => {
        sceneIndexStore.set('scene-1', {
          ...sceneIndexStore.get('scene-1')!,
          stashAvailable: true,
        });
        return [];
      });

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
      expect(sceneIndexStore.get('scene-1')).toEqual(
        expect.objectContaining({ stashAvailable: true }),
      );
    });

    it('keeps a request made after the check read Whisparr', async () => {
      const { prisma } = createPrismaMock({
        sceneIndexRows: [requested('scene-new', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-new', new Date(Date.now() + 60_000))],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-new']);
    });

    it('keeps requests and links when Whisparr returns no scenes at all', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-1', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
      expect(sceneIndexStore.get('scene-1')).toEqual(
        expect.objectContaining({
          whisparrMovieId: 99,
          computedLifecycle: 'REQUESTED',
        }),
      );
    });

    it('keeps the request when Whisparr lists the scene under one it is the same as', async () => {
      const { prisma } = createPrismaMock({
        sceneIndexRows: [requested('scene-old')],
        requestRows: [requestRow('scene-old')],
        aliases: [{ stashId: 'scene-old', aliasOf: 'scene-1' }],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'scene-1', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-old']);
    });

    it('keeps the request when Whisparr lists a scene it is the same as through another', async () => {
      const { prisma } = createPrismaMock({
        sceneIndexRows: [requested('scene-b')],
        requestRows: [requestRow('scene-b')],
        // scene-a and scene-b are both the same as scene-c.
        aliases: [
          { stashId: 'scene-b', aliasOf: 'scene-c' },
          { stashId: 'scene-a', aliasOf: 'scene-c' },
        ],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'scene-a', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-b']);
    });

    it('follows a long chain of scenes marked the same', async () => {
      // scene-b, link-1 … link-12, scene-a: each the same as the next.
      const chain = [
        'scene-b',
        ...Array.from({ length: 12 }, (_, i) => `link-${i + 1}`),
        'scene-a',
      ];
      const { prisma } = createPrismaMock({
        sceneIndexRows: [requested('scene-b')],
        requestRows: [requestRow('scene-b')],
        aliases: chain
          .slice(1)
          .map((aliasOf, i) => ({ stashId: chain[i], aliasOf })),
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'scene-a', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-b']);
    });

    it("keeps the request when Stash can't answer for a scene it is the same as", async () => {
      // scene-1 is the same as scene-m, which is the same as scene-2.
      const { prisma } = createPrismaMock({
        sceneIndexRows: [requested('scene-1')],
        requestRows: [requestRow('scene-1')],
        aliases: [
          { stashId: 'scene-1', aliasOf: 'scene-m' },
          { stashId: 'scene-m', aliasOf: 'scene-2' },
        ],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      findScenesByStashIdMock.mockImplementation(async (id: string) => {
        if (id === 'scene-2') {
          throw new Error('Stash timed out');
        }
        return [];
      });

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
    });

    it('clears a scene shown as requested with no request behind it', async () => {
      // Left by a write that failed after its request was deleted.
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-left')],
        requestRows: [],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);

      await run(prisma);

      expect(sceneIndexStore.get('scene-left')).toEqual(
        expect.objectContaining({
          requestStatus: null,
          computedLifecycle: 'NOT_REQUESTED',
        }),
      );
    });

    it('keeps a request made again while its old one is being dropped', async () => {
      const savedRequests = [requestRow('scene-1')];
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-1', { whisparrMovieId: 99 })],
        requestRows: savedRequests,
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 5, stashId: 'other', hasFile: false },
      ]);
      const service = new IndexingService(
        prisma,
        integrationsService,
        catalogProviderService,
        whisparrAdapter,
        stashAdapter,
        stashdbAdapter,
        syncStateService,
      );
      // Right after the old request is deleted, the scene is requested again:
      // its request is saved just after the check reads the requests, and its
      // index write follows.
      const request = prisma.request as unknown as {
        findMany: jest.Mock;
        deleteMany: jest.Mock;
      };
      const findMany = request.findMany.getMockImplementation()!;
      const deleteMany = request.deleteMany.getMockImplementation()!;
      let deleted = false;
      const pending: { reRequest?: Promise<void> } = {};
      request.deleteMany.mockImplementation(async (args) => {
        deleted = true;
        return deleteMany(args);
      });
      request.findMany.mockImplementation(async (args) => {
        const rows = await findMany(args);
        if (deleted && !pending.reRequest) {
          const updatedAt = new Date(Date.now() + 1_000);
          savedRequests.push({
            stashId: 'scene-1',
            status: RequestStatus.REQUESTED,
            updatedAt,
          });
          pending.reRequest = service.seedRequestedScene({
            stashId: 'scene-1',
            requestStatus: RequestStatus.REQUESTED,
            requestUpdatedAt: updatedAt,
            title: null,
            description: null,
            imageUrl: null,
            studioId: null,
            studioName: null,
            studioImageUrl: null,
            releaseDate: null,
            duration: null,
          });
        }
        return rows;
      });

      await service.syncWhisparrMovies('test');
      await pending.reRequest;

      expect(sceneIndexStore.get('scene-1')).toEqual(
        expect.objectContaining({
          requestStatus: RequestStatus.REQUESTED,
          computedLifecycle: 'REQUESTED',
        }),
      );
    });

    it('keeps the request and the new link when Whisparr added it again', async () => {
      const { prisma, sceneIndexStore } = createPrismaMock({
        sceneIndexRows: [requested('scene-1', { whisparrMovieId: 99 })],
        requestRows: [requestRow('scene-1')],
      });
      getMovieSnapshotMock.mockResolvedValue([
        { movieId: 100, stashId: 'scene-1', hasFile: false },
      ]);

      await run(prisma);

      expect(await requestIds(prisma)).toEqual(['scene-1']);
      expect(sceneIndexStore.get('scene-1')).toEqual(
        expect.objectContaining({
          whisparrMovieId: 100,
          computedLifecycle: 'REQUESTED',
        }),
      );
    });
  });

  it('syncs the local-library projection and reconciles linked stash availability', async () => {
    const { prisma, sceneIndexStore, librarySceneIndexStore } =
      createPrismaMock({
        sceneIndexRows: [
          buildSceneIndexRow({
            stashId: 'scene-1',
            requestStatus: RequestStatus.REQUESTED,
            computedLifecycle: 'REQUESTED',
            lifecycleSortOrder: 3,
          }),
          buildSceneIndexRow({
            stashId: 'scene-stale',
            stashAvailable: true,
            computedLifecycle: 'AVAILABLE',
            lifecycleSortOrder: 90,
          }),
          // Whisparr's id for scene-1, which StashDB merged into it.
          buildSceneIndexRow({
            stashId: 'scene-old',
            requestStatus: RequestStatus.REQUESTED,
            computedLifecycle: 'REQUESTED',
            lifecycleSortOrder: 3,
          }),
        ],
        aliases: [{ stashId: 'scene-old', aliasOf: 'scene-1' }],
      });
    getLocalLibraryScenePageMock
      .mockResolvedValueOnce({
        total: 3,
        page: 1,
        perPage: 100,
        hasMore: true,
        items: [
          {
            id: 'local-1',
            activeCatalogSceneId: 'scene-1',
            hasFile: true,
            linkedCatalogRefs: ['STASHDB|scene-1', 'FANSDB|scene-1'],
            title: 'Local Scene One',
            description: 'Already local.',
            imageUrl: 'http://stash.local/images/local-1.jpg',
            studioId: 'studio-1',
            studio: 'Archive',
            studioImageUrl: 'http://stash.local/studios/archive.jpg',
            performerIds: ['performer-1'],
            performerNames: ['Performer One'],
            tagIds: ['tag-1'],
            tagNames: ['Tag One'],
            releaseDate: '2026-03-24',
            // Stash's lengths have decimals; the index keeps whole seconds.
            duration: 1800.4,
            viewUrl: 'http://stash.local/scenes/local-1',
            createdAt: new Date('2026-03-23T00:00:00.000Z'),
            updatedAt: new Date('2026-03-24T00:00:00.000Z'),
            hasFavoritePerformer: false,
            favoriteStudio: false,
            hasFavoriteTag: false,
          },
          {
            id: 'local-2',
            activeCatalogSceneId: null,
            hasFile: true,
            linkedCatalogRefs: ['FANSDB|scene-2'],
            title: 'Local Scene Two',
            description: null,
            imageUrl: null,
            studioId: null,
            studio: null,
            studioImageUrl: null,
            performerIds: [],
            performerNames: [],
            tagIds: [],
            tagNames: [],
            releaseDate: null,
            duration: null,
            viewUrl: 'http://stash.local/scenes/local-2',
            createdAt: null,
            updatedAt: null,
            hasFavoritePerformer: false,
            favoriteStudio: false,
            hasFavoriteTag: false,
          },
        ],
      })
      .mockResolvedValueOnce({
        total: 3,
        page: 2,
        perPage: 100,
        hasMore: false,
        items: [
          {
            id: 'local-3',
            activeCatalogSceneId: null,
            hasFile: true,
            linkedCatalogRefs: [],
            title: 'Unlinked Local Scene',
            description: null,
            imageUrl: null,
            studioId: null,
            studio: null,
            studioImageUrl: null,
            performerIds: [],
            performerNames: [],
            tagIds: [],
            tagNames: [],
            releaseDate: null,
            duration: null,
            viewUrl: 'http://stash.local/scenes/local-3',
            createdAt: null,
            updatedAt: null,
            hasFavoritePerformer: false,
            favoriteStudio: false,
            hasFavoriteTag: false,
          },
        ],
      });

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('test');

    expect(getLocalLibraryScenePageMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        baseUrl: 'http://stash.local',
      }),
      {
        page: 1,
        perPage: 100,
      },
      'STASHDB',
    );
    expect(getLocalLibraryScenePageMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        baseUrl: 'http://stash.local',
      }),
      {
        page: 2,
        perPage: 100,
      },
      'STASHDB',
    );
    expect(librarySceneIndexStore.get('local-1')).toEqual(
      expect.objectContaining({
        stashSceneId: 'local-1',
        linkedStashId: 'scene-1',
        linkedCatalogRefs: ['STASHDB|scene-1', 'FANSDB|scene-1'],
        title: 'Local Scene One',
        tagIds: ['tag-1'],
        lastSyncedAt: expect.any(Date),
      }),
    );
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        stashAvailable: true,
        computedLifecycle: 'AVAILABLE',
      }),
    );
    expect(sceneIndexStore.get('scene-old')).toEqual(
      expect.objectContaining({
        stashAvailable: true,
        computedLifecycle: 'AVAILABLE',
      }),
    );
    expect(sceneIndexStore.get('scene-2')).toBeUndefined();
    expect(sceneIndexStore.get('scene-stale')).toEqual(
      expect.objectContaining({
        stashAvailable: false,
        computedLifecycle: 'NOT_REQUESTED',
      }),
    );

    // Again with nothing changed in Stash: nothing is rewritten.
    const pages = (await Promise.all(
      getLocalLibraryScenePageMock.mock.results.map((result) => result.value),
    )) as unknown[];
    pages.forEach((page) =>
      getLocalLibraryScenePageMock.mockResolvedValueOnce(page),
    );
    const upsert = prisma.librarySceneIndex.upsert as unknown as jest.Mock;
    upsert.mockClear();
    const sceneUpdateMany = prisma.sceneIndex
      .updateMany as unknown as jest.Mock;
    sceneUpdateMany.mockClear();
    const libraryUpdateMany = (
      prisma.librarySceneIndex as unknown as { updateMany?: jest.Mock }
    ).updateMany;
    libraryUpdateMany?.mockClear();
    const again = await service.syncStashAvailability('test');
    expect(upsert).not.toHaveBeenCalled();
    expect(again?.updatedCount ?? 0).toBe(0);
    // Still in the library, and not written at all: neither its library row
    // nor its index row is marked as checked (issue #190).
    expect(sceneIndexStore.get('scene-1')?.stashAvailable).toBe(true);
    expect(sceneUpdateMany).not.toHaveBeenCalled();
    expect(libraryUpdateMany ?? jest.fn()).not.toHaveBeenCalled();
    expect(librarySceneIndexStore.get('local-1')).toBeDefined();
    expectInteractiveTransactionsToUseIndexWriteOptions(prisma);
  });

  it('keeps a stored movie poster, unwritten, when Stash isn’t asked for posters', async () => {
    const { prisma, librarySceneIndexStore } = createPrismaMock({
      sceneIndexRows: [],
    });
    const scene = {
      id: 'local-movie',
      activeCatalogSceneId: null,
      hasFile: true,
      linkedCatalogRefs: [],
      title: 'A Movie',
      description: null,
      imageUrl: null,
      studioId: null,
      studio: null,
      studioImageUrl: null,
      performerIds: [],
      performerNames: [],
      tagIds: [],
      tagNames: [],
      releaseDate: null,
      duration: null,
      viewUrl: 'http://stash.local/scenes/local-movie',
      createdAt: null,
      updatedAt: null,
      hasFavoritePerformer: false,
      favoriteStudio: false,
      hasFavoriteTag: false,
    };
    const page = (item: object) => ({
      total: 1,
      page: 1,
      perPage: 100,
      hasMore: false,
      items: [item],
    });
    getLocalLibraryScenePageMock.mockResolvedValueOnce(
      page({ ...scene, posterGroupId: 'g1', posterUrl: '/groups/g1/front' }),
    );
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    await service.syncStashAvailability('test');
    expect(librarySceneIndexStore.get('local-movie')).toMatchObject({
      posterGroupId: 'g1',
    });

    // Stash's version couldn't be told this time, so posters weren't asked.
    const upsert = prisma.librarySceneIndex.upsert as unknown as jest.Mock;
    upsert.mockClear();
    getLocalLibraryScenePageMock.mockResolvedValueOnce(page(scene));
    await service.syncStashAvailability('test');
    expect(upsert).not.toHaveBeenCalled();
    expect(librarySceneIndexStore.get('local-movie')).toMatchObject({
      posterGroupId: 'g1',
      posterUrl: '/groups/g1/front',
    });
  });

  it('does not count a Stash scene with no file as in the library', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          requestStatus: RequestStatus.REQUESTED,
          whisparrMovieId: 101,
          whisparrHasFile: false,
          stashAvailable: true,
          computedLifecycle: 'AVAILABLE',
          lifecycleSortOrder: 90,
        }),
      ],
    });

    getLocalLibraryScenePageMock.mockResolvedValue({
      total: 1,
      page: 1,
      perPage: 100,
      hasMore: false,
      items: [
        {
          id: 'local-1',
          activeCatalogSceneId: 'scene-1',
          hasFile: false,
          linkedCatalogRefs: ['STASHDB|scene-1'],
          title: 'Placeholder Scene',
          description: null,
          imageUrl: null,
          studioId: null,
          studio: null,
          studioImageUrl: null,
          performerIds: [],
          performerNames: [],
          tagIds: [],
          tagNames: [],
          releaseDate: null,
          duration: null,
          viewUrl: 'http://stash.local/scenes/local-1',
          createdAt: null,
          updatedAt: null,
          hasFavoritePerformer: false,
          favoriteStudio: false,
          hasFavoriteTag: false,
        },
      ],
    });

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('test');

    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        stashAvailable: false,
        computedLifecycle: 'REQUESTED',
      }),
    );
  });

  it('does not treat an inactive-provider raw id as locally available during library projection', async () => {
    configuredStashdbIntegration.baseUrl = 'https://fansdb.cc/graphql';

    const { prisma, sceneIndexStore, librarySceneIndexStore } =
      createPrismaMock({
        sceneIndexRows: [
          buildSceneIndexRow({
            stashId: 'shared-123',
            stashAvailable: true,
            computedLifecycle: 'AVAILABLE',
            lifecycleSortOrder: 90,
          }),
        ],
      });

    getLocalLibraryScenePageMock.mockResolvedValue({
      total: 1,
      page: 1,
      perPage: 100,
      hasMore: false,
      items: [
        {
          id: 'local-1',
          activeCatalogSceneId: null,
          hasFile: true,
          linkedCatalogRefs: ['STASHDB|shared-123'],
          title: 'Local Scene One',
          description: 'Only linked to StashDB.',
          imageUrl: 'http://stash.local/images/local-1.jpg',
          studioId: null,
          studio: null,
          studioImageUrl: null,
          performerIds: [],
          performerNames: [],
          tagIds: [],
          tagNames: [],
          releaseDate: null,
          duration: null,
          viewUrl: 'http://stash.local/scenes/local-1',
          createdAt: null,
          updatedAt: null,
          hasFavoritePerformer: false,
          favoriteStudio: false,
          hasFavoriteTag: false,
        },
      ],
    });

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('test');

    expect(getLocalLibraryScenePageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'http://stash.local',
      }),
      {
        page: 1,
        perPage: 100,
      },
      'FANSDB',
    );
    expect(librarySceneIndexStore.get('local-1')).toEqual(
      expect.objectContaining({
        stashSceneId: 'local-1',
        linkedStashId: null,
        linkedCatalogRefs: ['STASHDB|shared-123'],
      }),
    );
    expect(sceneIndexStore.get('shared-123')).toEqual(
      expect.objectContaining({
        stashAvailable: false,
        computedLifecycle: 'NOT_REQUESTED',
      }),
    );
  });

  it('retries a deadlocked targeted stash-availability scene-index batch', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          requestStatus: RequestStatus.REQUESTED,
          computedLifecycle: 'REQUESTED',
          lifecycleSortOrder: 3,
        }),
      ],
      sceneIndexSummaryRow: {
        key: 'GLOBAL',
        indexedScenes: 1,
        acquisitionTrackedScenes: 1,
        requestedCount: 1,
        downloadingCount: 0,
        importPendingCount: 0,
        failedCount: 0,
        metadataPendingCount: 1,
        metadataRetryableCount: 0,
      },
    });
    const transactionMock = prisma.$transaction as jest.Mock;
    const executeTransaction = transactionMock.getMockImplementation();
    let attempts = 0;

    transactionMock.mockImplementation(
      async (operations: TransactionOperation[]) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('DriverAdapterError: deadlock detected');
        }

        return executeTransaction?.(operations);
      },
    );
    findScenesByStashIdMock.mockResolvedValue([{ id: 'local-1' }]);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncStashAvailability('test', ['scene-1']);

    expect(attempts).toBe(2);
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        stashAvailable: true,
        computedLifecycle: 'AVAILABLE',
      }),
    );
  });

  it('trusts missing scenes as NOT_REQUESTED when the evidence index is fresh and comprehensive', async () => {
    const now = Date.now();
    const { prisma } = createPrismaMock({
      syncStateRows: [
        {
          jobName: INDEXING_JOB_NAMES.REQUEST_ROWS,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 30_000),
        },
        {
          jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 5 * 60_000),
        },
        {
          jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 5 * 60_000),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await expect(service.canResolveUnknownScenesAsNotRequested()).resolves.toBe(
      true,
    );
  });

  it('keeps remote fallback enabled when a required evidence snapshot is stale', async () => {
    const now = Date.now();
    const { prisma } = createPrismaMock({
      syncStateRows: [
        {
          jobName: INDEXING_JOB_NAMES.REQUEST_ROWS,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 30_000),
        },
        {
          jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 5 * 60_000),
        },
        {
          jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 21 * 60_000),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await expect(service.canResolveUnknownScenesAsNotRequested()).resolves.toBe(
      false,
    );
  });

  it('uses targeted provider lookups for immediate refresh without triggering broad snapshots', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          requestStatus: RequestStatus.REQUESTED,
          computedLifecycle: 'REQUESTED',
          lifecycleSortOrder: 3,
        }),
      ],
      requestRows: [
        {
          stashId: 'scene-1',
          status: RequestStatus.REQUESTED,
          updatedAt: new Date('2026-03-27T00:00:00.000Z'),
        },
      ],
    });
    findMovieByStashIdMock.mockResolvedValue({
      movieId: 77,
      stashId: 'scene-1',
      hasFile: false,
    });
    findScenesByStashIdMock.mockResolvedValue([
      {
        id: 'local-1',
      },
    ]);

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.requestImmediateRefresh(['scene-1'], 'request-submitted');

    expect(findMovieByStashIdMock).toHaveBeenCalledWith(
      'scene-1',
      expect.objectContaining({
        baseUrl: 'http://whisparr.local',
      }),
    );
    expect(findScenesByStashIdMock).toHaveBeenCalledWith(
      'scene-1',
      expect.objectContaining({
        baseUrl: 'http://stash.local',
      }),
      {
        providerKey: 'STASHDB',
      },
      { requireSceneList: true },
    );
    expect(getQueueSnapshotMock).not.toHaveBeenCalled();
    expect(getMovieSnapshotMock).not.toHaveBeenCalled();
    expect(getLocalLibraryScenePageMock).not.toHaveBeenCalled();
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        whisparrMovieId: 77,
        stashAvailable: true,
      }),
    );
  });

  it('exposes persisted sync metrics and freshness details in indexing status', async () => {
    const now = Date.now();
    const { prisma } = createPrismaMock({
      syncStateRows: [
        {
          jobName: INDEXING_JOB_NAMES.REQUEST_ROWS,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 30_000),
          lastDurationMs: 120,
          lastProcessedCount: 3,
          lastUpdatedCount: 3,
          lastRunReason: 'request-sync',
        },
        {
          jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 2 * 60_000),
          lastDurationMs: 1_500,
          lastProcessedCount: 40,
          lastUpdatedCount: 12,
          lastRunReason: 'interval',
        },
        {
          jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
          status: SyncJobStatus.SUCCEEDED,
          lastSuccessAt: new Date(now - 2 * 60_000),
          lastDurationMs: 900,
          lastProcessedCount: 50,
          lastUpdatedCount: 8,
          lastRunReason: 'interval',
        },
      ],
      sceneIndexSummaryRow: {
        key: 'GLOBAL',
        indexedScenes: 120,
        acquisitionTrackedScenes: 14,
        requestedCount: 4,
        downloadingCount: 5,
        importPendingCount: 3,
        failedCount: 2,
        metadataPendingCount: 6,
        metadataRetryableCount: 1,
        lastIndexWriteAt: new Date('2026-03-27T01:00:00.000Z'),
      },
    });

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await expect(service.getSyncStatus()).resolves.toEqual(
      expect.objectContaining({
        totals: expect.objectContaining({
          indexedScenes: 120,
          acquisitionTrackedScenes: 14,
          metadataBacklogScenes: 7,
          metadataHydration: {
            pending: 6,
            retryable: 1,
          },
        }),
        freshness: expect.objectContaining({
          requestRowsFresh: true,
          whisparrMoviesFresh: true,
          stashAvailabilityFresh: true,
          canResolveUnknownScenesAsNotRequested: true,
          acquisitionCountsSource: 'scene-index-summary',
          lastIndexWriteAt: '2026-03-27T01:00:00.000Z',
        }),
        jobs: expect.arrayContaining([
          expect.objectContaining({
            jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
            lastDurationMs: 1_500,
            processedCount: 40,
            updatedCount: 12,
            lastRunReason: 'interval',
          }),
        ]),
      }),
    );
  });

  it('includes known indexing jobs with idle defaults before they have run', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexSummaryRow: {
        key: 'GLOBAL',
        indexedScenes: 0,
        acquisitionTrackedScenes: 0,
        requestedCount: 0,
        downloadingCount: 0,
        importPendingCount: 0,
        failedCount: 0,
        metadataPendingCount: 0,
        metadataRetryableCount: 0,
        lastIndexWriteAt: null,
      },
    });

    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    const status = await service.getSyncStatus();

    expect(status.jobs).toEqual([
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.BOOTSTRAP,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.REQUEST_ROWS,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.WHISPARR_QUEUE,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.WHISPARR_MOVIES,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.LIBRARY_PROJECTION,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.STASH_AVAILABILITY,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.METADATA_BACKFILL,
        status: SyncJobStatus.IDLE,
        lastSuccessAt: null,
      }),
    ]);
  });

  it('runs metadata backfill on the accelerated 10-second cadence while metadata is missing', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          title: null,
          imageUrl: null,
          studioName: null,
          metadataLastSyncedAt: null,
        }),
      ],
      syncStateRow: {
        lastSuccessAt: new Date(Date.now() - 11_000),
      },
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncMetadataBackfill('interval');

    expect(runWithLeaseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: 'scene-index-metadata-backfill',
      }),
      expect.any(Function),
    );
    expect(getSceneMetadataByIdsMock).toHaveBeenCalledWith(
      ['scene-1'],
      expect.objectContaining({
        baseUrl: 'http://stashdb.local',
      }),
    );
  });

  it('skips scheduled metadata backfill when metadata was hydrated successfully but remains sparse', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          title: null,
          imageUrl: null,
          studioName: null,
          metadataHydrationState: MetadataHydrationState.HYDRATED,
          metadataLastSyncedAt: new Date('2026-03-27T00:00:00.000Z'),
        }),
      ],
      syncStateRow: {
        lastSuccessAt: new Date(Date.now() - 5 * 60_000),
      },
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    const result = await service.syncMetadataBackfill('interval');

    expect(result).toBeNull();
    expect(runWithLeaseMock).not.toHaveBeenCalled();
    expect(getSceneMetadataByIdsMock).not.toHaveBeenCalled();
  });

  it('short-circuits repeated metadata backfill checks during the idle cache window', async () => {
    const { prisma } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          metadataHydrationState: MetadataHydrationState.HYDRATED,
          metadataLastSyncedAt: new Date(),
        }),
      ],
      syncStateRow: {
        lastSuccessAt: new Date(Date.now() - 5 * 60_000),
      },
    });
    const sceneIndex = (
      prisma as unknown as {
        sceneIndex: { count: jest.Mock };
      }
    ).sceneIndex;
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncMetadataBackfill('interval');
    await service.syncMetadataBackfill('interval');

    expect(runWithLeaseMock).not.toHaveBeenCalled();
    expect(sceneIndex.count).toHaveBeenCalledTimes(3);
  });

  it('recomputes scheduled metadata backfill after sync queues pending metadata work', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          metadataHydrationState: MetadataHydrationState.HYDRATED,
          metadataLastSyncedAt: new Date(),
        }),
      ],
      syncStateRow: {
        lastSuccessAt: new Date(Date.now() - 5 * 60_000),
      },
    });
    getMovieSnapshotMock.mockResolvedValue([
      {
        movieId: 22,
        stashId: 'scene-new',
        hasFile: false,
      },
    ]);
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.syncMetadataBackfill('interval');

    expect(runWithLeaseMock).not.toHaveBeenCalled();

    await service.syncWhisparrMovies('test');

    expect(sceneIndexStore.get('scene-new')).toEqual(
      expect.objectContaining({
        metadataHydrationState: MetadataHydrationState.PENDING,
      }),
    );

    runWithLeaseMock.mockClear();
    await service.syncMetadataBackfill('interval');

    expect(runWithLeaseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobName: INDEXING_JOB_NAMES.METADATA_BACKFILL,
      }),
      expect.any(Function),
    );
    expect(getSceneMetadataByIdsMock).toHaveBeenCalledWith(
      ['scene-new'],
      expect.objectContaining({
        baseUrl: 'http://stashdb.local',
      }),
    );
    expect(sceneIndexStore.get('scene-new')).toEqual(
      expect.objectContaining({
        metadataHydrationState: MetadataHydrationState.HYDRATED,
        title: 'Title scene-new',
        performerNames: 'Ann, Bea',
      }),
    );
  });

  it('forgets removed requests so they leave acquisition', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
          requestStatus: RequestStatus.REQUESTED,
          whisparrMovieId: 44,
          computedLifecycle: 'REQUESTED',
          lifecycleSortOrder: 3,
        }),
      ],
      requestRows: [
        {
          stashId: 'scene-1',
          status: RequestStatus.REQUESTED,
          updatedAt: new Date('2026-03-27T00:00:00.000Z'),
        },
      ],
    });
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );

    await service.forgetRequests(['scene-1']);

    expect(prisma.request.deleteMany).toHaveBeenCalledWith({
      where: { stashId: { in: ['scene-1'] } },
    });
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        requestStatus: null,
        whisparrMovieId: null,
        computedLifecycle: 'NOT_REQUESTED',
      }),
    );
  });

  it('clears metadata hydration in-flight IDs after a failed metadata batch', async () => {
    const { prisma, sceneIndexStore } = createPrismaMock({
      sceneIndexRows: [
        buildSceneIndexRow({
          stashId: 'scene-1',
        }),
      ],
    });
    getSceneMetadataByIdsMock.mockRejectedValueOnce(new Error('network stall'));
    const service = new IndexingService(
      prisma,
      integrationsService,
      catalogProviderService,
      whisparrAdapter,
      stashAdapter,
      stashdbAdapter,
      syncStateService,
    );
    const internals = service as unknown as {
      metadataHydrationInFlight: Set<string>;
    };

    await service.hydrateMetadataForStashIds(['scene-1'], 'test');

    expect(internals.metadataHydrationInFlight.size).toBe(0);
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        metadataHydrationState: MetadataHydrationState.FAILED_RETRYABLE,
        metadataRetryAfterAt: expect.any(Date),
      }),
    );

    getSceneMetadataByIdsMock.mockResolvedValueOnce([
      {
        id: 'scene-1',
        title: 'Recovered scene',
        details: null,
        imageUrl: null,
        studioId: null,
        studioName: null,
        studioImageUrl: null,
        releaseDate: null,
        duration: null,
      },
    ]);

    await service.hydrateMetadataForStashIds(['scene-1'], 'test-retry');

    expect(getSceneMetadataByIdsMock).toHaveBeenCalledTimes(2);
    expect(sceneIndexStore.get('scene-1')).toEqual(
      expect.objectContaining({
        metadataHydrationState: MetadataHydrationState.HYDRATED,
        title: 'Recovered scene',
      }),
    );
  });
});

describe('IndexingService library change check', () => {
  function build(markers: Array<string | Error>) {
    const getLibraryChangeMarker = jest.fn();
    for (const marker of markers) {
      if (marker instanceof Error) {
        getLibraryChangeMarker.mockRejectedValueOnce(marker);
      } else {
        getLibraryChangeMarker.mockResolvedValueOnce(marker);
      }
    }
    const service = new IndexingService(
      {} as PrismaService,
      {} as IntegrationsService,
      {} as CatalogProviderService,
      {} as WhisparrAdapter,
      { getLibraryChangeMarker } as unknown as StashAdapter,
      {} as StashdbAdapter,
      {} as SyncStateService,
    );
    jest
      .spyOn(
        service as unknown as { getStashConfig: () => Promise<unknown> },
        'getStashConfig',
      )
      .mockResolvedValue({ baseUrl: 'http://stash.local', apiKey: null });
    const sync = jest
      .spyOn(service, 'syncLibraryProjection')
      .mockResolvedValue({ processedCount: 1, updatedCount: 1 });
    return { service, sync };
  }

  it('syncs only when Stash’s library has changed since the last check', async () => {
    const { service, sync } = build(['10|a|t1', '10|a|t1', '11|b|t2']);

    // The first check just records where Stash is.
    await service.syncLibraryProjectionIfChanged();
    await service.syncLibraryProjectionIfChanged();
    expect(sync).not.toHaveBeenCalled();

    await service.syncLibraryProjectionIfChanged();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith('library-changed');
  });

  it('tries again on the next check when the sync was skipped or failed', async () => {
    const { service, sync } = build(['1|a|t1', '2|b|t2', '2|b|t2', '2|b|t2']);
    sync.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('boom'));

    await service.syncLibraryProjectionIfChanged();
    await service.syncLibraryProjectionIfChanged(); // lease held elsewhere
    await expect(service.syncLibraryProjectionIfChanged()).rejects.toThrow(
      'boom',
    );
    await service.syncLibraryProjectionIfChanged();

    expect(sync).toHaveBeenCalledTimes(3);
  });

  it('keeps a held-back sync owed until one runs, when the lease is still held', async () => {
    jest.useFakeTimers();
    try {
      const runWithLease = jest
        .fn()
        .mockResolvedValueOnce({ processedCount: 1, updatedCount: 1 })
        .mockResolvedValueOnce(null) // the first sync still holds the lease
        .mockResolvedValue({ processedCount: 1, updatedCount: 1 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        {} as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );

      await service.syncLibraryProjection('organizer');
      // A second ask within seconds waits for a follow-up.
      await expect(
        service.syncLibraryProjection('automation'),
      ).resolves.toBeNull();
      expect(runWithLease).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(20_000);
      expect(runWithLease).toHaveBeenCalledTimes(2);
      // Blocked: it tries again rather than dropping the change.
      await jest.advanceTimersByTimeAsync(20_000);
      expect(runWithLease).toHaveBeenCalledTimes(3);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(runWithLease).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('skips the 5-minute safety sync soon after another library sync', async () => {
    jest.useFakeTimers();
    try {
      const runWithLease = jest
        .fn()
        .mockResolvedValue({ processedCount: 1, updatedCount: 0 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        {} as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );

      // Nothing synced yet: the safety sync runs.
      await service.syncLibraryProjection('interval');
      expect(runWithLease).toHaveBeenCalledTimes(1);

      // A new scene synced the library a minute later.
      await jest.advanceTimersByTimeAsync(60_000);
      await service.syncLibraryProjection('library-changed');
      expect(runWithLease).toHaveBeenCalledTimes(2);

      // The next ticks find the library fresh and leave Stash alone.
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      await expect(
        service.syncLibraryProjection('interval'),
      ).resolves.toBeNull();
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      await expect(
        service.syncLibraryProjection('interval'),
      ).resolves.toBeNull();
      expect(runWithLease).toHaveBeenCalledTimes(2);

      // Past the gap, it reads the whole library again.
      await jest.advanceTimersByTimeAsync(LIBRARY_SAFETY_SYNC_MS);
      await service.syncLibraryProjection('interval');
      expect(runWithLease).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('runs the safety sync again when the last library sync failed', async () => {
    const runWithLease = jest
      .fn()
      .mockRejectedValueOnce(new Error('Stash is down'))
      .mockResolvedValue({ processedCount: 1, updatedCount: 0 });
    const service = new IndexingService(
      {} as PrismaService,
      {} as IntegrationsService,
      {} as CatalogProviderService,
      {} as WhisparrAdapter,
      {} as StashAdapter,
      {} as StashdbAdapter,
      { runWithLease } as unknown as SyncStateService,
    );

    await expect(service.syncLibraryProjection('interval')).rejects.toThrow(
      'Stash is down',
    );
    await service.syncLibraryProjection('interval');
    expect(runWithLease).toHaveBeenCalledTimes(2);
  });

  it('counts the safety gap from when a slow sync began, and ignores a skipped one', async () => {
    jest.useFakeTimers();
    try {
      let finish: (value: unknown) => void = () => undefined;
      const runWithLease = jest
        .fn()
        // A nine-minute read of a big library.
        .mockImplementationOnce(
          () => new Promise((resolve) => (finish = resolve)),
        )
        .mockResolvedValue({ processedCount: 1, updatedCount: 0 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        {} as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );

      const slow = service.syncLibraryProjection('interval');
      await jest.advanceTimersByTimeAsync(9 * 60_000);
      finish({ processedCount: 3000, updatedCount: 0 });
      await slow;

      // Twelve minutes after it began, not after it finished, the next runs.
      await jest.advanceTimersByTimeAsync(2 * 60_000);
      await expect(
        service.syncLibraryProjection('interval'),
      ).resolves.toBeNull();
      await jest.advanceTimersByTimeAsync(2 * 60_000);
      await service.syncLibraryProjection('interval');
      expect(runWithLease).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('runs the next safety sync after one skipped because Stash wasn’t set up', async () => {
    const runWithLease = jest
      .fn()
      .mockResolvedValueOnce({
        processedCount: 0,
        updatedCount: 0,
        skipped: true,
      })
      .mockResolvedValue({ processedCount: 1, updatedCount: 0 });
    const service = new IndexingService(
      {} as PrismaService,
      {} as IntegrationsService,
      {} as CatalogProviderService,
      {} as WhisparrAdapter,
      {} as StashAdapter,
      {} as StashdbAdapter,
      { runWithLease } as unknown as SyncStateService,
    );

    await service.syncLibraryProjection('interval');
    await service.syncLibraryProjection('interval');
    expect(runWithLease).toHaveBeenCalledTimes(2);
  });

  it('runs the next safety sync after a sync failed, even soon after a success', async () => {
    jest.useFakeTimers();
    try {
      const runWithLease = jest
        .fn()
        .mockResolvedValueOnce({ processedCount: 1, updatedCount: 0 })
        .mockRejectedValueOnce(new Error('Stash is down'))
        .mockResolvedValue({ processedCount: 1, updatedCount: 0 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        {} as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );

      await service.syncLibraryProjection('library-changed');
      await jest.advanceTimersByTimeAsync(60_000);
      await expect(
        service.syncLibraryProjection('library-changed'),
      ).rejects.toThrow('Stash is down');

      // Not held back by the success two minutes earlier.
      await jest.advanceTimersByTimeAsync(60_000);
      await service.syncLibraryProjection('interval');
      expect(runWithLease).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('syncs at the next check once a held-back sync ran out of tries', async () => {
    jest.useFakeTimers();
    try {
      const getLibraryChangeMarker = jest.fn().mockResolvedValue('1|a|t1');
      const runWithLease = jest
        .fn()
        .mockResolvedValueOnce({ processedCount: 1, updatedCount: 1 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ processedCount: 1, updatedCount: 1 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        { getLibraryChangeMarker } as unknown as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );
      jest
        .spyOn(
          service as unknown as { getStashConfig: () => Promise<unknown> },
          'getStashConfig',
        )
        .mockResolvedValue({ baseUrl: 'http://stash.local', apiKey: null });

      await service.syncLibraryProjectionIfChanged(); // records where Stash is
      await service.syncLibraryProjection('organizer');
      await service.syncLibraryProjection('automation'); // held back
      await jest.advanceTimersByTimeAsync(20_000 * 6);
      expect(runWithLease).toHaveBeenCalledTimes(6);

      // Stash hasn't changed again, but the change is still owed.
      await jest.advanceTimersByTimeAsync(60_000);
      await service.syncLibraryProjectionIfChanged();
      expect(runWithLease).toHaveBeenCalledTimes(7);
      // Paid: the same marker no longer syncs.
      await service.syncLibraryProjectionIfChanged();
      expect(runWithLease).toHaveBeenCalledTimes(7);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the change owed when a sync that started before it finishes after', async () => {
    jest.useFakeTimers();
    try {
      let finishFirst!: (value: unknown) => void;
      const first = new Promise((resolve) => {
        finishFirst = resolve;
      });
      const getLibraryChangeMarker = jest.fn().mockResolvedValue('1|a|t1');
      const runWithLease = jest
        .fn()
        .mockReturnValueOnce(first) // still reading the library
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ processedCount: 1, updatedCount: 1 });
      const service = new IndexingService(
        {} as PrismaService,
        {} as IntegrationsService,
        {} as CatalogProviderService,
        {} as WhisparrAdapter,
        { getLibraryChangeMarker } as unknown as StashAdapter,
        {} as StashdbAdapter,
        { runWithLease } as unknown as SyncStateService,
      );
      jest
        .spyOn(
          service as unknown as { getStashConfig: () => Promise<unknown> },
          'getStashConfig',
        )
        .mockResolvedValue({ baseUrl: 'http://stash.local', apiKey: null });

      await service.syncLibraryProjectionIfChanged();
      const reading = service.syncLibraryProjection('organizer');
      await service.syncLibraryProjection('automation'); // held back
      await jest.advanceTimersByTimeAsync(20_000 * 6);
      expect(runWithLease).toHaveBeenCalledTimes(6);

      // The first sync finishes now, but it began before the change.
      finishFirst({ processedCount: 1, updatedCount: 1 });
      await reading;
      await jest.advanceTimersByTimeAsync(60_000);
      await service.syncLibraryProjectionIfChanged();
      expect(runWithLease).toHaveBeenCalledTimes(7);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stays quiet when Stash can’t be reached', async () => {
    const { service, sync } = build([new Error('Failed to reach Stash')]);

    await expect(service.syncLibraryProjectionIfChanged()).resolves.toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });
});
