import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { AcquisitionService } from '../../core/api/acquisition.service';
import { AcquisitionSceneItem } from '../../core/api/acquisition.types';
import {
  DownloadHandoffApiService,
  Processing,
  ProcessingHandoff,
} from '../../core/api/download-handoff.service';
import {
  FindMissing,
  FindMissingApiService,
  FindMissingScene,
} from '../../core/api/find-missing.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { MatchProposal, OrganizerApiService } from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { DataChangesService } from '../../core/todo/data-changes';
import { TodoPageComponent } from './todo-page.component';

function handoff(id: string, overrides: Partial<ProcessingHandoff> = {}): ProcessingHandoff {
  return {
    id,
    source: 'stashboard',
    sceneId: `scene-${id}`,
    provider: null,
    releaseTitle: `Release.${id}`,
    status: 'imported',
    error: null,
    finalPath: null,
    stashSceneId: `stash-${id}`,
    matchedBy: null,
    verdict: 'different',
    verdictDetail: 'Its fingerprints are another scene’s.',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    stage: 'done',
    progress: null,
    timeLeft: null,
    detail: null,
    canRetry: false,
    canIgnore: false,
    review: {
      wanted: {
        id: `scene-${id}`,
        title: `Wanted ${id}`,
        imageUrl: null,
        studio: null,
        date: null,
        performers: [],
        duration: null,
      },
      arrived: { imageUrl: null, duration: null, resolution: null, fileName: null },
      actual: {
        id: `actual-${id}`,
        title: `Actual ${id}`,
        imageUrl: null,
        studio: null,
        date: null,
        performers: [],
        duration: null,
      },
    },
    ...overrides,
  } as ProcessingHandoff;
}

function processing(recentHandoffs: ProcessingHandoff[]): Processing {
  return { recentHandoffs } as unknown as Processing;
}

function found(sceneId: string): FindMissingScene {
  return {
    sceneId,
    title: `Match ${sceneId}`,
    imageUrl: null,
    studio: 'Studio East',
    outcome: 'found',
    detail: null,
    releaseTitle: `StudioEast.${sceneId}.1080p`,
    releaseSize: null,
    searchedAt: '2026-12-01T00:00:00Z',
    nextSearchAt: null,
  };
}

function findMissing(rows: FindMissingScene[]): FindMissing {
  return { found: rows, notice: null } as unknown as FindMissing;
}

function proposal(id: string): MatchProposal {
  return {
    scene: {
      id,
      title: null,
      fileName: `${id}.mp4`,
      folder: '/media',
      duration: null,
      size: null,
      resolution: null,
      imageUrl: null,
      hasFingerprint: true,
    },
    match: {
      id: `cand-${id}`,
      title: `Candidate ${id}`,
      date: null,
      studio: null,
      performers: [],
      imageUrl: null,
      duration: null,
      code: null,
      source: 'stashdb',
      score: 80,
      confidence: 'likely',
      reasons: ['Same length', 'Same studio'],
    },
    alternatives: [],
    others: 0,
    foundAt: '2026-12-01T00:00:00Z',
  } as MatchProposal;
}

function stuck(id: string): AcquisitionSceneItem {
  return {
    id,
    title: `Stuck ${id}`,
    imageUrl: null,
    errorMessage: 'Download failed: missing articles',
    queueStatus: null,
    queueState: null,
    whisparrViewUrl: null,
  } as unknown as AcquisitionSceneItem;
}

