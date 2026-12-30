import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import {
  FindMissing,
  FindMissingApiService,
  FindMissingGrab,
  FindMissingGrabFilter,
  FindMissingGrabState,
  FindMissingQueueState,
  FindMissingScene,
  FindMissingSettings,
  CutoffProblem,
  cutoffProblemText,
} from '../../core/api/find-missing.service';
import {
  DownloadHandoffApiService,
  DownloadReviewAnswer,
} from '../../core/api/download-handoff.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

const OUTCOMES: Record<string, string> = {
  found: 'Match found',
  grabbed: 'Grabbed',
  'none-found': 'Nothing yet',
  failed: 'Search failed',
  skipped: 'Skipped',
};

const QUEUE_STATES: Record<FindMissingQueueState, string> = {
  due: 'Due now',
  found: 'Match waiting',
  later: 'Waiting',
  'on-the-way': 'On its way',
};

const GRAB_STATES: Record<FindMissingGrabState, string> = {
  'on-the-way': 'On its way',
  linked: 'Linked',
  'wrong-scene': 'Wrong scene',
  held: 'Held back',
  unconfirmed: 'Couldn’t confirm',
  failed: 'Failed',
  ignored: 'Ignored',
};

/** Read again while the page is open, so a search running shows. */
const REFRESH_MS = 20_000;

export type FindMissingTab = 'overview' | 'queue' | 'matches' | 'grabbed' | 'searched' | 'settings';

type GrabFilter = FindMissingGrabFilter;

/** Held back or not confirmed: worth a look. */
const TO_LOOK_AT: ReadonlySet<FindMissingGrabState> = new Set(['held', 'unconfirmed']);

/**
 * Find missing: searches Prowlarr for wanted scenes Whisparr hasn't found, a
 * few an hour. Sure matches wait here for you to grab or skip (or are
 * grabbed by themselves when you allow it), and every search shows when the
 * scene is looked for again.
 */
