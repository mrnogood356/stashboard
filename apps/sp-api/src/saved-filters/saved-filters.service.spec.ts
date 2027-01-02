import { ValidationPipe } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { SaveFilterDto, SavedFiltersBackupDto } from './saved-filters.dto';
import { SavedFiltersService } from './saved-filters.service';

type Row = {
  id: string;
  page: string;
  name: string;
  query: unknown;
  position: number;
  createdAt: Date;
};

/** An in-memory SavedFilter table, enough for the service. */
function fakePrisma(initial: Row[] = []) {
  let rows = [...initial];
  let next = rows.length + 1;
  const byPosition = (a: Row, b: Row) => a.position - b.position;
  const savedFilter = {
    findMany: jest.fn(({ where }: { where?: { page?: string } } = {}) =>
      Promise.resolve(
        rows
          .filter((row) => !where?.page || row.page === where.page)
          .sort(byPosition),
      ),
    ),
    findUnique: jest.fn(
      ({ where }: { where: { page_name: { page: string; name: string } } }) =>
        Promise.resolve(
          rows.find(
            (row) =>
              row.page === where.page_name.page &&
              row.name === where.page_name.name,
          ) ?? null,
        ),
    ),
    findFirst: jest.fn(({ where }: { where: { page: string } }) =>
      Promise.resolve(
        rows
          .filter((row) => row.page === where.page)
          .sort(byPosition)
          .at(-1) ?? null,
      ),
    ),
    count: jest.fn(({ where }: { where: { page: string } }) =>
      Promise.resolve(rows.filter((row) => row.page === where.page).length),
    ),
    create: jest.fn(({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => {
      const row = { ...data, id: `f${next++}`, createdAt: new Date() };
      rows.push(row);
      return Promise.resolve(row);
    }),
    update: jest.fn(
      ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows.find((entry) => entry.id === where.id)!;
        Object.assign(row, data);
        return Promise.resolve(row);
      },
    ),
    deleteMany: jest.fn(({ where }: { where?: { id?: string } } = {}) => {
      const before = rows.length;
      rows = where?.id ? rows.filter((row) => row.id !== where.id) : [];
      return Promise.resolve({ count: before - rows.length });
    }),
    createMany: jest.fn(
      ({ data }: { data: Array<Omit<Row, 'id' | 'createdAt'>> }) => {
        for (const entry of data) {
          rows.push({ ...entry, id: `f${next++}`, createdAt: new Date() });
        }
        return Promise.resolve({ count: data.length });
      },
    ),
  };
  const prisma = {
    savedFilter,
    $transaction: jest.fn(
      (
        steps: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>),
      ): Promise<unknown> =>
        typeof steps === 'function'
          ? steps({ savedFilter })
          : Promise.all(steps),
    ),
  };
  return { prisma, rows: () => rows };
}

function row(overrides: Partial<Row>): Row {
  return {
    id: 'f0',
    page: 'browse',
    name: 'Name',
    query: {},
    position: 0,
    createdAt: new Date(0),
    ...overrides,
  };
}

