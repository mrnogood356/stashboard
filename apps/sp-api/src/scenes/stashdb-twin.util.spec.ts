import { type StashdbMatchScene } from '../providers/stashdb/stashdb.types';
import {
  pickStashdbTwin,
  pickStashdbTwinByStudioDateTitle,
  stashdbSceneIdFromUrls,
} from './stashdb-twin.util';

const ID = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';

function scene(id: string, duration: number | null): StashdbMatchScene {
  return {
    id,
    title: null,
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

describe('stashdbSceneIdFromUrls', () => {
  it('finds a StashDB scene link among the scene links', () => {
    expect(
      stashdbSceneIdFromUrls([
        { url: 'https://example.com/video/1' },
        { url: `https://stashdb.org/scenes/${ID.toUpperCase()}/` },
      ]),
    ).toBe(ID);
  });

  it('takes no side when the links point to two StashDB scenes', () => {
    const other = '1f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
    expect(
      stashdbSceneIdFromUrls([
        { url: `https://stashdb.org/scenes/${ID}` },
        { url: `https://stashdb.org/scenes/${other}` },
      ]),
    ).toBeNull();
    expect(
      stashdbSceneIdFromUrls([
        { url: `https://stashdb.org/scenes/${ID}` },
        { url: `https://www.stashdb.org/scenes/${ID.toUpperCase()}` },
      ]),
    ).toBe(ID);
  });

  it('ignores links that are not StashDB scenes', () => {
    expect(
      stashdbSceneIdFromUrls([
        { url: `https://stashdb.org/performers/${ID}` },
        { url: `https://notstashdb.org/scenes/${ID}` },
        { url: 'https://stashdb.org/scenes/not-an-id' },
      ]),
    ).toBeNull();
  });
});

describe('pickStashdbTwin', () => {
  it('takes the only match', () => {
    expect(pickStashdbTwin([scene('a', null), scene('a', null)], 600)?.id).toBe(
      'a',
    );
  });

  it('has no twin without matches', () => {
    expect(pickStashdbTwin([], 600)).toBeNull();
  });

  it('keeps the one match close in length when there are several', () => {
    expect(pickStashdbTwin([scene('a', 605), scene('b', 1200)], 600)?.id).toBe(
      'a',
    );
  });

  it("doesn't guess when several matches could be it", () => {
    expect(pickStashdbTwin([scene('a', 601), scene('b', 598)], 600)).toBeNull();
    expect(
      pickStashdbTwin([scene('a', 601), scene('b', 598)], null),
    ).toBeNull();
  });
});

describe('pickStashdbTwinByStudioDateTitle', () => {
  const on = (
    id: string,
    studio: string,
    title: string,
  ): StashdbMatchScene => ({
    ...scene(id, null),
    title,
    date: '2026-12-20',
    studio: { id: `studio-${id}`, name: studio },
  });

  it('tells studios apart by their non-Latin names', () => {
    const tokyo = on(ID, '東京 Studio', 'Scène 1');
    const osaka = on('other', '大阪 Studio', 'Scène 1');

    expect(
      pickStashdbTwinByStudioDateTitle([osaka], {
        studioName: '東京 Studio',
        date: '2026-12-20',
        title: 'Scène 1',
      }),
    ).toBeNull();
    expect(
      pickStashdbTwinByStudioDateTitle([tokyo, osaka], {
        studioName: '東京 studio',
        date: '2026-12-20',
        title: 'scene 1!',
      })?.id,
    ).toBe(ID);
  });

  it('matches a title written only in another script', () => {
    expect(
      pickStashdbTwinByStudioDateTitle([on(ID, 'Studio', '中出し')], {
        studioName: 'Studio',
        date: '2026-12-20',
        title: '中出し',
      })?.id,
    ).toBe(ID);
  });
});
