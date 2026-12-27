import { Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { CatalogProviderType } from '../api/integrations.types';
import { ReleasesApiService } from '../api/releases.service';
import type { ReleaseSource } from '../../shared/release-picker/release-picker.component';

export interface ReleaseSearchTarget {
  stashId: string;
  title: string | null;
  source: ReleaseSource;
  provider?: CatalogProviderType | null;
}

/**
 * Opens "Pick a release" from anywhere, a scene card in a list say, without
 * going to the scene's page first. One picker on the app's root shows it.
 */
@Injectable({ providedIn: 'root' })
export class ReleaseSearchService {
  private readonly api = inject(ReleasesApiService);
  readonly target = signal<ReleaseSearchTarget | null>(null);
  /** Whether Prowlarr is set up, so lists can offer Find downloads; null until known. */
  readonly prowlarrReady = signal<boolean | null>(null);
  private prowlarrAsked = false;
  /**
   * What each opener asked to run once a release is sent from its picker,
   * by opening (the target it set). Held weakly: an opening nothing refers
   * to any more (closed, or replaced, with no send on its way) is let go.
   */
  private readonly onSent = new WeakMap<object, () => void>();
  /** The same function for an opening each time the host asks. */
  private readonly sendDone = new WeakMap<object, () => void>();
  /** A release was sent to download: lists showing that scene can refresh. */
  readonly grabbed = new Subject<string>();

  /** Asks the server once whether Prowlarr is set up. */
  checkProwlarr(): void {
    if (this.prowlarrAsked) {
      return;
    }
    this.prowlarrAsked = true;
    this.api.prowlarrStatus().subscribe({
      next: (status) => this.prowlarrReady.set(status.prowlarr.configured),
      error: () => this.prowlarrReady.set(false),
    });
  }

  /**
   * `onSent` runs once a release is sent from this picker, wherever you are
   * by then: it belongs to the picker, not to the page that opened it.
   */
  open(target: ReleaseSearchTarget, onSent?: () => void): void {
    const opened = { ...target };
    this.target.set(opened);
    if (onSent) {
      this.onSent.set(opened, onSent);
    }
  }

  /** Closes `opening` (the one showing when none is named); a later one stays open. */
  close(opening?: ReleaseSearchTarget): void {
    if (!opening || this.target() === opening) {
      this.target.set(null);
    }
  }

  /**
   * What the picker for `opening` runs once a release is sent from it:
   * handed over when the send starts, so it runs even if the picker was
   * closed, or opened again, before the send finished.
   */
  whenSent(opening: ReleaseSearchTarget): () => void {
    let run = this.sendDone.get(opening);
    if (!run) {
      run = () => this.done(opening);
      this.sendDone.set(opening, run);
    }
    return run;
  }

  /** A release was sent from `opening`'s picker. */
  done(opening: ReleaseSearchTarget | null): void {
    if (!opening) {
      return;
    }
    if (this.target() === opening) {
      this.target.set(null);
    }
    const onSent = this.onSent.get(opening);
    this.onSent.delete(opening);
    onSent?.();
    this.grabbed.next(opening.stashId);
  }
}
