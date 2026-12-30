import { FindMissingController } from './find-missing.controller';
import type { FindMissingService } from './find-missing.service';
import type { QualityProfileService } from './quality-profile.service';
import type { SmallerCopiesService } from '../smaller-copies/smaller-copies.service';

describe('FindMissingController cutoff', () => {
  const problem = {
    id: 9,
    name: 'SD',
    reason: 'lowest' as const,
    scenes: 0,
    wanted: 0,
    isDefault: true,
  };
  function setup(best: Map<string, number> | Error) {
    const profiles = {
      cutoffCheck: jest.fn().mockResolvedValue({
        below: [],
        queued: 0,
        unresolved: 0,
        problems: [problem],
      }),
      queueBelowCutoff: jest.fn().mockResolvedValue(0),
    };
    const smaller = {
      bestRanksByCatalogScene:
        best instanceof Error
          ? jest.fn().mockRejectedValue(best)
          : jest.fn().mockResolvedValue(best),
    };
    const controller = new FindMissingController(
      {} as FindMissingService,
      profiles as unknown as QualityProfileService,
      smaller as unknown as SmallerCopiesService,
    );
    return { controller, profiles };
  }

  it('still gives the profiles’ warnings when Stash’s files can’t be read, and says so', async () => {
    const { controller, profiles } = setup(new Error('Stash is down'));
    await expect(controller.cutoff()).resolves.toMatchObject({
      available: true,
      libraryUnavailable: true,
      problems: [problem],
    });
    expect(profiles.cutoffCheck).toHaveBeenCalledWith(new Map());
  });

  it('says nothing about the library when its files were read', async () => {
    const { controller } = setup(new Map([['a', 3]]));
    const result = await controller.cutoff();
    expect(result.libraryUnavailable).toBeUndefined();
  });

  it('queues nothing when Stash’s files can’t be read', async () => {
    const { controller, profiles } = setup(new Error('Stash is down'));
    await expect(controller.queueCutoff()).rejects.toThrow('Stash is down');
    expect(profiles.queueBelowCutoff).not.toHaveBeenCalled();
  });

  it('says how many went on the list even when the recount after fails', async () => {
    const { controller, profiles } = setup(new Map([['a', 1]]));
    profiles.queueBelowCutoff.mockResolvedValue(3);
    profiles.cutoffCheck.mockRejectedValue(new Error('Whisparr is down'));
    await expect(controller.queueCutoff()).resolves.toMatchObject({
      available: false,
      added: 3,
    });
  });
});
