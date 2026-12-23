import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CatalogWantsApiService } from './catalog-wants.service';
import { CatalogWantsStore } from './catalog-wants.store';

describe('CatalogWantsStore', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setUp() {
    const list = vi.fn(() => of([{ provider: 'FANSDB', sceneId: 'a' }]));
    TestBed.configureTestingModule({
      providers: [{ provide: CatalogWantsApiService, useValue: { list } }],
    });
    return { store: TestBed.inject(CatalogWantsStore), list };
  }

  it('reads the list once for every card, and again a minute later', () => {
    const { store, list } = setUp();
    const now = Date.now();

    store.ensureLoaded(now);
    store.ensureLoaded(now + 1_000);
    expect(list).toHaveBeenCalledTimes(1);
    expect(store.isWanted('FANSDB', 'a')).toBe(true);
    expect(store.isWanted('fansdb', 'a')).toBe(true);
    expect(store.isWanted('THEPORNDB', 'a')).toBe(false);

    store.ensureLoaded(now + 61_000);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
