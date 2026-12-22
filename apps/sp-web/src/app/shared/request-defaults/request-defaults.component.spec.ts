import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoverService } from '../../core/api/discover.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { RequestDefaultsComponent } from './request-defaults.component';

describe('RequestDefaultsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function create(settings: object, save = vi.fn()) {
    const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [RequestDefaultsComponent],
      providers: [
        {
          provide: DiscoverService,
          useValue: {
            getRequestSettings: vi.fn().mockReturnValue(of(settings)),
            saveRequestSettings: save,
          },
        },
        { provide: AppNotificationsService, useValue: notifications },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RequestDefaultsComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance as any, fixture, notifications, save };
  }

  const profiles = [
    { id: 1, name: 'Any' },
    { id: 4, name: 'HD-1080p' },
  ];

  it('offers Whisparr’s profiles, with its first as the starting choice', async () => {
    const { component } = await create({
      defaultQualityProfileId: 4,
      updatedAt: null,
      qualityProfiles: profiles,
      qualityProfilesError: null,
    });

    expect(component.options().map((option: { label: string }) => option.label)).toEqual([
      'Whisparr’s first (Any)',
      'Any',
      'HD-1080p',
    ]);
    expect(component.selected()).toBe(4);
  });

  it('lists Whisparr’s profiles again once Whisparr is saved and tested', async () => {
    const { component, fixture } = await create({
      defaultQualityProfileId: null,
      updatedAt: null,
      qualityProfiles: [],
      qualityProfilesError: 'WHISPARR integration is disabled.',
    });
    // As on the page: Whisparr's address and last good test, as it loads.
    fixture.componentRef.setInput('refreshKey', '|');
    fixture.detectChanges();
    expect(component.options()).toHaveLength(1);
    const api = TestBed.inject(DiscoverService) as unknown as {
      getRequestSettings: ReturnType<typeof vi.fn>;
    };
    api.getRequestSettings.mockReturnValue(
      of({
        defaultQualityProfileId: null,
        updatedAt: null,
        qualityProfiles: profiles,
        qualityProfilesError: null,
      }),
    );

    fixture.componentRef.setInput('refreshKey', 'http://whisparr:6969|2026-12-22T15:00:00Z');
    fixture.detectChanges();

    expect(api.getRequestSettings).toHaveBeenCalledTimes(2);
    expect(component.options()).toHaveLength(3);
    expect(component.profilesError()).toBeNull();
  });

  it('shows a default Whisparr no longer has as its first, which is what’s used', async () => {
    const { component } = await create({
      defaultQualityProfileId: 9,
      updatedAt: null,
      qualityProfiles: profiles,
      qualityProfilesError: null,
    });

    expect(component.selected()).toBeNull();
  });

  it('saves a new default, and puts the old one back if saving fails', async () => {
    const save = vi.fn().mockReturnValue(of({ defaultQualityProfileId: 4, updatedAt: null }));
    const { component, notifications } = await create(
      { defaultQualityProfileId: null, updatedAt: null, qualityProfiles: profiles },
      save,
    );

    component.save(4);
    expect(save).toHaveBeenCalledWith({ defaultQualityProfileId: 4 });
    expect(component.selected()).toBe(4);
    expect(notifications.success).toHaveBeenCalled();

    save.mockReturnValue(throwError(() => new Error('down')));
    component.save(1);
    expect(component.selected()).toBe(4);
    expect(notifications.error).toHaveBeenCalled();
  });

  it('offers Whisparr’s folders for movies, and saves the one picked on its own', async () => {
    const save = vi.fn().mockReturnValue(of({}));
    const { component, notifications } = await create(
      {
        defaultQualityProfileId: 4,
        movieRootFolderPath: '/data/movies',
        updatedAt: null,
        qualityProfiles: profiles,
        rootFolders: [
          { path: '/data/scenes', accessible: true },
          { path: '/data/movies', accessible: true },
          { path: '/data/offline', accessible: false },
        ],
      },
      save,
    );

    expect(
      component
        .folderOptions()
        .map((option: { label: string; disabled?: boolean }) => [
          option.label,
          option.disabled ?? false,
        ]),
    ).toEqual([
      ['Whisparr’s first (/data/scenes)', false],
      ['/data/scenes', false],
      ['/data/movies', false],
      ['/data/offline (unavailable)', true],
    ]);
    expect(component.selectedFolder()).toBe('/data/movies');

    component.saveFolder(null);
    expect(save).toHaveBeenCalledWith({ movieRootFolderPath: null });
    expect(component.selectedFolder()).toBeNull();
    expect(notifications.success).toHaveBeenCalledWith('Default folder for movies saved.');

    save.mockReturnValue(throwError(() => new Error('down')));
    component.saveFolder('/data/scenes');
    expect(component.selectedFolder()).toBeNull();
    expect(notifications.error).toHaveBeenCalled();
  });

  it('says why Whisparr’s profiles couldn’t be listed', async () => {
    const { fixture } = await create({
      defaultQualityProfileId: null,
      updatedAt: null,
      qualityProfiles: [],
      qualityProfilesError: 'WHISPARR integration is disabled.',
    });

    expect(fixture.nativeElement.textContent).toContain('WHISPARR integration is disabled.');
  });
});
