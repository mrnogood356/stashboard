import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { CatalogBrowseService } from './catalog-browse.service';
import { CatalogRecentPicksService } from './catalog-recent-picks.service';

describe('CatalogRecentPicksService', () => {
  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  function setup(catalog: string | null) {
    const currentCatalog = signal<string | null>(catalog);
    TestBed.configureTestingModule({
      providers: [{ provide: CatalogBrowseService, useValue: { currentCatalog } }],
    });
    return { picks: TestBed.inject(CatalogRecentPicksService), currentCatalog };
  }

  it('keeps each catalog’s picks to itself', () => {
    const { picks, currentCatalog } = setup('STASHDB');

    picks.remember('tags', [{ id: 'stashdb-tag', name: 'Outdoor' }]);
    currentCatalog.set('THEPORNDB');
    picks.remember('tags', [{ id: '1139', name: 'Pegging' }]);

    expect(
      picks
        .recent('tags')()
        .map((pick) => pick.id),
    ).toEqual(['1139']);
    currentCatalog.set('STASHDB');
    expect(
      picks
        .recent('tags')()
        .map((pick) => pick.id),
    ).toEqual(['stashdb-tag']);
  });

  it('remembers a pick made before the catalog is known, once it is', () => {
    const { picks, currentCatalog } = setup(null);

    picks.remember('studios', [{ id: 'site-1', name: 'Taboo Heat' }]);
    expect(picks.recent('studios')()).toEqual([]);

    currentCatalog.set('THEPORNDB');
    TestBed.tick();

    expect(
      picks
        .recent('studios')()
        .map((pick) => pick.id),
    ).toEqual(['site-1']);
    expect(
      JSON.parse(localStorage.getItem('stashboard.recent.catalog-studios.THEPORNDB') ?? '[]'),
    ).toEqual([{ id: 'site-1', name: 'Taboo Heat' }]);
  });
});
