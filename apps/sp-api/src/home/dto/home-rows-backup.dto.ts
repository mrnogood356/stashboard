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

/** The most Home rows you can add; past this, Add row is refused. */
export const MAX_HOME_ROWS = 500;

/**
 * The most a backup holds: well above what Home allows, so a layout from
 * before that limit, or a few over it (two adds at once, a ready-made row
 * turned on), still restores. Only a file that can't be real is refused.
 */
export const MAX_BACKUP_HOME_ROWS = 5000;

/** One Home row in a settings backup, in the order Home shows them. */
export class HomeRowBackupItemDto {
  /** A built-in or ready-made row's key; null for a row you made. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  key?: string | null;

  @IsIn([HomeRailSource.STASH, HomeRailSource.STASHDB])
  source!: HomeRailSource;

  // No length limit: Home keeps a name of any length, so its backup must too.
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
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
