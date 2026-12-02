import type { StashdbMatchScene } from '../providers/stashdb/stashdb.types';
import { judgeDownload } from './download-check.util';

function scene(
  id: string,
  duration: number | null,
  title = `Scene ${id}`,
): StashdbMatchScene {
  return {
    id,
    title,
    code: null,
    details: null,
    director: null,
    date: null,
    duration,
    imageUrl: null,
    studio: null,
    performers: [],
    tags: [],
    urls: [],
  };
}

describe('judgeDownload', () => {
  it('confirms a file the catalog knows as the wanted scene', () => {
    const check = judgeDownload(
      1800,
      'a',
      [scene('a', 1800)],
      scene('a', 1800),
      'StashDB',
    );
    expect(check).toMatchObject({ verdict: 'confirmed', actual: null });
  });

  it('confirms a scene merged into another, which the catalog returns under its new id', () => {
    const check = judgeDownload(
      1800,
      'old',
      [scene('new', 1800)],
      scene('new', 1800),
      'StashDB',
    );
    expect(check.verdict).toBe('confirmed');
  });

  it('confirms the wanted scene even when other scenes share the file', () => {
    const check = judgeDownload(
      1800,
      'a',
      [scene('b', 1800), scene('a', 1790)],
      null,
      'StashDB',
    );
    expect(check.verdict).toBe('confirmed');
  });

  it('names the scene a wrong file really is, the closest in length', () => {
    const check = judgeDownload(
      1800,
      'a',
      [scene('far', 600, 'Far'), scene('near', 1795, 'Pool Day')],
      scene('a', 1800),
      'StashDB',
    );
    expect(check).toMatchObject({
      verdict: 'different',
      actual: { sceneId: 'near', title: 'Pool Day' },
    });
    expect(check.detail).toContain('“Pool Day”');
  });

  it.each([
    ['two scenes just as close', 1800, [scene('x', 1790), scene('y', 1810)]],
    ['no length to tell them apart', null, [scene('x', 1790), scene('y', 600)]],
  ] as const)(
    'holds a file the catalog knows as several scenes, with %s',
    (_case, seconds, found) => {
      for (const order of [[...found], [...found].reverse()]) {
        expect(
          judgeDownload(seconds, 'a', order, scene('a', 1800), 'StashDB'),
        ).toMatchObject({ verdict: 'held', actual: null });
      }
    },
  );

  it('holds a file the catalog knows as several scenes when one has no length', () => {
    expect(
      judgeDownload(
        1800,
        'a',
        [scene('short', 600), scene('unknown', null)],
        scene('a', 1800),
        'StashDB',
      ),
    ).toMatchObject({ verdict: 'held', actual: null });
  });

  it('holds a file the catalog doesn’t know whose length is far off', () => {
    const check = judgeDownload(480, 'a', [], scene('a', 2040), 'FansDB');
    expect(check.verdict).toBe('held');
    expect(check.detail).toContain('8 min');
    expect(check.detail).toContain('34 min');
  });

  it('allows a minute and a half, or a tenth of a long scene', () => {
    // 30 min scene: 90s either way is fine, 2 min isn't.
    expect(
      judgeDownload(1800 + 85, 'a', [], scene('a', 1800), 'StashDB').verdict,
    ).toBe('unconfirmed');
    expect(
      judgeDownload(1800 + 200, 'a', [], scene('a', 1800), 'StashDB').verdict,
    ).toBe('held');
    // 60 min scene: 6 min either way is fine.
    expect(
      judgeDownload(3600 - 300, 'a', [], scene('a', 3600), 'StashDB').verdict,
    ).toBe('unconfirmed');
  });

  it('holds a file it can neither fingerprint nor measure against the scene', () => {
    expect(
      judgeDownload(null, 'a', [], scene('a', null), 'StashDB').verdict,
    ).toBe('held');
    expect(judgeDownload(1800, 'a', [], null, 'StashDB').verdict).toBe('held');
  });
});
