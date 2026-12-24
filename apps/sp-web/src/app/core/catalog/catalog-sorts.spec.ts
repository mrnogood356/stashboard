import { describe, expect, it } from 'vitest';
import type { SortChoice } from '../../shared/filter-bar/filter-values';
import {
  MORE_SCENE_SORT_CHOICES,
  performerSortChoicesFor,
  shownPerformerSort,
  sceneSortChoicesFor,
  shownSceneSort,
} from './catalog-sorts';

const scenes: SortChoice<string>[] = [
  { label: 'Trending', sort: 'TRENDING', direction: 'DESC' },
  { label: 'Newest first', sort: 'DATE', direction: 'DESC' },
  { label: 'Title A to Z', sort: 'TITLE', direction: 'ASC' },
  { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
  ...MORE_SCENE_SORT_CHOICES,
];

describe('catalog sorts', () => {
  it('offers the stash-box catalogs every order, Most popular and length included', () => {
    for (const catalog of ['STASHDB', 'FANSDB', 'JAVSTASH', null]) {
      expect(sceneSortChoicesFor(scenes, catalog).map((choice) => choice.label)).toEqual([
        'Trending',
        'Newest first',
        'Title A to Z',
        'Recently added',
        'Most popular',
        'Longest',
        'Shortest',
      ]);
    }
  });

  it('offers ThePornDB only the orders it can list by', () => {
    expect(sceneSortChoicesFor(scenes, 'THEPORNDB').map((choice) => choice.label)).toEqual([
      'Newest first',
      'Recently added',
      'Longest',
      'Shortest',
    ]);
  });

  it('shows an order ThePornDB can’t do as the newest first it lists', () => {
    expect(shownSceneSort('THEPORNDB', 'TRENDING', 'DESC')).toEqual({
      sort: 'DATE',
      direction: 'DESC',
    });
    expect(shownSceneSort('THEPORNDB', 'TITLE', 'ASC')).toEqual({
      sort: 'DATE',
      direction: 'DESC',
    });
    expect(shownSceneSort('THEPORNDB', 'DURATION', 'ASC')).toEqual({
      sort: 'DURATION',
      direction: 'ASC',
    });
    expect(shownSceneSort('STASHDB', 'TRENDING', 'DESC')).toEqual({
      sort: 'TRENDING',
      direction: 'DESC',
    });
  });

  it('offers ThePornDB’s performers only name, birthdate and added or updated', () => {
    const performers: SortChoice<string>[] = [
      { label: 'Name A–Z', sort: 'NAME', direction: 'ASC' },
      { label: 'Most popular', sort: 'POPULARITY', direction: 'DESC' },
      { label: 'Most scenes', sort: 'SCENE_COUNT', direction: 'DESC' },
      { label: 'Youngest', sort: 'BIRTHDATE', direction: 'DESC' },
      { label: 'Recently added', sort: 'CREATED_AT', direction: 'DESC' },
    ];
    expect(performerSortChoicesFor(performers, 'THEPORNDB').map((c) => c.label)).toEqual([
      'Name A–Z',
      'Youngest',
      'Recently added',
    ]);
    expect(performerSortChoicesFor(performers, 'FANSDB')).toHaveLength(5);
  });

  it('shows a performer order ThePornDB can’t do as by name', () => {
    expect(shownPerformerSort('THEPORNDB', 'POPULARITY', 'DESC')).toEqual({
      sort: 'NAME',
      direction: 'ASC',
    });
    expect(shownPerformerSort('THEPORNDB', 'BIRTHDATE', 'DESC')).toEqual({
      sort: 'BIRTHDATE',
      direction: 'DESC',
    });
    expect(shownPerformerSort('STASHDB', 'POPULARITY', 'DESC')).toEqual({
      sort: 'POPULARITY',
      direction: 'DESC',
    });
  });
});
