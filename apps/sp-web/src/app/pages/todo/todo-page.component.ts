import { StatusChip, StatusChipsComponent } from '../../shared/status-chips/status-chips.component';
import { StatusPillComponent, StatusTone } from '../../shared/status-pill/status-pill.component';
import {
  Component,
  DestroyRef,
  OnInit,
  WritableSignal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable, catchError, of } from 'rxjs';
import { AcquisitionService } from '../../core/api/acquisition.service';
import { AcquisitionSceneItem } from '../../core/api/acquisition.types';
import {
  DownloadHandoffApiService,
  DownloadReviewAnswer,
  Processing,
  ProcessingHandoff,
} from '../../core/api/download-handoff.service';
import {
  FindMissing,
  FindMissingScene,
  FindMissingApiService,
} from '../../core/api/find-missing.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { MatchProposal, OrganizerApiService, OrganizerRun } from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { OrganizerRunWatch } from '../../core/todo/organizer-run-watch';
import { TodoCountsStore } from '../../core/todo/todo-counts.store';
import { failureReason } from '../acquisition/failure-reason';
import { BrokenImages } from '../../shared/broken-images/broken-images';

export type TodoKind = 'wrong-scene' | 'grab-or-skip' | 'check-match' | 'stuck';
type Filter = 'all' | TodoKind;

interface Cleanup {
  id: 'duplicates' | 'broken' | 'unmatched';
  label: string;
  icon: string;
  path: string;
  /** Undefined while being counted; null when it couldn't be. */
  count: number | null | undefined;
  unit: string;
}

/** Stuck downloads read at once; more are on Queue. */
const STUCK_SHOWN = 50;
/** Pages of stuck downloads looked through for ones not yet answered. */
const STUCK_PAGES = 4;

const KIND_NAMES: Record<TodoKind, string> = {
  'wrong-scene': 'downloads to check',
  'grab-or-skip': 'matches to grab',
  'check-match': 'matches to check',
  stuck: 'stuck downloads',
};

/**
 * To do: everything waiting on you, answered right here, with a link to
 * where each kind lives. Under it, the cleanup lists (duplicates, broken
 * files, unmatched scenes) as one line each: tidying, not decisions.
 */
@Component({
  selector: 'app-todo-page',
  imports: [RouterLink, StatusChipsComponent, StatusPillComponent],
  templateUrl: './todo-page.component.html',
  styleUrls: ['../tools/tools-shared.scss', './todo-page.component.scss'],
})
export class TodoPageComponent implements OnInit {
  /** Pictures that didn't load (a frame that couldn't be taken yet). */
  protected readonly brokenImages = new BrokenImages();

