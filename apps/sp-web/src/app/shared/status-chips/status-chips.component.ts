import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { StatusTone } from '../status-pill/status-pill.component';

export interface StatusChip {
  id: string;
  label: string;
  count: number;
  /** No tone: a plain chip, such as All. */
  tone?: StatusTone;
}

/** One row of filter chips, each with its count; one is picked at a time. */
@Component({
  selector: 'app-status-chips',
  template: `
    <div class="status-chips" role="group" [attr.aria-label]="labelValue()">
      @for (chip of chipsValue(); track chip.id) {
        <button
          type="button"
          class="chip"
          [class.is-active]="selectedValue() === chip.id"
          [attr.aria-pressed]="selectedValue() === chip.id"
          [attr.data-tone]="chip.tone ?? null"
          [attr.data-testid]="testIdValue() + '-' + chip.id"
          (click)="pick(chip.id)"
        >
          @if (chip.tone) {
            <i class="dot" aria-hidden="true"></i>
          }
          <span>{{ chip.label }}</span>
          <span class="count" [class.has-count]="chip.count > 0">{{ chip.count }}</span>
        </button>
      }
    </div>
  `,
  styleUrl: './status-chips.component.scss',
})
export class StatusChipsComponent {
  // Decorator inputs, not input(): the JIT-compiled unit tests don't see signal inputs.
  protected readonly chipsValue = signal<readonly StatusChip[]>([]);
  protected readonly selectedValue = signal<string | null>(null);
  protected readonly labelValue = signal('Show');
  protected readonly testIdValue = signal('status-chip');

  @Input({ required: true })
  set chips(value: readonly StatusChip[]) {
    this.chipsValue.set(value);
  }

  @Input()
  set selected(value: string | null | undefined) {
    this.selectedValue.set(value ?? null);
  }

  @Input()
  set label(value: string | null | undefined) {
    this.labelValue.set(value || 'Show');
  }

  @Input()
  set testId(value: string | null | undefined) {
    this.testIdValue.set(value || 'status-chip');
  }

  @Output() readonly picked = new EventEmitter<string>();

  protected pick(id: string): void {
    if (this.selectedValue() !== id) {
      this.picked.emit(id);
    }
  }
}
