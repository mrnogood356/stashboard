import { Module } from '@nestjs/common';
import { WhisparrModule } from '../providers/whisparr/whisparr.module';
import { MovieFolderService } from './movie-folder';

/** Where Whisparr keeps its movies: what tells a movie's file from a scene's. */
@Module({
  imports: [WhisparrModule],
  providers: [MovieFolderService],
  exports: [MovieFolderService],
})
export class MovieFolderModule {}