async function render(
  options: {
    handoffs?: ProcessingHandoff[];
    matches?: FindMissingScene[];
    proposals?: MatchProposal[];
    failed?: AcquisitionSceneItem[];
    show?: string;
    duplicates?: number;
    stuckTotal?: number;
  } = {},
) {
  const downloads = {
    processing: vi.fn().mockReturnValue(of(processing(options.handoffs ?? []))),
    reviewHandoff: vi.fn().mockReturnValue(of(processing([]))),
  };
  const missing = {
    status: vi.fn().mockReturnValue(of(findMissing(options.matches ?? []))),
    grab: vi.fn().mockReturnValue(of(findMissing([]))),
    skip: vi.fn().mockReturnValue(of(findMissing([]))),
  };
  const organizer = {
    proposals: vi.fn().mockReturnValue(of(options.proposals ?? [])),
    saveProposals: vi.fn().mockReturnValue(of({})),
    status: vi.fn().mockReturnValue(of({ running: false, failed: 0 })),
    dismissProposals: vi.fn().mockReturnValue(of({ left: 0, sceneIds: ['7'] })),
  };
  const failed = options.failed ?? [];
  const acquisition = {
    getScenesFeed: vi
      .fn()
      .mockReturnValue(of({ items: failed, total: options.stuckTotal ?? failed.length })),
    bulk: vi.fn().mockReturnValue(of({ action: 'search', done: 1, failed: [] })),
  };
  const library = {
    duplicates: vi
      .fn()
      .mockReturnValue(of(Array.from({ length: options.duplicates ?? 0 }, () => ({})))),
    problems: vi.fn().mockReturnValue(of([{ kind: 'missing', count: 4, scenes: [] }])),
    fixCounts: vi.fn().mockReturnValue(of({ unmatched: 12, untagged: 0, unorganized: 0 })),
  };
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  const releaseSearch = { open: vi.fn(), grabbed: new Subject<string>() };

  await TestBed.configureTestingModule({
    imports: [TodoPageComponent],
    providers: [
      provideRouter([]),
      { provide: DownloadHandoffApiService, useValue: downloads },
      { provide: FindMissingApiService, useValue: missing },
      { provide: OrganizerApiService, useValue: organizer },
      { provide: AcquisitionService, useValue: acquisition },
      { provide: LocalLibraryService, useValue: library },
      { provide: AppNotificationsService, useValue: notifications },
      { provide: ReleaseSearchService, useValue: releaseSearch },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: convertToParamMap(options.show ? { show: options.show } : {}),
          },
        },
      },
    ],
  }).compileComponents();
  const changes = vi.spyOn(TestBed.inject(DataChangesService), 'notify');
  const fixture = TestBed.createComponent(TodoPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const click = (selector: string, index = 0) => {
    root.querySelectorAll<HTMLElement>(selector)[index].click();
    fixture.detectChanges();
  };
  const all = (selector: string) => root.querySelectorAll(selector);
  return {
    fixture,
    root,
    click,
    all,
    downloads,
    missing,
    organizer,
    acquisition,
    releaseSearch,
    notifications,
    changes,
  };
}

