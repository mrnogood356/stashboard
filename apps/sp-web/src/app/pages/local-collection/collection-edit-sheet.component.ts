import { Component, EventEmitter, Input, OnDestroy, Output, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Observable, Subject, Subscription, catchError, debounceTime, of, switchMap } from 'rxjs';
import {
  LocalLibraryService,
  LocalPerformer,
  LocalPerformerUpdate,
  LocalStudio,
  LocalStudioUpdate,
  PeopleResults,
} from '../../core/api/local-library.service';
import { SheetComponent } from '../../shared/sheet/sheet.component';

type Named = { id: string; name: string };

/** Stash's genders, in the order its own Edit tab lists them. */
export const PERFORMER_GENDERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'FEMALE', label: 'Female' },
  { value: 'MALE', label: 'Male' },
  { value: 'TRANSGENDER_FEMALE', label: 'Transgender female' },
  { value: 'TRANSGENDER_MALE', label: 'Transgender male' },
  { value: 'INTERSEX', label: 'Intersex' },
  { value: 'NON_BINARY', label: 'Non-binary' },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINK = /^https?:\/\/\S+$/;

/**
 * A library performer's or studio's details, as in Stash's Edit tab: names,
 * links, about, picture, and a performer's facts or a studio's parent. Saved
 * straight to Stash; only what changed is sent.
 */
@Component({
  selector: 'app-collection-edit-sheet',
  imports: [FormsModule, SheetComponent],
  templateUrl: './collection-edit-sheet.component.html',
  styleUrl: './collection-edit-sheet.component.scss',
})
export class CollectionEditSheetComponent implements OnDestroy {
  private readonly library = inject(LocalLibraryService);

  @Input() open = false;
  @Input() set entity(value: LocalPerformer | LocalStudio | null) {
    this.original = value;
    if (value) {
      this.reset(value);
    }
  }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly saved = new EventEmitter<LocalPerformer | LocalStudio>();

  private original: LocalPerformer | LocalStudio | null = null;
  /** Bumped whenever the sheet starts over: a save for what it showed before is ignored. */
  private generation = 0;
  private savingFor: string | null = null;

  protected readonly genders = PERFORMER_GENDERS;
  protected readonly isPerformer = signal(true);
  protected readonly name = signal('');
  protected readonly disambiguation = signal('');
  protected readonly aliases = signal('');
  protected readonly gender = signal('');
  protected readonly birthdate = signal('');
  protected readonly deathDate = signal('');
  protected readonly country = signal('');
  protected readonly details = signal('');
  protected readonly urls = signal('');
  protected readonly imageUrl = signal('');
  protected readonly parent = signal<Named | null>(null);

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Looking for a parent studio. */
  protected readonly pickingParent = signal(false);
  protected readonly parentQuery = signal('');
  protected readonly parentResults = signal<Named[]>([]);
  protected readonly parentSearching = signal(false);
  private readonly queries = new Subject<string>();
  private readonly searchSubscription: Subscription = this.queries
    .pipe(
      debounceTime(250),
      switchMap((query): Observable<PeopleResults> => {
        if (query.trim().length < 2) {
          this.parentSearching.set(false);
          return of({ performers: [], studios: [] });
        }
        this.parentSearching.set(true);
        return this.library
          .searchPeople(query.trim())
          .pipe(catchError(() => of({ performers: [], studios: [] } as PeopleResults)));
      }),
    )
    .subscribe((results) => {
      // Not the studio itself: it can't be its own parent.
      const self = this.original?.id;
      this.parentResults.set(results.studios.filter((studio) => studio.id !== self));
      this.parentSearching.set(false);
    });

  ngOnDestroy(): void {
    this.searchSubscription.unsubscribe();
  }

  private reset(entity: LocalPerformer | LocalStudio): void {
    const performer = isPerformer(entity) ? entity : null;
    const studio = isPerformer(entity) ? null : entity;
    this.isPerformer.set(!!performer);
    this.name.set(entity.name);
    this.disambiguation.set(performer?.disambiguation ?? '');
    this.aliases.set((entity.aliases ?? []).join('\n'));
    this.gender.set(performer?.gender ?? '');
    this.birthdate.set(performer?.birthdate ?? '');
    this.deathDate.set(performer?.deathDate ?? '');
    this.country.set(performer?.country ?? '');
    this.details.set((performer ? performer.details : studio?.details) ?? '');
    this.urls.set((entity.urls ?? []).join('\n'));
    this.imageUrl.set('');
    this.parent.set(studio?.parent ? { id: studio.parent.id, name: studio.parent.name } : null);
    if (this.original?.id !== this.savingFor) {
      // Another performer or studio: an earlier save is no longer this sheet's.
      this.generation += 1;
      this.saving.set(false);
      this.savingFor = null;
    }
    this.error.set(null);
    this.stopPickingParent();
  }

