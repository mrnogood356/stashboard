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
   * by opening (the target it set): a send finishing after the picker was
   * opened again, even for the same scene, runs its own.
   */
  private readonly onSent = new Map<object, () => void>();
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

  close(): void {
    const target = this.target();
    this.target.set(null);
    if (target) {
      this.onSent.delete(target);
    }
  }

  /**
   * Called by the picker once a release was sent from `session` (the target
   * it was opened with, which may no longer be the one showing).
   */
  done(session: object | null): void {
    const target = session as ReleaseSearchTarget | null;
    if (!target) {
      return;
    }
    if (this.target() === target) {
      this.target.set(null);
    }
    const onSent = this.onSent.get(target);
    this.onSent.delete(target);
    onSent?.();
    this.grabbed.next(target.stashId);
  }
}
