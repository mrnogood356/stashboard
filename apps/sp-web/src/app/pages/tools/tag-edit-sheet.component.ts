import { Component, EventEmitter, Input, OnDestroy, Output, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, catchError, debounceTime, of, switchMap } from 'rxjs';
import {
  LocalLibraryService,
  LocalTag,
  LocalTagUpdate,
} from '../../core/api/local-library.service';
import { SheetComponent } from '../../shared/sheet/sheet.component';

type Named = { id: string; name: string };

/**
 * A tag's name, other names, description and the tags it sits under, as in
 * Stash's Edit tab. Saved straight to Stash; only what changed is sent.
 */
@Component({
  selector: 'app-tag-edit-sheet',
  imports: [FormsModule, SheetComponent],
  templateUrl: './tag-edit-sheet.component.html',
  styleUrl: '../local-scene/scene-edit-sheet.component.scss',
})
export class TagEditSheetComponent implements OnDestroy {
  private readonly library = inject(LocalLibraryService);

  @Input() open = false;
  @Input() set tag(value: LocalTag | null) {
    this.original = value;
    if (value) {
      this.reset(value);
    }
  }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly saved = new EventEmitter<LocalTag>();

  protected original: LocalTag | null = null;

  protected readonly name = signal('');
  protected readonly aliases = signal('');
  protected readonly description = signal('');
  protected readonly parents = signal<Named[]>([]);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly picking = signal(false);
  protected readonly query = signal('');
  protected readonly results = signal<Named[]>([]);
  protected readonly searching = signal(false);
  private readonly queries = new Subject<string>();
  private readonly searchSubscription: Subscription = this.queries
    .pipe(
      debounceTime(250),
      switchMap((query) => {
        if (!query.trim()) {
          this.searching.set(false);
          return of([] as Named[]);
        }
        this.searching.set(true);
        return this.library.searchTags(query.trim()).pipe(catchError(() => of([] as Named[])));
      }),
    )
    .subscribe((tags) => {
      // Not itself, nor a tag anywhere under it: Stash won't make a loop.
      const self = this.original;
      const below = new Set([
        ...(self?.children.map((child) => child.id) ?? []),
        ...(self?.descendantIds ?? []),
      ]);
      this.results.set(tags.filter((tag) => tag.id !== self?.id && !below.has(tag.id)));
      this.searching.set(false);
    });

  ngOnDestroy(): void {
    this.searchSubscription.unsubscribe();
  }

  private reset(tag: LocalTag): void {
    this.name.set(tag.name);
    this.aliases.set(tag.aliases.join('\n'));
    this.description.set(tag.description ?? '');
    this.parents.set(tag.parents.map(({ id, name }) => ({ id, name })));
    this.error.set(null);
    this.stopPicking();
  }

  protected startPicking(): void {
    this.picking.set(true);
    this.query.set('');
    this.results.set([]);
    this.queries.next('');
  }

  protected stopPicking(): void {
    this.picking.set(false);
    this.query.set('');
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    this.queries.next(value);
  }

  protected addParent(tag: Named): void {
    if (!this.parents().some((entry) => entry.id === tag.id)) {
      this.parents.update((list) => [...list, { id: tag.id, name: tag.name }]);
    }
    this.query.set('');
    this.results.set([]);
  }

  protected removeParent(id: string): void {
    this.parents.update((list) => list.filter((entry) => entry.id !== id));
  }

  protected changes(): LocalTagUpdate {
    const tag = this.original;
    if (!tag) {
      return {};
    }
    const update: LocalTagUpdate = {};
    if (this.name().trim() !== tag.name) {
      update.name = this.name().trim();
    }
    const aliases = [
      ...new Set(
        this.aliases()
          .split('\n')
          .map((alias) => alias.trim())
          .filter(Boolean),
      ),
    ];
    if (aliases.join('\n') !== tag.aliases.join('\n')) {
      update.aliases = aliases;
    }
    const description = this.description().trim() || null;
    if (tag.descriptionSupported && description !== (tag.description ?? null)) {
      update.description = description;
    }
    const parentIds = this.parents().map((entry) => entry.id);
    if (parentIds.join(',') !== tag.parents.map((entry) => entry.id).join(',')) {
      update.parentIds = parentIds;
    }
    return update;
  }

  protected problem(): string | null {
    return this.name().trim() ? null : 'A tag needs a name.';
  }

  protected save(): void {
    const tag = this.original;
    if (!tag || this.saving() || this.problem()) {
      return;
    }
    const update = this.changes();
    if (Object.keys(update).length === 0) {
      this.closed.emit();
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.library.updateTag(tag.id, update).subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.saved.emit(saved);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        const body =
          error instanceof HttpErrorResponse ? (error.error as { message?: unknown } | null) : null;
        const message =
          typeof body?.message === 'string'
            ? body.message
            : Array.isArray(body?.message)
              ? (body.message as unknown[]).filter((entry) => typeof entry === 'string').join(' ')
              : 'Check that Stash is running and try again.';
        this.error.set(`Couldn’t save that to Stash. ${message}`);
      },
    });
  }

  protected close(): void {
    if (this.saving()) {
      return;
    }
    if (this.original) {
      this.reset(this.original);
    }
    this.closed.emit();
  }
}
