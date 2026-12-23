import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Browse nzbporn: a search, a category and a page. */
export class BrowseNzbpornQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(9999)
  category?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(200)
  page?: number;
}

/** Send: the release, by the id the list gave it. */
export class SendNzbpornReleaseDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_.-]{1,128}$/)
  id!: string;
}
