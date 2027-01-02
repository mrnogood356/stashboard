import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Matches,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

export class UpdateLocalSceneDto {
  /** 0–100 like Stash; null clears the rating. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(100)
  rating100?: number | null;

  @IsOptional()
  @IsBoolean()
  organized?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  tagIds?: string[];

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'A scene needs a title.' })
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  code?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20000)
  details?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  director?: string | null;

  /** YYYY-MM-DD; null clears it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Write the date as YYYY-MM-DD.' })
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: () => 'That date doesn’t exist.',
    },
  })
  date?: string | null;

  /** When it was filmed (Stash 0.32 and later); YYYY-MM-DD, null clears it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Write the date as YYYY-MM-DD.' })
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && isCalendarDate(value),
      defaultMessage: () => 'That date doesn’t exist.',
    },
  })
  productionDate?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  @Matches(/^https?:\/\/\S+$/, {
    each: true,
    message: 'Each link starts with http:// or https://.',
  })
  urls?: string[];

  /** Null takes the studio off. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(64)
  studioId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  performerIds?: string[];
}

export class PeopleSearchQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;
}

export class CreatePersonDto {
  @IsIn(['performer', 'studio'])
  kind!: 'performer' | 'studio';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;
}

export class SceneWatchedDto {
  @IsBoolean()
  watched!: boolean;
}

const PERFORMER_GENDERS = [
  'MALE',
  'FEMALE',
  'TRANSGENDER_MALE',
  'TRANSGENDER_FEMALE',
  'INTERSEX',
  'NON_BINARY',
] as const;

/** YYYY-MM-DD that exists on the calendar; null clears it. */
function OptionalCalendarDate() {
  return applyDecorators(
    IsOptional(),
    ValidateIf((_, value) => value !== null),
    Matches(/^\d{4}-\d{2}-\d{2}$/, {
      message: 'Write the date as YYYY-MM-DD.',
    }),
    ValidateBy({
      name: 'isCalendarDate',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && isCalendarDate(value),
        defaultMessage: () => 'That date doesn’t exist.',
      },
    }),
  );
}

/** Text that may be cleared with null, up to max characters. */
function OptionalText(max: number) {
  return applyDecorators(
    IsOptional(),
    ValidateIf((_, value) => value !== null),
    IsString(),
    MaxLength(max),
  );
}

/** Left out is left alone; null isn't a list, so it's refused. */
function OptionalList() {
  return ValidateIf((_, value) => value !== undefined);
}

function OptionalNames() {
  return applyDecorators(
    OptionalList(),
    IsArray(),
    ArrayMaxSize(100),
    IsString({ each: true }),
    MaxLength(200, { each: true }),
  );
}

function OptionalLinks() {
  return applyDecorators(
    OptionalList(),
    IsArray(),
    ArrayMaxSize(50),
    IsString({ each: true }),
    MaxLength(2000, { each: true }),
    Matches(/^https?:\/\/\S+$/, {
      each: true,
      message: 'Each link starts with http:// or https://.',
    }),
  );
}

function OptionalPicture() {
  return applyDecorators(
    IsOptional(),
    IsString(),
    MaxLength(2000),
    Matches(/^https?:\/\/\S+$/, {
      message: 'The picture’s address starts with http:// or https://.',
    }),
  );
}

export class UpdateLocalPerformerDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'A performer needs a name.' })
  @MaxLength(200)
  name?: string;

  @OptionalText(200)
  disambiguation?: string | null;

  @OptionalNames()
  aliases?: string[];

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(PERFORMER_GENDERS)
  gender?: (typeof PERFORMER_GENDERS)[number] | null;

  @OptionalCalendarDate()
  birthdate?: string | null;

  @OptionalCalendarDate()
  deathDate?: string | null;

  @OptionalText(100)
  country?: string | null;

  @OptionalText(20000)
  details?: string | null;

  @OptionalLinks()
  urls?: string[];

  /** A picture's address; Stash downloads it. */
  @OptionalPicture()
  imageUrl?: string;
}

export class UpdateLocalStudioDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'A studio needs a name.' })
  @MaxLength(200)
  name?: string;

  @OptionalNames()
  aliases?: string[];

  @OptionalText(20000)
  details?: string | null;

  @OptionalLinks()
  urls?: string[];

  /** Null makes it a top-level studio. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(64)
  parentId?: string | null;

  /** A logo's address; Stash downloads it. */
  @OptionalPicture()
  imageUrl?: string;
}

export class FavoriteDto {
  @IsBoolean()
  favorite!: boolean;
}

export const LOCAL_SCENE_SORTS = [
  'DATE',
  'PRODUCED',
  'ADDED',
  'PLAYS',
  'TITLE',
  'RANDOM',
] as const;
export type LocalSceneSort = (typeof LOCAL_SCENE_SORTS)[number];

