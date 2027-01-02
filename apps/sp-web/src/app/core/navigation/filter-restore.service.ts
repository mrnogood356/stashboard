import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/**
 * Says when a page's filters are put back all at once (a saved filter, say),
 * so boxes still waiting to apply what was typed drop it: the restored
 * filters win even where they match what the address already had.
 */
@Injectable({ providedIn: 'root' })
export class FilterRestoreService {
  private readonly restores = new Subject<void>();
  readonly restored$ = this.restores.asObservable();

  restored(): void {
    this.restores.next();
  }
}
