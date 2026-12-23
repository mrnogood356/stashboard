import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CATALOG_PROVIDER_KEYS } from '../providers/catalog/catalog-provider.util';
import {
  MAX_WANTS,
  NO_CONTROL_CHARACTERS,
  PLAIN_ASCII,
  WANT_LIMITS,
  type CatalogWantBackupItem,
} from './catalog-wants.service';

export class CatalogWantBackupItemDto implements CatalogWantBackupItem {
  @IsIn(CATALOG_PROVIDER_KEYS)
  provider!: string;

  @IsString()
  @MaxLength(WANT_LIMITS.sceneId)
  @Matches(PLAIN_ASCII)
  sceneId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WANT_LIMITS.otherIds)
  @IsString({ each: true })
  @MaxLength(WANT_LIMITS.sceneId, { each: true })
  @Matches(PLAIN_ASCII, { each: true })
  otherIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.title)
  @Matches(NO_CONTROL_CHARACTERS)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.imageUrl)
  @Matches(PLAIN_ASCII)
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.studioName)
  @Matches(NO_CONTROL_CHARACTERS)
  studioName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WANT_LIMITS.releaseDate)
  @Matches(NO_CONTROL_CHARACTERS)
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
