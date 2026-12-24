import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import {
  DownloadHandoffApiService,
  DownloadReviewAnswer,
  DropInWatchStatus,
  Processing,
  ProcessingDropIn,
  ProcessingHandoff,
  WhisparrImportItem,
  WhisparrImports,
} from '../../core/api/download-handoff.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { clockTime, fileSize, matchNote, relativeTime, stageLabel } from './processing.format';
import {
  Stage,
  percentText,
  stagesForHandoff,
  timeLeftText,
} from '../../shared/stage-track/stage-track';
import { StageTrackComponent } from '../../shared/stage-track/stage-track.component';
import { BrokenImages } from '../../shared/broken-images/broken-images';
import { SheetComponent } from '../../shared/sheet/sheet.component';
import { StatusChip, StatusChipsComponent } from '../../shared/status-chips/status-chips.component';
import { StatusPillComponent, StatusTone } from '../../shared/status-pill/status-pill.component';
import { ViewSwitchComponent } from '../../shared/view-switch/view-switch.component';
import { ListView, readListView, saveListView } from '../../shared/view-switch/view-switch';
import type { HandoffStage } from '../../core/api/download-handoff.service';

/** What the chips show: everything, or one part of the page. */
export type DownloadsSection = 'all' | 'review' | 'active' | 'failed' | 'finished' | 'dropins';

/** How often the page refreshes while it's on screen. */
const POLL_MS = 5_000;

const WATCH_LABELS: Record<DropInWatchStatus['state'], string> = {
  watching: 'Watching',
  off: 'Off',
  problem: 'Can’t watch',
};

/**
 * Processing: everything on its way into the library in one place. Downloads
 * sent to SABnzbd, from queued to linked, and files dropped into SABnzbd's
 * folder, with whether that folder is being watched and why not. Refreshes
 * every few seconds while it's on screen.
 */
