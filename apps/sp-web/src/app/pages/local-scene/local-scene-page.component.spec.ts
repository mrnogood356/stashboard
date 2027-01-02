import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalSceneDetails, PlaybackService } from '../../core/api/playback.service';
import { WatchLaterService } from '../../core/api/watch-later.service';
import { LocalLibraryService } from '../../core/api/local-library.service';
import { DiagnosticsApiService } from '../../core/api/diagnostics.service';
import { LocalScenePageComponent } from './local-scene-page.component';
import { OrganizerApiService } from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

const organizerApi = {
  submitFingerprints: vi.fn(() => of({ sent: ['StashDB'], failed: [] })),
};
const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };

function sceneDetails(overrides: Partial<LocalSceneDetails> = {}): LocalSceneDetails {
  return {
    id: '12',
    title: 'Sunset Scene',
    code: null,
    details: 'A short overview.',
    date: '2026-01-02',
    rating100: 80,
    oCounter: 0,
    playCount: 2,
    resumeTime: 0,
    duration: 1800,
    organized: false,
    imageUrl: '/api/media/stash/scenes/12/screenshot',
    studio: { id: '5', name: 'Studio Five', imageUrl: null },
    performers: [{ id: '7', name: 'Ana', gender: null, favorite: true, imageUrl: null }],
    tags: [{ id: '9', name: 'Outdoor' }],
    files: [
      {
        basename: 'sunset.mp4',
        size: 1_610_612_736,
        duration: 1800,
        width: 1920,
        height: 1080,
        videoCodec: 'h264',
        audioCodec: 'aac',
        container: 'mp4',
        frameRate: 29.97,
        bitRate: 7_200_000,
      },
    ],
    catalogSceneId: null,
    viewUrl: 'http://stash.local/scenes/12',
    ...overrides,
  };
}