describe('SavedFiltersService', () => {
  it('lists a page’s filters in the order they were saved', async () => {
    const { prisma } = fakePrisma([
      row({ id: 'b', name: 'Second', position: 1, query: { sort: 'date' } }),
      row({ id: 'a', name: 'First', position: 0, query: { tags: '1,2' } }),
      row({ id: 'c', page: 'library', name: 'Elsewhere', position: 0 }),
    ]);
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await expect(service.list('browse')).resolves.toEqual([
      { id: 'a', page: 'browse', name: 'First', query: { tags: '1,2' } },
      { id: 'b', page: 'browse', name: 'Second', query: { sort: 'date' } },
    ]);
  });

  it('adds a new filter last, and replaces one saved under the same name', async () => {
    const { prisma, rows } = fakePrisma([
      row({ id: 'a', name: '4K', position: 3 }),
    ]);
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    const added = await service.save('browse', 'Unwatched', { watched: '0' });
    const replaced = await service.save('browse', '4K', { res: '2160p' });

    expect(added).toEqual(expect.objectContaining({ name: 'Unwatched' }));
    expect(rows().find((entry) => entry.name === 'Unwatched')?.position).toBe(
      4,
    );
    expect(replaced).toEqual({
      id: 'a',
      page: 'browse',
      name: '4K',
      query: { res: '2160p' },
    });
    expect(rows()).toHaveLength(2);
  });

  it('keeps at most 50 on a page', async () => {
    const { prisma } = fakePrisma(
      Array.from({ length: 50 }, (_, index) =>
        row({ id: `r${index}`, name: `F${index}`, position: index }),
      ),
    );
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await expect(service.save('browse', 'One more', {})).rejects.toThrow(
      'You can save up to 50 filters here. Delete one first.',
    );
    // Another page has room.
    await expect(
      service.save('library', 'One more', {}),
    ).resolves.toBeDefined();
  });

  it('saves in one serializable step, and tries again when another save got there first', async () => {
    const { prisma, rows } = fakePrisma();
    const clash = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: 'test',
      },
    );
    const real = prisma.$transaction.getMockImplementation()!;
    prisma.$transaction
      .mockImplementationOnce(() => Promise.reject(clash))
      .mockImplementation(real);
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await expect(
      service.save('browse', 'Beach', { q: 'beach' }),
    ).resolves.toEqual(expect.objectContaining({ name: 'Beach' }));
    expect(rows()).toHaveLength(1);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('gives up after a few clashes, and doesn’t retry other errors', async () => {
    const { prisma } = fakePrisma();
    const clash = new Prisma.PrismaClientKnownRequestError(
      'could not serialize',
      {
        code: 'P2034',
        clientVersion: 'test',
      },
    );
    prisma.$transaction.mockImplementation(() => Promise.reject(clash));
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await expect(service.save('browse', 'Beach', {})).rejects.toBe(clash);
    expect(prisma.$transaction).toHaveBeenCalledTimes(4);

    prisma.$transaction.mockClear();
    prisma.$transaction.mockImplementation(() =>
      Promise.reject(new Error('down')),
    );
    await expect(service.save('browse', 'Beach', {})).rejects.toThrow('down');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses a backup with more filters for a page than it keeps', () => {
    const service = new SavedFiltersService(
      fakePrisma().prisma as unknown as PrismaService,
    );
    const many = (page: 'browse' | 'library', count: number) =>
      Array.from({ length: count }, (_, index) => ({
        page,
        name: `F${index}`,
        query: {},
      }));

    expect(
      service.checkBackup({
        savedFilters: [...many('browse', 50), ...many('library', 50)],
      }),
    ).toBeNull();
    expect(service.checkBackup({ savedFilters: many('browse', 51) })).toBe(
      'It has 51 saved filters for Browse; a page keeps up to 50.',
    );
  });

  it('says when a filter to delete is already gone', async () => {
    const { prisma } = fakePrisma([row({ id: 'a' })]);
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await service.remove('a');
    await expect(service.remove('a')).rejects.toThrow(
      'That saved filter is gone.',
    );
  });

  it('puts back a backup’s filters in its order, dropping repeats', async () => {
    const { prisma, rows } = fakePrisma([row({ id: 'old', name: 'Old' })]);
    const service = new SavedFiltersService(prisma as unknown as PrismaService);

    await service.restoreFromBackup({
      savedFilters: [
        { page: 'library', name: 'Movies', query: { kind: 'movies' } },
        { page: 'browse', name: 'A', query: {} },
        { page: 'browse', name: 'A', query: { again: '1' } },
        { page: 'browse', name: 'B', query: {} },
      ],
    });

    expect(
      rows().map(({ page, name, position }) => [page, name, position]),
    ).toEqual([
      ['library', 'Movies', 0],
      ['browse', 'A', 0],
      ['browse', 'B', 1],
    ]);
    await expect(service.exportForBackup()).resolves.toEqual({
      savedFilters: expect.arrayContaining([
        { page: 'library', name: 'Movies', query: { kind: 'movies' } },
      ]),
    });
  });
});

describe('SaveFilterDto', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const validate = (metatype: unknown, value: unknown) =>
    pipe.transform(value, { type: 'body', metatype: metatype as never });

  it('takes a trimmed name and the page’s address filters', async () => {
    await expect(
      validate(SaveFilterDto, {
        page: 'browse',
        name: '  Unwatched 4K ',
        query: { sort: 'date', tags: '1,2' },
      }),
    ).resolves.toEqual({
      page: 'browse',
      name: 'Unwatched 4K',
      query: { sort: 'date', tags: '1,2' },
    });
  });

  it('refuses another page, a blank name and filters that aren’t an address’s', async () => {
    const good = { page: 'browse', name: 'A', query: {} };
    await expect(
      validate(SaveFilterDto, { ...good, page: 'wanted' }),
    ).rejects.toThrow();
    await expect(
      validate(SaveFilterDto, { ...good, name: '   ' }),
    ).rejects.toThrow();
    await expect(
      validate(SaveFilterDto, { ...good, query: ['a'] }),
    ).rejects.toThrow();
    await expect(
      validate(SaveFilterDto, { ...good, query: { tags: 5 } }),
    ).rejects.toThrow();
    await expect(
      validate(SaveFilterDto, { ...good, query: { 'bad key': 'x' } }),
    ).rejects.toThrow();
    await expect(
      validate(SavedFiltersBackupDto, {
        savedFilters: [{ ...good, page: 'x' }],
      }),
    ).rejects.toThrow();
  });
});
