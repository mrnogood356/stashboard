import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  NzbpornApiService,
  type NzbpornPage,
  type NzbpornRelease,
  type NzbpornStatus,
} from '../../core/api/nzbporn.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

/**
 * Browse nzbporn: its newest releases (or a search), each with the scene
 * PRDB says it is, and Send, which hands one to SABnzbd or NZBGet.
 */
@Component({
  selector: 'app-nzbporn-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './nzbporn-page.component.html',
  styleUrl: './nzbporn-page.component.scss',
})
export class NzbpornPageComponent implements OnInit {
  private readonly api = inject(NzbpornApiService);
  private readonly notifications = inject(AppNotificationsService);

  protected readonly status = signal<NzbpornStatus | null>(null);
  protected readonly statusError = signal(false);
  protected readonly releases = signal<NzbpornRelease[]>([]);
  protected readonly lastPage = signal<NzbpornPage | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal<string | null>(null);
  /** Releases being sent, and those sent, by id. */
  protected readonly sending = signal<ReadonlySet<string>>(new Set());
  protected readonly sent = signal<ReadonlySet<string>>(new Set());

  protected query = '';
  protected category = 6000;
  /** The search shown: what Load more carries on with. */
  private shown = { query: '', category: 6000 };
  /** Bumped by each new search: an older one's answer is dropped. */
  private generation = 0;

  ngOnInit(): void {
    this.api.status().subscribe({
      next: (status) => {
        this.status.set(status);
        if (status.nzbporn) {
          this.search();
        }
      },
      error: () => this.statusError.set(true),
    });
  }

  /** A new search (or the newest releases): from the first page. */
  protected search(): void {
    this.shown = { query: this.query.trim(), category: Number(this.category) };
    this.releases.set([]);
    this.lastPage.set(null);
    this.load(0);
  }

  protected loadMore(): void {
    const last = this.lastPage();
    if (last?.hasMore && !this.loading()) {
      this.load(last.page + 1);
    }
  }

  protected send(release: NzbpornRelease): void {
    if (this.sending().has(release.id)) {
      return;
    }
    this.sending.update((ids) => new Set([...ids, release.id]));
    const done = () =>
      this.sending.update((ids) => new Set([...ids].filter((id) => id !== release.id)));
    this.api.send(release.id).subscribe({
      next: (result) => {
        done();
        this.sent.update((ids) => new Set([...ids, release.id]));
        this.notifications.success(
          `Sent to ${result.client}`,
          result.broughtIn
            ? 'Once it’s done, Finished downloads brings it into your library.'
            : `It goes to ${result.client}’s “${result.category}” category. Turn on Finished downloads to have it brought into your library.`,
        );
      },
      error: (error: { error?: { message?: string } }) => {
        done();
        this.notifications.error('Couldn’t send it', error.error?.message ?? 'Try again.');
      },
    });
  }

  /** The name to show: the scene's, else the release's own. */
  protected nameOf(release: NzbpornRelease): string {
    return release.scene?.title ?? release.title;
  }

  protected size(bytes: number | null): string {
    if (!bytes) {
      return '';
    }
    const gb = bytes / 1024 ** 3;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
  }

  protected posted(iso: string | null): string {
    return iso ? new Date(iso).toLocaleDateString() : '';
  }

  private load(page: number): void {
    const generation = ++this.generation;
    this.loading.set(true);
    this.loadError.set(null);
    this.api.releases({ query: this.shown.query, category: this.shown.category, page }).subscribe({
      next: (result) => {
        if (generation !== this.generation) {
          return;
        }
        this.loading.set(false);
        this.lastPage.set(result);
        // A release listed again on the next page (new ones came in) shows once.
        const seen = new Set(this.releases().map((release) => release.id));
        this.releases.update((releases) => [
          ...releases,
          ...result.releases.filter((release) => !seen.has(release.id)),
        ]);
      },
      error: (error: { error?: { message?: string } }) => {
        if (generation !== this.generation) {
          return;
        }
        this.loading.set(false);
        this.loadError.set(error.error?.message ?? 'nzbporn couldn’t be reached.');
      },
    });
  }
}
