import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogLink } from '../api/local-library.service';
import type { CatalogBrowseProviders } from './catalog-browse.service';
import {
  CatalogPageResult,
  findCatalogPage,
  lastCollectionView,
  rememberCollectionView,
} from './library-catalog-link';

const STASHDB: CatalogLink = { id: 'sdb', source: 'StashDB', provider: 'STASHDB' };
const FANSDB: CatalogLink = { id: 'fdb', source: 'FansDB', provider: 'FANSDB' };
const TPDB: CatalogLink = { id: 'tpdb', source: 'ThePornDB', provider: null };

const onlyStashDb: CatalogBrowseProviders = {
  instance: 'STASHDB',
  available: [{ key: 'STASHDB', label: 'StashDB', browseOnly: false }],
};

function find(
  links: CatalogLink[],
  answers: Record<string, 'ok' | 404 | 500>,
  ready: CatalogBrowseProviders | null = onlyStashDb,
  kind: 'performer' | 'studio' = 'performer',
): Promise<CatalogPageResult> {
  const load = vi.fn((id: string) => {
    const answer = answers[id];
    if (answer === 'ok') {
      return of({ provider: links.find((link) => link.id === id)?.provider ?? null });
    }
    return throwError(() => new HttpErrorResponse({ status: answer ?? 404 }));
  });
  return firstValueFrom(findCatalogPage(kind, { catalogLinks: links }, load, () => of(ready)));
}

function reason(result: CatalogPageResult): string {
  return 'none' in result ? result.none.reason : `page ${result.page.catalogId}`;
}

describe('findCatalogPage', () => {
  it('opens the first link the catalog knows, ones Stashboard can browse first', async () => {
    const result = await find([TPDB, STASHDB], { sdb: 'ok', tpdb: 'ok' });
    expect(result).toEqual({
      page: { catalogId: 'sdb', provider: 'STASHDB', label: 'StashDB' },
    });
  });

  it('asks each link’s own catalog for it', async () => {
    const load = vi.fn((id: string) =>
      id === 'fdb' ? of({ provider: 'FANSDB' as const }) : throwError(() => new Error('down')),
    );
    await firstValueFrom(
      findCatalogPage('performer', { catalogLinks: [STASHDB, FANSDB] }, load, () =>
        of(onlyStashDb),
      ),
    );
    expect(load).toHaveBeenCalledWith('sdb', 'STASHDB');
    expect(load).toHaveBeenCalledWith('fdb', 'FANSDB');
  });

  it('says they aren’t linked when Stash has no catalog link', async () => {
    expect(reason(await find([], {}))).toContain('They aren’t linked to a catalog in Stash');
    expect(reason(await find([], {}, onlyStashDb, 'studio'))).toContain(
      'It isn’t linked to a catalog in Stash',
    );
  });

  it('says ThePornDB can’t be shown when that’s their only link', async () => {
    const result = await find([TPDB], {});
    expect(reason(result)).toBe(
      'Linked to ThePornDB only. Stashboard can show every scene from StashDB and FansDB, but not from ThePornDB, so this shows only your library.',
    );
    expect('none' in result && result.none.offerSettings).toBe(false);
  });

  it('points to Settings when their catalog isn’t set up in Stashboard', async () => {
    const result = await find([FANSDB, TPDB], { fdb: 500 });
    expect(reason(result)).toContain('Linked to FansDB, which isn’t set up in Stashboard');
    expect('none' in result && result.none.offerSettings).toBe(true);
  });

  it('says the catalog doesn’t have them any more when it answers not found', async () => {
    expect(reason(await find([STASHDB], { sdb: 404 }))).toContain(
      'StashDB doesn’t have them any more',
    );
  });

  it('says it couldn’t reach the catalog on any other failure', async () => {
    expect(reason(await find([STASHDB], { sdb: 500 }))).toContain(
      'Couldn’t reach StashDB just now',
    );
  });

  it('still tries the ids an older API sent without saying where they’re from', async () => {
    const load = vi.fn(() => of({ provider: 'FANSDB' as const }));
    const result = await firstValueFrom(
      findCatalogPage('studio', { catalogIds: ['old'] }, load, () => of(onlyStashDb)),
    );
    expect(result).toEqual({ page: { catalogId: 'old', provider: 'FANSDB', label: 'FansDB' } });
  });
});

describe('collection view', () => {
  it('remembers the pick for this visit when storage can’t keep it', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private browsing');
    });
    try {
      rememberCollectionView('library');
      expect(lastCollectionView()).toBe('library');
    } finally {
      setItem.mockRestore();
      rememberCollectionView('catalog');
    }
  });

  it('goes by what storage holds once storage keeps the pick again', () => {
    rememberCollectionView('catalog');
    localStorage.setItem('stashboard.collectionView', 'library');
    try {
      expect(lastCollectionView()).toBe('library');
    } finally {
      localStorage.removeItem('stashboard.collectionView');
    }
  });

  it('falls back to this visit’s pick when storage can’t be read later', () => {
    rememberCollectionView('library');
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(lastCollectionView()).toBe('library');
    } finally {
      getItem.mockRestore();
      rememberCollectionView('catalog');
    }
  });

  it('ignores a saved pick once storage no longer holds it', () => {
    rememberCollectionView('library');
    localStorage.removeItem('stashboard.collectionView');
    try {
      expect(lastCollectionView()).toBe('catalog');
    } finally {
      rememberCollectionView('catalog');
    }
  });

  it('remembers the side picked last, the catalog until one is picked', () => {
    localStorage.removeItem('stashboard.collectionView');
    expect(lastCollectionView()).toBe('catalog');
    rememberCollectionView('library');
    expect(lastCollectionView()).toBe('library');
    rememberCollectionView('catalog');
    expect(lastCollectionView()).toBe('catalog');
  });
});
