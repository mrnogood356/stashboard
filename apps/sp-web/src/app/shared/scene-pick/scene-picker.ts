import { computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DiscoverService } from '../../core/api/discover.service';
import type { DiscoverItem } from '../../core/api/discover.types';
import { CatalogWantsApiService } from '../../core/api/catalog-wants.service';
import { CatalogWantsStore } from '../../core/api/catalog-wants.store';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

/** The most scenes POST /api/requests/bulk takes in one call. */
const BULK_REQUEST_LIMIT = 100;

export interface ScenePickerOptions {
  /** The scenes on screen. */
  items: () => readonly DiscoverItem[];
  /** Whether a scene can be requested from Whisparr. */
  requestable: (item: DiscoverItem) => boolean;
  /** A scene was requested: mark it on the page. */
  requested: (id: string) => void;
}

/**
 * Picking catalog scenes on a page (Browse, a performer, a studio, search)
 * to request many at once, or for a browse-only catalog, to put them on
 * Wanted. Create it in a component's fields (it injects what it needs).
 * Picking starts with the first box ticked; nothing to switch on first.
 */
export class ScenePicker {
  private readonly discover = inject(DiscoverService);
  private readonly wantsApi = inject(CatalogWantsApiService);
  private readonly wants = inject(CatalogWantsStore);
  private readonly browse = inject(CatalogBrowseService);
  private readonly notifications = inject(AppNotificationsService);

  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly busy = signal(false);
  /** For a browse-only catalog: picks go on Wanted, not to Whisparr. */
  readonly wantProvider = computed(() => this.browse.providerForRequest());
  /** Scenes shown that can be picked. */
  readonly pickable = computed(() => this.options.items().filter((item) => this.canPick(item)));
  readonly count = computed(
    () => this.pickable().filter((item) => this.picked().has(item.id)).length,
  );
  /** Something is picked: a tap on any card picks it too, and the bar shows. */
  readonly active = computed(() => this.count() > 0 || this.busy());

  constructor(private readonly options: ScenePickerOptions) {
    if (this.wantProvider()) {
      // Which scenes are on Wanted already, so they aren't offered.
      void this.wants.ensureLoaded();
    }
  }

  canPick(item: DiscoverItem): boolean {
    const provider = this.wantProvider();
    if (!provider) {
      return this.options.requestable(item);
    }
    const state = item.status?.state;
    return (!state || state === 'NOT_REQUESTED') && !this.wants.isWanted(provider, item.id);
  }

  isPicked(item: DiscoverItem): boolean {
    return this.picked().has(item.id);
  }

  toggle(item: DiscoverItem): void {
    // A running batch replaces the picks when it ends: no changes meanwhile.
    if (this.busy() || !this.canPick(item)) {
      return;
    }
    this.picked.update((current) => {
      const next = new Set(current);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
  }

  pickAll(): void {
    if (!this.busy()) {
      this.picked.set(new Set(this.pickable().map((item) => item.id)));
    }
  }

  clear(): void {
    if (!this.busy()) {
      this.picked.set(new Set());
    }
  }

  /** Requests (or, for a browse-only catalog, puts on Wanted) every scene picked. */
  async run(): Promise<void> {
    const ids = this.pickable()
      .filter((item) => this.picked().has(item.id))
      .map((item) => item.id);
    if (ids.length === 0 || this.busy()) {
      return;
    }
    this.busy.set(true);
    const provider = this.wantProvider();
    try {
      if (provider) {
        await this.addWanted(provider, ids);
      } else {
        await this.requestMany(ids);
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** In batches the API takes (at most 100 a call), then one report. */
  private async requestMany(ids: string[]): Promise<void> {
    const done: string[] = [];
    const failed: { stashId: string; reason: string }[] = [];
    for (let start = 0; start < ids.length; start += BULK_REQUEST_LIMIT) {
      const batch = ids.slice(start, start + BULK_REQUEST_LIMIT);
      try {
        const result = await firstValueFrom(this.discover.bulkRequest(batch));
        done.push(...result.requested, ...result.alreadyHad);
        failed.push(...result.failed);
      } catch (error) {
        failed.push(...batch.map((stashId) => ({ stashId, reason: reasonOf(error) })));
      }
    }
    for (const id of done) {
      this.options.requested(id);
    }
    // What failed stays picked, to try again.
    this.picked.set(new Set(failed.map((entry) => entry.stashId)));
    if (failed.length === 0) {
      this.notifications.success(
        `Requested ${done.length} scene${done.length === 1 ? '' : 's'}`,
        'Whisparr is searching for them.',
      );
    } else if (done.length === 0) {
      this.notifications.error('Couldn’t request them', failed[0].reason);
    } else {
      this.notifications.error(
        `${failed.length} couldn’t be requested`,
        `${done.length} went to Whisparr. ${failed[0].reason}`,
      );
    }
  }

  /** One at a time: each is looked up in its catalog before it's kept. */
  private async addWanted(provider: string, ids: string[]): Promise<void> {
    const failed: string[] = [];
    let reason = '';
    for (const id of ids) {
      try {
        await firstValueFrom(this.wantsApi.add(provider, id));
      } catch (error) {
        failed.push(id);
        reason ||= reasonOf(error);
      }
    }
    const added = ids.length - failed.length;
    this.picked.set(new Set(failed));
    if (failed.length === 0) {
      this.notifications.success(
        `Added ${added} scene${added === 1 ? '' : 's'} to Wanted`,
        'Find missing searches for them.',
      );
    } else {
      this.notifications.error(`${failed.length} couldn’t be added to Wanted`, reason);
    }
  }
}

function reasonOf(error: unknown): string {
  return (error as { error?: { message?: string } }).error?.message ?? 'Try again in a moment.';
}