  private readonly destroyRef = inject(DestroyRef);
  private readonly downloads = inject(DownloadHandoffApiService);
  private readonly findMissing = inject(FindMissingApiService);
  private readonly organizer = inject(OrganizerApiService);
  private readonly acquisition = inject(AcquisitionService);
  private readonly library = inject(LocalLibraryService);
  private readonly releaseSearch = inject(ReleaseSearchService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly todoCounts = inject(TodoCountsStore);
  private readonly runWatch = inject(OrganizerRunWatch);
  private readonly route = inject(ActivatedRoute);

  protected readonly filter = signal<Filter>('all');

  /** Each list is null until read, and stays as it was when a read fails. */
  protected readonly wrongScenes = signal<ProcessingHandoff[] | null>(null);
  protected readonly matches = signal<FindMissingScene[] | null>(null);
  protected readonly proposals = signal<MatchProposal[] | null>(null);
  protected readonly stuck = signal<AcquisitionSceneItem[] | null>(null);
  /** Stuck downloads in all, when more than are shown. */
  protected readonly stuckTotal = signal(0);
  /** Kinds whose last read failed: no all-clear while any did. */
  protected readonly unread = signal<ReadonlySet<TodoKind>>(new Set());
  protected readonly unreadNames = computed(() =>
    [...this.unread()].map((kind) => KIND_NAMES[kind]).join(', '),
  );
  protected readonly cleanup = signal<Cleanup[]>([
    {
      id: 'duplicates',
      label: 'Duplicates',
      icon: 'pi pi-clone',
      path: '/tools/duplicates',
      count: undefined,
      unit: 'sets',
    },
    {
      id: 'broken',
      label: 'Broken files',
      icon: 'pi pi-exclamation-triangle',
      path: '/tools/broken',
      count: undefined,
      unit: '',
    },
    {
      id: 'unmatched',
      label: 'Not matched',
      icon: 'pi pi-link',
      path: '/tools/match',
      count: undefined,
      unit: '',
    },
  ]);

  /** Items whose answer is on its way, by kind and id. */
  private readonly busy = signal<ReadonlySet<string>>(new Set());
  /**
   * Items answered here: left off the list even when a read started before
   * the answer brings them back (a match being saved, say).
   */
  private readonly answered = new Set<string>();
  /** The item whose delete or remove waits for a second tap. */
  protected readonly confirming = signal<string | null>(null);

  protected readonly loaded = computed(
    () =>
      this.wrongScenes() !== null &&
      this.matches() !== null &&
      this.proposals() !== null &&
      this.stuck() !== null,
  );

  protected readonly count = computed<Record<TodoKind, number>>(() => ({
    'wrong-scene': this.wrongScenes()?.length ?? 0,
    'grab-or-skip': this.matches()?.length ?? 0,
    'check-match': this.proposals()?.length ?? 0,
    stuck: this.stuck()?.length ?? 0,
  }));

  protected readonly total = computed(() =>
    Object.values(this.count()).reduce((sum, value) => sum + value, 0),
  );

  /** More downloads to check than are shown here: the rest are on Downloads. */
  protected readonly moreWrongScenes = computed(() =>
    Math.max(0, (this.todoCounts.counts()?.wrongScene ?? 0) - this.count()['wrong-scene']),
  );

  protected readonly filters: ReadonlyArray<{ id: Filter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'wrong-scene', label: 'Wrong scene?' },
    { id: 'grab-or-skip', label: 'Grab or skip' },
    { id: 'check-match', label: 'Check the match' },
    { id: 'stuck', label: 'Stuck downloads' },
  ];

  protected readonly shownCleanup = computed(() =>
    this.cleanup().filter((line) => line.count === undefined || (line.count ?? 0) > 0),
  );

