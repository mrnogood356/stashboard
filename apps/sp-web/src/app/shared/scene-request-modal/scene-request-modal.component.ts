import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { Observable, Subscription } from 'rxjs';
import { ButtonDirective } from 'primeng/button';
import { SheetComponent } from '../sheet/sheet.component';
import { Message } from 'primeng/message';
import { MultiSelect } from 'primeng/multiselect';
import { ProgressSpinner } from 'primeng/progressspinner';
import { Select } from 'primeng/select';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { DiscoverService } from '../../core/api/discover.service';
import { MoviesService } from '../../core/api/movies.service';
import type { SubmitMovieRequestResponse } from '../../core/api/movies.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import {
  OwnedCopy,
  SceneRequestOptions,
  SubmitSceneRequestPayload,
} from '../../core/api/discover.types';
import { describeMutationError } from '../integration-repair/integration-repair.utils';
import { OwnedCopiesWarningComponent } from '../owned-copies-warning/owned-copies-warning.component';

type StringSelectOption = {
  label: string;
  value: string;
  disabled?: boolean;
};

type NumberSelectOption = {
  label: string;
  value: number;
  disabled?: boolean;
};

@Component({
  selector: 'app-scene-request-modal',
  imports: [
    ReactiveFormsModule,
    SheetComponent,
    ButtonDirective,
    Message,
    ProgressSpinner,
    Select,
    ToggleSwitch,
    MultiSelect,
    OwnedCopiesWarningComponent,
  ],
  templateUrl: './scene-request-modal.component.html',
  styleUrl: './scene-request-modal.component.scss',
})
export class SceneRequestModalComponent implements OnChanges, OnDestroy {
  private readonly discoverService = inject(DiscoverService);
  private readonly moviesService = inject(MoviesService);
  private readonly notifications = inject(AppNotificationsService);
  private loadedForSceneId: string | null = null;
  private loadingSceneId: string | null = null;
  private optionsLoadSub: Subscription | null = null;
  private ownedLoadSub: Subscription | null = null;
  private ownedCheckedFor: string | null = null;

  @Input() open = false;
  @Input() sceneId: string | null = null;
  @Input() sceneTitle: string | null = null;
  @Input() sceneImageUrl: string | null = null;
  /**
   * A full movie from ThePornDB (issue #193) instead of a scene: `sceneId`
   * is then the movie's id, and Whisparr adds it as a movie.
   */
  @Input() kind: 'scene' | 'movie' = 'scene';

  @Output() closed = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<string>();
  /** A movie was added, with where it is in Whisparr now (it may have had it). */
  @Output() movieAdded = new EventEmitter<SubmitMovieRequestResponse>();

  protected readonly requestOptionsLoading = signal(false);
  protected readonly requestOptionsError = signal<string | null>(null);
  protected readonly requestOptions = signal<Omit<SceneRequestOptions, 'scene'> | null>(null);
  protected readonly requestSubmitLoading = signal(false);
  protected readonly requestSubmitError = signal<string | null>(null);
  /** Copies you likely already have; the form waits behind them until you say go. */
  protected readonly ownedCopies = signal<OwnedCopy[]>([]);
  protected readonly ownedChecking = signal(false);
  protected readonly ownedAcknowledged = signal(false);
  protected readonly showOwnedWarning = computed(
    () => this.ownedCopies().length > 0 && !this.ownedAcknowledged(),
  );

  protected readonly rootFolderOptions = computed<StringSelectOption[]>(() => {
    const options = this.requestOptions();
    if (!options) {
      return [];
    }

    return options.rootFolders.map((folder) => ({
      label: folder.accessible ? folder.path : `${folder.path} (Unavailable)`,
      value: folder.path,
      disabled: !folder.accessible,
    }));
  });

  protected readonly qualityProfileOptions = computed<NumberSelectOption[]>(() => {
    const options = this.requestOptions();
    if (!options) {
      return [];
    }

    return options.qualityProfiles.map((profile) => ({
      label: profile.name,
      value: profile.id,
    }));
  });

  protected readonly tagOptions = computed<NumberSelectOption[]>(() => {
    const options = this.requestOptions();
    if (!options) {
      return [];
    }

    return options.tags.map((tag) => ({
      label: tag.label,
      value: tag.id,
    }));
  });

  protected readonly requestForm = new FormGroup({
    monitored: new FormControl(true, { nonNullable: true }),
    rootFolderPath: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    searchForMovie: new FormControl(true, { nonNullable: true }),
    qualityProfileId: new FormControl<number | null>(null, {
      validators: [Validators.required, Validators.min(1)],
    }),
    tags: new FormControl<number[]>([], { nonNullable: true }),
  });

  ngOnChanges(): void {
    if (!this.open) {
      this.cancelOptionsLoad();
      this.cancelOwnedCheck();
      this.requestOptionsLoading.set(false);
      this.requestSubmitLoading.set(false);
      return;
    }

    this.requestSubmitError.set(null);

    const nextSceneId = this.sceneId?.trim() ?? '';
    if (!nextSceneId) {
      this.requestOptionsError.set('Scene id is required to request this scene.');
      return;
    }

    // Each time the dialog opens, ask again before requesting.
    this.ownedAcknowledged.set(false);
    if (this.kind === 'scene' && this.ownedCheckedFor !== nextSceneId) {
      this.checkOwnedCopies(nextSceneId);
    }

    if (this.loadedForSceneId === nextSceneId && this.requestOptions()) {
      return;
    }

    this.loadOptionsForScene(nextSceneId);
  }

