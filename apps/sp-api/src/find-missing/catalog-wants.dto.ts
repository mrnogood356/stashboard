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
import { MAX_WANTS, type CatalogWantBackupItem } from './catalog-wants.service';

export class CatalogWantBackupItemDto implements CatalogWantBackupItem {
  @IsIn(CATALOG_PROVIDER_KEYS)
  provider!: string;

  @IsString()
  @MaxLength(200)
  sceneId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  otherIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  studioName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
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
