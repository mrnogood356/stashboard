import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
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

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timeZone?: string | null;
}

/** Wanted → Find missing. */
@Controller('api/find-missing')
export class FindMissingController {
  constructor(private readonly findMissing: FindMissingService) {}

  @Get()
  status(): Promise<FindMissingDto> {
    return this.findMissing.status();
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
