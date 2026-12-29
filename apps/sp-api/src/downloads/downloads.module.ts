import { Module } from '@nestjs/common';
import { DownloadHandoffModule } from '../download-handoff/download-handoff.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProwlarrModule } from '../providers/prowlarr/prowlarr.module';
import { StashdbModule } from '../providers/stashdb/stashdb.module';
import { DownloadsController } from './downloads.controller';
import { DownloadsService } from './downloads.service';
import { StashModule } from '../providers/stash/stash.module';
import { SmallerCopiesController } from '../smaller-copies/smaller-copies.controller';
import { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';
import { FindMissingController } from '../find-missing/find-missing.controller';
import { FindMissingService } from '../find-missing/find-missing.service';
import { CatalogWantsController } from '../find-missing/catalog-wants.controller';
import { CatalogWantsService } from '../find-missing/catalog-wants.service';
import { DownloadRetryController } from '../find-missing/download-retry.controller';
import { QualityProfileService } from '../find-missing/quality-profile.service';
import { WhisparrModule } from '../providers/whisparr/whisparr.module';

@Module({
  imports: [
    IntegrationsModule,
    ProwlarrModule,
    StashdbModule,
    DownloadHandoffModule,
    StashModule,
    WhisparrModule,
  ],
  controllers: [
    DownloadsController,
    SmallerCopiesController,
    FindMissingController,
    CatalogWantsController,
    DownloadRetryController,
  ],
  providers: [
    DownloadsService,
    SmallerCopiesService,
    FindMissingService,
    CatalogWantsService,
    QualityProfileService,
  ],
  exports: [SmallerCopiesService, CatalogWantsService, FindMissingService],
})
export class DownloadsModule {}
