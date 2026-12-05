import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';

/** How many of each kind To do lists; null when its source couldn't be read. */
export interface TodoCounts {
  wrongScene: number | null;
  grabOrSkip: number | null;
  checkMatch: number | null;
  stuck: number | null;
}

/** The counts behind To do's badge, shared by the menu, the phone tab and the page. */
@Injectable({ providedIn: 'root' })
export class TodoCountsStore {
  private readonly http = inject(HttpClient);

  readonly counts = signal<TodoCounts | null>(null);
  /** Everything waiting on you; 0 until the counts are read. */
  readonly total = computed(() => {
    const counts = this.counts();
    if (!counts) {
      return 0;
    }
    return (
      (counts.wrongScene ?? 0) +
      (counts.grabOrSkip ?? 0) +
      (counts.checkMatch ?? 0) +
      (counts.stuck ?? 0)
    );
  });

  load(): Observable<TodoCounts> {
    return this.http.get<TodoCounts>('/api/home/todo');
  }

  set(counts: TodoCounts): void {
    this.counts.set(counts);
  }
}
