import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, Subject, finalize } from 'rxjs';

/** Sign-in and App Lock change nothing a count is made of. */
const IGNORED = /^\/api\/(auth|app-lock)(\/|\?|$)/;

/**
 * Says when something may have changed on the server: after any request that
 * changes things (anything but a read) finishes, answered or not. Counts
 * that show what needs you read again on it, so a badge goes the moment you
 * deal with what it was for, not on the next page or the next minute.
 */
@Injectable({ providedIn: 'root' })
export class DataChangesService {
  private readonly changes = new Subject<void>();
  readonly changed$: Observable<void> = this.changes.asObservable();

  notify(): void {
    this.changes.next();
  }
}

export const dataChangesInterceptor: HttpInterceptorFn = (request, next) => {
  if (
    request.method === 'GET' ||
    request.method === 'HEAD' ||
    !request.url.startsWith('/api/') ||
    IGNORED.test(request.url)
  ) {
    return next(request);
  }
  const changes = inject(DataChangesService);
  return next(request).pipe(finalize(() => changes.notify()));
};