  ngOnDestroy(): void {
    this.cancelOptionsLoad();
    this.cancelOwnedCheck();
  }

  protected requestAnyway(): void {
    this.ownedAcknowledged.set(true);
  }

  /** Opening a copy leaves the page, so the dialog goes too. */
  protected onOwnedCopyOpened(): void {
    this.closed.emit();
  }

  protected closeModal(): void {
    if (this.requestSubmitLoading()) {
      return;
    }

    this.closed.emit();
  }

  protected submitRequest(): void {
    if (this.requestSubmitLoading()) {
      return;
    }

    const currentSceneId = this.sceneId?.trim() ?? '';
    if (!currentSceneId) {
      this.requestSubmitError.set('Scene id is required to submit a request.');
      return;
    }

    if (this.requestForm.invalid) {
      this.requestForm.markAllAsTouched();
      return;
    }

    const qualityProfileId = this.requestForm.controls.qualityProfileId.value;
    if (!qualityProfileId) {
      this.requestForm.controls.qualityProfileId.markAsTouched();
      return;
    }

    this.requestSubmitLoading.set(true);
    this.requestSubmitError.set(null);

    const payload: SubmitSceneRequestPayload = {
      monitored: this.requestForm.controls.monitored.value,
      rootFolderPath: this.requestForm.controls.rootFolderPath.value,
      searchForMovie: this.requestForm.controls.searchForMovie.value,
      qualityProfileId,
      tags: this.requestForm.controls.tags.value,
    };
    const movie = this.kind === 'movie';
    const submit$: Observable<SubmitMovieRequestResponse | unknown> = movie
      ? this.moviesService.submitRequest(currentSceneId, payload)
      : this.discoverService.submitSceneRequest(currentSceneId, payload);
    submit$
      .pipe(
        finalize(() => {
          this.requestSubmitLoading.set(false);
        }),
      )
      .subscribe({
        next: (response) => {
          if (movie) {
            this.notifications.success(
              'Added to Whisparr',
              payload.searchForMovie
                ? 'Whisparr looks for the movie.'
                : 'Whisparr has the movie now.',
            );
            this.movieAdded.emit(response as SubmitMovieRequestResponse);
          } else {
            this.notifications.success('Added to Wanted', 'Track progress on Acquisition.');
          }
          this.submitted.emit(currentSceneId);
          this.closed.emit();
        },
        error: (error: unknown) => {
          // The API says why when it can (scene already in Whisparr, folder gone…).
          this.requestSubmitError.set(
            describeMutationError(
              error,
              movie ? "Couldn't add the movie to Whisparr." : "Couldn't add the scene to Whisparr.",
            ),
          );
        },
      });
  }

  private loadOptionsForScene(sceneId: string): void {
    if (this.requestOptionsLoading() && this.loadingSceneId === sceneId) {
      return;
    }

    this.cancelOptionsLoad();
    this.loadingSceneId = sceneId;
    this.requestOptions.set(null);
    this.requestOptionsError.set(null);
    this.requestOptionsLoading.set(true);

    const options$: Observable<Omit<SceneRequestOptions, 'scene'>> =
      this.kind === 'movie'
        ? this.moviesService.getRequestOptions(sceneId)
        : this.discoverService.getSceneRequestOptions(sceneId);
    const subscription = options$
      .pipe(
        finalize(() => {
          this.requestOptionsLoading.set(false);
          this.loadingSceneId = null;
          if (this.optionsLoadSub === subscription) {
            this.optionsLoadSub = null;
          }
        }),
      )
      .subscribe({
        next: (options) => {
          this.loadedForSceneId = sceneId;
          this.requestOptions.set(options);
          this.requestForm.patchValue({
            monitored: options.defaults.monitored,
            searchForMovie: options.defaults.searchForMovie,
            rootFolderPath:
              options.defaults.rootFolderPath ??
              options.rootFolders.find((folder) => folder.accessible)?.path ??
              options.rootFolders[0]?.path ??
              '',
            // The default from Settings (issue #194); it can still be changed here.
            qualityProfileId:
              options.defaults.qualityProfileId ?? options.qualityProfiles[0]?.id ?? null,
            tags: [],
          });
        },
        error: (error: unknown) => {
          // Say why when the API can (Whisparr off, no folder it can reach…).
          this.requestOptionsError.set(
            describeMutationError(error, 'Couldn’t load the request options from Whisparr.'),
          );
        },
      });

    this.optionsLoadSub = subscription;
  }

  /** Fails soft: if the check can't answer, there's simply no warning. */
  private checkOwnedCopies(sceneId: string): void {
    this.cancelOwnedCheck();
    this.ownedCopies.set([]);
    this.ownedChecking.set(true);
    this.ownedLoadSub = this.discoverService.getOwnedCopies(sceneId).subscribe({
      next: (result) => {
        this.ownedCheckedFor = sceneId;
        this.ownedCopies.set(result.copies ?? []);
        this.ownedChecking.set(false);
      },
      error: () => {
        this.ownedCheckedFor = sceneId;
        this.ownedChecking.set(false);
      },
    });
  }

  private cancelOwnedCheck(): void {
    this.ownedLoadSub?.unsubscribe();
    this.ownedLoadSub = null;
    this.ownedChecking.set(false);
  }

  private cancelOptionsLoad(): void {
    this.optionsLoadSub?.unsubscribe();
    this.optionsLoadSub = null;
    this.loadingSceneId = null;
  }
}
