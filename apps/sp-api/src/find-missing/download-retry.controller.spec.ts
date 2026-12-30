import { ConflictException } from '@nestjs/common';
import {
  DownloadGone,
  type DownloadHandoffService,
} from '../download-handoff/download-handoff.service';
import type { DownloadProcessingService } from '../download-handoff/download-processing.service';
import { DownloadRetryController } from './download-retry.controller';
import type { FindMissingService } from './find-missing.service';
import type { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';

describe('DownloadRetryController', () => {
  const handoff = { retry: jest.fn() };
  const processing = {
    snapshot: jest.fn().mockResolvedValue({ handoffs: [] }),
    clearHandoffs: jest.fn().mockResolvedValue(1),
  };
  const findMissing = { searchAgainAfterFailure: jest.fn() };
  const smaller = { retryReplacement: jest.fn().mockResolvedValue('queued') };
  const controller = new DownloadRetryController(
    handoff as unknown as DownloadHandoffService,
    processing as unknown as DownloadProcessingService,
    findMissing as unknown as FindMissingService,
    smaller as unknown as SmallerCopiesService,
  );
  const gone = (sceneId: string | null) =>
    new DownloadGone(
      'SABnzbd doesn’t have this download any more.',
      sceneId,
      'Failed.Release',
    );

  beforeEach(() => jest.clearAllMocks());

  it('watches a download again when its client still has it', async () => {
    handoff.retry.mockResolvedValue({});
    await expect(controller.retryHandoff('h1')).resolves.toEqual({
      handoffs: [],
    });
    expect(handoff.retry).toHaveBeenCalledWith('h1');
    expect(findMissing.searchAgainAfterFailure).not.toHaveBeenCalled();
  });

  it('searches its scene for another release when the client threw it away', async () => {
    handoff.retry.mockRejectedValue(gone('scene-1'));
    findMissing.searchAgainAfterFailure.mockResolvedValue({
      notice: 'Searched again and grabbed another release: Other.Release.',
      handoffId: 'h9',
    });

    await expect(controller.retryHandoff('h1')).resolves.toEqual({
      handoffs: [],
      notice: 'Searched again and grabbed another release: Other.Release.',
    });
    // Leaving out the release that failed.
    expect(findMissing.searchAgainAfterFailure).toHaveBeenCalledWith(
      'scene-1',
      'Failed.Release',
    );
    // This search's download takes the failed one's place on the list.
    expect(processing.clearHandoffs).toHaveBeenCalledWith('h1');
  });

  it('still says what was sent when clearing the failed row fails', async () => {
    handoff.retry.mockRejectedValue(gone('scene-1'));
    findMissing.searchAgainAfterFailure.mockResolvedValue({
      notice: 'Searched again and grabbed another release: Other.Release.',
      handoffId: 'h9',
    });
    processing.clearHandoffs.mockRejectedValueOnce(new Error('database busy'));

    await expect(controller.retryHandoff('h1')).resolves.toEqual(
      expect.objectContaining({
        notice: 'Searched again and grabbed another release: Other.Release.',
      }),
    );
  });

  it('keeps the failed download listed when this search sent nothing', async () => {
    handoff.retry.mockRejectedValue(gone('scene-1'));
    findMissing.searchAgainAfterFailure.mockResolvedValue({
      notice: 'Already searching; give it a moment.',
      handoffId: null,
    });

    await expect(controller.retryHandoff('h1')).resolves.toEqual(
      expect.objectContaining({
        notice: 'Already searching; give it a moment.',
      }),
    );
    expect(processing.clearHandoffs).not.toHaveBeenCalled();
  });

  it('offers picking another release by hand for a scene off Wanted', async () => {
    handoff.retry.mockRejectedValue(
      new DownloadGone(
        'SABnzbd doesn’t have this download any more (a failed download is removed there).',
        'scene-1',
        'Failed.Release',
        'FANSDB',
      ),
    );
    findMissing.searchAgainAfterFailure.mockResolvedValue(null);
    await expect(controller.retryHandoff('h1')).resolves.toEqual({
      handoffs: [],
      notice:
        'SABnzbd doesn’t have this download any more. Pick another release for the scene.',
      pickRelease: { sceneId: 'scene-1', provider: 'FANSDB' },
    });
    expect(processing.clearHandoffs).not.toHaveBeenCalled();
  });

  it('hands a failed Better copies replacement back to Better copies, never a plain download', async () => {
    handoff.retry.mockRejectedValue(
      new DownloadGone(
        'SABnzbd couldn’t download this release (unwanted extension), so trying it again would fail the same way.',
        'scene-1',
        'Failed.Release',
        'STASHDB',
        'stash-7',
      ),
    );
    await expect(controller.retryHandoff('h1')).resolves.toEqual({
      handoffs: [],
      notice:
        'SABnzbd couldn’t download this release. Better copies looks for another copy of this scene on its next search, skipping the release that failed.',
    });
    expect(smaller.retryReplacement).toHaveBeenCalledWith('stash-7');
    expect(findMissing.searchAgainAfterFailure).not.toHaveBeenCalled();
    expect(processing.clearHandoffs).not.toHaveBeenCalled();
  });

  it('says to choose a release in Better copies when it never looked at that scene', async () => {
    handoff.retry.mockRejectedValue(
      new DownloadGone(
        'SABnzbd doesn’t have this download any more.',
        'scene-1',
        'R',
        null,
        'stash-7',
      ),
    );
    smaller.retryReplacement.mockResolvedValueOnce('unchecked');
    await expect(controller.retryHandoff('h1')).resolves.toEqual(
      expect.objectContaining({
        notice: expect.stringContaining(
          'Choose another release for this scene from Better copies',
        ),
      }),
    );
    expect(findMissing.searchAgainAfterFailure).not.toHaveBeenCalled();
  });

  it('promises no search when Better copies’ search would skip the scene', async () => {
    handoff.retry.mockRejectedValue(
      new DownloadGone(
        'SABnzbd doesn’t have this download any more.',
        'scene-1',
        'R',
        null,
        'stash-7',
      ),
    );
    // A release picked by hand for a scene the rules leave alone.
    smaller.retryReplacement.mockResolvedValueOnce('not-searched');
    const result = await controller.retryHandoff('h1');
    expect(result.notice).toBe(
      'SABnzbd doesn’t have this download any more. Choose another release for this scene from Better copies.',
    );
  });

  it('says setting up the search failed, rather than that it never looked', async () => {
    handoff.retry.mockRejectedValue(
      new DownloadGone(
        'SABnzbd doesn’t have this download any more.',
        'scene-1',
        'R',
        null,
        'stash-7',
      ),
    );
    smaller.retryReplacement.mockRejectedValueOnce(
      new Error('database is down'),
    );
    const result = await controller.retryHandoff('h1');
    expect(result.notice).toContain(
      'Couldn’t set Better copies to search again (database is down).',
    );
  });

  it('says it’s gone when the download had no scene', async () => {
    handoff.retry.mockRejectedValue(gone(null));
    await expect(controller.retryHandoff('h1')).rejects.toBeInstanceOf(
      DownloadGone,
    );
    expect(findMissing.searchAgainAfterFailure).not.toHaveBeenCalled();
  });

  it('passes any other failure on', async () => {
    handoff.retry.mockRejectedValue(new ConflictException('Something else.'));
    await expect(controller.retryHandoff('h1')).rejects.toThrow(
      'Something else.',
    );
    expect(findMissing.searchAgainAfterFailure).not.toHaveBeenCalled();
  });
});
