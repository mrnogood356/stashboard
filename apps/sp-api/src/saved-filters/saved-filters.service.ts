import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  SAVED_FILTER_LIMIT,
  isFilterQuery,
  type SavedFilterDto,
  type SavedFilterPage,
} from './saved-filters.dto';

type Row = { id: string; page: string; name: string; query: unknown };

/** Browse and Library filters saved under a name, in the order they were saved. */
@Injectable()
export class SavedFiltersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(page: SavedFilterPage): Promise<SavedFilterDto[]> {
    const rows = await this.prisma.savedFilter.findMany({
      where: { page },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toDto);
  }

  /** Saves the filters under the name; one already called that is replaced. */
  async save(
    page: SavedFilterPage,
    name: string,
    query: Record<string, string>,
  ): Promise<SavedFilterDto> {
    const existing = await this.prisma.savedFilter.findUnique({
      where: { page_name: { page, name } },
    });
    if (existing) {
      return toDto(
        await this.prisma.savedFilter.update({
          where: { id: existing.id },
          data: { query },
        }),
      );
    }
    const count = await this.prisma.savedFilter.count({ where: { page } });
    if (count >= SAVED_FILTER_LIMIT) {
      throw new BadRequestException(
        `You can save up to ${SAVED_FILTER_LIMIT} filters here. Delete one first.`,
      );
    }
    const last = await this.prisma.savedFilter.findFirst({
      where: { page },
      orderBy: { position: 'desc' },
    });
    return toDto(
      await this.prisma.savedFilter.create({
        data: { page, name, query, position: (last?.position ?? -1) + 1 },
      }),
    );
  }

  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.savedFilter.deleteMany({
      where: { id },
    });
    if (count === 0) {
      throw new NotFoundException('That saved filter is gone.');
    }
  }

  async exportForBackup(): Promise<{
    savedFilters: Array<Omit<SavedFilterDto, 'id'>>;
  }> {
    const rows = await this.prisma.savedFilter.findMany({
      orderBy: [{ page: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      savedFilters: rows.map(({ page, name, query }) => ({
        page: page as SavedFilterPage,
        name,
        query: isFilterQuery(query) ? query : {},
      })),
    };
  }

  /** Makes the saved filters the backup's, in its order. */
  async restoreFromBackup(values: {
    savedFilters: Array<Omit<SavedFilterDto, 'id'>>;
  }): Promise<void> {
    const seen = new Set<string>();
    const positions = new Map<string, number>();
    const data = values.savedFilters.flatMap(({ page, name, query }) => {
      const key = `${page}\n${name}`;
      const position = positions.get(page) ?? 0;
      if (seen.has(key) || position >= SAVED_FILTER_LIMIT) {
        return [];
      }
      seen.add(key);
      positions.set(page, position + 1);
      return [{ page, name, query, position }];
    });
    await this.prisma.$transaction([
      this.prisma.savedFilter.deleteMany({}),
      this.prisma.savedFilter.createMany({ data }),
    ]);
  }
}

function toDto(row: Row): SavedFilterDto {
  return {
    id: row.id,
    page: row.page as SavedFilterPage,
    name: row.name,
    query: isFilterQuery(row.query) ? row.query : {},
  };
}
