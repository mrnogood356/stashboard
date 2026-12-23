import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { StashModule } from '../providers/stash/stash.module';
import { StashdbModule } from '../providers/stashdb/stashdb.module';
import { WhisparrModule } from '../providers/whisparr/whisparr.module';
import { RequestsModule } from '../requests/requests.module';
import { MovieFolderModule } from './movie-folder.module';
import { MoviesController } from './movies.controller';
import { MovieGroupsService } from './movie-groups.service';
import { MoviesService } from './movies.service';

@Module({
  imports: [
    IntegrationsModule,
    StashModule,
    StashdbModule,
    WhisparrModule,
    RequestsModule,
    MovieFolderModule,
  ],
  controllers: [MoviesController],
  providers: [MoviesService, MovieGroupsService],
  exports: [MovieGroupsService],
})
export class MoviesModule {}
