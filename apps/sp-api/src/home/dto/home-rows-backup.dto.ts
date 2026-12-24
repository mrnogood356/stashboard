import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { HomeRailSource } from '@prisma/client';

/**
 * The most Home rows there can be. Adding rows stops here, so every backup
 * holds all of them and can be restored.
 */
export const MAX_BACKUP_HOME_ROWS = 500;

/** One Home row in a settings backup, in the order Home shows them. */
export class HomeRowBackupItemDto {
  /** A built-in or ready-made row's key; null for a row you made. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  key?: string | null;

  @IsIn([HomeRailSource.STASH, HomeRailSource.STASHDB])
  source!: HomeRailSource;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  subtitle?: string | null;

  @IsBoolean()
  enabled!: boolean;

  /** What a row you made lists; checked again as the row form's is. */
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown> | null;

  /** How the row looks; anything unknown is dropped. */
  @IsOptional()
  @IsObject()
  display?: Record<string, unknown> | null;
}

export class HomeRowsBackupDto {
  @IsArray()
  @ArrayMaxSize(MAX_BACKUP_HOME_ROWS)
  @ValidateNested({ each: true })
  @Type(() => HomeRowBackupItemDto)
  rows!: HomeRowBackupItemDto[];
}
