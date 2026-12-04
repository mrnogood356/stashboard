import type { MatchedProwlarrRelease } from '../downloads/downloads.service';
import {
  gbOf,
  withinSize,
  isPack,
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
  it('measures a release in GB', () => {
    expect(gbOf(2 * GB)).toBe(2);
    expect(gbOf(null)).toBeNull();
    expect(gbOf(0)).toBeNull();
  });

  it('keeps a release within the limits, and any when none are set', () => {
    const limits = { minGb: 0.5, maxGb: 6 };
    expect(withinSize({ size: 6 * GB }, limits)).toBe(true);
    expect(withinSize({ size: 6.1 * GB }, limits)).toBe(false);
    expect(withinSize({ size: 0.4 * GB }, limits)).toBe(false);
    // A size not known with limits set: not taken.
    expect(withinSize({ size: null }, limits)).toBe(false);
    expect(withinSize({ size: 99 * GB }, {})).toBe(true);
  });
});

describe('isPack', () => {
  it('knows packs and site rips', () => {
    for (const title of [
      'DreddXXX.OF.PART.1,.2024.MegaPACK.by.SoreForDays..OF.DreddXXX.24.Sasha.Beart.Anal.',
      'Logan.Long.MegaFuckPack.Part.57.ODE.TrueAnal.Inside.Isabel.Moon.s.Ass-logan.ODE.720p',
      'Tru Kait pack.Alex Legend,Tommy Wood,Tru Kait - Horny Girl Gets Creampied  07.23.20.720p',
      'SisLovesMe-TeamSkeet-2017-SiteRip--AniBros.sislovesme.17.12.26.sarah.banks',
      'AnalVids.April.2024.HD.WEB.DL.Part.1.of.2.Anna.De.Ville.extreme.anal',
      'TeamSkeet.2017.Site-Rip.1080p',
      'TeamSkeet.2017.Site.Rip.1080p',
    ]) {
      expect(isPack(title)).toBe(true);
    }
  });

  it('leaves single scenes alone', () => {
    for (const title of [
      'EvilAngel.26.06.26.Dragon.Fruit.And.Lexi.Star.XXX.720p.MP4-P2P',
      'OnlyFans.2026.Skylar.Snow.Pt.4.Anal.Squirt.Getting.Wet.Holes.Fucked.XXX.720p',
      'Kiittenymph.Petite.Tattooed.Teen.Anal.Sex.Tape.1080p.XXX',
      'Studio.26.12.01.My.Backpack.1080p',
      'Studio.26.12.01.Sixpack.And.Wolfpack.Unpack.1080p',
      'Studio.26.12.01.Website.Rip.Curl.1080p',
    ]) {
      expect(isPack(title)).toBe(false);
    }
  });
});
