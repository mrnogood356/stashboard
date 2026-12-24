import { Component, Input, booleanAttribute, signal } from '@angular/core';

/** The status colours every list shares; the same names as the scene badges. */
export type StatusTone =
  | 'not-requested'
  | 'requested'
  | 'unmonitored'
  | 'downloading'
  | 'import-pending'
  | 'available'
  | 'failed';

/**
 * A coloured dot and a short label: where something is. `overlay` sits on a
 * picture (dark glass); otherwise it sits in a row of text.
 */
@Component({
  selector: 'app-status-pill',
  template: `<span
    class="status-pill"
    [class.status-pill--overlay]="overlayValue()"
    [attr.data-tone]="toneValue()"
    [attr.data-testid]="testIdValue()"
    ><i class="dot" aria-hidden="true"></i>{{ labelValue() }}</span
  >`,
  styleUrl: './status-pill.component.scss',
})
export class StatusPillComponent {
  // Decorator inputs, not input(): the JIT-compiled unit tests don't see signal inputs.
  protected readonly toneValue = signal<StatusTone>('not-requested');
  protected readonly labelValue = signal('');
  protected readonly overlayValue = signal(false);
  protected readonly testIdValue = signal<string | null>(null);

  @Input({ required: true })
  set tone(value: StatusTone) {
    this.toneValue.set(value);
  }

  @Input({ required: true })
  set label(value: string) {
    this.labelValue.set(value);
  }

  @Input({ transform: booleanAttribute })
  set overlay(value: boolean) {
    this.overlayValue.set(value);
  }

  @Input()
  set testId(value: string | null | undefined) {
    this.testIdValue.set(value ?? null);
  }
}