@Component({
  selector: 'app-processing-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    StageTrackComponent,
    SheetComponent,
    StatusChipsComponent,
    StatusPillComponent,
    ViewSwitchComponent,
  ],
  templateUrl: './processing-page.component.html',
  styleUrls: ['../tools/tools-shared.scss', './processing-page.component.scss'],
})
export class ProcessingPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(DownloadHandoffApiService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly document = inject(DOCUMENT);
  /** Arriving from the Organizer's "Stuck in Whisparr's import": go to that list once it's there. */
  private scrollToWhisparr =
    inject(ActivatedRoute, { optional: true })?.snapshot.fragment === 'processing-whisparr';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private request: Subscription | null = null;
  private destroyed = false;
  private readonly visibilityHandler = () => {
    if (this.document.visibilityState === 'visible') {
      this.refresh();
    } else {
      this.stop();
    }
  };

  /** Pictures that didn't load (a frame that couldn't be taken yet). */
  protected readonly brokenImages = new BrokenImages();

  protected readonly data = signal<Processing | null>(null);
  protected readonly loadError = signal(false);
  protected readonly checking = signal(false);
  protected readonly busy = signal<string | null>(null);
  protected readonly now = signal(Date.now());
  /** Review cards whose file name is shown in full (tapped open). */
  protected readonly openFiles = signal(new Set<string>());
  protected readonly whisparr = signal<WhisparrImports | null>(null);
  /** The queue entry whose Remove is waiting for a second tap. */
  protected readonly confirmRemove = signal<number | null>(null);

  /**
   * Downloads answered here: a snapshot built before an answer was saved
   * (another answer's, or a refresh) can't bring its card back.
   */
  private readonly answered = new Set<string>();
  /** Downloads whose answer is being sent, each on its own. */
  protected readonly reviewing = signal<ReadonlySet<string>>(new Set());
  /** The download whose "Wrong scene, delete it" is waiting for a second tap. */
  protected readonly confirmDelete = signal<string | null>(null);

  /** Downloads that may be the wrong scene: the ones it caught first, then the ones it couldn't check. */
  protected readonly toReview = computed(() => {
    const all = (this.data()?.recentHandoffs ?? []).filter((entry) => !!entry.review);
    return [
      ...all.filter((entry) => entry.verdict === 'different' || entry.verdict === 'held'),
      ...all.filter((entry) => entry.verdict !== 'different' && entry.verdict !== 'held'),
    ];
  });

  protected readonly watch = computed(() => this.data()?.dropIns.watch ?? null);

  // ---------- chips: everything, or one part ----------

  protected readonly section = signal<DownloadsSection>('all');

  protected shows(part: Exclude<DownloadsSection, 'all'>): boolean {
    const section = this.section();
    return section === 'all' || section === part;
  }

  protected pickSection(section: DownloadsSection): void {
    this.section.set(section);
  }

  private readonly failedFinished = computed(
    () => this.data()?.recentHandoffs.filter((entry) => entry.stage === 'failed') ?? [],
  );

  /** The finished list under the picked chip: all of it, or failed or done ones. */
  protected readonly shownFinished = computed(() => {
    const recent = this.data()?.recentHandoffs ?? [];
    switch (this.section()) {
      case 'all':
        return recent;
      case 'failed':
        return this.failedFinished();
      case 'finished':
        return recent.filter((entry) => entry.stage !== 'failed');
      default:
        return [];
    }
  });

  protected readonly chips = computed<StatusChip[]>(() => {
    const data = this.data();
    const recent = data?.recentHandoffs ?? [];
    const failed = this.failedFinished().length + (this.whisparr()?.items.length ?? 0);
    const dropIns =
      (data?.dropIns.active.length ?? 0) +
      (data?.dropIns.watch.settling.length ?? 0) +
      this.failedDropIns().length;
    const review = this.toReview().length;
    const active = data?.handoffs.length ?? 0;
    return [
      { id: 'all', label: 'All', count: review + active + recent.length },
      { id: 'review', label: 'Needs a look', count: review, tone: 'import-pending' },
      { id: 'active', label: 'Active', count: active, tone: 'downloading' },
      { id: 'failed', label: 'Failed', count: failed, tone: 'failed' },
      {
        id: 'finished',
        label: 'Finished',
        count: recent.length - this.failedFinished().length,
        tone: 'available',
      },
      { id: 'dropins', label: 'Drop-in folder', count: dropIns, tone: 'unmonitored' },
    ];
  });

  // ---------- Grid, List or Compact ----------

  protected readonly view = signal<ListView>(readListView('downloads'));

  protected setView(view: ListView): void {
    this.view.set(view);
    saveListView('downloads', view);
  }

  // ---------- the side panel ----------

  protected readonly detailId = signal<string | null>(null);
  /** The download whose panel is open, from the latest refresh. */
  protected readonly detailEntry = computed(() => {
    const id = this.detailId();
    const data = this.data();
    if (!id || !data) {
      return null;
    }
    return [...data.handoffs, ...data.recentHandoffs].find((entry) => entry.id === id) ?? null;
  });

  protected openDetails(entry: ProcessingHandoff): void {
    this.detailId.set(entry.id);
  }

  protected closeDetails(): void {
    this.detailId.set(null);
  }

  /** The same colours as Wanted's: where in the four steps it is. */
  protected stageTone(stage: HandoffStage): StatusTone {
    switch (stage) {
      case 'queued':
        return 'requested';
      case 'downloading':
      case 'unpacking':
        return 'downloading';
      case 'moving':
      case 'linking':
        return 'import-pending';
      case 'done':
        return 'available';
      case 'failed':
        return 'failed';
      default:
        return 'not-requested';
    }
  }

  /** "Downloading 42%", or the stage's name. */
  protected pillLabel(entry: ProcessingHandoff): string {
    return entry.stage === 'downloading' && entry.progress !== null
      ? `Downloading ${percentText(entry.progress)}%`
      : stageLabel(entry.stage);
  }
  /** "47% · 8 min left", in the same words as Requests. */
  protected progressText(progress: number | null, timeLeft: string | null): string {
    const parts: string[] = [];
    if (progress !== null) {
      parts.push(`${percentText(progress)}%`);
    }
    const left = timeLeftText(timeLeft);
    if (left) {
      parts.push(left);
    }
    return parts.join(' · ');
  }

  protected readonly watchLabel = computed(() => {
    const watch = this.watch();
    return watch ? WATCH_LABELS[watch.state] : '';
  });
  protected readonly failedDropIns = computed(
    () => this.data()?.dropIns.recent.filter((entry) => entry.status === 'failed') ?? [],
  );
  protected readonly broughtIn = computed(
    () => this.data()?.dropIns.recent.filter((entry) => entry.status !== 'failed') ?? [],
  );

  ngOnInit(): void {
    this.document.addEventListener('visibilitychange', this.visibilityHandler);
    this.refresh();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.stop();
  }

  protected checkNow(): void {
    if (this.checking()) {
      return;
    }
    this.checking.set(true);
    this.run(this.api.checkDropIns(), {
      done: () => this.checking.set(false),
      failed: 'Couldn’t check the folder',
    });
  }

  protected retryHandoff(entry: ProcessingHandoff): void {
    this.busy.set(entry.id);
    this.run(this.api.retryHandoff(entry.id), {
      done: () => this.busy.set(null),
      failed: 'Couldn’t try it again',
      success: `Trying “${entry.releaseTitle}” again`,
    });
  }

  protected retryDropIn(entry: ProcessingDropIn): void {
    this.busy.set(entry.id);
    this.run(this.api.retryDropIn(entry.id), {
      done: () => this.busy.set(null),
      failed: 'Couldn’t try it again',
      success: `Trying “${entry.name}” again`,
    });
  }

  /** Has Whisparr import it the way its own Manual Import does. */
  protected importFromWhisparr(item: WhisparrImportItem): void {
    const key = `whisparr-${item.queueId}`;
    this.busy.set(key);
    this.api.importFromWhisparr(item.queueId).subscribe({
      next: (imports) => {
        this.busy.set(null);
        this.whisparr.set(imports);
        const name = item.movieTitle ?? item.title;
        this.notifications.success(
          imports.importState === 'done'
            ? `Whisparr imported “${name}”`
            : `Whisparr is importing “${name}”`,
        );
      },
      error: (error: { error?: { message?: string } }) => {
        this.busy.set(null);
        this.notifications.error('Couldn’t import it', error?.error?.message ?? 'Try again.');
      },
    });
  }

  /** First tap asks, second removes it from Whisparr's queue and the download client. */
  protected removeFromWhisparr(item: WhisparrImportItem): void {
    if (this.confirmRemove() !== item.queueId) {
      this.confirmRemove.set(item.queueId);
      return;
    }
    this.confirmRemove.set(null);
    const key = `whisparr-${item.queueId}`;
    this.busy.set(key);
    this.api.removeFromWhisparr(item.queueId, true).subscribe({
      next: (imports) => {
        this.busy.set(null);
        this.whisparr.set(imports);
      },
      error: (error: { error?: { message?: string } }) => {
        this.busy.set(null);
        this.notifications.error('Couldn’t remove it', error?.error?.message ?? 'Try again.');
      },
    });
  }

  /**
   * Your answer on a download that may be the wrong scene. Deleting asks
   * first: the first tap arms it, the second deletes the file.
   */
  protected reviewHandoff(entry: ProcessingHandoff, answer: DownloadReviewAnswer): void {
    if (this.reviewing().has(entry.id)) {
      return;
    }
    if (answer === 'wrong-delete' && this.confirmDelete() !== entry.id) {
      this.confirmDelete.set(entry.id);
      return;
    }
    this.confirmDelete.set(null);
    this.setReviewing(entry.id, true);
    // A refresh already on its way would bring the card back: dropped, and
    // polling starts again once the answer is in.
    this.stop();
    const wanted = entry.review?.wanted?.title ?? entry.scene?.title ?? 'the scene';
    const success =
      answer === 'right'
        ? `Linked to “${wanted}”`
        : answer === 'wrong-delete'
          ? 'Deleted the wrong download; the scene is still wanted'
          : `Kept it; “${wanted}” is still wanted`;
    this.api.reviewHandoff(entry.id, answer).subscribe({
      next: (data) => {
        this.answered.add(entry.id);
        this.setReviewing(entry.id, false);
        this.apply(data);
        this.notifications.success(success);
        // Polling starts again once the last answer on its way is in.
        if (this.reviewing().size === 0) {
          this.schedule();
        }
      },
      error: (error: { error?: { message?: string } }) => {
        this.setReviewing(entry.id, false);
        this.notifications.error(
          'Couldn’t save your answer',
          error?.error?.message ?? 'Try again.',
        );
        this.refresh();
      },
    });
  }

  protected isReviewing(id: string): boolean {
    return this.reviewing().has(id);
  }

  private setReviewing(id: string, on: boolean): void {
    this.reviewing.update((ids) => {
      const next = new Set(ids);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  protected clearHandoff(entry: ProcessingHandoff): void {
    this.busy.set(entry.id);
    this.run(this.api.clearHandoff(entry.id), {
      done: () => this.busy.set(null),
      failed: 'Couldn’t clear it',
    });
  }

  protected clearDropIn(entry: ProcessingDropIn): void {
    this.busy.set(entry.id);
    this.run(this.api.clearDropIn(entry.id), {
      done: () => this.busy.set(null),
      failed: 'Couldn’t clear it',
    });
  }

  /** Clears every finished and failed download; ones on their way stay. */
  protected clearHistory(): void {
    this.busy.set('history');
    this.run(this.api.clearHistory(), {
      done: () => this.busy.set(null),
      failed: 'Couldn’t clear the history',
      success: 'History cleared',
    });
  }

  protected readonly hasHistory = computed(
    () => (this.data()?.recentHandoffs.length ?? 0) + (this.data()?.dropIns.recent.length ?? 0) > 0,
  );

  /** Stops watching one download; nothing in SABnzbd or on disk changes. */
  protected ignore(entry: ProcessingHandoff): void {
    this.busy.set(entry.id);
    this.api.ignore(entry.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.refresh();
      },
      error: () => {
        this.busy.set(null);
        this.notifications.error('Couldn’t stop watching it', 'Try again.');
      },
    });
  }

  protected stageLabel = stageLabel;
  protected matchNote = matchNote;
  /** Where a file that isn't matched yet is matched by hand. */
  protected readonly findMatchQuery = { edit: 1, returnTo: '/processing' };
  protected fileSize = fileSize;
  protected clockTime = clockTime;

  protected ago(iso: string | null): string | null {
    return relativeTime(iso, this.now());
  }

  /** A download's steps: the same four as on Wanted. */
  protected stages(entry: ProcessingHandoff): Stage[] {
    return stagesForHandoff(entry.stage, !!entry.finalPath);
  }

  private run(
    request: Observable<Processing>,
    options: { done: () => void; failed: string; success?: string },
  ): void {
    request.subscribe({
      next: (data) => {
        options.done();
        this.apply(data);
        if (options.success) {
          this.notifications.success(options.success);
        }
      },
      error: (error: { error?: { message?: string } }) => {
        options.done();
        this.notifications.error(options.failed, error?.error?.message ?? 'Try again.');
      },
    });
  }

  private refresh(): void {
    // Left the page, or an answer on its way: polling waits for it (it
    // starts again after).
    if (this.destroyed || this.reviewing().size > 0) {
      return;
    }
    this.stop();
    // Whisparr is asked at most every 20 s by the server; errors keep what's shown.
    this.api.whisparrImports().subscribe({
      next: (imports) => {
        this.whisparr.set(imports);
        this.tryScrollToWhisparr();
      },
      error: () => undefined,
    });
    this.request = this.api.processing().subscribe({
      next: (data) => {
        this.apply(data);
        this.schedule();
      },
      error: () => {
        this.loadError.set(true);
        this.schedule();
      },
    });
  }

  private apply(data: Processing): void {
    if (this.answered.size > 0) {
      data = {
        ...data,
        recentHandoffs: data.recentHandoffs.map((entry) =>
          this.answered.has(entry.id) && entry.review ? { ...entry, review: null } : entry,
        ),
      };
    }
    this.data.set(data);
    this.loadError.set(false);
    this.now.set(Date.now());
    this.tryScrollToWhisparr();
  }

  /**
   * The Waiting in Whisparr list only renders once both answers are in, so
   * each one tries; the first that finds the list on screen scrolls to it.
   */
  private tryScrollToWhisparr(): void {
    if (!this.scrollToWhisparr) {
      return;
    }
    setTimeout(() => {
      const target = this.document.getElementById('processing-whisparr');
      if (this.scrollToWhisparr && target) {
        this.scrollToWhisparr = false;
        target.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
    });
  }

  private schedule(): void {
    if (this.destroyed || this.document.visibilityState === 'hidden') {
      return;
    }
    // Only ever one: stop() must be able to cancel it.
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.refresh(), POLL_MS);
  }

  private stop(): void {
    this.request?.unsubscribe();
    this.request = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Shows a review card's whole file name, or trails it off again. */
  protected toggleFile(id: string): void {
    this.openFiles.update((open) => {
      const next = new Set(open);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }
}