export class LocalScenesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsIn(LOCAL_SCENE_SORTS)
  sort?: LocalSceneSort;

  /** Seed so RANDOM keeps the same order while paging. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  seed?: number;
}

/** The swipe feed, narrowed: unwatched, rated, or one performer, studio or tag. */
export class FeedQueryDto extends LocalScenesQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  unwatched?: boolean;

  /** Stars (1–5): only scenes rated at least this. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  minStars?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}$/)
  performerId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}$/)
  studioId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}$/)
  tagId?: string;
}

/** A performer's or studio's scenes, optionally narrowed to some categories and studios. */
export class LocalCollectionScenesQueryDto extends LocalScenesQueryDto {
  @IsOptional()
  @Transform(({ value }) => idList(value))
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  tagIds?: string[];

  @IsOptional()
  @Transform(({ value }) => idList(value))
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  studioIds?: string[];
}

/** "a,b" or ?x=a&x=b as ["a", "b"], without blanks or repeats. */
function idList(value: unknown): string[] {
  const parts = (Array.isArray(value) ? value : [value])
    .flatMap((part) => (typeof part === 'string' ? part.split(',') : []))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return [...new Set(parts)];
}

export class FixScenesQueryDto extends LocalScenesQueryDto {
  /** How many scenes are already shown; the list carries on after them. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  offset?: number;
}

export const LOCAL_BULK_ACTIONS = ['organize', 'remove', 'delete'] as const;
/** organize: mark organized; remove: off Stash, files stay; delete: files too. */
export type LocalBulkAction = (typeof LOCAL_BULK_ACTIONS)[number];

export class LocalBulkScenesDto {
  @IsIn(LOCAL_BULK_ACTIONS)
  action!: LocalBulkAction;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  sceneIds!: string[];
}

/** The same change on many library scenes: a studio, people or tags added or taken off. */
export class LocalBulkEditDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  sceneIds!: string[];

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  studioId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  addPerformerIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  removePerformerIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  addTagIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  removeTagIds?: string[];
}

export class TagSearchQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;
}

export class CreateMarkerDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsNumber()
  @Min(0)
  @Max(7 * 24 * 3600)
  seconds!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  primaryTagId!: string;
}

export const FIX_KINDS = ['unmatched', 'untagged', 'unorganized'] as const;
export type FixKind = (typeof FIX_KINDS)[number];

export const LIBRARY_TASKS = [
  'scan',
  'generate',
  'identify',
  'auto-tag',
  'clean',
] as const;

export class IdentifyScenesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  sceneIds!: string[];
}

export class DuplicatesQueryDto {
  @IsOptional()
  @IsIn(['exact', 'high', 'medium'])
  accuracy?: 'exact' | 'high' | 'medium';
}

export class SamplesQueryDto {
  /** Also count any video shorter than this many minutes; 0 for names only. */
  @IsOptional()
  @IsIn(['0', '1', '2', '5'])
  shorterThan?: '0' | '1' | '2' | '5';
}

export class DeleteSceneQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  deleteFile?: 'true' | 'false';

  /** Refuse a scene with more than one file (Duplicates). */
  @IsOptional()
  @IsIn(['true', 'false'])
  onlyFile?: 'true' | 'false';

  /** Duplicates: first carry plays, tags, chapters and more to this scene. */
  @IsOptional()
  @Matches(/^\d{1,12}$/)
  carryTo?: string;

  /**
   * Duplicates: the copy's own file. With onlyFile, a scene with more than
   * one file loses just this file from disk and keeps the others.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  filePath?: string;

  /**
   * Duplicates: the files the scene was checked to have. Deleting the whole
   * scene is refused when its files differ now, so a file added since never
   * goes with it.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? [value] : value,
  )
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(4096, { each: true })
  files?: string[];
}

/** Library → Chapters. One value each: a repeated parameter is refused. */
export class ChaptersQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}$/)
  tag?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}$/)
  performer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class MergeQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SkipProblemDto {
  @IsIn(['no-file', 'no-length', 'unreadable', 'file-check', 'generate'])
  kind!: 'no-file' | 'no-length' | 'unreadable' | 'file-check' | 'generate';

  @Matches(/^\d{1,12}$/)
  sceneId!: string;
}

export class IgnoreDuplicatesDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(50)
  @Matches(/^\d{1,12}$/, { each: true })
  sceneIds!: string[];
}

export class MergeEntitiesDto {
  @IsString()
  @Matches(/^\d{1,12}$/)
  keepId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @Matches(/^\d{1,12}$/, { each: true })
  mergeIds!: string[];
}

export class MergeTagsDto {
  @IsString()
  @MaxLength(64)
  destinationId!: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  sourceIds!: string[];
}

/** A YYYY-MM-DD that's a real day: not 2025-02-30, and 2024-02-29 is fine. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  // setUTCFullYear, not Date.UTC: that reads years 0–99 as 1900–1999.
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** A library tag's Edit sheet; anything left out stays as it is. */
export class UpdateLocalTagDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'A tag needs a name.' })
  @MaxLength(200)
  name?: string;

  /** Left out is left alone; null isn't a list. */
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  aliases?: string[];

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  /** The tags it sits under; empty takes it out from under all of them. */
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  parentIds?: string[];
}
