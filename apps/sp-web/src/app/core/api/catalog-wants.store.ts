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
  private loading: Promise<void> | null = null;
  /** Each wanted scene's ids, by every one of them: a removal takes them all. */
  private groups = new Map<string, readonly string[]>();
  /** Changes made while a list read was on its way: the list may predate them. */
  private changedWhileLoading = new Map<string, boolean>();

  constructor() {
    // Adds and removals from any page (the scene page, Wanted) show on the cards.
    this.api.changes.subscribe(({ provider, sceneId, wanted }) => {
      const id = key(provider, sceneId);
      if (this.loading) {
        this.changedWhileLoading.set(id, wanted);
      }
      if (wanted) {
        this.wanted.update((current) => withOrWithout(current, id, true));
      } else {
        const gone = this.takeGroup(id);
        this.wanted.update((current) => withoutAll(current, gone));
      }
    });
  }

  /** Reads the list, unless it was read in the last minute or is on its way. */
  ensureLoaded(now = Date.now()): Promise<void> {
    if (this.loading) {
      return this.loading;
    }
    if (now - this.loadedAt < STALE_MS) {
      return Promise.resolve();
    }
    this.changedWhileLoading = new Map();
    let settled = false;
    const loading = new Promise<void>((resolve) => {
      this.api.list().subscribe({
        next: (wants) => {
          // A card may know a scene by another of its ids (ThePornDB's number).
          this.groups = new Map();
          for (const want of wants) {
            const ids = [want.sceneId, ...(want.otherIds ?? [])].map((id) =>
              key(want.provider, id),
            );
            for (const id of ids) {
              this.groups.set(id, ids);
            }
          }
          const next = new Set(this.groups.keys());
          for (const [id, wanted] of this.changedWhileLoading) {
            if (wanted) {
              next.add(id);
            } else {
              for (const gone of this.takeGroup(id)) {
                next.delete(gone);
              }
            }
          }
          settled = true;
          this.loading = null;
          this.loadedAt = Date.now();
          this.wanted.set(next);
          resolve();
        },
        error: () => {
          // Cards show "Add to Wanted" meanwhile; the next card to ask tries again.
          settled = true;
          this.loading = null;
          resolve();
        },
      });
    });
    // A list that came back at once has already finished loading.
    this.loading = settled ? null : loading;
    return loading;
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
  async toggle(provider: string, sceneId: string): Promise<'added' | 'removed'> {
    const id = key(provider, sceneId);
    if (this.busy().has(id)) {
      throw new Error('Still working on the last change.');
    }
    this.setBusy(id, true);
    try {
      // Before the list is in, the card can't tell whether it's on Wanted yet.
      if (this.loadedAt === 0 || this.loading) {
        await this.ensureLoaded();
      }
      const wasWanted = this.wanted().has(id);
      const request: Observable<unknown> = wasWanted
        ? this.api.remove(provider, sceneId)
        : this.api.add(provider, sceneId);
      await new Promise<void>((resolve, reject) =>
        request.subscribe({
          next: () => resolve(),
          error: (error: { error?: { message?: string } }) =>
            reject(new Error(error.error?.message ?? '')),
        }),
      );
      return wasWanted ? 'removed' : 'added';
    } finally {
      this.setBusy(id, false);
    }
  }

  /** The ids a scene goes by (just this one if unknown), forgotten as a group. */
  private takeGroup(id: string): readonly string[] {
    const ids = this.groups.get(id) ?? [id];
    for (const other of ids) {
      this.groups.delete(other);
    }
    return ids;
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

function withoutAll(set: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  const next = new Set(set);
  for (const id of ids) {
    next.delete(id);
  }
  return next;
}
