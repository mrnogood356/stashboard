import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { HomeRailSource } from '@prisma/client';

/** The most Home rows you can add; past this, Add row is refused. */
export const MAX_HOME_ROWS = 500;

/** One Home row in a settings backup, in the order Home shows them. */
export class HomeRowBackupItemDto {
  /** A built-in or ready-made row's key; null for a row you made. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  key?: string | null;

  @IsIn([HomeRailSource.STASH, HomeRailSource.STASHDB])
  source!: HomeRailSource;

  // No length limit, and empty allowed: Home has kept names of any length,
  // and an empty one from before titles were trimmed first, so its backup must too.
  @IsString()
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
  // No row limit: every layout Home has (one from before Add row stopped
  // at 500 included) must restore. The restore body's size limit bounds it.
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HomeRowBackupItemDto)
  rows!: HomeRowBackupItemDto[];
}
