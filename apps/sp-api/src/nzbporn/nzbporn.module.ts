import { Module } from '@nestjs/common';
import { DownloadHandoffModule } from '../download-handoff/download-handoff.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NzbpornModule as NzbpornProviderModule } from '../providers/nzbporn/nzbporn.module';
import { PrdbModule } from '../providers/prdb/prdb.module';
import { NzbpornController } from './nzbporn.controller';
import { NzbpornService } from './nzbporn.service';

@Module({
  imports: [
    IntegrationsModule,
    NzbpornProviderModule,
    PrdbModule,
    DownloadHandoffModule,
  ],
  controllers: [NzbpornController],
  providers: [NzbpornService],
})
export class NzbpornBrowseModule {}
