import { Injectable, inject, signal } from '@angular/core';
import type { Observable } from 'rxjs';
import { CatalogWantsApiService } from './catalog-wants.service';

/** A list read longer ago than this is read again when a card asks. */
const STALE_MS = 60_000;

/**
 * Which scenes from other catalogs are on Stashboard's own Wanted, for the
 * scene cards: one list for the whole app, rather than a question per card.
 */
@Injectable({ providedIn: 'root' })
export class CatalogWantsStore {
  private readonly api = inject(CatalogWantsApiService);
  private readonly wanted = signal<ReadonlySet<string>>(new Set());
  private readonly busy = signal<ReadonlySet<string>>(new Set());
  private loadedAt = 0;
  private loading = false;

  /** Reads the list, unless it was read in the last minute or is on its way. */
  ensureLoaded(now = Date.now()): void {
    if (this.loading || now - this.loadedAt < STALE_MS) {
      return;
    }
    this.loading = true;
    this.api.list().subscribe({
      next: (wants) => {
        this.loading = false;
        this.loadedAt = Date.now();
        this.wanted.set(new Set(wants.map((want) => key(want.provider, want.sceneId))));
      },
      error: () => {
        // Cards show "Add to Wanted" meanwhile; the next card to ask tries again.
        this.loading = false;
      },
    });
  }

  isWanted(provider: string, sceneId: string): boolean {
    return this.wanted().has(key(provider, sceneId));
  }

  isBusy(provider: string, sceneId: string): boolean {
    return this.busy().has(key(provider, sceneId));
  }

  /**
   * Adds the scene to Wanted, or takes it off. Resolves with what happened,
   * or rejects with the server's reason (say, Prowlarr isn't set up).
   */
  toggle(provider: string, sceneId: string): Promise<'added' | 'removed'> {
    const id = key(provider, sceneId);
    if (this.busy().has(id)) {
      return Promise.reject(new Error('Still working on the last change.'));
    }
    const wasWanted = this.wanted().has(id);
    this.setBusy(id, true);
    return new Promise((resolve, reject) => {
      const request: Observable<unknown> = wasWanted
        ? this.api.remove(provider, sceneId)
        : this.api.add(provider, sceneId);
      request.subscribe({
        next: () => {
          this.setBusy(id, false);
          this.setWanted(id, !wasWanted);
          resolve(wasWanted ? 'removed' : 'added');
        },
        error: (error: { error?: { message?: string } }) => {
          this.setBusy(id, false);
          reject(new Error(error.error?.message ?? ''));
        },
      });
    });
  }

  private setWanted(id: string, wanted: boolean): void {
    this.wanted.update((current) => withOrWithout(current, id, wanted));
  }

  private setBusy(id: string, busy: boolean): void {
    this.busy.update((current) => withOrWithout(current, id, busy));
  }
}

function key(provider: string, sceneId: string): string {
  return `${provider.toUpperCase()}:${sceneId}`;
}

function withOrWithout(set: ReadonlySet<string>, id: string, add: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (add) {
    next.add(id);
  } else {
    next.delete(id);
  }
  return next;
}
