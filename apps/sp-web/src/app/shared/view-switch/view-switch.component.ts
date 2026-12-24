import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { LIST_VIEWS, ListView } from './view-switch';

/** Grid, List or Compact: one segmented control, the same on every page. */
@Component({
  selector: 'app-view-switch',
  template: `
    <div class="view-switch" role="group" aria-label="Show as">
      @for (option of views; track option.id) {
        <button
          type="button"
          [class.is-active]="viewValue() === option.id"
          [attr.aria-pressed]="viewValue() === option.id"
          [attr.data-testid]="'view-' + option.id"
          [attr.title]="option.label"
          (click)="pick(option.id)"
        >
          <i [class]="option.icon" aria-hidden="true"></i>
          <span class="label">{{ option.label }}</span>
        </button>
      }
    </div>
  `,
  styleUrl: './view-switch.component.scss',
})
export class ViewSwitchComponent {
  protected readonly views = LIST_VIEWS;
  // Decorator inputs, not input(): the JIT-compiled unit tests don't see signal inputs.
  protected readonly viewValue = signal<ListView>('grid');

  @Input({ required: true })
  set view(value: ListView) {
    this.viewValue.set(value);
  }

  @Output() readonly viewChange = new EventEmitter<ListView>();

  protected pick(view: ListView): void {
    if (this.viewValue() !== view) {
      this.viewValue.set(view);
      this.viewChange.emit(view);
    }
  }
}
