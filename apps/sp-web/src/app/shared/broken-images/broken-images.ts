import { DestroyRef, inject, signal } from '@angular/core';

/** How long a picture that didn't load is shown as none before it's tried again. */
export const BROKEN_IMAGE_RETRY_MS = 60_000;

/**
 * Pictures that didn't load (a frame that couldn't be taken yet), shown as
 * none for a minute and then tried again, so one that can be taken later
 * still turns up. Make one in a component's field so it stops with it.
 */
export class BrokenImages {
  private readonly urls = signal<ReadonlySet<string>>(new Set());
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly retryMs = BROKEN_IMAGE_RETRY_MS) {
    inject(DestroyRef).onDestroy(() => {
      this.timers.forEach((timer) => clearTimeout(timer));
      this.timers.clear();
    });
  }

  has(url: string): boolean {
    return this.urls().has(url);
  }

  failed(url: string): void {
    this.urls.update((urls) => new Set(urls).add(url));
    clearTimeout(this.timers.get(url));
    this.timers.set(
      url,
      setTimeout(() => {
        this.timers.delete(url);
        this.urls.update((urls) => {
          const next = new Set(urls);
          next.delete(url);
          return next;
        });
      }, this.retryMs),
    );
  }
}