describe('LocalScenePageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  let library: {
    related: ReturnType<typeof vi.fn>;
    updateScene: ReturnType<typeof vi.fn>;
    setWatched: ReturnType<typeof vi.fn>;
    searchTags: ReturnType<typeof vi.fn>;
  };
  const diagnosticsApi = { catalogScene: vi.fn(), localScene: vi.fn() };

  let route: {
    paramMap: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    queryParamMap: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    snapshot: { readonly paramMap: ReturnType<typeof convertToParamMap> };
  };
  /** A path the router has moved to before telling its subscribers. */
  let ahead: ReturnType<typeof convertToParamMap> | null = null;

  async function render(
    getSceneDetails: ReturnType<typeof vi.fn>,
    queryParams: Record<string, string> = { returnTo: '/home' },
  ) {
    library = {
      related: vi.fn().mockReturnValue(of([])),
      updateScene: vi.fn((_id: string, update: Record<string, unknown>) =>
        of(
          sceneDetails({
            ...(update['rating100'] !== undefined
              ? { rating100: update['rating100'] as number | null }
              : {}),
          }),
        ),
      ),
      setWatched: vi.fn().mockReturnValue(of(sceneDetails({ playCount: 0 }))),
      searchTags: vi.fn().mockReturnValue(of([{ id: '50', name: 'Beach' }])),
    };
    const params = new BehaviorSubject(convertToParamMap({ sceneId: '12' }));
    const query = new BehaviorSubject(convertToParamMap(queryParams));
    // Like the router: the snapshot moves first, then query, then path.
    route = {
      paramMap: params,
      queryParamMap: query,
      snapshot: {
        get paramMap() {
          return ahead ?? params.value;
        },
      },
    };
    await TestBed.configureTestingModule({
      imports: [LocalScenePageComponent],
      providers: [
        { provide: OrganizerApiService, useValue: organizerApi },
        { provide: AppNotificationsService, useValue: notifications },
        provideRouter([]),
        { provide: PlaybackService, useValue: { getSceneDetails } },
        { provide: LocalLibraryService, useValue: library },
        {
          provide: WatchLaterService,
          useValue: {
            ensureLoaded: () => undefined,
            has: (id: string) => id === 'saved',
            toggle: vi.fn(() => of([])),
          },
        },
        { provide: DiagnosticsApiService, useValue: diagnosticsApi },
        { provide: ActivatedRoute, useValue: route },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(LocalScenePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, params, query };
  }

  it('shows the scene with a Play button that opens the built-in player', async () => {
    const { root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));

    expect(root.querySelector('h1')?.textContent).toContain('Sunset Scene');
    const play = root.querySelector<HTMLAnchorElement>('a.action.primary');
    expect(play?.textContent).toContain('Play');
    expect(play?.getAttribute('href')).toContain('/watch/12');
    expect(root.textContent).toContain('1080p');
    expect(root.textContent).toContain('Watched 2×');
    expect(root.textContent).toContain('Ana');
    expect(root.textContent).toContain('Outdoor');
    expect(root.textContent).toContain('1.5 GB');
    expect(root.querySelector('.back-link')?.textContent).toContain('Back to Home');
    // Not linked to StashDB, so there is no catalog page button.
    expect(root.textContent).not.toContain('Catalog page');
  });

  it('sends a matched scene’s fingerprints to its stash-box, and says where they went', async () => {
    organizerApi.submitFingerprints.mockClear();
    notifications.success.mockClear();
    const { fixture, root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ catalogSceneId: 'sdb-1' }))),
    );

    root.querySelector<HTMLButtonElement>('[data-testid="send-fingerprints"]')!.click();
    fixture.detectChanges();

    expect(organizerApi.submitFingerprints).toHaveBeenCalledWith('12');
    expect(notifications.success).toHaveBeenCalledWith('Fingerprints sent', 'Sent to StashDB.');
  });

  it('offers to send fingerprints for a scene linked only to another stash-box', async () => {
    const { root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ catalogSceneId: null, stashBoxLinks: 1 }))),
    );

    expect(root.querySelector('[data-testid="send-fingerprints"]')).not.toBeNull();
    expect(root.textContent).not.toContain('Catalog page');
  });

  it('doesn’t show a send that fails after you moved to another scene', async () => {
    const sending = new Subject<{ sent: string[]; failed: [] }>();
    organizerApi.submitFingerprints.mockReturnValueOnce(sending as never);
    const getSceneDetails = vi.fn((id: string) =>
      of(sceneDetails({ id, catalogSceneId: 'sdb-1' })),
    );
    const { fixture, root, params } = await render(getSceneDetails);
    root.querySelector<HTMLButtonElement>('[data-testid="send-fingerprints"]')!.click();
    fixture.detectChanges();

    params.next(convertToParamMap({ sceneId: '13' }));
    fixture.detectChanges();
    expect(
      root.querySelector<HTMLButtonElement>('[data-testid="send-fingerprints"]')!.disabled,
    ).toBe(false);
    sending.error(new HttpErrorResponse({ status: 502, error: { message: 'Stash is down.' } }));
    fixture.detectChanges();

    expect(root.textContent).not.toContain('Stash is down.');
  });

  it('keeps a new send busy when an older one for the same scene answers late', async () => {
    const first = new Subject<{ sent: string[]; failed: [] }>();
    const second = new Subject<{ sent: string[]; failed: [] }>();
    organizerApi.submitFingerprints
      .mockReturnValueOnce(first as never)
      .mockReturnValueOnce(second as never);
    const getSceneDetails = vi.fn((id: string) =>
      of(sceneDetails({ id, catalogSceneId: 'sdb-1' })),
    );
    const { fixture, root, params } = await render(getSceneDetails);
    const button = () =>
      root.querySelector<HTMLButtonElement>('[data-testid="send-fingerprints"]')!;
    button().click();
    fixture.detectChanges();

    params.next(convertToParamMap({ sceneId: '13' }));
    fixture.detectChanges();
    params.next(convertToParamMap({ sceneId: '12' }));
    fixture.detectChanges();
    button().click();
    fixture.detectChanges();
    expect(button().disabled).toBe(true);

    first.error(new HttpErrorResponse({ status: 502, error: { message: 'Stash is down.' } }));
    fixture.detectChanges();
    expect(button().disabled).toBe(true);
    expect(root.textContent).not.toContain('Stash is down.');

    second.next({ sent: ['StashDB'], failed: [] });
    fixture.detectChanges();
    expect(button().disabled).toBe(false);
  });

  it('offers no fingerprints to send for a scene that isn’t matched', async () => {
    const { root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));

    expect(root.querySelector('[data-testid="send-fingerprints"]')).toBeNull();
  });

  it('shows when it was filmed, from Stash 0.32, when that differs from the release date', async () => {
    const { root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ productionDate: '2025-06-14' }))),
    );
    expect(root.querySelector('.meta-row')?.textContent).toContain('Filmed');
    TestBed.resetTestingModule();
    const same = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ productionDate: '2026-01-02' }))),
    );
    expect(same.root.querySelector('.meta-row')?.textContent).not.toContain('Filmed');
  });

  it('opens Edit straight away from Downloads’ Find a match link', async () => {
    await render(vi.fn().mockReturnValue(of(sceneDetails())), {
      edit: '1',
      returnTo: '/processing',
    });
    expect(document.querySelector('[data-testid="scene-edit-sheet"]')).not.toBeNull();
  });

  it('doesn’t open Edit, or go back to the scene, when it comes in after you left', async () => {
    const answer = new Subject<ReturnType<typeof sceneDetails>>();
    const { fixture } = await render(vi.fn().mockReturnValue(answer), { edit: '1' });
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    fixture.destroy();
    answer.next(sceneDetails());
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens Edit for the scene the link is for, not the one you were on', async () => {
    const next = new Subject<ReturnType<typeof sceneDetails>>();
    const getSceneDetails = vi
      .fn()
      .mockImplementation((id: string) => (id === '12' ? of(sceneDetails()) : next));
    const { fixture, params, query } = await render(getSceneDetails, {});
    const page = fixture.componentInstance as unknown as {
      editing: () => boolean;
      openEditFromLink: () => void;
    };
    const opened = vi.spyOn(page, 'openEditFromLink');

    // Scene 12 → scene 13 with edit=1, in the router's order.
    const to = convertToParamMap({ sceneId: '13' });
    ahead = to;
    query.next(convertToParamMap({ edit: '1' }));
    params.next(to);
    ahead = null;
    fixture.detectChanges();
    expect(opened).not.toHaveBeenCalled();
    expect(page.editing()).toBe(false);

    next.next(sceneDetails({ id: '13' }));
    fixture.detectChanges();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(page.editing()).toBe(true);
  });

  it('forgets an Edit asked for a scene you left before it loaded', async () => {
    const slow = new Subject<ReturnType<typeof sceneDetails>>();
    const getSceneDetails = vi
      .fn()
      .mockImplementation((id: string) => (id === '12' ? slow : of(sceneDetails({ id }))));
    const { fixture, params, query } = await render(getSceneDetails, { edit: '1' });
    const page = fixture.componentInstance as unknown as { editing: () => boolean };

    // Off to scene 13 (no Edit asked) before 12 loads, then back to 12.
    query.next(convertToParamMap({}));
    params.next(convertToParamMap({ sceneId: '13' }));
    getSceneDetails.mockImplementation((id: string) => of(sceneDetails({ id })));
    params.next(convertToParamMap({ sceneId: '12' }));
    fixture.detectChanges();
    expect(page.editing()).toBe(false);
  });

  it('opens Edit, and shows what Stash saved from it', async () => {
    const { fixture, root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));
    root.querySelector<HTMLButtonElement>('[data-testid="edit-scene"]')!.click();
    fixture.detectChanges();
    const sheet = document.querySelector('[data-testid="scene-edit-sheet"]') as HTMLElement;
    const title = sheet.querySelector<HTMLInputElement>('[data-testid="edit-title"]')!;
    expect(title.value).toBe('Sunset Scene');

    library['updateScene'].mockReturnValue(of(sceneDetails({ title: 'Sunrise Scene' })));
    title.value = 'Sunrise Scene';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="edit-save"]')!.click();
    fixture.detectChanges();

    expect(library['updateScene']).toHaveBeenCalledWith('12', { title: 'Sunrise Scene' });
    expect(root.querySelector('h1')?.textContent).toContain('Sunrise Scene');
    expect(document.querySelector('[data-testid="scene-edit-sheet"]')).toBeNull();
  });

  it('can’t open Edit while another change is saving, and ignores a save for a scene you left', async () => {
    const { fixture, root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));
    const pending = new Subject<ReturnType<typeof sceneDetails>>();
    library['updateScene'].mockReturnValue(pending);
    root.querySelector<HTMLButtonElement>('.star')!.click();
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('[data-testid="edit-scene"]')!.disabled).toBe(
      true,
    );
    pending.next(sceneDetails());
    pending.complete();
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('[data-testid="edit-scene"]')!.disabled).toBe(
      false,
    );

    // A save that answers for another scene leaves this one as it is.
    const page = fixture.componentInstance as unknown as {
      onEdited: (saved: ReturnType<typeof sceneDetails>) => void;
    };
    page.onEdited(sceneDetails({ id: '99', title: 'Another scene' }));
    fixture.detectChanges();
    expect(root.querySelector('h1')?.textContent).toContain('Sunset Scene');
  });

  it('shows an early year as itself, not as the 1900s', async () => {
    const { root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ date: '0096-02-29' }))),
    );
    expect(root.querySelector('.meta-row')?.textContent).toContain('96');
    expect(root.querySelector('.meta-row')?.textContent).not.toContain('1996');
  });

  it('has a collapsed “Status details” panel for the Stash scene', async () => {
    diagnosticsApi.localScene.mockReset().mockReturnValue(of(null));
    const { root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));
    const toggle = root.querySelector<HTMLButtonElement>('app-scene-evidence .evidence-toggle');

    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(diagnosticsApi.localScene).not.toHaveBeenCalled();

    toggle!.click();
    expect(diagnosticsApi.localScene).toHaveBeenCalledWith('12');
  });

  it('offers resume and start-over when the scene was partly watched', async () => {
    const { root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ resumeTime: 754, catalogSceneId: 'cat-1' }))),
    );

    expect(root.querySelector('a.action.primary')?.textContent).toContain('Resume from 12:34');
    const fromStart = Array.from(root.querySelectorAll<HTMLAnchorElement>('a.action')).find(
      (link) => link.textContent?.includes('From the start'),
    );
    expect(fromStart?.getAttribute('href')).toContain('t=0');
    expect(root.textContent).toContain('Catalog page');
    expect(root.querySelector('.poster-progress')).not.toBeNull();
  });

  it('treats a nearly finished scene as watched and plays from the start', async () => {
    const { root } = await render(vi.fn().mockReturnValue(of(sceneDetails({ resumeTime: 1795 }))));

    expect(root.querySelector('a.action.primary')?.textContent?.trim()).toBe('Play');
  });

  it('explains when the scene cannot be loaded and can retry', async () => {
    const getSceneDetails = vi
      .fn()
      .mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 404, error: { message: 'Gone.' } })),
      )
      .mockReturnValue(of(sceneDetails()));
    const { fixture, root } = await render(getSceneDetails);

    expect(root.textContent).toContain('Gone.');
    root.querySelector<HTMLButtonElement>('.state-panel button')!.click();
    fixture.detectChanges();
    expect(root.querySelector('h1')?.textContent).toContain('Sunset Scene');
  });

  it('rates the scene with a tap and clears it when the same star is tapped', async () => {
    const { fixture, root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ rating100: 60 }))),
    );

    root.querySelector<HTMLButtonElement>('[aria-label="Rate 5 stars"]')!.click();
    fixture.detectChanges();
    expect(library.updateScene).toHaveBeenCalledWith('12', { rating100: 100 });

    root.querySelector<HTMLButtonElement>('[aria-label="Rate 5 stars"]')!.click();
    expect(library.updateScene).toHaveBeenLastCalledWith('12', { rating100: null });
  });

  it('marks the scene unwatched', async () => {
    const { fixture, root } = await render(
      vi.fn().mockReturnValue(of(sceneDetails({ playCount: 2 }))),
    );

    const toggle = Array.from(root.querySelectorAll<HTMLButtonElement>('.toggle-chip')).find(
      (button) => button.textContent?.includes('Watched'),
    );
    toggle!.click();
    fixture.detectChanges();

    expect(library.setWatched).toHaveBeenCalledWith('12', false);
    expect(root.textContent).toContain('Unwatched');
  });

  it('adds and removes tags', async () => {
    vi.useFakeTimers();
    const { fixture, root } = await render(vi.fn().mockReturnValue(of(sceneDetails())));

    Array.from(root.querySelectorAll<HTMLButtonElement>('.panel-head .link-button'))[0].click();
    fixture.detectChanges();
    const input = root.querySelector<HTMLInputElement>('.tag-search input')!;
    input.value = 'bea';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(250);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.tag-results button')!.click();
    expect(library.updateScene).toHaveBeenCalledWith('12', { tagIds: ['9', '50'] });

    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[aria-label="Remove tag Outdoor"]')!.click();
    expect(library.updateScene).toHaveBeenLastCalledWith('12', { tagIds: [] });
    vi.useRealTimers();
  });

  it('lists chapters that open the player at that time, and related scenes', async () => {
    const getSceneDetails = vi.fn().mockReturnValue(
      of(
        sceneDetails({
          markers: [{ id: 'm1', title: 'Beach', seconds: 125.4, imageUrl: '/m1' }],
        }),
      ),
    );
    const { fixture, root } = await render(getSceneDetails);
    library.related.mockReturnValue(of([]));

    const chapter = root.querySelector<HTMLAnchorElement>('a.chapter')!;
    expect(chapter.textContent).toContain('2:05');
    expect(chapter.getAttribute('href')).toContain('/watch/12');
    expect(chapter.getAttribute('href')).toContain('t=125');
    fixture.detectChanges();
  });

  it('keeps a save for the scene you left off the scene you opened', async () => {
    const getSceneDetails = vi.fn((id: string) =>
      of(sceneDetails(id === '13' ? { id: '13', title: 'Next Scene' } : {})),
    );
    const { fixture, root, params } = await render(getSceneDetails);
    const saved = new Subject<LocalSceneDetails>();
    library.updateScene.mockReturnValue(saved);

    root.querySelector<HTMLButtonElement>('[aria-label="Rate 5 stars"]')!.click();
    params.next(convertToParamMap({ sceneId: '13' }));
    saved.next(sceneDetails({ rating100: 100 }));
    fixture.detectChanges();

    expect(root.textContent).toContain('Next Scene');
    expect(root.textContent).not.toContain('Sunset Scene');
  });

  it('shows the last scene opened when two load at once', async () => {
    const answers: Record<string, Subject<LocalSceneDetails>> = {
      '13': new Subject(),
      '14': new Subject(),
    };
    const getSceneDetails = vi.fn((id: string) => answers[id] ?? of(sceneDetails()));
    const { fixture, root, params } = await render(getSceneDetails);

    params.next(convertToParamMap({ sceneId: '13' }));
    params.next(convertToParamMap({ sceneId: '14' }));
    answers['14'].next(sceneDetails({ id: '14', title: 'Fourteen' }));
    answers['13'].next(sceneDetails({ id: '13', title: 'Thirteen' }));
    fixture.detectChanges();

    expect(root.textContent).toContain('Fourteen');
    expect(root.textContent).not.toContain('Thirteen');
  });
});

