import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  DownloadGone,
  DownloadHandoffService,
} from '../download-handoff/download-handoff.service';
import type { ProcessingDto } from '../download-handoff/download-handoff.model';
import { DownloadProcessingService } from '../download-handoff/download-processing.service';
import { FindMissingService } from './find-missing.service';

/**
 * Processing's Try again on a failed download. Here, not with the rest of
 * the Processing page, as it can hand the scene to Find missing.
 */
@Controller('api/downloads/processing')
export class DownloadRetryController {
  constructor(
    private readonly handoff: DownloadHandoffService,
    private readonly processing: DownloadProcessingService,
    private readonly findMissing: FindMissingService,
  ) {}

  @Post('handoffs/:id/retry')
  @HttpCode(200)
  async retryHandoff(@Param('id') id: string): Promise<ProcessingDto> {
    try {
      await this.handoff.retry(id);
      return await this.processing.snapshot();
    } catch (error) {
      // The download client threw the failed download away: there's nothing
      // to watch again, so search its scene for another release instead.
      if (!(error instanceof DownloadGone) || !error.sceneId) {
        throw error;
      }
      const started = new Date();
      const notice = await this.findMissing.searchAgainAfterFailure(
        error.sceneId,
      );
      if (notice === null) {
        // Not on Wanted any more: nothing to search for.
        throw error;
      }
      // Another release is on its way: that one takes this one's place.
      if (await this.handoff.sentSince(error.sceneId, started)) {
        await this.processing.clearHandoffs(id);
      }
      return { ...(await this.processing.snapshot()), notice };
    }
  }
}