@Component({
  selector: 'app-find-missing-page',
  imports: [FormsModule, NgTemplateOutlet, RouterLink],
  templateUrl: './find-missing-page.component.html',
  styleUrls: [
    './tools-shared.scss',
    './smaller-copies-page.component.scss',
    './find-missing-page.component.scss',
  ],
})
export class FindMissingPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(FindMissingApiService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly downloads = inject(DownloadHandoffApiService);

  protected readonly data = signal<FindMissing | null>(null);
  protected readonly loadError = signal(false);
  protected readonly saving = signal(false);
  protected readonly searching = signal(false);
  /** The scene whose Grab or Skip is being sent. */
  protected readonly busy = signal<string | null>(null);
  /** The download whose answer is being sent (and read back). */
  protected readonly answering = signal<string | null>(null);
  /**
   * Answers the server took, by download: a copy of one read before the
   * answer (an older page, or one on its way) shows as answered all the same.
   */
  private readonly answers = signal<ReadonlyMap<string, DownloadReviewAnswer>>(new Map());
  /** The download whose Delete was tapped once: a second tap deletes it. */
  protected readonly confirmDelete = signal<string | null>(null);
  protected form: FindMissingSettings | null = null;
  /** Profiles whose cutoff leaves the upgrade mode nothing to upgrade to. */
  protected readonly cutoffProblems = signal<CutoffProblem[]>([]);
  protected readonly cutoffProblemText = cutoffProblemText;

  /** What each quality choice does, said under it. */
  protected qualityHelp(quality: FindMissingSettings['quality']): string {
    switch (quality) {
      case 'profile':
        return 'Takes only a quality the scene’s Whisparr profile allows (your default profile for scenes from other catalogs), best first. With none, it waits and searches again.';
      case 'upgrade':
        return 'Takes the best match there is now. One below the profile’s cutoff goes on Better copies’ list to upgrade once it’s in, so turn Better copies on.';
      default:
        return 'Takes the newest sure match, whatever its quality.';
    }
  }
  protected readonly hours = Array.from({ length: 24 }, (_, hour) => hour);

  protected readonly tab = signal<FindMissingTab>('overview');
  protected readonly grabFilter = signal<GrabFilter>('all');
  protected readonly grabFilters: Array<{ id: GrabFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'on-the-way', label: 'On its way' },
    { id: 'linked', label: 'Linked' },
    { id: 'wrong-scene', label: 'Wrong scene' },
    { id: 'look', label: 'Needs a look' },
    { id: 'failed', label: 'Failed' },
  ];

  /** Searches other than the matches waiting for you. */
  protected readonly history = computed(
    () => this.data()?.recent.filter((row) => row.outcome !== 'found' || !row.nextSearchAt) ?? [],
  );
  protected readonly queue = computed(() => this.data()?.queue ?? []);
  /** Each wanted scene's catalog, when not the instance's: for its links. */
  private readonly providers = computed(
    () =>
      new Map(
        this.queue()
          .filter((row) => row.provider)
          .map((row) => [row.sceneId, row.provider as string]),
      ),
  );

  /** The scene link's query: its catalog (its own, else the queue's), for one from FansDB, say. */
  protected sceneQuery(scene: {
    sceneId: string;
    provider?: string | null;
  }): { provider: string } | null {
    const provider = scene.provider ?? this.providers().get(scene.sceneId);
    return provider ? { provider } : null;
  }
  protected readonly grabs = computed(() => this.data()?.grabs ?? []);
  /** Older pages read with Show more, for the filter they were read for. */
  protected readonly older = signal<{
    filter: GrabFilter;
    rows: FindMissingGrab[];
    next: string | null;
  } | null>(null);
  protected readonly loadingOlder = signal(false);
  /** Picking another filter starts its older pages afresh. */
  private readonly forgetOlder = effect(() => {
    this.grabFilter();
    untracked(() => this.older.set(null));
  });
  /** Its downloads, narrowed to the filter picked, with any older pages read. */
  protected readonly shownGrabs = computed(() => {
    const filter = this.grabFilter();
    const older = this.older();
    // Once each, the status's copy last so it wins for a row in both, and
    // only then the filter: a row answered since leaves the filter it was in.
    const rows = [...(older?.filter === filter ? older.rows : []), ...this.grabs()];
    return [...new Map(rows.map((row) => [row.id, row])).values()]
      .map((row) => this.withAnswer(row))
      .filter((row) => this.inFilter(row, filter))
      .sort((a, b) => Date.parse(b.grabbedAt) - Date.parse(a.grabbedAt));
  });
  /**
   * Wrong scenes answered here, each with the status read it was answered
   * against: that read's count still holds it, the next one doesn't.
   */
  private readonly wrongAnswered = signal<ReadonlyArray<FindMissing | null>>([]);
  /**
   * Wrong scenes still waiting for your answer: the server's count, less
   * the ones answered here since it was read (older rows from Show more too).
   */
  protected readonly wrongLeft = computed(() => {
    const read = this.data();
    const answeredHere = this.wrongAnswered().filter((seen) => seen === read).length;
    return Math.max(0, (read?.wrongScene ?? 0) - answeredHere);
  });
  /** Where Show more reads from next; null when there's nothing older. */
  protected readonly olderFrom = computed(() => {
    const older = this.older();
    if (older && older.filter === this.grabFilter()) {
      return older.next;
    }
    return this.data()?.grabsAfter ?? null;
  });
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * Bumped when a change made from the page starts and when any answer
   * lands: a refresh read before then is dropped, not shown over it.
   */
  private version = 0;
  /** Numbers each status read, so only the latest one is shown. */
  private reads = 0;

  ngOnInit(): void {
    // Read once: it lists all of Whisparr. Only the upgrade choice shows it.
    this.api.cutoff().subscribe({
      next: (check) => this.cutoffProblems.set(check.problems ?? []),
      error: () => undefined,
    });
    const read = ++this.reads;
    this.api.status().subscribe({
      next: (data) => {
        // A refresh read after this one may have landed first.
        if (read === this.reads) {
          this.apply(data, 'all');
        }
      },
      error: () => {
        if (!this.data()) {
          this.loadError.set(true);
        }
      },
    });
    this.refreshTimer = setInterval(() => this.refresh(), REFRESH_MS);
  }

  ngOnDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
  }

  /**
   * How many there are in all under the filter, when that's more than the
   * page was sent (the newest 100 of each kind): null when all are shown.
   */
  protected readonly grabsLeftOut = computed(() => {
    const info = this.data();
    const filter = this.grabFilter();
    const total =
      filter === 'all' ? info?.grabbed : filter === 'wrong-scene' ? this.wrongLeft() : undefined;
    const shown = this.shownGrabs().length;
    return total !== undefined && total > shown ? total : null;
  });

  /** Reads the next 100 older downloads under the filter picked. */
  protected showOlder(): void {
    const filter = this.grabFilter();
    const after = this.olderFrom();
    if (!after || this.loadingOlder()) {
      return;
    }
    // What's shown as it's asked for: a refresh landing before the page
    // can let go of rows just newer than where it starts.
    const shown = this.shownGrabs();
    this.loadingOlder.set(true);
    this.api.moreGrabs(filter, after).subscribe({
      next: (page) => {
        this.loadingOlder.set(false);
        // Not if the filter changed meanwhile.
        if (this.grabFilter() !== filter) {
          return;
        }
        // Keeps everything shown so far, not just the pages: a refresh moves
        // the status's newest 100 on, and the ones it lets go of are older
        // than where these pages start, so they'd be lost from the list.
        this.older.set({
          filter,
          rows: [...shown, ...this.shownGrabs(), ...page.grabs],
          next: page.next,
        });
      },
      error: (error: { error?: { message?: string } }) => {
        this.loadingOlder.set(false);
        this.notifications.error('Couldn’t load older ones', error?.error?.message ?? 'Try again.');
      },
    });
  }

  protected grabCount(filter: GrabFilter): number {
    return this.grabs().filter((row) => this.inFilter(this.withAnswer(row), filter)).length;
  }

  /** A download as answered here, until a read shows the answer. */
  private withAnswer(row: FindMissingGrab): FindMissingGrab {
    const answer = row.needsCheck ? this.answers().get(row.id) : undefined;
    return answer ? answered(row, answer) : row;
  }

  protected queueLabel(state: FindMissingQueueState): string {
    return QUEUE_STATES[state];
  }

  protected grabLabel(state: FindMissingGrabState): string {
    return GRAB_STATES[state];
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
    this.version += 1;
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

  /**
   * Your answer on a download that may be the wrong scene, given here
   * rather than on Downloads. Deleting asks first: the first tap arms it,
   * the second deletes the file.
   */
  protected review(row: FindMissingGrab, answer: DownloadReviewAnswer): void {
    if (this.answering()) {
      return;
    }
    if (answer === 'wrong-delete' && this.confirmDelete() !== row.id) {
      this.confirmDelete.set(row.id);
      return;
    }
    this.confirmDelete.set(null);
    this.version += 1;
    this.answering.set(row.id);
    const wanted = row.wanted?.title ?? 'the scene';
    const success =
      answer === 'right'
        ? `Linked to “${wanted}”`
        : answer === 'wrong-delete'
          ? `Deleted it; “${wanted}” is still wanted`
          : `Kept it; “${wanted}” is still wanted`;
    this.downloads.reviewHandoff(row.id, answer).subscribe({
      next: () => {
        this.answers.update((answers) => new Map(answers).set(row.id, answer));
        if (this.inFilter(row, 'wrong-scene')) {
          const read = this.data();
          this.wrongAnswered.update((seen) => [...seen.filter((each) => each === read), read]);
        }
        this.notifications.success(success);
        this.readAfterAnswer();
      },
      error: (error: { error?: { message?: string } }) => {
        this.notifications.error(
          'Couldn’t save your answer',
          error?.error?.message ?? 'Try again.',
        );
        this.readAfterAnswer();
      },
    });
  }

  /** Reads the lists again once an answer is in, then lets refreshes go on. */
  private readAfterAnswer(): void {
    const seen = ++this.version;
    const read = ++this.reads;
    this.api.status().subscribe({
      next: (data) => {
        this.answering.set(null);
        if (seen === this.version && read === this.reads) {
          this.apply(data);
        }
      },
      error: () => this.answering.set(null),
    });
  }

  protected outcomeLabel(outcome: string): string {
    return OUTCOMES[outcome] ?? outcome;
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  /** Space added, in GB, or TB from 1000 GB. */
  protected space(bytes: number): string {
    const gb = bytes / 1024 ** 3;
    if (gb >= 1000) {
      return `${(gb / 1024).toFixed(2)} TB`;
    }
    return `${gb.toFixed(gb >= 100 ? 0 : 1)} GB`;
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

  private inFilter(row: FindMissingGrab, filter: GrabFilter): boolean {
    switch (filter) {
      case 'all':
        return true;
      case 'look':
        return TO_LOOK_AT.has(row.state) || row.needsCheck;
      case 'failed':
        return row.state === 'failed' || row.state === 'ignored';
      case 'wrong-scene':
        // Only ones still waiting for your answer: answered, it leaves this
        // list and its count, and stays under All.
        return row.state === 'wrong-scene' && row.needsCheck;
      default:
        return row.state === filter;
    }
  }

  /**
   * Reads the lists again, leaving the settings form as it is. Skipped
   * while something you did is on its way, so its answer isn't overtaken.
   */
  private refresh(): void {
    if (this.saving() || this.searching() || this.busy() || this.answering()) {
      return;
    }
    const seen = this.version;
    const read = ++this.reads;
    this.api.status().subscribe({
      next: (data) => {
        // Not if you changed something since, or a later read landed first.
        if (seen === this.version && read === this.reads) {
          this.show(data, 'none');
        }
      },
      error: () => undefined,
    });
  }

  private act(
    row: FindMissingScene,
    request: Observable<FindMissing>,
    success: string,
    failed: string,
  ): void {
    this.version += 1;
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
        // Shows what's true now. Like a refresh: not over something you did
        // since, nor over a later read.
        const seen = this.version;
        const read = ++this.reads;
        this.api.status().subscribe({
          next: (data) => {
            if (seen === this.version && read === this.reads) {
              this.apply(data);
            }
          },
        });
      },
    });
  }

  private store(settings: FindMissingSettings, success: string, sync: 'all' | 'enabled'): void {
    this.version += 1;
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
    this.version += 1;
    this.show(data, sync);
  }

  private show(data: FindMissing, sync: 'all' | 'enabled' | 'none'): void {
    this.loadError.set(false);
    this.data.set(data);
    if (sync === 'all' || !this.form) {
      this.form = { ...data.settings, quality: data.settings.quality ?? 'any' };
    } else if (sync === 'enabled') {
      this.form = { ...this.form, enabled: data.settings.enabled };
    }
  }
}

/** A download as it is once answered, until the next read shows it. */
function answered(row: FindMissingGrab, answer: DownloadReviewAnswer): FindMissingGrab {
  if (answer === 'right') {
    return { ...row, needsCheck: false, state: 'linked', actual: null };
  }
  // Either wrong answer makes it a wrong scene, as the server has it.
  if (answer === 'wrong-delete') {
    return {
      ...row,
      needsCheck: false,
      state: 'wrong-scene',
      stashSceneId: null,
      arrivedImageUrl: null,
    };
  }
  return { ...row, needsCheck: false, state: 'wrong-scene' };
}
