import { HttpErrorResponse } from '@angular/common/http';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoverService } from '../../core/api/discover.service';
import { MoviesService } from '../../core/api/movies.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { SceneRequestModalComponent } from './scene-request-modal.component';

@Component({ template: '' })
class StubPageComponent {}

const options = {
  scene: { stashId: 'scene-1', title: 'Scene', studio: null },
  defaults: { monitored: true, searchForMovie: true },
  rootFolders: [{ id: 1, path: '/data/whisparr', accessible: true }],
  qualityProfiles: [{ id: 3, name: 'Any' }],
  tags: [],
};

describe('SceneRequestModalComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function create(
    submitSceneRequest: ReturnType<typeof vi.fn>,
    getOwnedCopies = vi.fn().mockReturnValue(of({ copies: [] })),
  ) {
    const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [SceneRequestModalComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        {
          provide: DiscoverService,
          useValue: {
            getSceneRequestOptions: vi.fn().mockReturnValue(of(options)),
            getOwnedCopies,
            submitSceneRequest,
          },
        },
        {
          provide: MoviesService,
          useValue: { getRequestOptions: vi.fn(), submitRequest: vi.fn() },
        },
        { provide: AppNotificationsService, useValue: notifications },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SceneRequestModalComponent);
    const component = fixture.componentInstance as any;
    component.open = true;
    component.sceneId = 'scene-1';
    component.ngOnChanges();
    return { component, notifications, fixture, getOwnedCopies };
  }

  const ownedCopy = {
    reason: 'FINGERPRINT' as const,
    stashSceneId: '42',
    title: 'My copy',
    studio: 'Studio',
    date: '2024-05-01',
    path: '/library/my-copy.mp4',
    imageUrl: '/api/media/stash/scenes/42/screenshot?v=1&w=480',
    whisparrUrl: null,
  };

  it('adds a ThePornDB movie to Whisparr as a movie, without the scene checks', async () => {
    const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const discover = {
      getSceneRequestOptions: vi.fn(),
      getOwnedCopies: vi.fn(),
      submitSceneRequest: vi.fn(),
    };
    const movies = {
      getRequestOptions: vi.fn().mockReturnValue(
        of({
          movie: { id: 'movie-1', title: 'Gören', studio: 'DBM Video' },
          defaults: {
            monitored: true,
            searchForMovie: true,
            qualityProfileId: 3,
            // The movie folder from Settings, not Whisparr's first.
            rootFolderPath: '/data/movies',
          },
          rootFolders: [
            { id: 1, path: '/data/scenes', accessible: true },
            { id: 2, path: '/data/movies', accessible: true },
          ],
          qualityProfiles: [{ id: 3, name: 'Any' }],
          tags: [],
        }),
      ),
      submitRequest: vi.fn().mockReturnValue(
        of({
          accepted: true,
          alreadyExists: true,
          movieId: 'movie-1',
          whisparrMovieId: 5,
          whisparrState: 'IN_LIBRARY',
        }),
      ),
    };
    await TestBed.configureTestingModule({
      imports: [SceneRequestModalComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: DiscoverService, useValue: discover },
        { provide: MoviesService, useValue: movies },
        { provide: AppNotificationsService, useValue: notifications },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SceneRequestModalComponent);
    const component = fixture.componentInstance as any;
    component.kind = 'movie';
    component.open = true;
    component.sceneId = 'movie-1';
    component.ngOnChanges();
    const added = vi.fn();
    component.movieAdded.subscribe(added);
    component.submitRequest();

    expect(movies.getRequestOptions).toHaveBeenCalledWith('movie-1');
    expect(added).toHaveBeenCalledWith(expect.objectContaining({ whisparrState: 'IN_LIBRARY' }));
    expect(movies.submitRequest).toHaveBeenCalledWith('movie-1', {
      monitored: true,
      rootFolderPath: '/data/movies',
      searchForMovie: true,
      qualityProfileId: 3,
      tags: [],
    });
    expect(discover.getOwnedCopies).not.toHaveBeenCalled();
    expect(discover.submitSceneRequest).not.toHaveBeenCalled();
    expect(notifications.success).toHaveBeenCalledWith(
      'Added to Whisparr',
      'Whisparr looks for the movie.',
    );

    // Without Search Immediately, it doesn't say Whisparr is looking.
    component.requestForm.controls.searchForMovie.setValue(false);
    component.submitRequest();
    expect(notifications.success).toHaveBeenLastCalledWith(
      'Added to Whisparr',
      'Whisparr has the movie now.',
    );
  });

  it('fills in Whisparr’s defaults and submits the request', async () => {
    const submit = vi.fn().mockReturnValue(of({ accepted: true, alreadyExists: false }));
    const { component, notifications } = await create(submit);

    component.submitRequest();

    expect(submit).toHaveBeenCalledWith('scene-1', {
      monitored: true,
      rootFolderPath: '/data/whisparr',
      searchForMovie: true,
      qualityProfileId: 3,
      tags: [],
    });
    // Pointing at Wanted, not the page's old name.
    expect(notifications.success).toHaveBeenCalledWith(
      'Added to Wanted',
      'Track its progress on Wanted.',
    );
  });

  it('starts from the default quality profile from Settings, and lets you pick another', async () => {
    const submit = vi.fn().mockReturnValue(of({ accepted: true, alreadyExists: false }));
    const { component } = await create(submit);
    // Settings → Integrations → Whisparr says HD-1080p.
    component.requestOptions.set(null);
    component.loadedForSceneId = null;
    TestBed.inject(DiscoverService).getSceneRequestOptions = vi.fn().mockReturnValue(
      of({
        ...options,
        defaults: { ...options.defaults, qualityProfileId: 7 },
        qualityProfiles: [
          { id: 3, name: 'Any' },
          { id: 7, name: 'HD-1080p' },
        ],
      }),
    );
    component.ngOnChanges();

    expect(component.requestForm.controls.qualityProfileId.value).toBe(7);

    // Still yours to change for this one request.
    component.requestForm.controls.qualityProfileId.setValue(3);
    component.submitRequest();
    expect(submit).toHaveBeenCalledWith(
      'scene-1',
      expect.objectContaining({ qualityProfileId: 3 }),
    );
  });

  it('says why the options couldn’t load when the API knows', async () => {
    const { component, fixture } = await create(vi.fn());
    const discover = TestBed.inject(DiscoverService) as unknown as {
      getSceneRequestOptions: ReturnType<typeof vi.fn>;
    };
    discover.getSceneRequestOptions.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { message: 'No accessible Whisparr root folders are available.' },
          }),
      ),
    );
    component.sceneId = 'scene-2';
    component.ngOnChanges();
    fixture.detectChanges();

    expect(component.requestOptionsError()).toBe(
      'No accessible Whisparr root folders are available.',
    );
  });

  it('shows the reason the API gives when a request fails', async () => {
    const { component } = await create(
      vi.fn().mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { message: 'Whisparr already has this scene.' },
            }),
        ),
      ),
    );

    component.submitRequest();

    expect(component.requestSubmitError()).toBe('Whisparr already has this scene.');
  });

  it('warns about a copy you already have before showing the form', async () => {
    const submit = vi.fn();
    const { fixture, getOwnedCopies } = await create(
      submit,
      vi.fn().mockReturnValue(of({ copies: [ownedCopy] })),
    );
    fixture.detectChanges();
    // An open sheet sits at the end of the page.
    const element = document.body;

    expect(getOwnedCopies).toHaveBeenCalledWith('scene-1');
    expect(element.textContent).toContain('You may already have this');
    expect(element.textContent).toContain('/library/my-copy.mp4');
    expect(element.textContent).toContain('Same file fingerprint');
    expect(element.querySelector('a.open')?.getAttribute('href')).toBe('/library/scene/42');
    expect(element.querySelector('form')).toBeNull();

    const proceed = element.querySelector('button.proceed') as HTMLButtonElement;
    expect(proceed.textContent).toContain('Want anyway');
    proceed.click();
    fixture.detectChanges();

    expect(element.querySelector('[data-testid="owned-copies"]')).toBeNull();
    expect(element.querySelector('form')).not.toBeNull();
  });

  it('closes on Escape and on the backdrop, but not while sending', async () => {
    const pending = new Subject<{ accepted: boolean; alreadyExists: boolean }>();
    const { component, fixture } = await create(vi.fn().mockReturnValue(pending));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const closed = vi.fn();
    component.closed.subscribe(closed);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closed).toHaveBeenCalledTimes(1);

    const mask = document.querySelector('.sheet-backdrop') as HTMLElement;
    mask.click();
    expect(closed).toHaveBeenCalledTimes(2);

    component.submitRequest();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    mask.click();
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('closes when you open the copy you have', async () => {
    const { component, fixture } = await create(
      vi.fn(),
      vi.fn().mockReturnValue(of({ copies: [ownedCopy] })),
    );
    const closed = vi.fn();
    component.closed.subscribe(closed);
    fixture.detectChanges();

    (document.querySelector('a.open') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(closed).toHaveBeenCalled();
  });

  it('shows the form as usual when the check fails', async () => {
    const { component, fixture } = await create(
      vi.fn(),
      vi.fn().mockReturnValue(throwError(() => new Error('down'))),
    );
    fixture.detectChanges();

    expect(component.showOwnedWarning()).toBe(false);
    expect(component.ownedChecking()).toBe(false);
    expect(document.querySelector('form')).not.toBeNull();
  });

  it('asks again each time it opens, without checking the same scene twice', async () => {
    const { component, getOwnedCopies } = await create(
      vi.fn(),
      vi.fn().mockReturnValue(of({ copies: [ownedCopy] })),
    );
    component.requestAnyway();
    expect(component.showOwnedWarning()).toBe(false);

    component.open = false;
    component.ngOnChanges();
    component.open = true;
    component.ngOnChanges();

    expect(component.showOwnedWarning()).toBe(true);
    expect(getOwnedCopies).toHaveBeenCalledTimes(1);
  });
});
