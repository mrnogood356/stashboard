import { Module } from '@nestjs/common';
import { PrdbAdapter } from './prdb.adapter';

@Module({
  providers: [PrdbAdapter],
  exports: [PrdbAdapter],
})
export class PrdbModule {}
