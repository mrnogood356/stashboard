import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { BrowseNzbpornQueryDto, SendNzbpornReleaseDto } from './nzbporn.dto';
import {
  NzbpornService,
  type NzbpornPageDto,
  type NzbpornSentDto,
  type NzbpornStatusDto,
} from './nzbporn.service';

/** Browse nzbporn. */
@Controller('api/nzbporn')
export class NzbpornController {
  constructor(private readonly nzbporn: NzbpornService) {}

  @Get('status')
  status(): Promise<NzbpornStatusDto> {
    return this.nzbporn.status();
  }

  @Get('releases')
  browse(@Query() query: BrowseNzbpornQueryDto): Promise<NzbpornPageDto> {
    return this.nzbporn.browse({
      query: query.q,
      category: query.category,
      page: query.page,
    });
  }

  @Post('send')
  @HttpCode(200)
  send(@Body() body: SendNzbpornReleaseDto): Promise<NzbpornSentDto> {
    return this.nzbporn.send(body.id);
  }
}
