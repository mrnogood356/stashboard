import { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';
import {
  QualityProfileService,
  type CutoffCheck,
  type CutoffProblem,
} from './quality-profile.service';
import type { Target } from '../smaller-copies/smaller-copies.util';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  FindMissingService,
  type FindMissingDto,
  type FindMissingSettingsInput,
} from './find-missing.service';
import {
  type FindMissingGrabDto,
  type FindMissingGrabFilter,
  GRAB_FILTERS,
} from './find-missing-activity';
import { QUALITY_MODES, type QualityMode } from './find-missing.util';

const toNumberOrNull = ({ value }: { value: unknown }) =>
  value === null || value === '' || value === undefined ? null : Number(value);

export class FindMissingSettingsDto implements FindMissingSettingsInput {
  @IsBoolean()
  enabled!: boolean;

  @IsBoolean()
  autoGrab!: boolean;

  @IsInt()
  @Min(1)
  @Max(30)
  scenesPerHour!: number;

  @IsInt()
  @Min(1)
  @Max(10)
  maxOnTheWay!: number;

  @Transform(toNumberOrNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  activeFromHour!: number | null;

  @Transform(toNumberOrNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  activeToHour!: number | null;

  @Transform(toNumberOrNull)
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(500)
  minGb?: number | null;

  @Transform(toNumberOrNull)
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(500)
  maxGb?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timeZone?: string | null;

  /** By the scene's Whisparr quality profile; left out: kept as it is. */
  @IsOptional()
  @IsIn(QUALITY_MODES)
  quality?: QualityMode;
}

export class FindMissingGrabsQueryDto {
  @IsOptional()
  @IsIn(GRAB_FILTERS)
  filter?: FindMissingGrabFilter;

  /** The download the page starts after. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  after?: string;
}

/** How the library stands against each scene's quality profile cutoff. */
export interface CutoffCheckDto {
  /** False when Whisparr isn't set up. */
  available: boolean;
  /** Scenes below their cutoff, not on the upgrade list yet. */
  below: number;
  /** The same, by the resolution they'd be upgraded to. */
  byTarget: Partial<Record<Target, number>>;
  /** Library scenes already on the upgrade list. */
  queued: number;
  /** Library scenes left out: their profile couldn't be read from Whisparr. */
  unresolved: number;
  problems: CutoffProblem[];
  /** After Queue: how many went on the list. */
  added?: number;
  /** Stash's files couldn't be read: the counts are missing, not zero. */
  libraryUnavailable?: boolean;
}

function cutoffDtoOf(check: CutoffCheck | null): CutoffCheckDto {
  if (!check) {
    return {
      available: false,
      below: 0,
      byTarget: {},
      queued: 0,
      unresolved: 0,
      problems: [],
    };
  }
  const byTarget: Partial<Record<Target, number>> = {};
  for (const { target } of check.below) {
    byTarget[target] = (byTarget[target] ?? 0) + 1;
  }
  return {
    available: true,
    below: check.below.length,
    byTarget,
    queued: check.queued,
    unresolved: check.unresolved,
    problems: check.problems,
  };
}

/** Wanted → Find missing. */
@Controller('api/find-missing')
export class FindMissingController {
  constructor(
    private readonly findMissing: FindMissingService,
    private readonly profiles: QualityProfileService,
    private readonly smaller: SmallerCopiesService,
  ) {}

  /** Library scenes below their Whisparr profile's cutoff, and profiles with nothing to upgrade to. */
  @Get('cutoff')
  async cutoff(): Promise<CutoffCheckDto> {
    // Stash can't be read: the profiles' warnings still can, so they're
    // given, and the library's counts said to be missing (not zero).
    const best = await this.smaller.bestRanksByCatalogScene().catch(() => null);
    const dto = cutoffDtoOf(
      await this.profiles.cutoffCheck(best ?? new Map<string, number>()),
    );
    return best === null && dto.available
      ? { ...dto, libraryUnavailable: true }
      : dto;
  }

  /** Puts every library scene below its profile's cutoff on Better copies' upgrade list. */
  @Post('cutoff/queue')
  @HttpCode(200)
  async queueCutoff(): Promise<CutoffCheckDto> {
    const best = await this.smaller.bestRanksByCatalogScene();
    const added = await this.profiles.queueBelowCutoff(best);
    // They're on the list now: a recount that fails (Whisparr went) mustn't
    // read as the queue failing. Its counts are said to be missing instead.
    const recount = await this.profiles.cutoffCheck(best).catch(() => null);
    return { ...cutoffDtoOf(recount), added: added ?? 0 };
  }

  @Get()
  status(): Promise<FindMissingDto> {
    return this.findMissing.status();
  }

  /** Older downloads it grabbed, under one filter: Show more under Grabbed. */
  @Get('grabs')
  grabs(
    @Query() query: FindMissingGrabsQueryDto,
  ): Promise<{ grabs: FindMissingGrabDto[]; next: string | null }> {
    return this.findMissing.moreGrabs(
      query.filter ?? 'all',
      query.after ?? null,
    );
  }

  @Put()
  save(@Body() body: FindMissingSettingsDto): Promise<FindMissingDto> {
    return this.findMissing.saveSettings(body);
  }

  /** Searches the next scene due now. */
  @Post('search')
  @HttpCode(200)
  search(): Promise<FindMissingDto> {
    return this.findMissing.searchNow();
  }

  /** Searches one wanted scene now: Wanted's Search button. */
  @Post('scenes/:sceneId/search')
  @HttpCode(200)
  searchScene(@Param('sceneId') sceneId: string): Promise<FindMissingDto> {
    return this.findMissing.searchScene(sceneId);
  }

  /** Searches a catalog's wanted scenes one after another: Search all. */
  @Post('catalogs/:provider/search')
  @HttpCode(200)
  searchCatalog(@Param('provider') provider: string): Promise<FindMissingDto> {
    return this.findMissing.searchCatalog(provider);
  }

  /** Searches every failed download's scene again: Processing's Search again for all. */
  @Post('failed/search')
  @HttpCode(200)
  searchFailed(): Promise<FindMissingDto> {
    return this.findMissing.searchFailedAgain();
  }

  /** Grabs the match listed for a scene. */
  @Post('scenes/:sceneId/grab')
  @HttpCode(200)
  grab(@Param('sceneId') sceneId: string): Promise<FindMissingDto> {
    return this.findMissing.grab(sceneId);
  }

  /** Not the scene: leaves that release out from now on. */
  @Post('scenes/:sceneId/skip')
  @HttpCode(200)
  skip(@Param('sceneId') sceneId: string): Promise<FindMissingDto> {
    return this.findMissing.skip(sceneId);
  }
}
