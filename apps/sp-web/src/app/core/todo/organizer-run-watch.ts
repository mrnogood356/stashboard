import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Observable,
  ReplaySubject,
  catchError,
  exhaustMap,
  filter,
  of,
  take,
  timeout,
  timer,
} from 'rxjs';
import { OrganizerApiService, OrganizerRun } from '../api/organizer.service';
import { DataChangesService } from './data-changes';

/** How often to look at a background run, and how long to keep looking. */
export const RUN_POLL_MS = 1500;
export const RUN_WAIT_MS = 5 * 60_000;

/** A save sent by the watch: its answer, and the run as it ended. */
export interface WatchedSave {
  /** The server's answer to the save (the run it started). */
  accepted: Observable<OrganizerRun>;
  /**
   * The organizer's run status once it is idle again. The server keeps one
   * run at a time, so this may be a later run's: say whether a given match
   * was saved by looking at the proposals, not at this.
   *
   * Errors when it is still going after a long wait,
   * so whether it worked isn't known; completes empty if the save was
   * refused.
   */
  ended: Observable<OrganizerRun>;
}

/**
 * Sends background organizer runs (saving matches, say) and follows them
 * to their end, then says something changed, so counts are read again. It
 * lives with the app, not a page: leaving the page that asked, even before
 * the server answers, cuts neither the request nor the following short.
 */
@Injectable({ providedIn: 'root' })
export class OrganizerRunWatch {
  private readonly organizer = inject(OrganizerApiService);
  private readonly dataChanges = inject(DataChangesService);
  private readonly destroyRef = inject(DestroyRef);

  /** Saves these matches in the background and follows the save. */
  saveProposals(sceneIds: string[]): WatchedSave {
    const accepted = new ReplaySubject<OrganizerRun>(1);
    const ended = new ReplaySubject<OrganizerRun>(1);
    this.organizer.saveProposals(sceneIds).subscribe({
      next: (run) => {
        accepted.next(run);
        accepted.complete();
        this.follow(run).subscribe({
          next: (status) => {
            ended.next(status);
            ended.complete();
          },
          error: (error: unknown) => ended.error(error),
        });
      },
      error: (error: unknown) => {
        accepted.error(error);
        ended.complete();
      },
    });
    return { accepted: accepted.asObservable(), ended: ended.asObservable() };
  }

  /**
   * The run as it ended. Errors when it is still going after a long wait,
   * so whether it worked isn't known.
   */
  follow(run: OrganizerRun): Observable<OrganizerRun> {
    const ended = new ReplaySubject<OrganizerRun>(1);
    const finished: Observable<OrganizerRun> = run?.running
      ? timer(RUN_POLL_MS, RUN_POLL_MS).pipe(
          // A slow answer is waited for, not dropped for the next look.
          exhaustMap(() => this.organizer.status().pipe(catchError(() => of(null)))),
          filter((status): status is OrganizerRun => !!status && !status.running),
          take(1),
          timeout(RUN_WAIT_MS),
          takeUntilDestroyed(this.destroyRef),
        )
      : of(run);
    finished.subscribe({
      next: (status) => {
        this.dataChanges.notify();
        ended.next(status);
        ended.complete();
      },
      error: (error: unknown) => {
        this.dataChanges.notify();
        ended.error(error);
      },
    });
    return ended.asObservable();
  }
}
