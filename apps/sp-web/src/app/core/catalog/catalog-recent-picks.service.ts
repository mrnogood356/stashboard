import { Injectable, computed, effect, inject, signal, type Signal } from '@angular/core';

import {
  type RecentPick,
  catalogRecentKey,
  readRecentPicks,
  rememberRecentPicks,
} from '../../shared/filter-bar/recent-picks';
import { CatalogBrowseService } from './catalog-browse.service';

type RecentKind = 'tags' | 'studios';

/**
 * The categories and studios picked lately in the catalog the page uses,
 * each catalog its own (ids belong to one catalog). A pick made before the
 * catalog is known is kept until it is, then remembered there.
 */
@Injectable({ providedIn: 'root' })
export class CatalogRecentPicksService {
  private readonly browse = inject(CatalogBrowseService);
  /** Bumped when picks are remembered, so the lists are read again. */
  private readonly revision = signal(0);
  private readonly pending = signal<Array<{ kind: RecentKind; picks: RecentPick[] }>>([]);

  private readonly lists: Record<RecentKind, Signal<RecentPick[]>> = {
    tags: this.listOf('tags'),
    studios: this.listOf('studios'),
  };

  constructor() {
    effect(() => {
      const catalog = this.browse.currentCatalog();
      const waiting = this.pending();
      if (!catalog || waiting.length === 0) {
        return;
      }
      this.pending.set([]);
      for (const { kind, picks } of waiting) {
        this.write(kind, catalog, picks);
      }
    });
  }

  /** This catalog's recent categories or studios, newest first. */
  recent(kind: RecentKind): Signal<RecentPick[]> {
    return this.lists[kind];
  }

  /** Puts these first in this catalog's list (or once the catalog is known). */
  remember(kind: RecentKind, picks: RecentPick[]): void {
    const catalog = this.browse.currentCatalog();
    if (catalog) {
      this.write(kind, catalog, picks);
    } else {
      this.pending.update((waiting) => [...waiting, { kind, picks }]);
    }
  }

  private listOf(kind: RecentKind): Signal<RecentPick[]> {
    return computed(() => {
      this.revision();
      const key = catalogRecentKey(kind, this.browse.currentCatalog());
      return key ? readRecentPicks(key) : [];
    });
  }

  private write(kind: RecentKind, catalog: string, picks: RecentPick[]): void {
    const key = catalogRecentKey(kind, catalog);
    if (key) {
      rememberRecentPicks(key, picks);
      this.revision.update((revision) => revision + 1);
    }
  }
}
