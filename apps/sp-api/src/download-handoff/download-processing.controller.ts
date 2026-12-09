import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  DOWNLOAD_REVIEW_ANSWERS,
  type DownloadReviewAnswer,
} from './download-handoff.model';
import { DownloadDropInService } from './download-drop-in.service';
import { DownloadHandoffService } from './download-handoff.service';
import { DownloadProcessingService } from './download-processing.service';

/** The Processing page: downloads and drop-ins on their way into the library. */
@Controller('api/downloads/processing')
export class DownloadProcessingController {
  constructor(
    private readonly processing: DownloadProcessingService,
    private readonly handoff: DownloadHandoffService,
    private readonly dropIns: DownloadDropInService,
  ) {}

  @Get()
  snapshot() {
    return this.processing.snapshot();
  }

  /** Looks at the drop-in folder now; answers with everything, as GET does. */
  @Post('drop-ins/check')
  @HttpCode(200)
  async checkDropIns() {
    await this.dropIns.checkNow();
    return this.processing.snapshot();
  }

  @Post('drop-ins/:id/retry')
  @HttpCode(200)
  async retryDropIn(@Param('id') id: string) {
    const kept = await this.dropIns.retry(id);
    if (!kept) {
      // Forgotten so it's picked up again: look for it straight away.
      await this.dropIns.checkNow();
    }
    return this.processing.snapshot();
  }

  /** Takes one finished or failed download off the list. */
  @Post('handoffs/:id/clear')
  @HttpCode(200)
  async clearHandoff(@Param('id') id: string) {
    await this.processing.clearHandoffs(id);
    return this.processing.snapshot();
  }

  @Post('drop-ins/:id/clear')
  @HttpCode(200)
  async clearDropIn(@Param('id') id: string) {
    await this.processing.clearDropIns(id);
    return this.processing.snapshot();
  }

  /** Clears every finished and failed download from the list. */
  @Post('clear-history')
  @HttpCode(200)
  async clearHistory() {
    await this.processing.clearHistory();
    return this.processing.snapshot();
  }

  @Post('handoffs/:id/retry')
  @HttpCode(200)
  async retryHandoff(@Param('id') id: string) {
    await this.handoff.retry(id);
    return this.processing.snapshot();
  }

  /** A frame of a download waiting for your answer, from the file itself. */
  @Get('handoffs/:id/frame')
  async handoffFrame(
    @Param('id') id: string,
    @Res() response: Response,
  ): Promise<void> {
    const frame = await this.processing.reviewFrame(id);
    if (!frame) {
      throw new NotFoundException('No frame of this download.');
    }
    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('Content-Length', String(frame.byteLength));
    // Asked for again each time: a file replaced at the same path keeps its
    // address, and the server keeps the frame anyway.
    response.setHeader('Cache-Control', 'private, no-cache');
    response.status(200).end(frame);
  }

  /** Your answer on a download that may be the wrong scene: right, wrong, or wrong and delete it. */
  @Post('handoffs/:id/review')
  @HttpCode(200)
  async reviewHandoff(
    @Param('id') id: string,
    @Body() body: { answer?: unknown },
  ) {
    const answer = body?.answer;
    if (
      typeof answer !== 'string' ||
      !(DOWNLOAD_REVIEW_ANSWERS as readonly string[]).includes(answer)
    ) {
      throw new BadRequestException(
        'Say whether it’s right, wrong, or wrong and to delete it.',
      );
    }
    await this.handoff.review(id, answer as DownloadReviewAnswer);
    return this.processing.snapshot();
  }
}
