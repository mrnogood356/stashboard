import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import type { CatalogWant, CatalogWantChange } from './catalog-wants.service';
import { CatalogWantsApiService } from './catalog-wants.service';
import { CatalogWantsStore } from './catalog-wants.store';

describe('CatalogWantsStore', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setUp(list: () => ReturnType<CatalogWantsApiService['list']>) {
    const changes = new Subject<CatalogWantChange>();
    const listSpy = vi.fn(list);
    const add = vi.fn((provider: string, sceneId: string) => {
      changes.next({ provider, sceneId, wanted: true });
      return of({});
    });
    const remove = vi.fn((provider: string, sceneId: string) => {
      changes.next({ provider, sceneId, wanted: false });
      return of(undefined);
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: CatalogWantsApiService, useValue: { list: listSpy, add, remove, changes } },
      ],
    });
    return { store: TestBed.inject(CatalogWantsStore), list: listSpy, add, remove, changes };
  }

  const wanted = (provider: string, sceneId: string) => ({ provider, sceneId }) as CatalogWant;

  it('reads the list once for every card, and again a minute later', () => {
    const { store, list } = setUp(() => of([wanted('FANSDB', 'a')]));
    const now = Date.now();

    void store.ensureLoaded(now);
    void store.ensureLoaded(now + 1_000);
    expect(list).toHaveBeenCalledTimes(1);
    expect(store.isWanted('FANSDB', 'a')).toBe(true);
    expect(store.isWanted('fansdb', 'a')).toBe(true);
    expect(store.isWanted('THEPORNDB', 'a')).toBe(false);

    void store.ensureLoaded(now + 61_000);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('knows a wanted ThePornDB scene by its number too', () => {
    const { store } = setUp(() =>
      of([{ provider: 'THEPORNDB', sceneId: 'uuid-1', otherIds: ['12345'] } as CatalogWant]),
    );
    void store.ensureLoaded(Date.now());
    expect(store.isWanted('THEPORNDB', 'uuid-1')).toBe(true);
    expect(store.isWanted('THEPORNDB', '12345')).toBe(true);
  });

  it('forgets every id a scene goes by when it’s taken off Wanted', () => {
    const { store, changes } = setUp(() =>
      of([{ provider: 'THEPORNDB', sceneId: 'uuid-1', otherIds: ['12345'] } as CatalogWant]),
    );
    void store.ensureLoaded(Date.now());
    changes.next({ provider: 'THEPORNDB', sceneId: 'uuid-1', wanted: false });
    expect(store.isWanted('THEPORNDB', 'uuid-1')).toBe(false);
    expect(store.isWanted('THEPORNDB', '12345')).toBe(false);
  });

  it('forgets every id of one taken off while the list was on its way', () => {
    const reply = new Subject<CatalogWant[]>();
    const { store, changes } = setUp(() => reply);
    void store.ensureLoaded();
    changes.next({ provider: 'THEPORNDB', sceneId: '12345', wanted: false });
    reply.next([{ provider: 'THEPORNDB', sceneId: 'uuid-1', otherIds: ['12345'] } as CatalogWant]);
    expect(store.isWanted('THEPORNDB', 'uuid-1')).toBe(false);
    expect(store.isWanted('THEPORNDB', '12345')).toBe(false);
  });

  it('shows what another page added or took off Wanted', () => {
    const { store, changes } = setUp(() => of([wanted('FANSDB', 'a')]));
    void store.ensureLoaded();

    changes.next({ provider: 'FANSDB', sceneId: 'b', wanted: true });
    changes.next({ provider: 'FANSDB', sceneId: 'a', wanted: false });

    expect(store.isWanted('FANSDB', 'b')).toBe(true);
    expect(store.isWanted('FANSDB', 'a')).toBe(false);
  });

  it('keeps changes made while an older list was on its way', () => {
    const reply = new Subject<CatalogWant[]>();
    const { store, changes } = setUp(() => reply);
    void store.ensureLoaded();

    changes.next({ provider: 'FANSDB', sceneId: 'new', wanted: true });
    changes.next({ provider: 'FANSDB', sceneId: 'gone', wanted: false });
    reply.next([wanted('FANSDB', 'gone')]);

    expect(store.isWanted('FANSDB', 'new')).toBe(true);
    expect(store.isWanted('FANSDB', 'gone')).toBe(false);
  });

  it('waits for the list before deciding to add or take off', async () => {
    const reply = new Subject<CatalogWant[]>();
    const { store, add, remove } = setUp(() => reply);

    const toggled = store.toggle('FANSDB', 'a');
    reply.next([wanted('FANSDB', 'a')]);

    await expect(toggled).resolves.toBe('removed');
    expect(add).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('FANSDB', 'a');
    expect(store.isWanted('FANSDB', 'a')).toBe(false);
  });
});
