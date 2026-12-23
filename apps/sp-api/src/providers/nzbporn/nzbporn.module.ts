import { Module } from '@nestjs/common';
import { NzbpornAdapter } from './nzbporn.adapter';

@Module({
  providers: [NzbpornAdapter],
  exports: [NzbpornAdapter],
})
export class NzbpornModule {}
