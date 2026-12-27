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
    search.done();
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(grabbed).toHaveBeenCalledWith('scene-9');
    // Only that picker's: the next one opened without it doesn't run it.
    search.open({ stashId: 'scene-1', title: 'Other', source: 'prowlarr' });
    search.done();
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('forgets it when the picker is closed without sending', () => {
    const search = service();
    const onSent = vi.fn();
    search.open({ stashId: 'scene-9', title: 'Scene', source: 'prowlarr' }, onSent);
    search.close();
    search.done();
    expect(onSent).not.toHaveBeenCalled();
  });
});
