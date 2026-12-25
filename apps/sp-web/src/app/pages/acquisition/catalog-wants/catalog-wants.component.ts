import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import type { Observable } from 'rxjs';
import { RouterLink } from '@angular/router';
import { SceneStatusBadgeComponent } from '../../../shared/scene-status-badge/scene-status-badge.component';
import type { SceneStatus } from '../../../core/api/discover.types';
import { CatalogWantsApiService, type CatalogWant } from '../../../core/api/catalog-wants.service';
import type { AcquisitionLifecycleFilter } from '../../../core/api/acquisition.types';
import { AppNotificationsService } from '../../../core/notifications/app-notifications.service';
import { FindMissingApiService, type FindMissing } from '../../../core/api/find-missing.service';

/**
 * Scenes wanted from a catalog Whisparr doesn't know (FansDB, ThePornDB…),
 * on the Wanted page: Find missing searches Prowlarr for them. Shown only
 * when there are any (or they couldn't be read), and filtered like the page.
 */
@Component({
  selector: 'app-catalog-wants',
  imports: [RouterLink, SceneStatusBadgeComponent],
  templateUrl: './catalog-wants.component.html',
  styleUrl: './catalog-wants.component.scss',
})
export class CatalogWantsComponent implements OnInit {
  private readonly api = inject(CatalogWantsApiService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly findMissing = inject(FindMissingApiService);

  private readonly query = signal('');
  private readonly lifecycle = signal<AcquisitionLifecycleFilter>('ANY');

  /** The page's search: only wanted scenes whose title or studio has it. */
  @Input() set search(value: string | null | undefined) {
    this.query.set((value ?? '').trim().toLowerCase());
  }

  /** The page's tab: Wanted, Downloading or everything show these; the rest don't. */
  @Input() set lifecycleFilter(value: AcquisitionLifecycleFilter | null | undefined) {
    this.lifecycle.set(value ?? 'ANY');
  }

  protected readonly wants = signal<CatalogWant[]>([]);
  /** The list couldn't be read; null when it was. */
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadingList = signal(false);
  protected readonly removing = signal<ReadonlySet<string>>(new Set());
  /** Removals done so far: an answer read before one finished is out of date. */
  private removals = 0;

  /** The ones the page's search and tab show. */
  protected readonly shown = computed(() => {
    const query = this.query();
    const lifecycle = this.lifecycle();
    return this.wants().filter((want) => {
      const tab: AcquisitionLifecycleFilter =
        want.state === 'downloading' ? 'DOWNLOADING' : 'REQUESTED';
      if (lifecycle !== 'ANY' && lifecycle !== tab) {
        return false;
      }
      return (
        !query ||
        want.title.toLowerCase().includes(query) ||
        (want.studio ?? '').toLowerCase().includes(query)
      );
    });
  });

  /** The shown scenes by catalog (FansDB, ThePornDB…), each catalog's in the list's order. */
  protected readonly groups = computed(() => {
    const byProvider = new Map<string, { provider: string; label: string; wants: CatalogWant[] }>();
    for (const want of this.shown()) {
      const group = byProvider.get(want.provider) ?? {
        provider: want.provider,
        label: want.providerLabel,
        wants: [],
      };
      group.wants.push(want);
      byProvider.set(want.provider, group);
    }
    return [...byProvider.values()];
  });

  /** Searches on their way: a scene's key, or `catalog:` and the catalog. */
  protected readonly searching = signal<ReadonlySet<string>>(new Set());

  /** Searches one scene now; Find missing keeps searching the rest by itself. */
  protected searchOne(want: CatalogWant): void {
    this.run(this.keyOf(want), this.findMissing.searchScene(want.sceneId), want.title);
  }

  /** Searches every scene from one catalog, one after another. */
  protected searchCatalog(group: { provider: string; label: string }): void {
    this.run(
      `catalog:${group.provider}`,
      this.findMissing.searchCatalog(group.provider),
      group.label,
    );
  }

  private run(key: string, request: Observable<FindMissing>, name: string): void {
    if (this.searching().has(key)) {
      return;
    }
    this.searching.update((keys) => new Set([...keys, key]));
    const done = () =>
      this.searching.update((keys) => new Set([...keys].filter((item) => item !== key)));
    request.subscribe({
      next: (status) => {
        done();
        if (status.notice) {
          this.notifications.info(name, status.notice);
        } else {
          this.notifications.success('Searched', name);
        }
        // What the search found (or that it's downloading) shows here.
        this.refresh();
      },
      error: (error: { error?: { message?: string } }) => {
        done();
        this.notifications.error('Couldn’t search', error.error?.message ?? 'Try again.');
        // A failed search is noted on the scene too.
        this.refresh();
      },
    });
  }

  ngOnInit(): void {
    this.refresh();
  }

  /**
   * Reads the list again (the page's live refresh calls this). An answer
   * read before a removal finished is read again, so it can't bring the
   * removed scene back.
   */
  refresh(): void {
    if (this.loadingList()) {
      return;
    }
    this.loadingList.set(true);
    const removalsBefore = this.removals;
    this.api.list().subscribe({
      next: (wants) => {
        this.loadingList.set(false);
        if (this.removals !== removalsBefore) {
          this.refresh();
          return;
        }
        this.loadError.set(null);
        // One being removed stays, its Remove button off, until the removal
        // succeeds: if it fails, it's still there to try again.
        this.wants.set(wants);
      },
      error: (error: { error?: { message?: string } }) => {
        this.loadingList.set(false);
        this.loadError.set(error.error?.message ?? 'The list couldn’t be read.');
      },
    });
  }

  protected keyOf(want: CatalogWant): string {
    return `${want.provider}|${want.sceneId}`;
  }

  /** The dot and label every list shares: downloading, or still wanted. */
  protected badgeStatus(want: CatalogWant): SceneStatus {
    return { state: want.state === 'downloading' ? 'DOWNLOADING' : 'REQUESTED' };
  }

  /** What follows the dot for one still wanted: where its search stands. */
  protected stateDetail(want: CatalogWant): string | null {
    switch (want.state) {
      case 'downloading':
        return null;
      case 'found':
        return 'A match is waiting in Find missing';
      case 'not-found':
        return want.nextSearchAt
          ? `Not found yet · next search ${new Date(want.nextSearchAt).toLocaleDateString()}`
          : 'Not found yet';
      default:
        return 'Waiting to be searched';
    }
  }

  protected remove(want: CatalogWant): void {
    const key = this.keyOf(want);
    if (this.removing().has(key)) {
      return;
    }
    this.removing.update((keys) => new Set([...keys, key]));
    const done = () =>
      this.removing.update((keys) => new Set([...keys].filter((item) => item !== key)));
    this.api.remove(want.provider, want.sceneId).subscribe({
      next: () => {
        this.removals += 1;
        this.wants.update((wants) => wants.filter((item) => this.keyOf(item) !== key));
        done();
      },
      error: (error: { error?: { message?: string } }) => {
        done();
        this.notifications.error('Couldn’t take it off Wanted', error.error?.message ?? '');
      },
    });
  }
}