// With the real router: it reuses the page, moves its snapshot, then emits
// the new query before the new path.
describe('LocalScenePageComponent with the router', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens Edit for scene 13 once it loads, after coming from scene 12', async () => {
    const thirteen = new Subject<LocalSceneDetails>();
    const getSceneDetails = vi.fn((id: string) => (id === '12' ? of(sceneDetails()) : thirteen));
    TestBed.configureTestingModule({
      providers: [
        { provide: OrganizerApiService, useValue: organizerApi },
        { provide: AppNotificationsService, useValue: notifications },
        provideRouter([{ path: 'library/scene/:sceneId', component: LocalScenePageComponent }]),
        { provide: PlaybackService, useValue: { getSceneDetails } },
        {
          provide: LocalLibraryService,
          useValue: {
            related: vi.fn().mockReturnValue(of([])),
            searchTags: vi.fn().mockReturnValue(of([])),
          },
        },
        {
          provide: WatchLaterService,
          useValue: { ensureLoaded: () => undefined, has: () => false, toggle: vi.fn() },
        },
        {
          provide: DiagnosticsApiService,
          useValue: { catalogScene: vi.fn(), localScene: vi.fn() },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const page = (await harness.navigateByUrl(
      '/library/scene/12',
      LocalScenePageComponent,
    )) as unknown as { editing: () => boolean; openEditFromLink: () => void };
    const router = TestBed.inject(Router);
    const opened = vi.spyOn(page, 'openEditFromLink');

    // The same page is reused for 13: nothing opens while 13 loads.
    await harness.navigateByUrl('/library/scene/13?edit=1');
    expect(harness.routeDebugElement?.componentInstance).toBe(page);
    // Not opened for 12 when the new query came in ahead of the new path.
    expect(opened).not.toHaveBeenCalled();
    expect(page.editing()).toBe(false);

    thirteen.next(sceneDetails({ id: '13' }));
    harness.detectChanges();
    await harness.fixture.whenStable();
    expect(page.editing()).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
    // edit=1 is dropped from the address, which stays on 13.
    expect(router.url).toBe('/library/scene/13');
  });
});
