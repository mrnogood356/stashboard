import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ReleasesApiService } from '../api/releases.service';
import { ReleaseSearchService } from './release-search.service';

describe('ReleaseSearchService', () => {
  function service(): ReleaseSearchService {
    TestBed.configureTestingModule({
      providers: [{ provide: ReleasesApiService, useValue: {} }],
    });
    return TestBed.inject(ReleaseSearchService);
  }

  it('runs what the opener asked once a release is sent from its picker', () => {
    const search = service();
    const onSent = vi.fn();
    const grabbed = vi.fn();
    search.grabbed.subscribe(grabbed);
    search.open({ stashId: 'scene-9', title: 'Scene', source: 'prowlarr' }, onSent);
    search.done('scene-9');
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(grabbed).toHaveBeenCalledWith('scene-9');
    // Only that picker's: the next one opened without it doesn't run it.
    search.open({ stashId: 'scene-1', title: 'Other', source: 'prowlarr' });
    search.done('scene-1');
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('forgets it when the picker is closed without sending', () => {
    const search = service();
    const onSent = vi.fn();
    search.open({ stashId: 'scene-9', title: 'Scene', source: 'prowlarr' }, onSent);
    search.close();
    search.done('scene-9');
    expect(onSent).not.toHaveBeenCalled();
  });

  it('runs a send’s own opener, not the picker opened since', () => {
    const search = service();
    const forA = vi.fn();
    const forB = vi.fn();
    search.open({ stashId: 'scene-b', title: 'B', source: 'prowlarr' }, forB);
    // A's Try again answers while B's release is being sent.
    search.open({ stashId: 'scene-a', title: 'A', source: 'prowlarr' }, forA);
    search.done('scene-b');
    expect(forB).toHaveBeenCalledTimes(1);
    expect(forA).not.toHaveBeenCalled();
    // A's picker is still open, and still runs A's when it sends.
    expect(search.target()?.stashId).toBe('scene-a');
    search.done('scene-a');
    expect(forA).toHaveBeenCalledTimes(1);
    expect(search.target()).toBeNull();
  });
});
