import { Injectable, inject } from '@angular/core';
import {
  Observable,
  ReplaySubject,
  catchError,
  filter,
  of,
  switchMap,
  take,
  timeout,
  timer,
} from 'rxjs';
import { OrganizerApiService, OrganizerRun } from '../api/organizer.service';
import { DataChangesService } from './data-changes';

/** How often to look at a background run, and how long to keep looking. */
export const RUN_POLL_MS = 1500;
export const RUN_WAIT_MS = 5 * 60_000;

/**
 * Follows a background organizer run (saving matches, say) to its end and
 * then says something changed, so counts are read again. It lives with the
 * app, not a page: leaving the page that started the run doesn't stop it.
 */
@Injectable({ providedIn: 'root' })
export class OrganizerRunWatch {
  private readonly organizer = inject(OrganizerApiService);
  private readonly dataChanges = inject(DataChangesService);

  /**
   * The run as it ended. Errors when it is still going after a long wait,
   * so whether it worked isn't known.
   */
  follow(run: OrganizerRun): Observable<OrganizerRun> {
    const ended = new ReplaySubject<OrganizerRun>(1);
    const finished: Observable<OrganizerRun> = run?.running
      ? timer(RUN_POLL_MS, RUN_POLL_MS).pipe(
          switchMap(() => this.organizer.status().pipe(catchError(() => of(null)))),
          filter((status): status is OrganizerRun => !!status && !status.running),
          take(1),
          timeout(RUN_WAIT_MS),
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
