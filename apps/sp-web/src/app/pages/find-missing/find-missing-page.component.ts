import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import {
  FindMissing,
  FindMissingApiService,
  FindMissingScene,
  FindMissingSettings,
} from '../../core/api/find-missing.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { PageTabsComponent, REQUESTS_TABS } from '../../shared/page-tabs/page-tabs.component';

const OUTCOMES: Record<string, string> = {
  found: 'Match found',
  grabbed: 'Grabbed',
  'none-found': 'Nothing yet',
  failed: 'Search failed',
  skipped: 'Skipped',
};

/**
 * Find missing: searches Prowlarr for wanted scenes Whisparr hasn't found, a
 * few an hour. Sure matches wait here for you to grab or skip (or are
 * grabbed by themselves when you allow it), and every search shows when the
 * scene is looked for again.
 */
@Component({
  selector: 'app-find-missing-page',
  imports: [FormsModule, PageTabsComponent, RouterLink],
  templateUrl: './find-missing-page.component.html',
  styleUrls: [
    '../tools/tools-shared.scss',
    '../tools/smaller-copies-page.component.scss',
    './find-missing-page.component.scss',
  ],
})
export class FindMissingPageComponent implements OnInit {
  protected readonly pageTabs = REQUESTS_TABS;
  private readonly api = inject(FindMissingApiService);
  private readonly notifications = inject(AppNotificationsService);

  protected readonly data = signal<FindMissing | null>(null);
  protected readonly loadError = signal(false);
  protected readonly saving = signal(false);
  protected readonly searching = signal(false);
  /** The scene whose Grab or Skip is being sent. */
  protected readonly busy = signal<string | null>(null);
  protected form: FindMissingSettings | null = null;
  protected readonly hours = Array.from({ length: 24 }, (_, hour) => hour);

  /** Searches other than the matches waiting for you. */
  protected readonly history = computed(
    () => this.data()?.recent.filter((row) => row.outcome !== 'found' || !row.nextSearchAt) ?? [],
  );

  ngOnInit(): void {
    this.api.status().subscribe({
      next: (data) => this.apply(data, 'all'),
      error: () => this.loadError.set(true),
    });
  }

  protected toggleEnabled(enabled: boolean): void {
    const current = this.data()?.settings;
    if (!current) {
      return;
    }
    // The saved settings with just this switch changed: unsaved edits below
    // stay in the form, unsent.
    this.store(
      { ...current, enabled },
      enabled ? 'Find missing is on' : 'Find missing is off',
      'enabled',
    );
  }

  protected save(): void {
    if (this.form) {
      this.store({ ...this.form }, 'Saved', 'all');
    }
  }

  protected searchNow(): void {
    this.searching.set(true);
    this.api.searchNow().subscribe({
      next: (data) => {
        this.searching.set(false);
        this.apply(data);
        if (data.notice) {
          this.notifications.info(data.notice);
        }
      },
      error: (error: { error?: { message?: string } }) => {
        this.searching.set(false);
        this.notifications.error('Couldn’t search', error?.error?.message ?? 'Try again.');
      },
    });
  }

  protected grab(row: FindMissingScene): void {
    this.act(row, this.api.grab(row.sceneId), `Grabbed “${row.title}”`, 'Couldn’t grab it');
  }

  protected skip(row: FindMissingScene): void {
    this.act(
      row,
      this.api.skip(row.sceneId),
      'Skipped; that release won’t be offered again',
      'Couldn’t skip it',
    );
  }

  protected outcomeLabel(outcome: string): string {
    return OUTCOMES[outcome] ?? outcome;
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected gb(bytes: number | null): string {
    return bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : '';
  }

  protected when(iso: string | null): string {
    if (!iso) {
      return '';
    }
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? iso
      : date.toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        });
  }

  private act(
    row: FindMissingScene,
    request: Observable<FindMissing>,
    success: string,
    failed: string,
  ): void {
    this.busy.set(row.sceneId);
    request.subscribe({
      next: (data) => {
        this.busy.set(null);
        this.apply(data);
        this.notifications.success(success);
      },
      error: (error: { error?: { message?: string } }) => {
        this.busy.set(null);
        this.notifications.error(failed, error?.error?.message ?? 'Try again.');
        this.api.status().subscribe({ next: (data) => this.apply(data) });
      },
    });
  }

  private store(settings: FindMissingSettings, success: string, sync: 'all' | 'enabled'): void {
    this.saving.set(true);
    this.api.save(settings).subscribe({
      next: (data) => {
        this.saving.set(false);
        this.apply(data, sync);
        this.notifications.success(success);
      },
      error: (error: { error?: { message?: string } }) => {
        this.saving.set(false);
        this.notifications.error('Couldn’t save', error?.error?.message ?? 'Try again.');
      },
    });
  }

  /**
   * Shows a new status. The settings form is refilled only when asked:
   * after loading or saving it ('all'), or just its switch ('enabled').
   * Searches, grabs and skips leave edits in it alone.
   */
  private apply(data: FindMissing, sync: 'all' | 'enabled' | 'none' = 'none'): void {
    this.loadError.set(false);
    this.data.set(data);
    if (sync === 'all' || !this.form) {
      this.form = { ...data.settings };
    } else if (sync === 'enabled') {
      this.form = { ...this.form, enabled: data.settings.enabled };
    }
  }
}
