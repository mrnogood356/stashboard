import { Component, Input } from '@angular/core';
import { ScenePicker } from './scene-picker';

/** "3 selected · Select all · Request 3 · ✕", floating at the bottom while scenes are picked. */
@Component({
  selector: 'app-scene-pick-bar',
  template: `
    @if (picker.active()) {
      <div
        class="bulk-bar"
        role="region"
        aria-label="Selected scenes"
        data-testid="scenes-bulk-bar"
      >
        <span class="bulk-count">{{ picker.count() }} selected</span>
        <button
          type="button"
          class="app-btn"
          data-testid="scenes-pick-all"
          [disabled]="picker.busy() || picker.count() === picker.pickable().length"
          (click)="picker.pickAll()"
        >
          <span class="wide">Select all</span><span class="narrow">All</span>
          {{ picker.pickable().length }}
        </button>
        <button
          type="button"
          class="app-btn app-btn--primary"
          data-testid="scenes-bulk-run"
          [disabled]="picker.busy() || picker.count() === 0"
          (click)="picker.run()"
        >
          {{
            picker.busy()
              ? 'Working…'
              : picker.wantProvider()
                ? 'Add ' + picker.count() + ' to Wanted'
                : 'Request ' + picker.count()
          }}
        </button>
        <button
          type="button"
          class="app-btn clear"
          aria-label="Clear selection"
          data-testid="scenes-pick-clear"
          [disabled]="picker.busy()"
          (click)="picker.clear()"
        >
          <i class="pi pi-times" aria-hidden="true"></i>
        </button>
      </div>
    }
  `,
  styles: `
    /* Pinned to the screen, so it's in view however short the page; above
       the bottom menu on a phone. */
    .bulk-bar {
      position: fixed;
      left: 50%;
      bottom: calc(1rem + env(safe-area-inset-bottom));
      transform: translateX(-50%);
      z-index: 50;
      max-width: calc(100vw - 1.5rem);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.6rem;
      width: max-content;
      padding: 0.6rem 0.8rem;
      border-radius: 14px;
      border: 1px solid var(--border-subtle);
      background: var(--surface-raised);
      box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
    }
    .narrow {
      display: none;
    }
    @media (max-width: 900px) {
      .bulk-bar {
        bottom: calc(var(--shell-mobile-nav-offset, 0px) + 0.75rem);
      }
    }
    /* A phone: short enough to keep the bar on one line. */
    @media (max-width: 480px) {
      .bulk-bar {
        gap: 0.4rem;
        padding: 0.5rem 0.6rem;
      }
      .wide {
        display: none;
      }
      .narrow {
        display: inline;
      }
    }
    .bulk-count {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class ScenePickBarComponent {
  @Input({ required: true }) picker!: ScenePicker;
}
