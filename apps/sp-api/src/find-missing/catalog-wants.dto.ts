import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CATALOG_PROVIDER_KEYS } from '../providers/catalog/catalog-provider.util';
import {
  MAX_WANTS,
  WANT_LIMITS,
  type CatalogWantBackupItem,
} from './catalog-wants.service';

export class CatalogWantBackupItemDto implements CatalogWantBackupItem {
  @IsIn(CATALOG_PROVIDER_KEYS)
  provider!: string;

  @IsString()
  @MaxLength(WANT_LIMITS.sceneId)
  sceneId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WANT_LIMITS.otherIds)
  @IsString({ each: true })
  @MaxLength(WANT_LIMITS.sceneId, { each: true })
  otherIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.title)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.imageUrl)
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.studioName)
  studioName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.releaseDate)
  releaseDate?: string | null;
}

/** Settings → Backup: the scenes wanted from other catalogs. */
export class CatalogWantsBackupDto {
  @IsArray()
  @ArrayMaxSize(MAX_WANTS)
  @ValidateNested({ each: true })
  @Type(() => CatalogWantBackupItemDto)
  catalogWants!: CatalogWantBackupItemDto[];
}
