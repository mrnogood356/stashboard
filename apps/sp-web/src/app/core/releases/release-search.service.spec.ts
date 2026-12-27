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
    search.done(search.target());
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(grabbed).toHaveBeenCalledWith('scene-9');
    expect(search.target()).toBeNull();
    // Only that picker's: the next one opened without it doesn't run it.
    search.open({ stashId: 'scene-9', title: 'Scene', source: 'prowlarr' });
    search.done(search.target());
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('still runs it when the picker closed while the send was going', () => {
    const search = service();
    const onSent = vi.fn();
    search.open({ stashId: 'scene-9', title: 'Scene', source: 'prowlarr' }, onSent);
    const opening = search.target()!;
    const finish = search.whenSent(opening);
    search.close(opening);
    finish();
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('closes only the opening named, not one opened since', () => {
    const search = service();
    search.open({ stashId: 'scene-b', title: 'B', source: 'prowlarr' });
    const older = search.target()!;
    search.open({ stashId: 'scene-a', title: 'A', source: 'prowlarr' });
    search.close(older);
    expect(search.target()?.stashId).toBe('scene-a');
    search.close();
    expect(search.target()).toBeNull();
  });

  it('runs a send’s own opener, not the picker opened since', () => {
    const search = service();
    const forA = vi.fn();
    const forB = vi.fn();
    search.open({ stashId: 'scene-b', title: 'B', source: 'prowlarr' }, forB);
    const sendingB = search.target();
    // A's Try again answers while B's release is being sent.
    search.open({ stashId: 'scene-a', title: 'A', source: 'prowlarr' }, forA);
    search.done(sendingB);
    expect(forB).toHaveBeenCalledTimes(1);
    expect(forA).not.toHaveBeenCalled();
    // A's picker is still open, and still runs A's when it sends.
    expect(search.target()?.stashId).toBe('scene-a');
    search.done(search.target());
    expect(forA).toHaveBeenCalledTimes(1);
    expect(search.target()).toBeNull();
  });

  it('keeps two openings for the same scene apart', () => {
    const search = service();
    const forFirst = vi.fn();
    const forSecond = vi.fn();
    // Two failed downloads of one scene, both tried again.
    search.open({ stashId: 'scene-a', title: 'A', source: 'prowlarr' }, forFirst);
    const first = search.target();
    search.open({ stashId: 'scene-a', title: 'A', source: 'prowlarr' }, forSecond);
    search.done(first);
    expect(forFirst).toHaveBeenCalledTimes(1);
    expect(forSecond).not.toHaveBeenCalled();
    expect(search.target()).not.toBeNull();
    search.done(search.target());
    expect(forSecond).toHaveBeenCalledTimes(1);
  });
});