  protected startPickingParent(): void {
    this.pickingParent.set(true);
    this.parentQuery.set('');
    this.parentResults.set([]);
    this.queries.next('');
  }

  protected stopPickingParent(): void {
    this.pickingParent.set(false);
    this.parentQuery.set('');
  }

  protected onParentQuery(value: string): void {
    this.parentQuery.set(value);
    this.queries.next(value);
  }

  protected pickParent(studio: Named): void {
    this.parent.set({ id: studio.id, name: studio.name });
    this.stopPickingParent();
  }

  /** What differs from Stash's copy, ready to send. */
  protected changes(): LocalPerformerUpdate | LocalStudioUpdate {
    const entity = this.original;
    if (!entity) {
      return {};
    }
    const text = (value: string) => value.trim() || null;
    const update: LocalPerformerUpdate & LocalStudioUpdate = {};
    if (this.name().trim() !== entity.name) {
      update.name = this.name().trim();
    }
    const aliases = lines(this.aliases());
    if (aliases.join('\n') !== (entity.aliases ?? []).join('\n')) {
      update.aliases = aliases;
    }
    const urls = lines(this.urls());
    if (urls.join('\n') !== (entity.urls ?? []).join('\n')) {
      update.urls = urls;
    }
    if (this.imageUrl().trim()) {
      update.imageUrl = this.imageUrl().trim();
    }
    if (isPerformer(entity)) {
      for (const [key, value, was] of [
        ['disambiguation', this.disambiguation(), entity.disambiguation],
        ['gender', this.gender(), entity.gender],
        ['birthdate', this.birthdate(), entity.birthdate],
        ['deathDate', this.deathDate(), entity.deathDate ?? null],
        ['country', this.country(), entity.country],
        ['details', this.details(), entity.details],
      ] as const) {
        if (text(value) !== (was ?? null)) {
          update[key] = text(value);
        }
      }
    } else {
      if (text(this.details()) !== (entity.details ?? null)) {
        update.details = text(this.details());
      }
      if ((this.parent()?.id ?? null) !== (entity.parent?.id ?? null)) {
        update.parentId = this.parent()?.id ?? null;
      }
    }
    return update;
  }

  protected problem(): string | null {
    if (!this.name().trim()) {
      return this.isPerformer() ? 'A performer needs a name.' : 'A studio needs a name.';
    }
    if (this.isPerformer()) {
      for (const [label, value] of [
        ['birthday', this.birthdate()],
        ['date they died', this.deathDate()],
      ] as const) {
        if (value.trim() && !DATE.test(value.trim())) {
          return `Write the ${label} as YYYY-MM-DD.`;
        }
      }
    }
    const links = lines(this.urls());
    if (this.original?.oneLinkOnly && links.length > 1) {
      return 'This version of Stash keeps only one link. Keep one, or update Stash for more.';
    }
    const bad = links.find((url) => !LINK.test(url));
    if (bad) {
      return `“${bad}” isn’t a link: links start with http:// or https://.`;
    }
    const picture = this.imageUrl().trim();
    if (picture && !LINK.test(picture)) {
      return 'The picture’s address starts with http:// or https://.';
    }
    return null;
  }

  protected save(): void {
    const entity = this.original;
    if (!entity || this.saving() || this.problem()) {
      return;
    }
    const update = this.changes();
    if (Object.keys(update).length === 0) {
      this.closed.emit();
      return;
    }
    this.saving.set(true);
    this.savingFor = entity.id;
    this.error.set(null);
    const generation = this.generation;
    const request: Observable<LocalPerformer | LocalStudio> = isPerformer(entity)
      ? this.library.updatePerformer(entity.id, update as LocalPerformerUpdate)
      : this.library.updateStudio(entity.id, update as LocalStudioUpdate);
    request.subscribe({
      next: (saved) => {
        if (generation !== this.generation) {
          return;
        }
        this.saving.set(false);
        this.savingFor = null;
        this.saved.emit(saved);
      },
      error: (error: unknown) => {
        if (generation !== this.generation) {
          return;
        }
        this.saving.set(false);
        this.savingFor = null;
        this.error.set(`Couldn’t save that to Stash. ${describe(error)}`);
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

function isPerformer(entity: LocalPerformer | LocalStudio): entity is LocalPerformer {
  return 'gender' in entity;
}

/** One entry a line, blanks and repeats dropped. */
function lines(value: string): string[] {
  return [
    ...new Set(
      value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

/** The API's checks answer with a list of messages; Stash with one. */
function describe(error: unknown): string {
  const body =
    error instanceof HttpErrorResponse ? (error.error as { message?: unknown } | null) : null;
  if (typeof body?.message === 'string') {
    return body.message;
  }
  if (Array.isArray(body?.message) && body.message.every((entry) => typeof entry === 'string')) {
    return (body.message as string[]).join(' ');
  }
  return 'Check that Stash is running and try again.';
}
