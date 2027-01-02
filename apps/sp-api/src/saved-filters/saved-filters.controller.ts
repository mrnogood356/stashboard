import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  SaveFilterDto,
  SavedFiltersQueryDto,
  type SavedFilterDto,
} from './saved-filters.dto';
import { SavedFiltersService } from './saved-filters.service';

@Controller('api/saved-filters')
export class SavedFiltersController {
  constructor(private readonly savedFilters: SavedFiltersService) {}

  @Get()
  list(@Query() query: SavedFiltersQueryDto): Promise<SavedFilterDto[]> {
    return this.savedFilters.list(query.page);
  }

  /** Saves under the name, replacing one already called that. */
  @Put()
  save(@Body() body: SaveFilterDto): Promise<SavedFilterDto> {
    return this.savedFilters.save(body.page, body.name, body.query);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.savedFilters.remove(id);
  }
}
