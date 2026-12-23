import { Module } from '@nestjs/common';
import { MovieFolderModule } from '../movies/movie-folder.module';
import { PrismaModule } from '../prisma/prisma.module';
import { LibraryController } from './library.controller';
import { LibrarySceneQueryService } from './library-scene-query.service';
import { LibraryService } from './library.service';

@Module({
  imports: [PrismaModule, MovieFolderModule],
  controllers: [LibraryController],
  providers: [LibraryService, LibrarySceneQueryService],
  exports: [LibraryService],
})
export class LibraryModule {}
