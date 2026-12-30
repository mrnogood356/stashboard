import { Controller, HttpCode, Logger, Param, Post } from '@nestjs/common';
import {
  DownloadGone,
  DownloadHandoffService,
} from '../download-handoff/download-handoff.service';
import type { ProcessingDto } from '../download-handoff/download-handoff.model';
import { DownloadProcessingService } from '../download-handoff/download-processing.service';
import { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';
import { FindMissingService } from './find-missing.service';

/** A failure's first sentence, without its full stop or its detail. */
function leadOf(message: string): string {
  return message.split(' (')[0].replace(/\.$/, '');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Processing's Try again on a failed download. Here, not with the rest of
 * the Processing page, as it can hand the scene to Find missing.
 */
@Controller('api/downloads/processing')
export class DownloadRetryController {
  private readonly logger = new Logger(DownloadRetryController.name);

  constructor(
    private readonly handoff: DownloadHandoffService,
    private readonly processing: DownloadProcessingService,
    private readonly findMissing: FindMissingService,
    private readonly smaller: SmallerCopiesService,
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
      // A Better copies replacement: another release is Better copies' to
      // find, as a replacement for that library scene. A plain download
      // from here would come in as a second copy, and the old file stay.
      if (error.replacesStashSceneId) {
        const lead = leadOf(error.message);
        const choose =
          'Choose another release for this scene from Better copies.';
        let notice: string;
        try {
          notice =
            (await this.smaller.retryReplacement(
              error.replacesStashSceneId,
            )) === 'queued'
              ? `${lead}. Better copies looks for another copy of this scene on its next search, skipping the release that failed.`
              : `${lead}. ${choose}`;
        } catch (recheckError) {
          notice = `${lead}. Couldn’t set Better copies to search again (${messageOf(recheckError)}). ${choose}`;
        }
        return { ...(await this.processing.snapshot()), notice };
      }
      const result = await this.findMissing.searchAgainAfterFailure(
        error.sceneId,
        error.releaseTitle,
      );
      if (result === null) {
        // Not on Wanted, so Find missing won't search it: pick another
        // release by hand instead.
        return {
          ...(await this.processing.snapshot()),
          notice: `${leadOf(error.message)}. Pick another release for the scene.`,
          pickRelease: { sceneId: error.sceneId, provider: error.provider },
        };
      }
      // This search sent another release: it takes this one's place.
      if (result.handoffId) {
        // Sent either way: a failure here still says what was sent.
        await this.processing
          .clearHandoffs(id)
          .catch((clearError: unknown) =>
            this.logger.warn(
              `Couldn’t clear the failed download after sending another: ${clearError instanceof Error ? clearError.message : String(clearError)}`,
            ),
          );
      }
      return { ...(await this.processing.snapshot()), notice: result.notice };
    }
  }
}
