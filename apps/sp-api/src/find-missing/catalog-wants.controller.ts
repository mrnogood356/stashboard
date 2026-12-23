import { Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import {
  CatalogWantsService,
  type CatalogWantDto,
  type CatalogWantStatusDto,
} from './catalog-wants.service';

/**
 * Scenes wanted from a catalog Whisparr doesn't know (FansDB, ThePornDB,
 * JavStash), searched by Find missing.
 */
@Controller('api/catalog-wants')
export class CatalogWantsController {
  constructor(private readonly wants: CatalogWantsService) {}

  @Get()
  list(): Promise<CatalogWantDto[]> {
    return this.wants.list();
  }

  @Get(':provider/:sceneId')
  status(
    @Param('provider') provider: string,
    @Param('sceneId') sceneId: string,
  ): Promise<CatalogWantStatusDto> {
    return this.wants.status(provider, sceneId);
  }

  @Put(':provider/:sceneId')
  add(
    @Param('provider') provider: string,
    @Param('sceneId') sceneId: string,
  ): Promise<CatalogWantDto> {
    return this.wants.add(provider, sceneId);
  }

  @Delete(':provider/:sceneId')
  @HttpCode(204)
  async remove(
    @Param('provider') provider: string,
    @Param('sceneId') sceneId: string,
  ): Promise<void> {
    await this.wants.remove(provider, sceneId);
  }
}
