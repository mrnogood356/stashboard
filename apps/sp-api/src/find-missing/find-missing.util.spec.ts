import type { MatchedProwlarrRelease } from '../downloads/downloads.service';
import {
  gbOf,
  withinSize,
  isPack,
  pickMissingRelease,
  waitAfterMisses,
  type QualityRule,
  resolutionOfHeight,
  upgradeTargetFor,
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

describe('quality by the scene’s Whisparr profile', () => {
  const rule = (
    mode: QualityRule['mode'],
    allowed: QualityRule['allowed'] = ['1080p', '2160p'],
    cutoff: QualityRule['cutoff'] = '1080p',
  ): QualityRule => ({ mode, name: 'HD', allowed, cutoff });
  const releases = [
    release({ guid: 'sd', title: 'Studio.Scene.720p', ageHours: 1 }),
    release({ guid: 'hd', title: 'Studio.Scene.1080p', ageHours: 5 }),
    release({ guid: 'uhd', title: 'Studio.Scene.2160p', ageHours: 9 }),
  ];

  it('takes only what the profile allows, best first', () => {
    expect(
      pickMissingRelease(releases, () => false, { quality: rule('profile') })
        ?.guid,
    ).toBe('uhd');
    expect(
      pickMissingRelease(releases.slice(0, 1), () => false, {
        quality: rule('profile'),
      }),
    ).toBeNull();
  });

  it('takes a release that doesn’t say its quality only if the profile allows Unknown', () => {
    const plain = [release({ guid: 'plain', title: 'Studio.Scene' })];
    expect(
      pickMissingRelease(plain, () => false, { quality: rule('profile') }),
    ).toBeNull();
    expect(
      pickMissingRelease(plain, () => false, {
        quality: rule('profile', ['1080p', null]),
      })?.guid,
    ).toBe('plain');
  });

  it('in upgrade mode takes one at the cutoff if there is, else anything to upgrade later', () => {
    expect(
      pickMissingRelease(releases, () => false, { quality: rule('upgrade') })
        ?.guid,
    ).toBe('uhd');
    const low = pickMissingRelease(releases.slice(0, 1), () => false, {
      quality: rule('upgrade'),
    });
    expect(low?.guid).toBe('sd');
    expect(upgradeTargetFor(rule('upgrade'), low!.title)).toBe('1080p');
    expect(upgradeTargetFor(rule('upgrade'), 'Studio.Scene.2160p')).toBeNull();
    expect(upgradeTargetFor(rule('profile'), 'Studio.Scene.720p')).toBeNull();
  });

  it('in upgrade mode with nothing the profile allows, takes the best picture, not the newest', () => {
    const only4k = rule('upgrade', ['2160p'], '2160p');
    const picked = pickMissingRelease(
      [
        release({ guid: 'sd', title: 'Studio.Scene.720p', ageHours: 1 }),
        release({ guid: 'hd', title: 'Studio.Scene.1080p', ageHours: 5 }),
      ],
      () => false,
      { quality: only4k },
    );
    expect(picked?.guid).toBe('hd');
  });

  it('reads Whisparr’s picture heights as resolutions', () => {
    expect([2160, 1080, 720, 576, 480, 0].map(resolutionOfHeight)).toEqual([
      '2160p',
      '1080p',
      '720p',
      '480p',
      '480p',
      null,
    ]);
  });
});
