import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { StashdbModule } from '../providers/stashdb/stashdb.module';
import { WhisparrModule } from '../providers/whisparr/whisparr.module';
import { RequestsModule } from '../requests/requests.module';
import { MoviesController } from './movies.controller';
import { MoviesService } from './movies.service';

@Module({
  imports: [IntegrationsModule, StashdbModule, WhisparrModule, RequestsModule],
  controllers: [MoviesController],
  providers: [MoviesService],
})
export class MoviesModule {}
