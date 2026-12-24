import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CATALOG_PROVIDER_KEYS,
  type CatalogProviderKey,
} from '../../providers/catalog/catalog-provider.util';

/** Which catalog the scene id belongs to; the instance's own when left out. */
export class ReleaseSearchQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(CATALOG_PROVIDER_KEYS)
  provider?: CatalogProviderKey;

  /** Your own words to search for, instead of the ones built from the scene. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  q?: string;

  /** The Prowlarr indexers to search ("3,7"); every indexer when left out. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => readIds(value))
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  @Min(1, { each: true })
  indexerIds?: number[];
}

/** "3,7", ["3", "7"] or "3" as [3, 7]; anything else is left for the checks to refuse. */
function readIds(value: unknown): unknown[] {
  const parts: unknown[] = (Array.isArray(value) ? value : [value]).flatMap(
    (part: unknown) => (typeof part === 'string' ? part.split(',') : [part]),
  );
  return parts
    .map((part) => (typeof part === 'string' ? part.trim() : part))
    .filter((part) => part !== '')
    .map((part) =>
      typeof part === 'string' && /^\d+$/.test(part) ? Number(part) : part,
    );
}
