import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator';

export const SAVED_FILTER_PAGES = ['browse', 'library'] as const;
export type SavedFilterPage = (typeof SAVED_FILTER_PAGES)[number];

/** Saved filters a page keeps, at most. */
export const SAVED_FILTER_LIMIT = 50;

const QUERY_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/** A page address's filters: up to 40 short names, each with text up to 2000 long. */
export function isFilterQuery(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  return (
    entries.length <= 40 &&
    entries.every(
      ([key, entry]) =>
        QUERY_KEY.test(key) &&
        typeof entry === 'string' &&
        entry.length <= 2000,
    )
  );
}

function IsFilterQuery() {
  return ValidateBy({
    name: 'isFilterQuery',
    validator: {
      validate: (value: unknown) => isFilterQuery(value),
      defaultMessage: () =>
        'The filters are up to 40 names, each with text up to 2000 long.',
    },
  });
}

export class SavedFiltersQueryDto {
  @IsIn(SAVED_FILTER_PAGES)
  page!: SavedFilterPage;
}

export class SaveFilterDto {
  @IsIn(SAVED_FILTER_PAGES)
  page!: SavedFilterPage;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Give the filter a name.' })
  @MaxLength(60)
  name!: string;

  @IsFilterQuery()
  query!: Record<string, string>;
}

export class SavedFilterBackupItemDto extends SaveFilterDto {}

export class SavedFiltersBackupDto {
  @IsArray()
  @ArrayMaxSize(SAVED_FILTER_LIMIT * SAVED_FILTER_PAGES.length)
  @ValidateNested({ each: true })
  @Type(() => SavedFilterBackupItemDto)
  savedFilters!: SavedFilterBackupItemDto[];
}

export interface SavedFilterDto {
  id: string;
  page: SavedFilterPage;
  name: string;
  query: Record<string, string>;
}
