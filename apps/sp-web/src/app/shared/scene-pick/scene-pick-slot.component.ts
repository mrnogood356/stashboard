import { Component, Input } from '@angular/core';
import type { DiscoverItem } from '../../core/api/discover.types';
import { ScenePicker } from './scene-picker';

/**
 * Wraps a scene card with a box in its corner, always there on scenes that
 * can be picked: tick it to pick the scene. Once anything is picked, a tap
 * anywhere on a card picks it too, instead of opening it.
 */
@Component({
  selector: 'app-scene-pick-slot',
  host: { '[class.picked]': 'picker.isPicked(item)' },
  template: `
    <ng-content />
    @if (picker.canPick(item)) {
      @if (picker.active()) {
        <button
          type="button"
          class="cover"
          tabindex="-1"
          aria-hidden="true"
          [disabled]="picker.busy()"
          (click)="picker.toggle(item)"
        ></button>
      }
      <button
        type="button"
        class="corner"
        [attr.data-testid]="'scenes-pick-' + item.id"
        [attr.aria-pressed]="picker.isPicked(item)"
        [attr.aria-label]="(picker.isPicked(item) ? 'Unselect ' : 'Select ') + item.title"
        [disabled]="picker.busy()"
        (click)="picker.toggle(item)"
      >
        <span class="pick-check" [class.on]="picker.isPicked(item)" aria-hidden="true"
          ><i class="pi pi-check"></i
        ></span>
      </button>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-width: 0;
      border-radius: 14px;
    }
    /* Drawn inside the card, over its picture, so a row that scrolls sideways
       doesn't cut it off. */
    :host(.picked)::after {
      content: '';
      position: absolute;
      inset: 0;
      z-index: 2;
      border: 3px solid var(--accent);
      border-radius: inherit;
      pointer-events: none;
    }
    .cover {
      position: absolute;
      inset: 0;
      z-index: 2;
      border: 0;
      border-radius: inherit;
      background: transparent;
      cursor: pointer;
    }
    :host(.picked) .cover {
      background: color-mix(in srgb, var(--accent) 18%, transparent);
    }
    /* Big enough to tap, the box drawn in its corner. */
    .corner {
      position: absolute;
      top: 0;
      left: 0;
      z-index: 3;
      display: grid;
      place-items: start;
      width: 3rem;
      height: 3rem;
      padding: 0.55rem;
      border: 0;
      background: transparent;
      cursor: pointer;
    }
    .corner:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
      border-radius: 10px;
    }
  `,
})
export class ScenePickSlotComponent {
  @Input({ required: true }) picker!: ScenePicker;
  @Input({ required: true }) item!: DiscoverItem;
}
