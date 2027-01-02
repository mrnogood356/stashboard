import { Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { FilterRestoreService } from '../../core/navigation/filter-restore.service';
import { Subscription } from 'rxjs';
import {
  SavedFilter,
  SavedFilterPage,
  SavedFiltersApiService,
} from '../../core/api/saved-filters.service';
import { FilterChipComponent, FilterPanelDirective } from '../filter-bar/filter-chip.component';

/**
 * A filter bar's "Saved" chip: the filters you've saved under a name, to put
 * back with a tap, and the ones set now to save. A saved filter is the
 * page's address settings for the keys it's given; putting one back clears
 * any of those it doesn't have.
 */
@Component({
  selector: 'app-saved-filters',
  imports: [FormsModule, FilterChipComponent, FilterPanelDirective],
  templateUrl: './saved-filters.component.html',
  styleUrl: './saved-filters.component.scss',
})
export class SavedFiltersComponent implements OnInit, OnDestroy {
  private readonly api = inject(SavedFiltersApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly restore = inject(FilterRestoreService);

  @Input({ required: true }) page!: SavedFilterPage;
  /** The address settings that make up the page's filters. */
  @Input({ required: true }) keys: readonly string[] = [];
  @Input() testId = 'saved-filters';

  protected readonly saved = signal<SavedFilter[]>([]);
  protected readonly loadError = signal(false);
  /** The list has come back: until then a save could be undone by it. */
  protected readonly loaded = signal(false);
  /** The filters set now, as the address has them. */
  protected readonly current = signal<Record<string, string>>({});
  protected readonly name = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** The saved filter that's on now, if one is. */
  protected readonly active = computed(() => {
    const now = this.current();
    return this.saved().find((filter) => sameQuery(filter.query, now)) ?? null;
  });
  protected readonly hasFilters = computed(() => Object.keys(this.current()).length > 0);

  private subscription: Subscription | null = null;

  ngOnInit(): void {
    this.subscription = this.route.queryParamMap.subscribe((params) =>
      this.current.set(this.read(params)),
    );
    this.load();
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
  }

  protected load(): void {
    this.loadError.set(false);
    this.api.list(this.page).subscribe({
      next: (filters) => {
        this.saved.set(filters);
        this.loaded.set(true);
      },
      error: () => this.loadError.set(true),
    });
  }

  /** Puts a saved filter back: its settings, and none of the others. */
  protected apply(filter: SavedFilter, close: () => void): void {
    const queryParams: Record<string, string | null> = {};
    for (const key of this.keys) {
      queryParams[key] = filter.query[key] ?? null;
    }
    close();
    // Typing still waiting to apply mustn't then undo this.
    this.restore.restored();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }

  protected save(): void {
    const name = this.name().trim();
    if (!name || this.busy() || !this.loaded() || !this.hasFilters()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.api.save(this.page, name, this.current()).subscribe({
      next: (filter) => {
        this.busy.set(false);
        this.name.set('');
        this.saved.update((list) =>
          list.some((entry) => entry.id === filter.id)
            ? list.map((entry) => (entry.id === filter.id ? filter : entry))
            : [...list, filter],
        );
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.error.set(describe(error, 'Couldn’t save these filters.'));
      },
    });
  }

  protected remove(filter: SavedFilter): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.api.remove(filter.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.saved.update((list) => list.filter((entry) => entry.id !== filter.id));
      },
      error: (error: unknown) => {
        this.busy.set(false);
        // Already gone: take it off the list all the same.
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.saved.update((list) => list.filter((entry) => entry.id !== filter.id));
          return;
        }
        this.error.set(describe(error, `Couldn’t delete “${filter.name}”.`));
      },
    });
  }

  private read(params: ParamMap): Record<string, string> {
    const query: Record<string, string> = {};
    for (const key of this.keys) {
      const value = params.get(key);
      if (value !== null && value !== '') {
        query[key] = value;
      }
    }
    return query;
  }
}

function sameQuery(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function describe(error: unknown, fallback: string): string {
  const message =
    error instanceof HttpErrorResponse
      ? (error.error as { message?: unknown } | null)?.message
      : null;
  if (typeof message === 'string' && message) {
    return message;
  }
  if (Array.isArray(message) && message.every((entry) => typeof entry === 'string')) {
    return message.join(' ');
  }
  return `${fallback} Try again.`;
}
