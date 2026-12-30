import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  FindMissing,
  FindMissingApiService,
  CutoffProblem,
  FindMissingGrab,
  FindMissingPicture,
  FindMissingScene,
} from '../../core/api/find-missing.service';
import { DownloadHandoffApiService } from '../../core/api/download-handoff.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { FindMissingPageComponent } from './find-missing-page.component';

function scene(overrides: Partial<FindMissingScene> = {}): FindMissingScene {
  return {
    sceneId: 's1',
    title: 'Beach House',
    outcome: 'none-found',
    detail: 'Nothing found.',
    releaseTitle: null,
    releaseSize: null,
    searchedAt: '2026-12-01T10:00:00.000Z',
    nextSearchAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  };
}

function status(overrides: Partial<FindMissing> = {}): FindMissing {
  return {
    settings: {
      enabled: true,
      autoGrab: false,
      scenesPerHour: 6,
      maxOnTheWay: 2,
      activeFromHour: null,
      activeToHour: null,
    },
    blocked: null,
    wanted: 12,
    due: 4,
    onTheWay: 1,
    lastSearchAt: '2026-12-01T10:00:00.000Z',
    found: [],
    recent: [],
    ...overrides,
  };
}

async function render(data: FindMissing, problems: CutoffProblem[] = []) {
  const api = {
    cutoff: vi
      .fn()
      .mockReturnValue(of({ available: true, below: 0, byTarget: {}, queued: 0, problems })),
    status: vi.fn().mockReturnValue(of(data)),
    save: vi.fn().mockReturnValue(of(data)),
    searchNow: vi.fn().mockReturnValue(of(data)),
    grab: vi.fn().mockReturnValue(of(status())),
    skip: vi.fn().mockReturnValue(of(status())),
    moreGrabs: vi.fn(),
  };
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  const downloads = { reviewHandoff: vi.fn().mockReturnValue(of({})) };
  await TestBed.configureTestingModule({
    imports: [FindMissingPageComponent],
    providers: [
      provideRouter([]),
      { provide: FindMissingApiService, useValue: api },
      { provide: AppNotificationsService, useValue: notifications },
      { provide: DownloadHandoffApiService, useValue: downloads },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(FindMissingPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const open = (tab: string) => {
    (root.querySelector(`[data-testid="find-missing-tab-${tab}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
  };
  return { fixture, root, api, notifications, downloads, open };
}

function grab(overrides: Partial<FindMissingGrab> = {}): FindMissingGrab {
  return {
    id: 'h1',
    wanted: picture({ sceneId: 's1', title: 'Beach House' }),
    releaseTitle: 'Studio.Beach.House.1080p',
    state: 'linked',
    detail: 'Its fingerprints match.',
    actual: null,
    arrivedImageUrl: '/api/media/stash/scenes/41/screenshot',
    stashSceneId: '41',
    needsCheck: false,
    grabbedAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T11:00:00.000Z',
    ...overrides,
  };
}

function picture(overrides: Partial<FindMissingPicture> = {}): FindMissingPicture {
  return {
    sceneId: 's1',
    title: 'Beach House',
    imageUrl: 'https://cdn/s1.jpg',
    studio: 'Studio',
    releaseDate: '2026-01-01',
    ...overrides,
  };
}

describe('FindMissingPageComponent', () => {
  it('says how many wanted scenes it looks for and how many are due', async () => {
    const { root } = await render(status());
    const text = root.querySelector('[data-testid="find-missing-status"]')?.textContent ?? '';
    expect(text).toContain('12 wanted scenes');
    expect(text).toContain('4 due a search');
  });

  it('says why it isn’t searching', async () => {
    const { root } = await render(status({ blocked: 'Turn on Finished downloads first.' }));
    expect(root.querySelector('[data-testid="find-missing-blocked"]')?.textContent).toContain(
      'Finished downloads',
    );
    expect(
      (root.querySelector('[data-testid="find-missing-search-now"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('lists matches for you to grab or skip', async () => {
    const match = scene({
      outcome: 'found',
      releaseTitle: 'Studio.Beach.House.1080p',
      releaseSize: 2 * 1024 ** 3,
    });
    const { root, api, open } = await render(status({ found: [match], recent: [match] }));
    open('matches');
    const card = root.querySelector('[data-testid="find-missing-match"]');
    expect(card?.textContent).toContain('Studio.Beach.House.1080p');
    expect(card?.textContent).toContain('2.0 GB');
    (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).click();
    expect(api.grab).toHaveBeenCalledWith('s1');
    (root.querySelector('[data-testid="find-missing-skip"]') as HTMLButtonElement).click();
    expect(api.skip).toHaveBeenCalledWith('s1');
    // A waiting match isn't listed again under Searched.
    open('searched');
    expect(root.querySelectorAll('[data-testid="find-missing-searched"]').length).toBe(0);
  });

  it('shows each search with when it’s next looked for', async () => {
    const { root, open } = await render(
      status({
        recent: [scene(), scene({ sceneId: 's2', title: 'Gone', nextSearchAt: null })],
      }),
    );
    open('searched');
    const rows = root.querySelectorAll('[data-testid="find-missing-searched"]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('next');
    expect(rows[1].textContent).toContain('no longer wanted');
  });

  it('shows the scene being searched and the counts at a glance', async () => {
    const { root } = await render(
      status({
        searching: picture(),
        searched: 30,
        grabbed: 5,
        wrongScene: 1,
        spaceAdded: 12.5 * 1024 ** 3,
      }),
    );
    const now = root.querySelector('[data-testid="find-missing-searching"]');
    expect(now?.textContent).toContain('Searching now');
    expect(now?.textContent).toContain('Beach House');
    expect(now?.querySelector('img')?.getAttribute('src')).toBe('https://cdn/s1.jpg');
    const tiles = [...root.querySelectorAll('[data-testid="find-missing-tiles"] .tile')].map(
      (tile) => [
        tile.querySelector('strong')?.textContent?.trim(),
        tile.querySelector('span')?.textContent?.trim(),
      ],
    );
    expect(tiles).toContainEqual(['30', 'Searched']);
    expect(tiles).toContainEqual(['1', 'Wrong scene']);
    expect(tiles).toContainEqual(['12.5 GB', 'Added to library']);
  });

  it('lists what is still missing, in the order it’s searched', async () => {
    const { root, open } = await render(
      status({
        queue: [
          {
            ...picture({ sceneId: 's3', title: 'Lake' }),
            provider: 'FANSDB',
            state: 'due',
            lastOutcome: null,
            lastSearchedAt: null,
            lastDetail: null,
            nextSearchAt: null,
          },
          {
            ...picture({ sceneId: 's1', title: 'Beach House' }),
            state: 'later',
            lastOutcome: 'none-found',
            lastSearchedAt: '2026-12-01T10:00:00.000Z',
            lastDetail: 'Nothing found.',
            nextSearchAt: '2026-12-04T10:00:00.000Z',
          },
        ],
      }),
    );
    open('queue');
    const rows = [...root.querySelectorAll('[data-testid="find-missing-queued"]')];
    expect(rows.map((row) => row.getAttribute('data-state'))).toEqual(['due', 'later']);
    expect(rows[0].textContent).toContain('Not searched yet');
    // Wanted from FansDB: its link opens it there.
    expect(rows[0].querySelector('.scene-title')?.getAttribute('href')).toBe(
      '/scene/s3?provider=FANSDB',
    );
    expect(rows[1].querySelector('.scene-title')?.getAttribute('href')).toBe('/scene/s1');
    expect(rows[1].textContent).toContain('Nothing yet');
    expect(rows[1].textContent).toContain('next');
    expect(root.textContent).toContain('Showing the first 2 of 12');
  });

  it('opens a FansDB download’s scenes in FansDB', async () => {
    const { root, open } = await render(
      status({
        grabbed: 1,
        wrongScene: 1,
        grabs: [
          grab({
            id: 'h3',
            state: 'wrong-scene',
            needsCheck: true,
            wanted: { ...picture({ sceneId: 'f1', title: 'Fans Scene' }), provider: 'FANSDB' },
            actual: {
              ...picture({ sceneId: 'f2', title: 'Other Fans Scene', imageUrl: null }),
              provider: 'FANSDB',
            },
          }),
        ],
      }),
    );
    open('grabbed');
    const wrong = root.querySelector('[data-testid="find-missing-wrong"]');
    expect(
      [...(wrong?.querySelectorAll('a') ?? [])]
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/scene/')),
    ).toEqual(['/scene/f1?provider=FANSDB', '/scene/f2?provider=FANSDB']);
  });

  it('shows a wrong grab beside the scene it really is', async () => {
    const { root, open, fixture } = await render(
      status({
        grabbed: 2,
        wrongScene: 1,
        grabs: [
          grab({
            id: 'h2',
            state: 'wrong-scene',
            needsCheck: true,
            detail: 'Its fingerprints are another scene’s.',
            actual: picture({ sceneId: 'other', title: 'Other Scene', imageUrl: null }),
            arrivedImageUrl: '/api/media/stash/scenes/42/screenshot',
          }),
          grab(),
        ],
      }),
    );
    open('grabbed');
    const wrong = root.querySelector('[data-testid="find-missing-wrong"]');
    expect(wrong?.textContent).toContain('Grabbed for');
    expect(wrong?.textContent).toContain('Beach House');
    expect(root.querySelector('[data-testid="find-missing-actual"]')?.getAttribute('href')).toBe(
      '/scene/other',
    );
    // No catalog picture: the frame of the file that arrived instead.
    expect(
      [...(wrong?.querySelectorAll('img') ?? [])].map((img) => img.getAttribute('src')),
    ).toEqual(['https://cdn/s1.jpg', '/api/media/stash/scenes/42/screenshot']);
    // Answered right here, not on Downloads.
    expect(root.querySelector('[data-testid="find-missing-keep"]')?.textContent?.trim()).toBe(
      'Keep it as “Other Scene”',
    );

    // All of them are here: no note that some were left out.
    expect(root.querySelector('[data-testid="find-missing-grabs-left-out"]')).toBeNull();
    (root.querySelector('[data-testid="grab-filter-linked"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const shown = root.querySelectorAll('[data-testid="find-missing-grab-row"]');
    expect(shown.length).toBe(1);
    expect(shown[0].getAttribute('data-state')).toBe('linked');
  });

  it('answers a wrong scene right on the list, and asks twice before deleting', async () => {
    const wrong = grab({
      state: 'wrong-scene',
      needsCheck: true,
      actual: picture({ sceneId: 'other', title: 'Other Scene' }),
    });
    const { root, fixture, api, downloads, notifications, open } = await render(
      status({ grabs: [wrong], grabbed: 1, wrongScene: 1 }),
    );
    open('grabbed');
    api.status.mockReturnValue(
      of(status({ grabs: [{ ...wrong, needsCheck: false }], grabbed: 1, wrongScene: 1 })),
    );
    const del = () =>
      root.querySelector('[data-testid="find-missing-delete"]') as HTMLButtonElement;

    del().click();
    fixture.detectChanges();
    expect(downloads.reviewHandoff).not.toHaveBeenCalled();
    expect(del().textContent?.trim()).toBe('Tap again to delete the file');

    del().click();
    fixture.detectChanges();
    expect(downloads.reviewHandoff).toHaveBeenCalledWith('h1', 'wrong-delete');
    expect(notifications.success).toHaveBeenCalledWith('Deleted it; “Beach House” is still wanted');
    // Read again, so the answered one leaves the choices.
    expect(root.querySelector('[data-testid="find-missing-right"]')).toBeNull();
  });

  it('keeps the file or links it as the scene wanted', async () => {
    const held = grab({ id: 'h2', state: 'held', needsCheck: true });
    const other = grab({ id: 'h3', state: 'unconfirmed', needsCheck: true });
    const { root, fixture, downloads, notifications, open } = await render(
      status({ grabs: [held, other], grabbed: 2 }),
    );
    open('grabbed');
    const buttons = (id: string) =>
      root.querySelectorAll(`[data-testid="find-missing-${id}"]`) as NodeListOf<HTMLButtonElement>;
    expect(buttons('keep')[0].textContent?.trim()).toBe('Wrong scene, keep the file');

    buttons('right')[0].click();
    fixture.detectChanges();
    expect(downloads.reviewHandoff).toHaveBeenCalledWith('h2', 'right');
    expect(notifications.success).toHaveBeenCalledWith('Linked to “Beach House”');
    // Answered: its choices go, the other's stay.
    expect(buttons('keep').length).toBe(1);

    buttons('keep')[0].click();
    expect(downloads.reviewHandoff).toHaveBeenLastCalledWith('h3', 'wrong');
  });

  it('keeps an answer when an older page read before it lands after it', async () => {
    const held = grab({ id: 'h2', state: 'held', needsCheck: true });
    const { root, fixture, api, open } = await render(
      status({ grabs: [held], grabbed: 150, grabsAfter: 'h2' }),
    );
    open('grabbed');
    const page = new Subject<{ grabs: FindMissingGrab[]; next: string | null }>();
    api.moreGrabs.mockReturnValue(page);
    (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
    // Answered meanwhile; the status read after it no longer has it (newer ones came in).
    api.status.mockReturnValue(of(status({ grabs: [], grabbed: 150, grabsAfter: null })));
    (root.querySelector('[data-testid="find-missing-keep"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    page.next({ grabs: [], next: null });
    page.complete();
    fixture.detectChanges();
    const row = root.querySelector('[data-testid="find-missing-grab-row"]');
    // Still answered, and a wrong scene now, as the server has it.
    expect(row?.getAttribute('data-state')).toBe('wrong-scene');
    expect(root.querySelector('[data-testid="find-missing-keep"]')).toBeNull();
  });

  it('takes an answered wrong scene off its list and count straight away', async () => {
    const first = grab({ id: 'h1', state: 'wrong-scene', needsCheck: true });
    const second = grab({ id: 'h2', state: 'wrong-scene', needsCheck: true });
    const { root, fixture, api, open } = await render(
      status({ grabs: [first, second], grabbed: 2, wrongScene: 2 }),
    );
    // The read after the answer hasn't come back yet.
    api.status.mockReturnValue(new Subject<FindMissing>());
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const tab = () =>
      root
        .querySelector('[data-testid="find-missing-tab-grabbed"] .count.bad')
        ?.textContent?.trim();
    const rows = () => root.querySelectorAll('[data-testid="find-missing-grab-row"]').length;
    const chip = () =>
      root.querySelector('[data-testid="grab-filter-wrong-scene"] .count')?.textContent?.trim();
    expect(tab()).toBe('2 wrong');
    expect(rows()).toBe(2);
    (root.querySelector('[data-testid="find-missing-keep"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(tab()).toBe('1 wrong');
    expect(chip()).toBe('1');
    expect(rows()).toBe(1);
    // Still listed under All.
    (root.querySelector('[data-testid="grab-filter-all"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(rows()).toBe(2);
  });

  it('counts an answer to an older row from Show more straight away', async () => {
    const { root, fixture, api, open } = await render(
      status({
        grabs: [grab({ id: 'h1', state: 'wrong-scene', needsCheck: true })],
        grabbed: 2,
        wrongScene: 2,
        grabsAfter: 'h1',
      }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    api.moreGrabs.mockReturnValueOnce(
      of({
        grabs: [
          grab({
            id: 'h0',
            state: 'wrong-scene',
            needsCheck: true,
            grabbedAt: '2026-10-01T00:00:00.000Z',
          }),
        ],
        next: null,
      }),
    );
    (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    // The read after the answer hasn't come back yet.
    const read = new Subject<FindMissing>();
    api.status.mockReturnValue(read);
    const rows = () => [...root.querySelectorAll('[data-testid="find-missing-grab-row"]')];
    expect(rows()).toHaveLength(2);
    // The older one is listed last.
    (rows()[1].querySelector('[data-testid="find-missing-keep"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const tab = () =>
      root
        .querySelector('[data-testid="find-missing-tab-grabbed"] .count.bad')
        ?.textContent?.trim();
    expect(rows()).toHaveLength(1);
    expect(tab()).toBe('1 wrong');
    // The next read already counts the answer: not taken off twice.
    read.next(
      status({
        grabs: [grab({ id: 'h1', state: 'wrong-scene', needsCheck: true })],
        grabbed: 2,
        wrongScene: 1,
      }),
    );
    read.complete();
    fixture.detectChanges();
    expect(tab()).toBe('1 wrong');
  });

  it('leaves out of Wrong scene one the server says was answered', async () => {
    const answered = grab({ id: 'h1', state: 'wrong-scene', needsCheck: false });
    const { root, fixture, open } = await render(
      status({ grabs: [answered], grabbed: 1, wrongScene: 0 }),
    );
    open('grabbed');
    expect(root.querySelector('[data-testid="find-missing-tab-grabbed"] .count.bad')).toBeNull();
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="find-missing-grab-row"]').length).toBe(0);
  });

  it('doesn’t free a Grab on its way when an answer’s read lands', async () => {
    const match = scene({ outcome: 'found', releaseTitle: 'Studio.Beach.House.1080p' });
    const wrong = grab({ state: 'wrong-scene', needsCheck: true });
    const { root, fixture, api, open } = await render(
      status({ found: [match], grabs: [wrong], grabbed: 1 }),
    );
    const read = new Subject<FindMissing>();
    api.status.mockReturnValue(read);
    api.grab.mockReturnValue(new Subject<FindMissing>());
    open('grabbed');
    (root.querySelector('[data-testid="find-missing-right"]') as HTMLButtonElement).click();
    open('matches');
    (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    read.next(status({ found: [match] }));
    read.complete();
    fixture.detectChanges();
    expect(
      (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('says when an answer couldn’t be saved and shows what’s true now', async () => {
    const wrong = grab({ state: 'wrong-scene', needsCheck: true });
    const { root, fixture, api, downloads, notifications, open } = await render(
      status({ grabs: [wrong], grabbed: 1 }),
    );
    open('grabbed');
    downloads.reviewHandoff.mockReturnValue(
      throwError(() => ({ error: { message: 'This download has already been checked.' } })),
    );
    const reads = api.status.mock.calls.length;
    (root.querySelector('[data-testid="find-missing-right"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(notifications.error).toHaveBeenCalledWith(
      'Couldn’t save your answer',
      'This download has already been checked.',
    );
    expect(api.status.mock.calls.length).toBe(reads + 1);
    // Free to answer again.
    expect(
      (root.querySelector('[data-testid="find-missing-right"]') as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('shows the latest refresh when an older one lands after it', async () => {
    const { api, fixture } = await render(status());
    const first = new Subject<FindMissing>();
    const second = new Subject<FindMissing>();
    api.status.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const page = fixture.componentInstance as unknown as {
      refresh(): void;
      data(): FindMissing | null;
    };
    page.refresh();
    page.refresh();
    second.next(status({ wanted: 9 }));
    first.next(status({ wanted: 3 }));
    expect(page.data()?.wanted).toBe(9);
  });

  it('lets a newer refresh win over the read after a failed grab', async () => {
    const match = scene({ outcome: 'found', releaseTitle: 'Studio.Beach.House' });
    const { root, api, fixture, open } = await render(status({ found: [match] }));
    open('matches');
    const after = new Subject<FindMissing>();
    const later = new Subject<FindMissing>();
    api.grab.mockReturnValue(throwError(() => ({ error: { message: 'No' } })));
    api.status.mockReturnValueOnce(after).mockReturnValueOnce(later);
    (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).click();
    const page = fixture.componentInstance as unknown as {
      refresh(): void;
      data(): FindMissing | null;
    };
    page.refresh();
    later.next(status({ wanted: 9 }));
    after.next(status({ wanted: 3 }));
    expect(page.data()?.wanted).toBe(9);
  });

  it('keeps what you did after a failed grab over the read that followed it', async () => {
    const match = scene({ outcome: 'found', releaseTitle: 'Studio.Beach.House' });
    const { root, api, fixture, open } = await render(status({ found: [match] }));
    open('matches');
    const after = new Subject<FindMissing>();
    api.grab.mockReturnValue(throwError(() => ({ error: { message: 'No' } })));
    api.status.mockReturnValueOnce(after);
    (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    // Skipped while that read is still on its way.
    api.skip.mockReturnValue(of(status({ wanted: 9 })));
    (root.querySelector('[data-testid="find-missing-skip"]') as HTMLButtonElement).click();
    after.next(status({ wanted: 3 }));
    const page = fixture.componentInstance as unknown as { data(): FindMissing | null };
    expect(page.data()?.wanted).toBe(9);
  });

  it('says when there are more wrong grabs than it was sent', async () => {
    const { root, open, fixture } = await render(
      status({
        grabbed: 300,
        wrongScene: 101,
        grabs: [grab({ state: 'wrong-scene', needsCheck: true })],
      }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(
      root.querySelector('[data-testid="find-missing-grabs-left-out"]')?.textContent?.trim(),
    ).toBe('Showing the newest 1 of 101.');
  });

  it('shows older grabs a page at a time, under the filter picked', async () => {
    const { root, api, open, fixture } = await render(
      status({
        grabbed: 250,
        wrongScene: 3,
        grabsAfter: 'h100',
        grabs: [grab({ id: 'h1', state: 'wrong-scene', needsCheck: true }), grab({ id: 'h2' })],
      }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const older = (id: string, at: string) =>
      grab({ id, state: 'wrong-scene', needsCheck: true, grabbedAt: at });
    api.moreGrabs
      .mockReturnValueOnce(
        of({
          // One already shown comes back too: listed once.
          grabs: [
            older('h1', '2026-12-01T10:00:00.000Z'),
            older('h150', '2026-11-01T00:00:00.000Z'),
          ],
          next: 'h150',
        }),
      )
      .mockReturnValueOnce(of({ grabs: [older('h200', '2026-10-01T00:00:00.000Z')], next: null }));
    const more = () => {
      (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    more();
    expect(api.moreGrabs).toHaveBeenLastCalledWith('wrong-scene', 'h100');
    more();
    expect(api.moreGrabs).toHaveBeenLastCalledWith('wrong-scene', 'h150');
    const ids = [...root.querySelectorAll('[data-testid="find-missing-grab-row"]')].length;
    expect(ids).toBe(3);
    // The end: no more to show.
    expect(root.querySelector('[data-testid="find-missing-show-older"]')).toBeNull();
    // Another filter starts again from the status.
    (root.querySelector('[data-testid="grab-filter-all"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="find-missing-grab-row"]').length).toBe(2);
    expect(root.querySelector('[data-testid="find-missing-show-older"]')).not.toBeNull();
  });

  it('keeps every row shown after a refresh moves the newest ones on', async () => {
    const wrong = (id: string, at: string) =>
      grab({ id, state: 'wrong-scene', needsCheck: true, grabbedAt: at });
    const h1 = wrong('h1', '2026-12-01T10:00:00.000Z');
    const h100 = wrong('h100', '2026-11-20T10:00:00.000Z');
    const { root, api, open, fixture } = await render(
      status({ grabbed: 300, wrongScene: 3, grabsAfter: 'h100', grabs: [h1, h100] }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    api.moreGrabs.mockReturnValueOnce(
      of({ grabs: [wrong('h150', '2026-11-01T00:00:00.000Z')], next: null }),
    );
    (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    // A newer one came in: the status's newest 100 no longer reach h100.
    api.status.mockReturnValueOnce(
      of(
        status({
          grabbed: 301,
          wrongScene: 4,
          grabsAfter: 'h99',
          grabs: [wrong('h0', '2026-12-02T10:00:00.000Z'), h1],
        }),
      ),
    );
    (fixture.componentInstance as unknown as { refresh(): void }).refresh();
    fixture.detectChanges();
    const ids = [...root.querySelectorAll('[data-testid="find-missing-grab-row"]')].length;
    // h0, h1, h100 and h150: none lost.
    expect(ids).toBe(4);
  });

  it('keeps every row when a refresh lands while older ones load', async () => {
    const wrong = (id: string, at: string) =>
      grab({ id, state: 'wrong-scene', needsCheck: true, grabbedAt: at });
    const h1 = wrong('h1', '2026-12-01T10:00:00.000Z');
    const h100 = wrong('h100', '2026-11-20T10:00:00.000Z');
    const { root, api, open, fixture } = await render(
      status({ grabbed: 300, wrongScene: 3, grabsAfter: 'h100', grabs: [h1, h100] }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-wrong-scene"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const page = new Subject<{ grabs: FindMissingGrab[]; next: string | null }>();
    api.moreGrabs.mockReturnValueOnce(page);
    (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
    // The refresh lands first, and no longer has h100.
    api.status.mockReturnValueOnce(
      of(
        status({
          grabbed: 301,
          wrongScene: 4,
          grabsAfter: 'h99',
          grabs: [wrong('h0', '2026-12-02T10:00:00.000Z'), h1],
        }),
      ),
    );
    (fixture.componentInstance as unknown as { refresh(): void }).refresh();
    page.next({ grabs: [wrong('h150', '2026-11-01T00:00:00.000Z')], next: null });
    fixture.detectChanges();
    // h0, h1, h100 and h150: none lost.
    expect(root.querySelectorAll('[data-testid="find-missing-grab-row"]').length).toBe(4);
  });

  it('drops an older row from Needs a look once it’s been answered', async () => {
    const { root, api, open, fixture } = await render(
      status({ grabbed: 300, grabsAfter: 'h100', grabs: [grab({ id: 'h1' })] }),
    );
    open('grabbed');
    (root.querySelector('[data-testid="grab-filter-look"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    api.moreGrabs.mockReturnValueOnce(
      of({
        grabs: [
          grab({
            id: 'h150',
            state: 'held',
            needsCheck: true,
            grabbedAt: '2026-11-01T00:00:00.000Z',
          }),
        ],
        next: null,
      }),
    );
    (root.querySelector('[data-testid="find-missing-show-older"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="find-missing-grab-row"]').length).toBe(1);
    // Answered as the wrong scene on Downloads: the status sends it back so.
    api.status.mockReturnValueOnce(
      of(
        status({
          grabbed: 300,
          grabsAfter: 'h100',
          grabs: [
            grab({ id: 'h1' }),
            grab({ id: 'h150', state: 'wrong-scene', grabbedAt: '2026-11-01T00:00:00.000Z' }),
          ],
        }),
      ),
    );
    (fixture.componentInstance as unknown as { refresh(): void }).refresh();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="find-missing-grab-row"]').length).toBe(0);
  });

  it('saves the size limits with the rest of the settings', async () => {
    const { root, api, open, fixture } = await render(status());
    open('settings');
    // The form's controls bind on the next turn.
    await fixture.whenStable();
    const set = (id: string, value: string) => {
      const input = root.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    set('find-missing-min-size', '1');
    set('find-missing-max-size', '4');
    fixture.detectChanges();
    await fixture.whenStable();
    (root.querySelector('[data-testid="find-missing-settings"]') as HTMLFormElement).dispatchEvent(
      new Event('submit'),
    );
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ minGb: 1, maxGb: 4 }));
  });

  it('saves the quality choice, starting on Any for a server that doesn’t say', async () => {
    const { root, api, open, fixture } = await render(status());
    open('settings');
    await fixture.whenStable();
    fixture.detectChanges();
    const select = root.querySelector('[data-testid="find-missing-quality"]') as HTMLSelectElement;
    expect(select.value).toBe('any');
    select.value = 'upgrade';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(root.querySelector('[data-testid="find-missing-quality-help"]')?.textContent).toContain(
      'Better copies',
    );
    (root.querySelector('[data-testid="find-missing-settings"]') as HTMLFormElement).dispatchEvent(
      new Event('submit'),
    );
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ quality: 'upgrade' }));
  });

  it('warns, on the upgrade choice only, when a profile’s cutoff leaves nothing to upgrade to', async () => {
    const { root, open, fixture } = await render(status(), [
      { id: 11, name: 'Odd', reason: 'none', scenes: 0, isDefault: true },
      { id: 9, name: 'SD', reason: 'lowest', scenes: 0, wanted: 2, isDefault: false },
    ]);
    open('settings');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="find-missing-cutoff-problem-11"]')).toBeNull();
    const select = root.querySelector('[data-testid="find-missing-quality"]') as HTMLSelectElement;
    select.value = 'upgrade';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      root.querySelector('[data-testid="find-missing-cutoff-problem-11"]')?.textContent,
    ).toContain('“Odd” (your default profile) has no cutoff');
    expect(
      root.querySelector('[data-testid="find-missing-cutoff-problem-9"]')?.textContent,
    ).toContain('“SD” (followed by 2 wanted) has its cutoff at 480p');
  });

  it('turns it on and off', async () => {
    const { root, api } = await render(
      status({ settings: { ...status().settings, enabled: false } }),
    );
    const toggle = root.querySelector('[data-testid="find-missing-enabled"]') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('keeps unsaved settings edits when it’s switched on or a match is grabbed', async () => {
    const off = status({ settings: { ...status().settings, enabled: false } });
    const { root, api, fixture } = await render(off);
    const component = fixture.componentInstance as unknown as {
      form: { scenesPerHour: number };
    };
    component.form.scenesPerHour = 12;
    api.save.mockReturnValue(of(status()));
    const toggle = root.querySelector('[data-testid="find-missing-enabled"]') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    // Switching on sends the saved settings, not the unsaved edit...
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ scenesPerHour: 6 }));
    // ...and the edit is still there to save.
    expect(component.form.scenesPerHour).toBe(12);
  });

  it('searches one now and says why if nothing was searched', async () => {
    const { root, api, notifications } = await render(status());
    api.searchNow.mockReturnValue(of(status({ notice: 'Nothing is due a search right now.' })));
    (root.querySelector('[data-testid="find-missing-search-now"]') as HTMLButtonElement).click();
    expect(notifications.info).toHaveBeenCalledWith('Nothing is due a search right now.');
  });
});
