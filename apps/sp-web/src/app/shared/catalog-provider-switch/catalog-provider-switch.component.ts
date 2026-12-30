import { Component, ElementRef, OnInit, afterRenderEffect, inject, viewChild } from '@angular/core';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import {
  CatalogBrowseService,
  CatalogProviderKey,
} from '../../core/catalog/catalog-browse.service';

/**
 * Catalog switch (StashDB, FansDB, JAVStash, ThePornDB) for browse pages. Only shows up when a second
 * provider is configured. Switching reloads the page, keeping sort and words;
 * categories and studios belong to one catalog, so they're dropped.
 */
@Component({
  selector: 'app-catalog-provider-switch',
  template: `
    @if (browse.hasChoice()) {
      <div #track class="provider-switch" role="group" aria-label="Catalog provider">
        @for (option of browse.options(); track option.key) {
          <button
            type="button"
            [class.active]="browse.selected() === option.key"
            [attr.aria-pressed]="browse.selected() === option.key"
            [attr.title]="option.browseOnly ? option.label + ' (browse only)' : option.label"
            (click)="choose(option.key)"
          >
            {{ option.label }}
          </button>
        }
      </div>
    }
  `,
  styles: `
    :host {
      min-width: 0;
      max-width: 100%;
    }
    .provider-switch {
      display: inline-flex;
      max-width: 100%;
      overflow-x: auto;
      scrollbar-width: none;
      padding: 0.2rem;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, var(--border-strong) 45%, transparent);
      background: color-mix(in srgb, var(--surface-elevated) 70%, transparent);
    }
    .provider-switch::-webkit-scrollbar {
      display: none;
    }
    button {
      flex-shrink: 0;
      white-space: nowrap;
      height: 1.85rem;
      padding: 0 0.8rem;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--text-muted);
      font: inherit;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
    }
    button.active {
      background: color-mix(in srgb, var(--focus-ring) 22%, var(--surface-elevated));
      color: var(--text-primary);
    }
  `,
})
export class CatalogProviderSwitchComponent implements OnInit {
  protected readonly browse = inject(CatalogBrowseService);
  private readonly appLock = inject(AppLockService);
  private readonly track = viewChild<ElementRef<HTMLElement>>('track');

  constructor() {
    // On a narrow screen the switch scrolls: keep the chosen catalog in view,
    // also after the reload that choosing one does.
    afterRenderEffect(() => {
      this.browse.selected();
      const track = this.track()?.nativeElement;
      const active = track?.querySelector<HTMLElement>('button.active');
      if (!track || !active) {
        return;
      }
      // Where the button sits along the whole (scrollable) row.
      const start =
        active.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
      const end = start + active.getBoundingClientRect().width;
      if (start < track.scrollLeft) {
        track.scrollLeft = start;
      } else if (end > track.scrollLeft + track.clientWidth) {
        track.scrollLeft = end - track.clientWidth;
      }
    });
  }

  ngOnInit(): void {
    this.browse.ensureLoaded();
  }

  protected choose(key: CatalogProviderKey): void {
    if (this.browse.selected() === key) {
      return;
    }
    this.browse.select(key);
    // A reload of our own: App Lock mustn't take it for leaving the app.
    this.appLock.reloadTo(keptAcrossCatalogs(window.location.pathname, window.location.search));
  }
}

/**
 * Filters that mean the same in every catalog. Categories and studios don't:
 * each catalog has its own, so they stay behind.
 */
const KEPT_PARAMS = ['sort', 'dir', 'exclude', 'query', 'fav'];

export function keptAcrossCatalogs(pathname: string, search: string): string {
  const current = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const name of KEPT_PARAMS) {
    const value = current.get(name);
    if (value) {
      kept.set(name, value);
    }
  }
  const query = kept.toString();
  return query ? `${pathname}?${query}` : pathname;
}
