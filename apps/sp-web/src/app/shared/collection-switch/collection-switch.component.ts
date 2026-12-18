import { Component, Input } from '@angular/core';
import { Params, RouterLink } from '@angular/router';
import { CollectionView, rememberCollectionView } from '../../core/catalog/library-catalog-link';

/**
 * "Your library / All on StashDB" at the top of a performer's or studio's
 * page: the scenes you have, or every scene the catalog knows. The side you
 * pick is remembered, so a performer opened from a library scene opens there
 * next time. When the other side can't be shown, it says why.
 */
@Component({
  selector: 'app-collection-switch',
  imports: [RouterLink],
  template: `
    @if (current === 'catalog' && !libraryLink) {
      @if (catalogLabel; as label) {
        <p class="collection-source" data-testid="collection-source">
          <i class="pi pi-database" aria-hidden="true"></i> Scenes from {{ label }}
        </p>
      }
    } @else {
      <div
        class="collection-switch"
        role="group"
        aria-label="Which scenes"
        data-testid="collection-switch"
      >
        @if (current === 'library') {
          <span class="side active" aria-current="page">{{ libraryText() }}</span>
        } @else {
          <a
            class="side"
            data-testid="collection-switch-library"
            [routerLink]="libraryLink"
            [queryParams]="queryParams"
            (click)="remember('library')"
            >{{ libraryText() }}</a
          >
        }
        @if (current === 'catalog') {
          <span class="side active" aria-current="page">{{ catalogText() }}</span>
        } @else if (catalogLink) {
          <a
            class="side"
            data-testid="collection-switch-catalog"
            [routerLink]="catalogLink"
            [queryParams]="catalogQueryParams"
            (click)="remember('catalog')"
            >{{ catalogText() }}</a
          >
        } @else {
          <span class="side off" aria-disabled="true" data-testid="collection-switch-catalog">
            {{ checking ? 'Checking…' : 'All scenes' }}
          </span>
        }
      </div>
      @if (note; as note) {
        <p class="collection-note" role="note" data-testid="collection-note">
          <i class="pi pi-info-circle" aria-hidden="true"></i>
          <span>
            {{ note }}
            @if (offerSettings) {
              <a routerLink="/settings/integrations">Settings → Integrations</a>
            }
          </span>
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      margin: 0.25rem 0 1rem;
    }

    .collection-switch {
      display: inline-flex;
      max-width: 100%;
      padding: 0.2rem;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, var(--border-strong) 45%, transparent);
      background: color-mix(in srgb, var(--surface-elevated) 70%, transparent);
    }

    .side {
      display: inline-flex;
      align-items: center;
      min-height: 2rem;
      padding: 0 0.9rem;
      border-radius: 999px;
      color: var(--text-muted);
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    a.side:hover {
      color: var(--text-primary);
    }

    .side.active {
      background: color-mix(in srgb, var(--focus-ring) 22%, var(--surface-elevated));
      color: var(--text-primary);
    }

    .side.off {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .collection-note,
    .collection-source {
      display: flex;
      gap: 0.45rem;
      align-items: baseline;
      margin: 0.55rem 0 0;
      color: var(--text-muted);
      font-size: 0.85rem;
      line-height: 1.45;
    }

    .collection-source {
      margin: 0;
    }

    .collection-note a {
      color: var(--text-primary);
    }
  `,
})
export class CollectionSwitchComponent {
  /** The side this page is. */
  @Input({ required: true }) current!: CollectionView;
  /** Their library page, when they're in your library. */
  @Input() libraryLink: unknown[] | null = null;
  @Input() libraryCount: number | null = null;
  /** Their catalog page, when there is one. */
  @Input() catalogLink: unknown[] | null = null;
  @Input() catalogQueryParams: Params | null = null;
  /** The catalog's name, like StashDB. */
  @Input() catalogLabel: string | null = null;
  /** Still finding the other side. */
  @Input() checking = false;
  /** Why the catalog side can't be shown. */
  @Input() note: string | null = null;
  @Input() offerSettings = false;
  /** Kept when switching, like returnTo, so Back still goes where it did. */
  @Input() queryParams: Params | null = null;

  protected libraryText(): string {
    return this.libraryCount === null ? 'Your library' : `Your library · ${this.libraryCount}`;
  }

  protected catalogText(): string {
    return this.catalogLabel ? `All on ${this.catalogLabel}` : 'All scenes';
  }

  protected remember(view: CollectionView): void {
    rememberCollectionView(view);
  }
}