  ngOnInit(): void {
    // Opened on one kind (from Home's Needs you, say).
    const show = this.route.snapshot.queryParamMap.get('show');
    if (show && this.filters.some((option) => option.id === show)) {
      this.filter.set(show as Filter);
    }
    this.readAll();
    this.readCleanup();
    // A release picked from here (Stuck downloads) takes that scene off.
    this.releaseSearch.grabbed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.readStuck());
  }

  protected shows(kind: TodoKind): boolean {
    const filter = this.filter();
    return filter === 'all' || filter === kind;
  }

  protected chipCount(id: Filter): number {
    return id === 'all' ? this.total() : this.count()[id];
  }

  /** The same status colours as Wanted: what each list asks of you. */
  private static readonly FILTER_TONES: Partial<Record<Filter, StatusTone>> = {
    'wrong-scene': 'import-pending',
    'grab-or-skip': 'requested',
    'check-match': 'import-pending',
    stuck: 'failed',
  };

  protected readonly chips = computed<StatusChip[]>(() =>
    this.filters.map((option) => ({
      id: option.id,
      label: option.label,
      count: this.chipCount(option.id),
      tone: TodoPageComponent.FILTER_TONES[option.id],
    })),
  );

  protected verdictLabel(verdict: string | null | undefined): string {
    return verdict === 'different'
      ? 'Different scene'
      : verdict === 'held'
        ? 'Held back'
        : 'Couldn’t confirm';
  }

  protected isBusy(kind: TodoKind, id: string): boolean {
    return this.busy().has(`${kind}:${id}`);
  }

  // Wrong scene?

  protected review(entry: ProcessingHandoff, answer: DownloadReviewAnswer): void {
    const key = `wrong-scene:${entry.id}`;
    if (this.busy().has(key) || !this.armed(key, answer === 'wrong-delete')) {
      return;
    }
    const wanted = entry.review?.wanted?.title ?? entry.scene?.title ?? 'the scene';
    this.answer(
      key,
      this.downloads.reviewHandoff(entry.id, answer),
      (data: Processing) => {
        this.answered.add(key);
        this.wrongScenes.set(this.toReview(data));
        this.notifications.success(
          answer === 'right'
            ? `Linked to “${wanted}”`
            : answer === 'wrong-delete'
              ? `Deleted it; “${wanted}” is still wanted`
              : `Kept it; “${wanted}” is still wanted`,
        );
      },
      'Couldn’t save your answer',
      () => this.readWrongScenes(),
    );
  }

  protected keepLabel(entry: ProcessingHandoff): string {
    const actual = entry.review?.actual?.title;
    return entry.verdict === 'different' && actual
      ? `Keep it as “${actual}”`
      : 'Wrong scene, keep the file';
  }

  // Grab or skip

  protected grab(scene: FindMissingScene): void {
    this.decideMatch(scene, 'grab');
  }

  protected skip(scene: FindMissingScene): void {
    this.decideMatch(scene, 'skip');
  }

  private decideMatch(scene: FindMissingScene, how: 'grab' | 'skip'): void {
    const key = `grab-or-skip:${scene.sceneId}`;
    if (this.busy().has(key)) {
      return;
    }
    this.answer(
      key,
      how === 'grab' ? this.findMissing.grab(scene.sceneId) : this.findMissing.skip(scene.sceneId),
      (data: FindMissing) => {
        this.answered.add(key);
        this.matches.set(this.keep('grab-or-skip', data.found, (row) => row.sceneId));
        if (data.notice) {
          this.notifications.info(data.notice);
        } else {
          this.notifications.success(
            how === 'grab'
              ? `Grabbed “${scene.title}”`
              : `Skipped it; “${scene.title}” is still wanted`,
          );
        }
      },
      how === 'grab' ? 'Couldn’t grab it' : 'Couldn’t skip it',
      () => this.readMatches(),
    );
  }

  // Check the match

  protected acceptMatch(proposal: MatchProposal): void {
    const key = `check-match:${proposal.scene.id}`;
    if (this.busy().has(key)) {
      return;
    }
    const save = this.runWatch.saveProposals([proposal.scene.id]);
    this.answer(
      key,
      save.accepted,
      () => {
        this.dropAnswered(key, this.proposals, (row) => row.scene.id);
        this.notifications.success(`Matching it to “${proposal.match.title ?? 'that scene'}”`);
        this.followSave(key, save.ended);
      },
      'Couldn’t save the match',
      () => this.readProposals(),
    );
  }

  /**
   * Saving a match runs in the background. The run watch follows it to its
   * end (and reads the counts again then, even after you leave); while here,
   * a match whose save failed comes back to answer again.
   */
  private followSave(key: string, ended: Observable<OrganizerRun>): void {
    // The run status may be a later save's, so the proposals say whether
    // this one was saved: a match still there wasn't, and comes back.
    const reconcile = (status: OrganizerRun | null) => {
      this.answered.delete(key);
      const sceneId = key.slice(key.indexOf(':') + 1);
      this.readProposals((rows) => {
        if (status && rows.some((row) => row.scene.id === sceneId)) {
          this.notifications.error(
            'Couldn’t save the match',
            // The status may be another save's, so its message isn't used.
            'It’s back on the list to try again.',
          );
        }
      });
    };
    ended.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (status) => reconcile(status),
      // Still going after a long wait: whether it worked isn't known, so the
      // list follows the server.
      error: () => reconcile(null),
    });
  }

  protected rejectMatch(proposal: MatchProposal): void {
    const key = `check-match:${proposal.scene.id}`;
    if (this.busy().has(key)) {
      return;
    }
    this.answer(
      key,
      this.organizer.dismissProposals([proposal]),
      () => {
        this.dropAnswered(key, this.proposals, (row) => row.scene.id);
        this.notifications.success('Left it unmatched');
      },
      'Couldn’t dismiss it',
      () => this.readProposals(),
    );
  }

  protected fileName(proposal: MatchProposal): string {
    return proposal.scene.fileName || proposal.scene.title || 'This file';
  }

  protected why(proposal: MatchProposal): string {
    return proposal.match.reasons.slice(0, 3).join('; ');
  }

  // Stuck downloads

  protected searchAgain(item: AcquisitionSceneItem): void {
    this.runStuck(item, 'search');
  }

  protected removeStuck(item: AcquisitionSceneItem): void {
    this.runStuck(item, 'remove');
  }

  protected pickRelease(item: AcquisitionSceneItem): void {
    this.releaseSearch.open({ stashId: item.id, title: item.title, source: 'whisparr' });
  }

  protected stuckReason(item: AcquisitionSceneItem): string {
    const message = item.errorMessage?.trim();
    if (!message) {
      return 'This stopped and needs a look.';
    }
    const plain = failureReason(message);
    return plain ? `${plain.reason} ${plain.next}` : `Whisparr reported: ${message}`;
  }

  private runStuck(item: AcquisitionSceneItem, action: 'search' | 'remove'): void {
    const key = `stuck:${item.id}`;
    if (this.busy().has(key) || !this.armed(key, action === 'remove')) {
      return;
    }
    this.answer(
      key,
      this.acquisition.bulk(action, [item.id]),
      (result) => {
        if (result.failed.length > 0) {
          this.notifications.error(
            action === 'search' ? 'Couldn’t search again' : 'Couldn’t remove it',
            result.failed[0].reason,
          );
          return;
        }
        this.dropAnswered(key, this.stuck, (row) => row.id);
        this.stuckTotal.update((total) => Math.max(0, total - 1));
        // The shown ones are done but more are waiting: show the next ones.
        if (this.stuck()?.length === 0 && this.stuckTotal() > 0) {
          this.readStuck();
        }
        this.notifications.success(
          action === 'search'
            ? `Searching again for “${item.title}”`
            : `Removed “${item.title}” from Whisparr`,
        );
      },
      action === 'search' ? 'Couldn’t search again' : 'Couldn’t remove it',
      () => this.readStuck(),
    );
  }

  // Shared

  /**
   * Deleting or removing asks first: the first tap arms it (for a few
   * seconds), the second goes ahead. Anything else goes ahead at once.
   */
  private armed(key: string, needsConfirm: boolean): boolean {
    if (!needsConfirm) {
      this.confirming.set(null);
      return true;
    }
    if (this.confirming() === key) {
      this.confirming.set(null);
      return true;
    }
    this.confirming.set(key);
    setTimeout(() => {
      if (this.confirming() === key) {
        this.confirming.set(null);
      }
    }, 5000);
    return false;
  }

  protected isConfirming(kind: TodoKind, id: string): boolean {
    return this.confirming() === `${kind}:${id}`;
  }

  private answer<T>(
    key: string,
    request: Observable<T>,
    done: (result: T) => void,
    failed: string,
    reread: () => void,
  ): void {
    this.setBusy(key, true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.setBusy(key, false);
        done(result);
      },
      error: (error: { error?: { message?: string } }) => {
        this.setBusy(key, false);
        this.notifications.error(failed, error?.error?.message ?? 'Try again.');
        reread();
      },
    });
  }

  private setBusy(key: string, on: boolean): void {
    this.busy.update((keys) => {
      const next = new Set(keys);
      if (on) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  private dropAnswered<T>(
    key: string,
    list: WritableSignal<T[] | null>,
    id: (row: T) => string,
  ): void {
    this.answered.add(key);
    const kind = key.slice(0, key.indexOf(':'));
    list.update((rows) => rows?.filter((row) => `${kind}:${id(row)}` !== key) ?? null);
  }

  /** A list as read, less what was answered here meanwhile. */
  private keep<T>(kind: TodoKind, rows: T[], id: (row: T) => string): T[] {
    return rows.filter((row) => !this.answered.has(`${kind}:${id(row)}`));
  }

  private toReview(data: Processing): ProcessingHandoff[] {
    const all = this.keep(
      'wrong-scene',
      data.recentHandoffs.filter((entry) => !!entry.review),
      (entry) => entry.id,
    );
    // The ones it caught first, then the ones it couldn't check.
    return [
      ...all.filter((entry) => entry.verdict === 'different' || entry.verdict === 'held'),
      ...all.filter((entry) => entry.verdict !== 'different' && entry.verdict !== 'held'),
    ];
  }

  private readAll(): void {
    this.readWrongScenes();
    this.readMatches();
    this.readProposals();
    this.readStuck();
  }

  /** Reads again the kinds whose last read failed. */
  protected retryUnread(): void {
    const readers: Record<TodoKind, () => void> = {
      'wrong-scene': () => this.readWrongScenes(),
      'grab-or-skip': () => this.readMatches(),
      'check-match': () => this.readProposals(),
      stuck: () => this.readStuck(),
    };
    for (const kind of this.unread()) {
      readers[kind]();
    }
  }

  private readWrongScenes(): void {
    this.read('wrong-scene', this.wrongScenes, this.downloads.processing(), (data) =>
      this.wrongScenes.set(this.toReview(data)),
    );
  }

  private readMatches(): void {
    this.read('grab-or-skip', this.matches, this.findMissing.status(), (data) =>
      this.matches.set(this.keep('grab-or-skip', data.found, (row) => row.sceneId)),
    );
  }

  private readProposals(then?: (rows: MatchProposal[]) => void): void {
    this.read('check-match', this.proposals, this.organizer.proposals(), (rows) => {
      this.proposals.set(this.keep('check-match', rows, (row) => row.scene.id));
      then?.(rows);
    });
  }

  /**
   * The stuck downloads to show. Ones answered here can still be listed for
   * a while (the queue catches up in the background), so when a page holds
   * only those, the next one is read, a few pages at most.
   */
  private readStuck(page = 1): void {
    this.read(
      'stuck',
      this.stuck,
      this.acquisition.getScenesFeed(page, STUCK_SHOWN, 'FAILED'),
      (result) => {
        const shown = this.keep('stuck', result.items, (row) => row.id);
        this.stuckTotal.set(result.total);
        if (
          shown.length === 0 &&
          result.items.length > 0 &&
          page * STUCK_SHOWN < result.total &&
          page < STUCK_PAGES
        ) {
          this.readStuck(page + 1);
          return;
        }
        this.stuck.set(shown);
      },
    );
  }

  /**
   * A list's read. When it fails, what was shown stays (an empty list on
   * the first read) and the kind is marked unread, so the page can say so
   * rather than say nothing waits.
   */
  private read<T, R>(
    kind: TodoKind,
    list: WritableSignal<R[] | null>,
    request: Observable<T>,
    apply: (value: T) => void,
  ): void {
    const mark = (failed: boolean) =>
      this.unread.update((kinds) => {
        const next = new Set(kinds);
        if (failed) {
          next.add(kind);
        } else {
          next.delete(kind);
        }
        return next;
      });
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (value) => {
        mark(false);
        apply(value);
      },
      error: () => {
        mark(true);
        list.update((rows) => rows ?? []);
      },
    });
  }

  /** The cleanup lines' counts, each read on its own: some take a while. */
  private readCleanup(): void {
    const set = (id: Cleanup['id'], count: number | null) =>
      this.cleanup.update((lines) =>
        lines.map((line) => (line.id === id ? { ...line, count } : line)),
      );
    this.library
      .duplicates('exact')
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((groups) => set('duplicates', groups ? groups.length : null));
    this.library
      .problems()
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((lists) =>
        set('broken', lists ? lists.reduce((sum, list) => sum + (list.count ?? 0), 0) : null),
      );
    this.library
      .fixCounts()
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((counts) => set('unmatched', counts ? counts.unmatched : null));
  }
}
