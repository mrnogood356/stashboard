import { matchRelease, ReleaseMatchScene } from './release-match.util';

describe('matchRelease', () => {
  const scene: ReleaseMatchScene = {
    title: 'Sunset Rendezvous by the Pool',
    studio: 'Brazzers Exxtra',
    releaseDate: '2024-03-15',
    performers: ['Jane Doe', 'Ann Smith'],
  };

  it('is only partial when just the studio and date match: another scene from that day fits too', () => {
    expect(
      matchRelease('BrazzersExxtra.24.03.15.Some.Other.Words.XXX.1080p', scene),
    ).toEqual({ strength: 'partial', matched: ['studio', 'date'] });
    // The same studio and day, a different performer: not this scene.
    expect(
      matchRelease('EvilAngel.25.03.19.Khloe.Kingsley.XXX.1080p.MP4-WRB', {
        title: 'Metal Ass Fuck',
        studio: 'Evil Angel',
        releaseDate: '2025-03-19',
        performers: ['Sabien DeMonia', 'Morea Black'],
      })?.strength,
    ).toBe('partial');
  });

  it('is strong when the release has the scene code, as JAV releases do', () => {
    const jav: ReleaseMatchScene = {
      title: 'A long translated title',
      studio: 'S1 NO.1 STYLE',
      releaseDate: '2024-03-15',
      performers: ['Some Actress'],
      code: 'SSIS-123',
    };
    expect(matchRelease('SSIS-123.1080p.mp4', jav)).toEqual({
      strength: 'strong',
      matched: ['scene code'],
    });
    expect(matchRelease('[FHD] ssis123 uncensored', jav)?.strength).toBe(
      'strong',
    );
    // Another number from the same label is another scene.
    expect(matchRelease('SSIS-1234.1080p.mp4', jav)?.strength).toBe('weak');
  });

  it('doesn’t call a release strong on its code alone when it’s dated another day', () => {
    const coded: ReleaseMatchScene = {
      title: 'Sunset Rendezvous by the Pool',
      studio: 'Brazzers Exxtra',
      releaseDate: '2024-03-15',
      performers: ['Jane Doe'],
      code: 'AB12',
    };
    expect(
      matchRelease('OtherStudio.22.06.01.AB12.Something.1080p', coded)
        ?.strength,
    ).not.toBe('strong');
    // The same code on the scene's own day still is.
    expect(matchRelease('OtherStudio.24.03.15.AB12.1080p', coded)).toEqual({
      strength: 'strong',
      matched: ['scene code'],
    });
  });

  it('matches a code written with or without its dash, either way round', () => {
    const jav: ReleaseMatchScene = {
      title: null,
      studio: null,
      releaseDate: null,
      performers: [],
      code: 'SSIS123',
    };
    expect(matchRelease('SSIS-123.1080p.mp4', jav)?.strength).toBe('strong');
    expect(matchRelease('ssis123.mp4', jav)?.strength).toBe('strong');
    expect(matchRelease('SSIS-1234.1080p.mp4', jav)?.strength).not.toBe(
      'strong',
    );
    // Another label, or another release of the number, isn't this scene.
    for (const other of ['XSSIS-123.mp4', 'SSIS-123A.mp4', 'ab1ssis123.mp4']) {
      expect(matchRelease(other, jav)?.matched ?? []).not.toContain(
        'scene code',
      );
    }
  });

  it("doesn't count a bare number as a code", () => {
    expect(
      matchRelease('Release 12345 1080p', { ...scene, code: '12345' })?.matched,
    ).not.toContain('scene code');
  });

  it('is strong when the studio and date match and a performer is named', () => {
    expect(
      matchRelease('EvilAngel.25.03.19.Sabien.DeMonia.XXX.1080p.MP4-WRB', {
        title: 'Metal Ass Fuck',
        studio: 'Evil Angel',
        releaseDate: '2025-03-19',
        performers: ['Sabien DeMonia', 'Morea Black'],
      }),
    ).toEqual({ strength: 'strong', matched: ['studio', 'date', 'performer'] });
  });

  it('is strong for a performer and the title, without the studio', () => {
    expect(
      matchRelease('Jane Doe - Sunset Rendezvous by the Pool [2160p]', scene),
    ).toEqual({ strength: 'strong', matched: ['performer', 'title'] });
  });

  it('reads full-year and day-first dates', () => {
    for (const release of [
      'Brazzers Exxtra 2024-03-15 Jane Doe 1080p',
      'Brazzers Exxtra 15.03.2024 Jane Doe 1080p',
    ]) {
      const match = matchRelease(release, scene);
      expect(match?.strength).toBe('strong');
      expect(match?.matched).toContain('date');
    }
  });

  it('doesn’t count a performer’s name as the title', () => {
    // A scene called just "Jenna Ivory": another of her scenes isn't it.
    expect(
      matchRelease('The.Seduction.Of.Jenna.Ivory.XXX.1080p.WEBRip.MP4-OHRLY', {
        title: 'Jenna Ivory',
        studio: null,
        releaseDate: null,
        performers: ['Jenna Ivory'],
      }),
    ).toEqual({ strength: 'partial', matched: ['performer'] });
    // Nor run together as one word.
    expect(
      matchRelease('JennaIvory.Other.Scene.1080p', {
        title: 'JennaIvory',
        studio: null,
        releaseDate: null,
        performers: ['Jenna Ivory'],
      }),
    ).toEqual({ strength: 'partial', matched: ['performer'] });
    // The title's own words still count.
    expect(
      matchRelease('Jenna.Ivory.Sunset.Rendezvous.1080p', {
        title: 'Jenna Ivory Sunset Rendezvous',
        studio: null,
        releaseDate: null,
        performers: ['Jenna Ivory'],
      }),
    ).toEqual({ strength: 'strong', matched: ['performer', 'title'] });
  });

  it('doesn’t count the studio’s name as the title', () => {
    expect(
      matchRelease('Evil.Angel.25.03.19.Khloe.Kingsley.XXX.1080p', {
        title: 'Angel',
        studio: 'Evil Angel',
        releaseDate: '2025-03-19',
        performers: ['Sabien DeMonia'],
      }),
    ).toEqual({ strength: 'partial', matched: ['studio', 'date'] });
  });

  it('is partial with only one thing in common besides the studio', () => {
    expect(matchRelease('Ann.Smith.Compilation.XXX.720p', scene)).toEqual({
      strength: 'partial',
      matched: ['performer'],
    });
  });

  it('is weak with only the studio, or nothing, in common', () => {
    expect(
      matchRelease('BrazzersExxtra.Best.Of.2023.XXX.1080p', scene)?.strength,
    ).toBe('weak');
    expect(matchRelease('Random.Movie.2019.1080p.WEB', scene)).toEqual({
      strength: 'weak',
      matched: [],
    });
  });

  it('is weak when the name has another date, even from the same studio', () => {
    expect(
      matchRelease('BrazzersExxtra.24.05.02.Jane.Doe.XXX.1080p', scene),
    ).toEqual({ strength: 'weak', matched: ['studio', 'performer'] });
  });

  it('does not match a performer on a first name alone', () => {
    expect(matchRelease('Jane.Rides.Again.XXX', scene)?.matched).not.toContain(
      'performer',
    );
  });

  it('cannot say when nothing is known about the scene', () => {
    expect(
      matchRelease('Anything.XXX', {
        title: null,
        studio: null,
        releaseDate: null,
        performers: [],
      }),
    ).toBeNull();
  });

  it('doesn’t take a short title in front of the date for another studio', () => {
    expect(
      matchRelease('Sunset.Rendezvous.24.03.15.Jane.Doe.1080p', {
        title: 'Sunset Rendezvous',
        studio: 'Brazzers',
        releaseDate: '2024-03-15',
        performers: ['Jane Doe'],
      })?.strength,
    ).toBe('strong');
    // Stopwords in the title are still the title.
    expect(
      matchRelease('The.Sunset.24.03.15.Jane.Doe.1080p', {
        title: 'The Sunset',
        studio: 'Brazzers',
        releaseDate: '2024-03-15',
        performers: ['Jane Doe'],
      })?.strength,
    ).toBe('strong');
  });

  it('calls another studio’s scene with the same performer on the same day weak', () => {
    const scene = {
      title: 'Maddie Wren’s Red-Lingerie Anal Escapade',
      studio: 'Bang! Surprise',
      releaseDate: '2026-10-21',
      performers: ['Maddie Wren'],
    };
    expect(
      matchRelease('TrueAnal.26.10.21.Maddie.Wren.XXX.1080p.MP4-NBQ', scene)
        ?.strength,
    ).toBe('weak');
    expect(
      matchRelease(
        'Bang.Surprise.26.10.21.Maddie.Wren.XXX.1080p.MP4-WRB',
        scene,
      )?.strength,
    ).toBe('strong');
    // Written together, or shortened, it's still the studio.
    expect(
      matchRelease('BangSurprise.26.10.21.Maddie.Wren.XXX.1080p', scene)
        ?.strength,
    ).toBe('strong');
    // Day first, the same as year first.
    expect(
      matchRelease('TrueAnal.21.10.2026.Maddie.Wren.XXX.1080p', scene)
        ?.strength,
    ).toBe('weak');
    // The performer in front of the date isn't another studio.
    expect(
      matchRelease('Maddie.Wren.26.10.21.XXX.1080p', scene)?.strength,
    ).toBe('strong');
    // No studio in front of the date: nothing to go on either way.
    expect(
      matchRelease(
        'Maddie.Wren.Red.Lingerie.Anal.Escapade.26.10.21.1080p',
        scene,
      )?.strength,
    ).toBe('strong');
  });

  it('is only partial for a performer and the studio: they made many scenes there', () => {
    // Another of her OnlyFans videos.
    expect(
      matchRelease('OnlyFans.2025.Kelsey.Grey.And.BaddiesOnlyPov.XXX.2160p', {
        title: 'Alex Blair comes to visit for pt 2 and I use all her holes',
        studio: 'OnlyFans',
        releaseDate: '2025-04-02',
        performers: ['Kelsey Grey', 'Alex Blair'],
      })?.strength,
    ).toBe('partial');
  });

  it('doesn’t count a performer whose name is the studio’s', () => {
    // Lancelot is in every Lancelot Styles scene: this is Heily Millek’s.
    expect(
      matchRelease(
        'PornBox.Lancelot.Styles.Evolution.Destroying.the.fiery.ass.of.the.beautiful.Heily.Millek.Ls.26.11.04.1080p',
        {
          title:
            'Opening the hole of the ass of the small and hot Lisa Rouse Ls in a face to face encounter',
          studio: 'Lancelot Styles Evolution',
          releaseDate: '2026-11-04',
          performers: ['Lisa Rouse', 'Lancelot'],
        },
      )?.strength,
    ).toBe('partial');
  });

  it('wants all of the title when its only performer is the studio’s', () => {
    const lancelot = {
      title: 'Sunset Rendezvous Pool',
      studio: 'Lancelot Styles',
      releaseDate: null,
      performers: ['Lancelot'],
    };
    expect(
      matchRelease('Lancelot.Styles.Sunset.Rendezvous.Garden.1080p', lancelot)
        ?.strength,
    ).not.toBe('strong');
    expect(
      matchRelease('Lancelot.Styles.Sunset.Rendezvous.Pool.1080p', lancelot)
        ?.strength,
    ).toBe('strong');
  });

  it('doesn’t take filler words for the title', () => {
    // "Black" and "guy" fit any of her scenes; this one is the wet version.
    expect(
      matchRelease('Monika.Fox_Monika.Fox.And.Black.Guy.Wet..12', {
        title: 'Monika Fox and black guy (dry)',
        studio: null,
        releaseDate: null,
        performers: ['Monika Fox'],
      })?.strength,
    ).toBe('partial');
    // A title of filler counts when the name has all of it.
    expect(
      matchRelease('Selena.Paige.Hard.anal.BBC.1080p.', {
        title: 'SELENA PAIGE HARD ANAL BBC',
        studio: null,
        releaseDate: null,
        performers: ['Selena Paige'],
      })?.strength,
    ).toBe('strong');
  });

  it('doesn’t take “Scene 1” for the title of another scene of the movie', () => {
    const scene = {
      title: 'Scene 1',
      studio: null,
      releaseDate: null,
      performers: ['Mia Malkova'],
    };
    expect(matchRelease('Mia.Malkova.Scene.2.XXX.1080p', scene)?.strength).toBe(
      'partial',
    );
    expect(
      matchRelease('Some.Movie.Episode.3.Mia.Malkova.XXX', {
        ...scene,
        title: 'Episode 1',
      })?.strength,
    ).toBe('partial');
  });

  it('takes the same scene number for the title, written any way', () => {
    const scene = {
      title: 'Scene 100',
      studio: null,
      releaseDate: null,
      performers: ['Mia Malkova'],
    };
    expect(matchRelease('Mia.Malkova.Scene.100.XXX', scene)?.strength).toBe(
      'strong',
    );
    expect(
      matchRelease('Some.Movie.Scene.01.Mia.Malkova.XXX', {
        ...scene,
        title: 'Scene 1',
      })?.strength,
    ).toBe('strong');
    expect(
      matchRelease('Some.Movie.Scene1.Mia.Malkova.XXX', {
        ...scene,
        title: 'Scene 1',
      })?.strength,
    ).toBe('strong');
    // Another number is another scene, however much else fits.
    expect(matchRelease('Mia.Malkova.Scene.200.XXX', scene)?.strength).toBe(
      'partial',
    );
  });

  it('keeps another scene number partial even with the performer on the day', () => {
    expect(
      matchRelease('Some.Movie.24.03.15.Mia.Malkova.Scene.2.XXX', {
        title: 'Scene 1',
        studio: null,
        releaseDate: '2024-03-15',
        performers: ['Mia Malkova'],
      })?.strength,
    ).toBe('partial');
  });

  it('doesn’t read a hyphenated title or a date as a scene number', () => {
    const scene = {
      title: 'Scene1-2',
      studio: null,
      releaseDate: null,
      performers: ['Mia Malkova'],
    };
    expect(matchRelease('Mia.Malkova.Scene12.XXX', scene)?.strength).toBe(
      'partial',
    );
    // The date's year isn't scene 24; the real number is still read.
    expect(
      matchRelease('Some.Scene.24.03.15.Mia.Malkova', {
        ...scene,
        title: 'Scene 24',
      })?.strength,
    ).toBe('partial');
    expect(
      matchRelease('Some.Movie.Scene.2.26.10.21.Mia.Malkova', {
        ...scene,
        title: 'Scene 2',
      })?.strength,
    ).toBe('strong');
  });

  it('looks for a short numbered title with nothing else to go on', () => {
    expect(
      matchRelease('Some.Movie.Ep.14.XXX', {
        title: 'Ep 14',
        studio: null,
        releaseDate: null,
        performers: [],
      }),
    ).not.toBeNull();
  });

  it('wants all of the title when none of its performers is named', () => {
    expect(
      matchRelease(
        'Ersties.com.Masturbation.May.2026.Split.Screen.Edition.Tabby.1080p',
        {
          title: 'Masturbation May 2026: Split Screen Edition: Peche Action',
          studio: 'Ersties',
          releaseDate: null,
          performers: ['Peche'],
        },
      )?.strength,
    ).not.toBe('strong');
  });

  it('is still strong for a performer on the scene’s date', () => {
    expect(
      matchRelease('BrokenLatinaWhores.26.01.21.Sofia.C.XXX.480p.MP4-XXX', {
        title: 'Down The Hatch',
        studio: 'Broken Latina Whores',
        releaseDate: '2026-01-21',
        performers: ['Sofia C'],
      })?.strength,
    ).toBe('strong');
  });
});