describe('TodoPageComponent', () => {
  it('lists each kind waiting on you, with counts on the chips', async () => {
    const { root, all } = await render({
      handoffs: [handoff('h1'), handoff('h2', { verdict: 'held' })],
      matches: [found('s1')],
      proposals: [proposal('p1')],
      failed: [stuck('f1')],
    });

    expect(all('[data-testid="todo-wrong-scene-item"]').length).toBe(2);
    expect(all('[data-testid="todo-match-item"]').length).toBe(1);
    expect(all('[data-testid="todo-proposal-item"]').length).toBe(1);
    expect(all('[data-testid="todo-stuck-item"]').length).toBe(1);
    expect(root.querySelector('[data-testid="todo-filter-all"]')?.textContent).toContain('5');
    expect(root.querySelector('[data-testid="todo-filter-wrong-scene"]')?.textContent).toContain(
      '2',
    );
    expect(root.querySelector('[data-testid="todo-keep"]')?.textContent).toContain(
      'Keep it as “Actual h1”',
    );
    // A download it couldn't tell about can't be kept "as" another scene.
    expect(all('[data-testid="todo-keep"]')[1].textContent).toContain('Wrong scene, keep the file');
    expect(root.querySelector('[data-testid="todo-stuck-item"]')?.textContent).toContain(
      'parts of it were missing',
    );
  });

  it('shows the cleanup lists as lines, leaving out an empty one', async () => {
    const { root } = await render({ duplicates: 37 });

    expect(root.querySelector('[data-testid="todo-cleanup-duplicates"]')?.textContent).toContain(
      '37 sets',
    );
    expect(root.querySelector('[data-testid="todo-cleanup-broken"]')?.textContent).toContain('4');
    expect(root.querySelector('[data-testid="todo-cleanup-unmatched"]')?.getAttribute('href')).toBe(
      '/tools/match',
    );
    TestBed.resetTestingModule();

    const none = await render({ duplicates: 0 });
    expect(none.root.querySelector('[data-testid="todo-cleanup-duplicates"]')).toBeNull();
  });

  it('says so when nothing is waiting', async () => {
    const { root } = await render();

    expect(root.querySelector('[data-testid="todo-empty"]')?.textContent).toContain(
      'Nothing is waiting on you',
    );
  });

  it('opens on one kind when asked', async () => {
    const { all } = await render({
      handoffs: [handoff('h1')],
      failed: [stuck('f1')],
      show: 'stuck',
    });

    expect(all('[data-testid="todo-stuck-item"]').length).toBe(1);
    expect(all('[data-testid="todo-wrong-scene-item"]').length).toBe(0);
    expect(all('[data-testid="todo-cleanup"]').length).toBe(0);
  });

  it('names what arrived: the file, or the release when the file is unknown', async () => {
    const named = handoff('h1');
    named.review!.arrived.fileName = 'beach.house.mp4';
    const { all } = await render({ handoffs: [named, handoff('h2')] });
    const lines = Array.from(all('[data-testid="todo-arrived"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(lines).toEqual(['beach.house.mp4', 'Release.h2']);
  });

  it('marks the scene picture shown when the download’s own file can’t be told', async () => {
    const unknown = handoff('h1');
    unknown.review!.actual = null;
    unknown.review!.arrived.imageUrl = 'http://img/scene.jpg';
    const framed = handoff('h2');
    framed.review!.actual = null;
    framed.review!.arrived = {
      ...framed.review!.arrived,
      imageUrl: 'http://img/frame.jpg',
      fileName: 'x.mp4',
    };
    const { all } = await render({ handoffs: [unknown, framed] });
    const cards = all('[data-testid="todo-wrong-scene-item"]');
    expect(cards[0].querySelector('[data-testid="todo-scene-picture"]')?.textContent?.trim()).toBe(
      'Scene picture',
    );
    expect(cards[0].querySelector('img[src="http://img/scene.jpg"]')?.getAttribute('alt')).toBe(
      'The picture of the Stash scene it landed on',
    );
    expect(cards[1].querySelector('[data-testid="todo-scene-picture"]')).toBeNull();
  });

  it('answers a wrong scene here, asking twice before deleting', async () => {
    const { click, all, downloads, notifications } = await render({
      handoffs: [handoff('h1'), handoff('h2')],
    });
    downloads.reviewHandoff.mockReturnValue(of(processing([handoff('h2')])));

    click('[data-testid="todo-right"]');
    expect(downloads.reviewHandoff).toHaveBeenCalledWith('h1', 'right');
    expect(notifications.success).toHaveBeenCalledWith('Linked to “Wanted h1”');
    expect(all('[data-testid="todo-wrong-scene-item"]').length).toBe(1);

    click('[data-testid="todo-delete"]');
    expect(downloads.reviewHandoff).toHaveBeenCalledTimes(1);
    expect(all('[data-testid="todo-delete"]')[0].textContent).toContain('Tap again');
    downloads.reviewHandoff.mockReturnValue(of(processing([])));
    click('[data-testid="todo-delete"]');
    expect(downloads.reviewHandoff).toHaveBeenLastCalledWith('h2', 'wrong-delete');
    expect(all('[data-testid="todo-wrong-scene-item"]').length).toBe(0);
  });

  it('opens a match from another catalog in that catalog', async () => {
    const { all } = await render({
      matches: [{ ...found('f1'), provider: 'FANSDB' }, found('s1')],
    });

    const links = [...all('[data-testid="todo-match-item"] a.thumb')];
    expect(links[0].getAttribute('href')).toBe('/scene/f1?provider=FANSDB');
    expect(links[1].getAttribute('href')).toBe('/scene/s1');
  });

  it('grabs or skips a match here', async () => {
    const { click, all, missing } = await render({ matches: [found('s1'), found('s2')] });
    missing.grab.mockReturnValue(of(findMissing([found('s2')])));

    click('[data-testid="todo-grab"]');
    expect(missing.grab).toHaveBeenCalledWith('s1');
    expect(all('[data-testid="todo-match-item"]').length).toBe(1);

    click('[data-testid="todo-skip"]');
    expect(missing.skip).toHaveBeenCalledWith('s2');
    expect(all('[data-testid="todo-match-item"]').length).toBe(0);
  });

  it('keeps an answered match off the list when a read still has it', async () => {
    const { click, all, organizer, notifications } = await render({
      proposals: [proposal('p1'), proposal('p2')],
    });
    // The save is still going while the reads below happen.
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    organizer.status.mockReturnValue(of({ running: true, failed: 0 }));

    click('[data-testid="todo-accept"]');
    expect(organizer.saveProposals).toHaveBeenCalledWith(['p1']);
    expect(all('[data-testid="todo-proposal-item"]').length).toBe(1);

    // Saving runs in the background, so a read meanwhile still lists it:
    // here, the one after a failed answer.
    organizer.dismissProposals.mockReturnValue(throwError(() => ({ error: { message: 'Busy' } })));
    click('[data-testid="todo-reject"]');

    expect(notifications.error).toHaveBeenCalledWith('Couldn’t dismiss it', 'Busy');
    const shown = Array.from(all('[data-testid="todo-proposal-item"]')).map((item) =>
      item.textContent?.includes('p2.mp4'),
    );
    expect(shown).toEqual([true]);
  });

  it('searches again, picks a release, or removes a stuck download after a second tap', async () => {
    const { click, all, acquisition, releaseSearch } = await render({
      failed: [stuck('f1'), stuck('f2')],
    });

    click('[data-testid="todo-pick-release"]');
    expect(releaseSearch.open).toHaveBeenCalledWith({
      stashId: 'f1',
      title: 'Stuck f1',
      source: 'whisparr',
    });

    click('[data-testid="todo-search-again"]');
    expect(acquisition.bulk).toHaveBeenCalledWith('search', ['f1']);
    expect(all('[data-testid="todo-stuck-item"]').length).toBe(1);

    click('[data-testid="todo-remove"]');
    expect(acquisition.bulk).toHaveBeenCalledTimes(1);
    click('[data-testid="todo-remove"]');
    expect(acquisition.bulk).toHaveBeenLastCalledWith('remove', ['f2']);
    expect(all('[data-testid="todo-stuck-item"]').length).toBe(0);
  });

  it('keeps a stuck download listed when Whisparr refused the change', async () => {
    const { click, all, acquisition, notifications } = await render({ failed: [stuck('f1')] });
    acquisition.bulk.mockReturnValue(
      of({
        action: 'search',
        done: 0,
        failed: [{ id: 'f1', title: null, reason: 'Whisparr is down' }],
      }),
    );

    click('[data-testid="todo-search-again"]');

    expect(notifications.error).toHaveBeenCalledWith('Couldn’t search again', 'Whisparr is down');
    expect(all('[data-testid="todo-stuck-item"]').length).toBe(1);
  });

  it('follows a match being saved: counts again when it ends, back on the list if it failed', async () => {
    const { fixture, click, all, organizer, notifications, changes } = await render({
      proposals: [proposal('p1')],
    });
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    organizer.status.mockReturnValue(of({ running: false, failed: 1, message: 'Stash is down' }));
    vi.useFakeTimers();
    try {
      click('[data-testid="todo-accept"]');
      expect(all('[data-testid="todo-proposal-item"]').length).toBe(0);
      changes.mockClear();

      vi.advanceTimersByTime(1500);
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }

    expect(notifications.error).toHaveBeenCalledWith(
      'Couldn’t save the match',
      'It’s back on the list to try again.',
    );
    expect(changes).toHaveBeenCalled();
    expect(all('[data-testid="todo-proposal-item"]').length).toBe(1);
  });

  it('shows the next stuck downloads once the shown ones are done', async () => {
    const { click, all, acquisition, root } = await render({
      failed: [stuck('f1'), stuck('f2')],
      stuckTotal: 3,
    });
    expect(root.textContent).toContain('1 more on Wanted');

    click('[data-testid="todo-search-again"]');
    expect(root.textContent).toContain('1 more on Wanted');
    expect(acquisition.getScenesFeed).toHaveBeenCalledTimes(1);

    acquisition.getScenesFeed.mockReturnValue(of({ items: [stuck('f3')], total: 1 }));
    click('[data-testid="todo-search-again"]');

    expect(acquisition.getScenesFeed).toHaveBeenCalledTimes(2);
    expect(all('[data-testid="todo-stuck-item"]').length).toBe(1);
    expect(root.textContent).not.toContain('more on Wanted');
  });

  it('says what it couldn’t read instead of saying nothing waits', async () => {
    TestBed.overrideProvider(DownloadHandoffApiService, {
      useValue: {
        processing: vi
          .fn()
          .mockReturnValueOnce(throwError(() => new Error('down')))
          .mockReturnValue(of(processing([handoff('h1')]))),
        reviewHandoff: vi.fn(),
      },
    });
    const { fixture, root, click } = await render();

    expect(root.querySelector('[data-testid="todo-empty"]')).toBeNull();
    expect(root.querySelector('[data-testid="todo-unread"]')?.textContent).toContain(
      'downloads to check',
    );

    click('[data-testid="todo-retry"]');
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="todo-unread"]')).toBeNull();
    expect(root.querySelectorAll('[data-testid="todo-wrong-scene-item"]').length).toBe(1);
  });

  it('lists a match again when its save is still going after a long wait and the server has it', async () => {
    const { fixture, click, all, organizer, changes } = await render({
      proposals: [proposal('p1')],
    });
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    organizer.status.mockReturnValue(of({ running: true, failed: 0 }));
    vi.useFakeTimers();
    try {
      click('[data-testid="todo-accept"]');
      expect(all('[data-testid="todo-proposal-item"]').length).toBe(0);
      changes.mockClear();

      vi.advanceTimersByTime(5 * 60_000 + 1500);
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }

    expect(changes).toHaveBeenCalled();
    expect(all('[data-testid="todo-proposal-item"]').length).toBe(1);
  });

  it('reads the counts again when a save ends, even after leaving the page', async () => {
    const { fixture, click, organizer, changes } = await render({ proposals: [proposal('p1')] });
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    organizer.status.mockReturnValue(of({ running: false, failed: 0 }));
    vi.useFakeTimers();
    try {
      click('[data-testid="todo-accept"]');
      changes.mockClear();
      fixture.destroy();

      vi.advanceTimersByTime(1500);
    } finally {
      vi.useRealTimers();
    }

    expect(changes).toHaveBeenCalled();
  });

  it('keeps the stuck section and its Wanted link while the next ones load', async () => {
    const { click, acquisition, root } = await render({
      failed: [stuck('f1')],
      stuckTotal: 2,
    });
    const next = new Subject<{ items: AcquisitionSceneItem[]; total: number }>();
    acquisition.getScenesFeed.mockReturnValue(next);

    click('[data-testid="todo-search-again"]');

    expect(root.querySelector('[data-testid="todo-stuck"]')).not.toBeNull();
    expect(root.textContent).toContain('1 more on Wanted');
    expect(root.querySelector('[data-testid="todo-empty"]')).toBeNull();
  });

  it('still follows a save when the page is left before the server answers', async () => {
    const { fixture, click, organizer, changes } = await render({ proposals: [proposal('p1')] });
    const answer = new Subject<{ running: boolean; failed: number }>();
    organizer.saveProposals.mockReturnValue(answer);

    click('[data-testid="todo-accept"]');
    changes.mockClear();
    fixture.destroy();
    answer.next({ running: false, failed: 0 });
    answer.complete();

    expect(changes).toHaveBeenCalled();
  });

  it('brings a match back when its save ended but another run’s status says all is well', async () => {
    const { fixture, click, all, organizer, notifications } = await render({
      proposals: [proposal('p1')],
    });
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    // A later run's status: nothing failed. The server still has p1.
    organizer.status.mockReturnValue(of({ running: false, failed: 0 }));
    vi.useFakeTimers();
    try {
      click('[data-testid="todo-accept"]');
      expect(all('[data-testid="todo-proposal-item"]').length).toBe(0);
      vi.advanceTimersByTime(1500);
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }

    expect(all('[data-testid="todo-proposal-item"]').length).toBe(1);
    expect(notifications.error).toHaveBeenCalledWith(
      'Couldn’t save the match',
      'It’s back on the list to try again.',
    );
  });

  it('keeps a saved match off the list once its save ends', async () => {
    const { fixture, click, all, organizer, notifications } = await render({
      proposals: [proposal('p1')],
    });
    organizer.saveProposals.mockReturnValue(of({ running: true, failed: 0 }));
    organizer.status.mockReturnValue(of({ running: false, failed: 0 }));
    organizer.proposals.mockReturnValue(of([]));
    vi.useFakeTimers();
    try {
      click('[data-testid="todo-accept"]');
      vi.advanceTimersByTime(1500);
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }

    expect(all('[data-testid="todo-proposal-item"]').length).toBe(0);
    expect(notifications.error).not.toHaveBeenCalled();
  });

  it('looks past stuck downloads answered here that the queue still lists', async () => {
    const page1 = [stuck('f1'), stuck('f2')];
    const { click, all, acquisition } = await render({ failed: page1, stuckTotal: 51 });
    click('[data-testid="todo-search-again"]');
    // The queue hasn't caught up: page 1 still has both, the next page has f3.
    acquisition.getScenesFeed.mockImplementation((page: number) =>
      of(page === 1 ? { items: page1, total: 51 } : { items: [stuck('f3')], total: 51 }),
    );
    click('[data-testid="todo-search-again"]');

    expect(acquisition.getScenesFeed).toHaveBeenLastCalledWith(2, 50, 'FAILED');
    const shown = Array.from(all('[data-testid="todo-stuck-item"]')).map((item) =>
      item.textContent?.includes('Stuck f3'),
    );
    expect(shown).toEqual([true]);
  });
});
