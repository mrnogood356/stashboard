import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { StatusPillComponent, StatusTone } from '../../../shared/status-pill/status-pill.component';
import { ListView } from '../../../shared/view-switch/view-switch';
import { CatalogWantsApiService, type CatalogWant } from '../../../core/api/catalog-wants.service';
import type { AcquisitionLifecycleFilter } from '../../../core/api/acquisition.types';
import { AppNotificationsService } from '../../../core/notifications/app-notifications.service';

/**
 * Scenes wanted from a catalog Whisparr doesn't know (FansDB, ThePornDB…),
 * on the Wanted page: Find missing searches Prowlarr for them. Shown only
 * when there are any (or they couldn't be read), and filtered like the page.
 */
@Component({
  selector: 'app-catalog-wants',
  imports: [RouterLink, StatusPillComponent],
  templateUrl: './catalog-wants.component.html',
  styleUrl: './catalog-wants.component.scss',
})
export class CatalogWantsComponent implements OnInit {
  private readonly api = inject(CatalogWantsApiService);
  private readonly notifications = inject(AppNotificationsService);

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

  /** Grid, List or Compact: the same as the page's list. */
  protected readonly viewValue = signal<ListView>('grid');
  @Input() set view(value: ListView | null | undefined) {
    this.viewValue.set(value ?? 'grid');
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

  protected stateText(want: CatalogWant): string {
    switch (want.state) {
      case 'downloading':
        return 'Downloading';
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

  protected pillLabel(want: CatalogWant): string {
    switch (want.state) {
      case 'downloading':
        return 'Downloading';
      case 'found':
        return 'Match found';
      default:
        return 'Requested';
    }
  }

  protected pillTone(want: CatalogWant): StatusTone {
    return want.state === 'downloading' ? 'downloading' : 'requested';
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
