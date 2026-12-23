import { Module } from '@nestjs/common';
import { NzbgetAdapter } from './nzbget.adapter';
import { SabnzbdAdapter } from './sabnzbd.adapter';

/** The download client: SABnzbd, or NZBGet (see SabnzbdAdapter). */
@Module({
  providers: [SabnzbdAdapter, NzbgetAdapter],
  exports: [SabnzbdAdapter],
})
export class SabnzbdModule {}
