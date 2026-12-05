import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizerApiService, OrganizerRun } from '../api/organizer.service';
import { DataChangesService } from './data-changes';
import { OrganizerRunWatch } from './organizer-run-watch';

describe('OrganizerRunWatch', () => {
  afterEach(() => vi.useRealTimers());

  it('waits for a slow status answer instead of dropping it for the next look', () => {
    const answers: Subject<OrganizerRun>[] = [];
    const organizer = {
      status: vi.fn(() => {
        const answer = new Subject<OrganizerRun>();
        answers.push(answer);
        return answer;
      }),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: OrganizerApiService, useValue: organizer }],
    });
    const watch = TestBed.inject(OrganizerRunWatch);
    const changes = vi.spyOn(TestBed.inject(DataChangesService), 'notify');
    vi.useFakeTimers();
    let ended: OrganizerRun | undefined;

    watch.follow({ running: true } as OrganizerRun).subscribe((run) => (ended = run));
    vi.advanceTimersByTime(1500);
    vi.advanceTimersByTime(1500);
    // The first look's answer arrives late, after the next look was due.
    answers[0].next({ running: false, failed: 0 } as OrganizerRun);

    expect(organizer.status).toHaveBeenCalledTimes(1);
    expect(ended?.running).toBe(false);
    expect(changes).toHaveBeenCalled();
  });
});
