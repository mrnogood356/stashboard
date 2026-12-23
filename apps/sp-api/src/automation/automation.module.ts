import { MovieFolderModule } from '../movies/movie-folder.module';
import { Module } from '@nestjs/common';
import { IndexingModule } from '../indexing/indexing.module';
import { MoviesModule } from '../movies/movies.module';
import { OrganizerModule } from '../organizer/organizer.module';
import { StashModule } from '../providers/stash/stash.module';
import {
  AutomationController,
  AutomationWebhookController,
} from './automation.controller';
import { AutomationService } from './automation.service';

@Module({
  imports: [
    StashModule,
    IndexingModule,
    OrganizerModule,
    MoviesModule,
    MovieFolderModule,
  ],
  controllers: [AutomationController, AutomationWebhookController],
  providers: [AutomationService],
  exports: [AutomationService],
})
export class AutomationModule {}
