import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogWantsApiService, type CatalogWant } from '../../../core/api/catalog-wants.service';
import { AppNotificationsService } from '../../../core/notifications/app-notifications.service';

/**
 * Scenes wanted from a catalog Whisparr doesn't know (FansDB, ThePornDB…),
 * on the Wanted page: Find missing searches Prowlarr for them. Shown only
 * when there are any.
 */
@Component({
  selector: 'app-catalog-wants',
  imports: [RouterLink],
  templateUrl: './catalog-wants.component.html',
  styleUrl: './catalog-wants.component.scss',
})
export class CatalogWantsComponent implements OnInit {
  private readonly api = inject(CatalogWantsApiService);
  private readonly notifications = inject(AppNotificationsService);

  protected readonly wants = signal<CatalogWant[]>([]);
  protected readonly removing = signal<ReadonlySet<string>>(new Set());

  ngOnInit(): void {
    this.api.list().subscribe({
      next: (wants) => this.wants.set(wants),
      // Whisparr's list still shows: this one just stays hidden.
      error: () => this.wants.set([]),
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
          ? `Not found yet · searched again ${new Date(want.nextSearchAt).toLocaleDateString()}`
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
        done();
        this.wants.update((wants) => wants.filter((item) => this.keyOf(item) !== key));
      },
      error: (error: { error?: { message?: string } }) => {
        done();
        this.notifications.error('Couldn’t take it off Wanted', error.error?.message ?? '');
      },
    });
  }
}
