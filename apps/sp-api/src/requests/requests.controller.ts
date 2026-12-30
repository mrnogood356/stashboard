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
import {
  BulkSceneRequestDto,
  type BulkSceneRequestResultDto,
} from './dto/bulk-request.dto';
import { GrabReleaseDto } from './dto/grab-release.dto';
import { OwnedCopiesDto, OwnedCopiesQueryDto } from './dto/owned-copies.dto';
import { RequestOptionsDto } from './dto/request-options.dto';
import {
  type RequestSettingsResponse,
  type RequestSettingsWithProfilesResponse,
  UpdateRequestSettingsDto,
} from './dto/request-settings.dto';
import { RequestSettingsService } from './request-settings.service';
import { SubmitSceneRequestDto } from './dto/submit-scene-request.dto';
import { SubmitSceneRequestResponseDto } from './dto/submit-scene-request-response.dto';
import { OwnedCopiesService } from './owned-copies.service';
import { RequestsService } from './requests.service';

@Controller('api/requests')
export class RequestsController {
  constructor(
    private readonly requestsService: RequestsService,
    private readonly ownedCopiesService: OwnedCopiesService,
    private readonly requestSettings: RequestSettingsService,
  ) {}

  /** Settings → Integrations → Whisparr: the quality profile requests start from. */
  @Get('settings')
  getSettings(): Promise<RequestSettingsWithProfilesResponse> {
    return this.requestsService.getRequestSettings();
  }

  @Put('settings')
  updateSettings(
    @Body() body: UpdateRequestSettingsDto,
  ): Promise<RequestSettingsResponse> {
    return this.requestSettings.update(body);
  }

  /**
   * Copies you likely already have, checked before a request or a download.
   * Never fails: an empty list just means no warning.
   */
  @Get(':stashId/owned')
  getOwnedCopies(
    @Param('stashId') stashId: string,
    @Query() query: OwnedCopiesQueryDto,
  ): Promise<OwnedCopiesDto> {
    return this.ownedCopiesService.findOwnedCopies(stashId, query.provider);
  }

  @Get(':stashId/options')
  getRequestOptions(
    @Param('stashId') stashId: string,
  ): Promise<RequestOptionsDto> {
    return this.requestsService.getRequestOptions(stashId);
  }

  @Get(':stashId/releases')
  getReleases(@Param('stashId') stashId: string) {
    return this.requestsService.getReleases(stashId);
  }

  @Post(':stashId/releases')
  grabRelease(@Param('stashId') stashId: string, @Body() body: GrabReleaseDto) {
    return this.requestsService.grabRelease(stashId, {
      guid: body.guid,
      indexerId: body.indexerId,
    });
  }

  /** Browse → Select: requests every scene picked, with the request sheet's defaults. */
  @Post('bulk')
  @HttpCode(200)
  submitBulkRequests(
    @Body() payload: BulkSceneRequestDto,
  ): Promise<BulkSceneRequestResultDto> {
    return this.requestsService.submitBulkRequests(payload.stashIds);
  }

  @Post(':stashId')
  submitSceneRequest(
    @Param('stashId') stashId: string,
    @Body() payload: SubmitSceneRequestDto,
  ): Promise<SubmitSceneRequestResponseDto> {
    return this.requestsService.submitSceneRequest(stashId, payload);
  }
}
