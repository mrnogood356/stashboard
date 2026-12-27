import { Component, inject } from '@angular/core';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { ReleasePickerComponent } from './release-picker.component';

/** The one release picker lists open through ReleaseSearchService. */
@Component({
  selector: 'app-release-picker-host',
  imports: [ReleasePickerComponent],
  template: `
    @if (search.target(); as target) {
      <!-- A fresh picker for each opening (even of the same scene): nothing
           from one carries over to the next. -->
      @for (opening of [target]; track opening) {
        <!-- Its code loads the first time a picker opens, not with the app. -->
        @defer (on immediate) {
          <app-release-picker
            [open]="true"
            [stashId]="opening.stashId"
            [sceneTitle]="opening.title"
            [source]="opening.source"
            [provider]="opening.provider ?? null"
            [whenSent]="search.whenSent(opening)"
            (closed)="search.close(opening)"
          />
        }
      }
    }
  `,
})
export class ReleasePickerHostComponent {
  protected readonly search = inject(ReleaseSearchService);
}
