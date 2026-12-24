import { describe, expect, it } from 'vitest';
import { WhisparrRelease } from '../../core/api/releases.service';
import { sortReleases } from './release-picker.component';

function release(title: string, extra: Partial<WhisparrRelease> = {}): WhisparrRelease {
  return {
    guid: title,
    indexerId: 1,
    indexer: null,
    title,
    size: null,
    quality: null,
    resolution: null,
    protocol: 'usenet',
    seeders: null,
    leechers: null,
    ageHours: null,
    customFormatScore: null,
    rejected: false,
    rejections: [],
    languages: [],
    infoUrl: null,
    downloadAllowed: true,
    ...extra,
  };
}

const titles = (list: WhisparrRelease[]) => list.map((item) => item.title);

describe('sortReleases', () => {
  const list = [
    release('b-week', { ageHours: 168, size: 2e9, indexer: 'NZBgeek', seeders: null }),
    release('a-hour', { ageHours: 1, size: 5e8, indexer: 'althub', seeders: 40 }),
    release('c-unknown', { ageHours: null, size: null, indexer: null, seeders: 3 }),
    release('d-year', { ageHours: 8760, size: 9e9, indexer: 'DrunkenSlug', seeders: 12 }),
  ];

  it('keeps the best-match order', () => {
    expect(titles(sortReleases(list, 'best'))).toEqual(titles(list));
  });

  it('puts the newest or the oldest first, the ones without an age last', () => {
    expect(titles(sortReleases(list, 'newest'))).toEqual([
      'a-hour',
      'b-week',
      'd-year',
      'c-unknown',
    ]);
    expect(titles(sortReleases(list, 'oldest'))).toEqual([
      'd-year',
      'b-week',
      'a-hour',
      'c-unknown',
    ]);
  });

  it('sorts by size either way, an unknown size last both times', () => {
    expect(titles(sortReleases(list, 'size-desc'))).toEqual([
      'd-year',
      'b-week',
      'a-hour',
      'c-unknown',
    ]);
    expect(titles(sortReleases(list, 'size-asc'))).toEqual([
      'a-hour',
      'b-week',
      'd-year',
      'c-unknown',
    ]);
  });

  it('puts the most seeders first, usenet releases (none) last', () => {
    expect(titles(sortReleases(list, 'seeders'))).toEqual([
      'a-hour',
      'd-year',
      'c-unknown',
      'b-week',
    ]);
  });

  it('sorts by indexer and by name, whatever the case', () => {
    expect(titles(sortReleases(list, 'indexer'))).toEqual([
      'a-hour',
      'd-year',
      'b-week',
      'c-unknown',
    ]);
    expect(titles(sortReleases(list, 'title'))).toEqual([
      'a-hour',
      'b-week',
      'c-unknown',
      'd-year',
    ]);
  });

  it('keeps one that failed before last, and ties in best-match order', () => {
    const tied = [
      release('first', { size: 1e9 }),
      release('broken', { size: 9e9, failedBefore: 'Aborted.' }),
      release('second', { size: 1e9 }),
    ];
    expect(titles(sortReleases(tied, 'size-desc'))).toEqual(['first', 'second', 'broken']);
  });
});
