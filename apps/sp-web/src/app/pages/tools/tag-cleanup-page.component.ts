import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subject, Subscription, catchError, debounceTime, of, switchMap } from 'rxjs';
import {
  LocalLibraryService,
  LocalTag,
  SimilarTagGroup,
} from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { TagEditSheetComponent } from './tag-edit-sheet.component';

/**
 * Tags written more than one way ("Blonde", "blondes"), side by side. You
 * pick which to keep and which to fold into it; nothing merges until you do.
 */
@Component({
  selector: 'app-tag-cleanup-page',
  imports: [RouterLink, FormsModule, TagEditSheetComponent],
  templateUrl: './tag-cleanup-page.component.html',
  styleUrls: ['./tools-shared.scss', './tag-cleanup-page.component.scss'],
})
export class TagCleanupPageComponent implements OnInit, OnDestroy {
  private readonly library = inject(LocalLibraryService);
  private readonly notifications = inject(AppNotificationsService);

  /** Finding a tag to edit. */
  protected readonly findQuery = signal('');
  protected readonly found = signal<Array<{ id: string; name: string }>>([]);
  protected readonly finding = signal(false);
  /** The tag in the Edit sheet, once it's loaded. */
  protected readonly editing = signal<LocalTag | null>(null);
  protected readonly opening = signal<string | null>(null);
  private readonly findQueries = new Subject<string>();
  private readonly findSubscription: Subscription = this.findQueries
    .pipe(
      debounceTime(250),
      switchMap((query) => {
        if (!query.trim()) {
          this.finding.set(false);
          return of([]);
        }
        this.finding.set(true);
        return this.library.searchTags(query.trim()).pipe(catchError(() => of([])));
      }),
    )
    .subscribe((tags) => {
      this.found.set(tags);
      this.finding.set(false);
    });

  protected readonly groups = signal<SimilarTagGroup[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  /** Per group (by its first tag): the tag kept, and the tags folded in. */
  protected readonly keep = signal<Record<string, string>>({});
  protected readonly fold = signal<Record<string, string[]>>({});
  protected readonly confirming = signal<string | null>(null);
  protected readonly merging = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.findSubscription.unsubscribe();
  }

  protected onFind(value: string): void {
    this.findQuery.set(value);
    this.findQueries.next(value);
  }

  /** Loads a tag as Stash has it now, then opens its Edit sheet. */
  protected edit(tagId: string): void {
    if (this.opening()) {
      return;
    }
    this.opening.set(tagId);
    this.library.tag(tagId).subscribe({
      next: (tag) => {
        this.opening.set(null);
        this.editing.set(tag);
      },
      error: () => {
        this.opening.set(null);
        this.notifications.error('Couldn’t open that tag', 'Check that Stash is running.');
      },
    });
  }

  protected onTagSaved(tag: LocalTag): void {
    this.editing.set(null);
    this.found.update((list) =>
      list.map((entry) => (entry.id === tag.id ? { id: tag.id, name: tag.name } : entry)),
    );
    this.notifications.success('Saved', `${tag.name} is saved in Stash.`);
    // A new name or other name can change which tags look alike.
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.library.similarTags().subscribe({
      next: (groups) => {
        // A reload after an edit keeps what you picked, tag by tag: a group's
        // tags can change, and with them its key. A tag you hadn't seen starts
        // left out. Any first tap on Merge is forgotten: the choices it asked
        // about may have changed.
        const seen = new Set<string>();
        const keptBefore = new Set<string>();
        const foldedBefore = new Set<string>();
        for (const group of this.groups()) {
          const k = key(group);
          const kept = this.keep()[k] ?? group.keepId;
          keptBefore.add(kept);
          for (const tag of group.tags) {
            seen.add(tag.id);
          }
          for (const id of this.fold()[k] ?? []) {
            if (id !== kept) {
              foldedBefore.add(id);
            }
          }
        }
        this.confirming.set(null);
        this.groups.set(groups);
        const keep: Record<string, string> = {};
        const fold: Record<string, string[]> = {};
        for (const group of groups) {
          const k = key(group);
          const ids = group.tags.map((tag) => tag.id);
          const known = ids.some((id) => seen.has(id));
          keep[k] = (known && ids.find((id) => keptBefore.has(id))) || group.keepId;
          const others = ids.filter((id) => id !== keep[k]);
          fold[k] = known ? others.filter((id) => foldedBefore.has(id)) : others;
        }
        this.keep.set(keep);
        this.fold.set(fold);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  protected groupKey(group: SimilarTagGroup): string {
    return key(group);
  }

  protected kept(group: SimilarTagGroup): string {
    return this.keep()[key(group)] ?? group.keepId;
  }

  protected folded(group: SimilarTagGroup, id: string): boolean {
    return (this.fold()[key(group)] ?? []).includes(id);
  }

  protected setKeep(group: SimilarTagGroup, id: string): void {
    const k = key(group);
    this.keep.update((all) => ({ ...all, [k]: id }));
    // The kept tag can't also be folded in; the old kept one now can be.
    this.fold.update((all) => ({
      ...all,
      [k]: group.tags.filter((tag) => tag.id !== id).map((tag) => tag.id),
    }));
    this.confirming.set(null);
  }

  protected toggleFold(group: SimilarTagGroup, id: string): void {
    const k = key(group);
    this.fold.update((all) => {
      const current = all[k] ?? [];
      return {
        ...all,
        [k]: current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
      };
    });
    this.confirming.set(null);
  }

  protected foldCount(group: SimilarTagGroup): number {
    return (this.fold()[key(group)] ?? []).filter((id) => id !== this.kept(group)).length;
  }

  protected keptName(group: SimilarTagGroup): string {
    return group.tags.find((tag) => tag.id === this.kept(group))?.name ?? '';
  }

  /** First tap asks, second tap merges. */
  protected merge(group: SimilarTagGroup): void {
    const k = key(group);
    if (this.confirming() !== k) {
      this.confirming.set(k);
      return;
    }
    const destination = this.kept(group);
    const sources = (this.fold()[k] ?? []).filter((id) => id !== destination);
    this.merging.set(k);
    this.library.mergeTags(destination, sources).subscribe({
      next: () => {
        this.merging.set(null);
        this.confirming.set(null);
        const name = this.keptName(group);
        const left = group.tags.filter(
          (tag) => tag.id === destination || !sources.includes(tag.id),
        );
        this.groups.update((groups) =>
          groups
            // The tag kept becomes the group's default, whichever it was.
            .map((entry) =>
              key(entry) === k ? { ...entry, keepId: destination, tags: left } : entry,
            )
            .filter((entry) => entry.tags.length > 1),
        );
        this.notifications.success(
          'Merged',
          `${sources.length} ${sources.length === 1 ? 'tag' : 'tags'} merged into ${name}.`,
        );
      },
      error: () => {
        this.merging.set(null);
        this.notifications.error("Couldn't merge those tags", 'Check that Stash is running.');
      },
    });
  }
}

function key(group: SimilarTagGroup): string {
  return group.tags
    .map((tag) => tag.id)
    .sort()
    .join(',');
}
