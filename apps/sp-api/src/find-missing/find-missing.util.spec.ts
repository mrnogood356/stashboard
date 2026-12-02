import type { MatchedProwlarrRelease } from '../downloads/downloads.service';
import {
  gbPerHour,
  withinSize,
  pickMissingRelease,
  waitAfterMisses,
} from './find-missing.util';

const DAY = 24 * 60 * 60_000;

function release(
  overrides: Partial<MatchedProwlarrRelease> = {},
): MatchedProwlarrRelease {
  return {
    guid: 'g',
    indexerId: 1,
    indexer: 'NZB',
    title: 'Studio.Scene.1080p',
    size: 1000,
    protocol: 'usenet',
    seeders: null,
    leechers: null,
    ageHours: 10,
    publishDate: null,
    infoUrl: null,
    match: { strength: 'strong', matched: ['title'] },
    ...overrides,
  };
}

describe('waitAfterMisses', () => {
  it('waits a day, three days, a week, then a month', () => {
    expect([1, 2, 3, 4, 9].map(waitAfterMisses)).toEqual([
      DAY,
      3 * DAY,
      7 * DAY,
      30 * DAY,
      30 * DAY,
    ]);
  });
});

describe('pickMissingRelease', () => {
  const none = () => false;

  it('takes only strong matches on usenet', () => {
    expect(
      pickMissingRelease(
        [
          release({
            guid: 'p',
            match: { strength: 'partial', matched: [] } as never,
          }),
          release({ guid: 't', protocol: 'torrent' }),
          release({ guid: 'n', match: null }),
        ],
        none,
      ),
    ).toBeNull();
  });

  it('leaves out ones that failed, were the wrong scene or were skipped', () => {
    const picked = pickMissingRelease(
      [
        release({ guid: 'a', failedBefore: 'broken' }),
        release({ guid: 'b', title: 'Skipped' }),
        release({ guid: 'c', title: 'Fine' }),
      ],
      (candidate) => candidate.title === 'Skipped',
    );
    expect(picked?.guid).toBe('c');
  });

  it('prefers the newest post, then the largest', () => {
    const picked = pickMissingRelease(
      [
        release({ guid: 'old', ageHours: 500, size: 9000 }),
        release({ guid: 'small', ageHours: 5, size: 100 }),
        release({ guid: 'big', ageHours: 5, size: 800 }),
      ],
      none,
    );
    expect(picked?.guid).toBe('big');
  });
});

describe('size limits', () => {
  const GB = 1024 ** 3;
  it('measures GB per hour of the scene', () => {
    expect(gbPerHour(2 * GB, 1800)).toBe(4);
    expect(gbPerHour(2 * GB, null)).toBeNull();
    expect(gbPerHour(null, 1800)).toBeNull();
  });

  it('keeps a release within the limits, and any when none are set', () => {
    const limits = { minGbPerHour: 1, maxGbPerHour: 4 };
    expect(withinSize({ size: 1 * GB }, 1800, limits)).toBe(true);
    expect(withinSize({ size: 3 * GB }, 1800, limits)).toBe(false);
    expect(withinSize({ size: 0.4 * GB }, 1800, limits)).toBe(false);
    // Unknown length with limits set: not taken.
    expect(withinSize({ size: 1 * GB }, null, limits)).toBe(false);
    expect(
      withinSize({ size: 99 * GB }, null, {
        minGbPerHour: null,
        maxGbPerHour: null,
      }),
    ).toBe(true);
  });
});
