import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReleasesApiService } from '../../core/api/releases.service';
import { SmallerCopiesApiService } from '../../core/api/smaller-copies.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ReleasePickerComponent } from './release-picker.component';

const release = (guid: string, overrides: Record<string, unknown> = {}) => ({
  guid,
  indexerId: 1,
  indexer: 'Tracker',
  title: `Release ${guid}`,
  size: 2 * 1024 ** 3,
  quality: 'WEBDL-1080p',
  resolution: 1080,
  protocol: 'torrent',
  seeders: 10,
  leechers: 0,
  ageHours: 30,
  customFormatScore: 0,
  rejected: false,
  rejections: [],
  languages: [],
  infoUrl: null,
  downloadAllowed: true,
  ...overrides,
});

const noProwlarr = () => of({ prowlarr: { configured: false } });

describe('ReleasePickerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('offers Prowlarr when Whisparr finds nothing, and downloads through it', async () => {
    const api = {
      search: vi.fn().mockReturnValue(of({ movieId: 1, releases: [] })),
      grab: vi.fn(),
      prowlarrStatus: vi.fn().mockReturnValue(of({ prowlarr: { configured: true } })),
      searchProwlarr: vi
        .fn()
        .mockReturnValue(of({ releases: [release('p', { indexer: 'NZBgeek' })], queries: [] })),
      grabProwlarr: vi.fn().mockReturnValue(of({ accepted: true, sentTo: 'sabnzbd' })),
      ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
      prowlarrIndexers: vi.fn().mockReturnValue(of([])),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        provideRouter([]),
        { provide: ReleasesApiService, useValue: api },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;

    expect(root.textContent).toContain('Nothing found');
    const fallback = root.querySelector(
      '[data-testid="release-search-prowlarr"]',
    ) as HTMLButtonElement;
    fallback.click();
    fixture.detectChanges();

    expect(api.searchProwlarr).toHaveBeenCalledWith('abc', 'STASHDB', '', []);
    expect(root.textContent).toContain('Find downloads');
    expect(root.textContent).toContain('Release p');
    (root.querySelector('.btn.download') as HTMLButtonElement).click();
    expect(api.grabProwlarr).toHaveBeenCalledWith(
      'abc',
      'STASHDB',
      expect.objectContaining({ guid: 'p' }),
    );
  });

  it('chooses a replacement for a library file, showing why your rules would skip the rest', async () => {
    const prowlarr = (guid: string, overrides: Record<string, unknown> = {}) => ({
      guid,
      indexerId: 1,
      indexer: 'NZBgeek',
      title: `Release ${guid}`,
      size: 2 * 1024 ** 3,
      protocol: 'usenet',
      seeders: null,
      leechers: null,
      ageHours: 10,
      publishDate: null,
      infoUrl: null,
      match: { strength: 'strong', matched: ['title'] },
      ...overrides,
    });
    const releases = {
      ownedCopies: vi.fn(),
      prowlarrStatus: noProwlarr,
      search: vi.fn(),
      searchProwlarr: vi.fn(),
    };
    const smaller = {
      releases: vi.fn().mockReturnValue(
        of({
          stashSceneId: '42',
          title: 'Hill',
          oldSize: 8 * 1024 ** 3,
          queries: ['hill'],
          releases: [
            prowlarr('big', { problems: ['Saves less than 10%'] }),
            prowlarr('ok', { problems: [] }),
          ],
        }),
      ),
      grabChosen: vi.fn().mockReturnValue(of({})),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        provideRouter([]),
        { provide: ReleasesApiService, useValue: releases },
        { provide: SmallerCopiesApiService, useValue: smaller },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', '42');
    fixture.componentRef.setInput('source', 'replacement');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;

    // No "you already have it" check: it's your own file being replaced.
    expect(releases.ownedCopies).not.toHaveBeenCalled();
    expect(smaller.releases).toHaveBeenCalledWith('42', '');
    expect(root.textContent).toContain('Choose a replacement');
    // The one your rules would pick is listed; the other waits behind "Show".
    expect(root.textContent).toContain('Release ok');
    expect(root.textContent).not.toContain('Release big');
    expect(root.textContent).toContain('Show 1 your rules would skip');

    (root.querySelector('button.release') as HTMLButtonElement).click();
    fixture.detectChanges();
    const replace = root.querySelector('.foot .btn.primary') as HTMLButtonElement;
    expect(replace.textContent).toContain('Replace with this');
    replace.click();
    expect(smaller.grabChosen).toHaveBeenCalledWith('42', expect.objectContaining({ guid: 'ok' }));
  });

  it('doesn’t offer Prowlarr when it isn’t set up', async () => {
    const api = {
      search: vi.fn().mockReturnValue(of({ movieId: 1, releases: [] })),
      grab: vi.fn(),
      prowlarrStatus: noProwlarr,
      ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        provideRouter([]),
        { provide: ReleasesApiService, useValue: api },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();

    expect(document.body.querySelector('[data-testid="release-search-prowlarr"]')).toBeNull();
  });

  it('lists releases, hides skipped ones, and downloads the chosen one', async () => {
    const api = {
      search: vi.fn().mockReturnValue(
        of({
          movieId: 1,
          releases: [release('a'), release('b', { rejected: true, rejections: ['Not wanted'] })],
        }),
      ),
      grab: vi.fn().mockReturnValue(of({ accepted: true })),
    };
    const notifications = { success: vi.fn(), error: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        {
          provide: ReleasesApiService,
          useValue: {
            ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
            prowlarrStatus: noProwlarr,
            ...api,
          },
        },
        { provide: AppNotificationsService, useValue: notifications },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    const grabbed = vi.fn();
    fixture.componentInstance.grabbed.subscribe(grabbed);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;

    expect(api.search).toHaveBeenCalledWith('abc');
    expect(root.textContent).toContain('Release a');
    expect(root.textContent).not.toContain('Release b');
    expect(root.textContent).toContain('Show 1 Whisparr would skip');

    (root.querySelector('.release') as HTMLButtonElement).click();
    fixture.detectChanges();
    const download = root.querySelector('.foot button') as HTMLButtonElement;
    expect(download.textContent).toContain('Download · 2.0 GB');
    download.click();
    expect(api.grab).toHaveBeenCalledWith(
      'abc',
      expect.objectContaining({ guid: 'a', indexerId: 1 }),
    );
    expect(grabbed).toHaveBeenCalled();
  });

  it('names the opening a release was sent from, even after the picker was opened again', async () => {
    const sending = new Subject<{ accepted: boolean }>();
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        {
          provide: ReleasesApiService,
          useValue: {
            ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
            prowlarrStatus: noProwlarr,
            search: vi.fn().mockReturnValue(of({ movieId: 1, releases: [release('a')] })),
            grab: vi.fn().mockReturnValue(sending),
          },
        },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    const sent = vi.fn();
    const closed = vi.fn();
    fixture.componentInstance.sent.subscribe(sent);
    fixture.componentInstance.closed.subscribe(closed);
    const first = { opening: 1 };
    fixture.componentRef.setInput('stashId', 'scene-a');
    fixture.componentRef.setInput('session', first);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;
    (root.querySelector('.release') as HTMLButtonElement).click();
    fixture.detectChanges();
    (root.querySelector('.foot button') as HTMLButtonElement).click();

    // Opened again (for the same scene) while that send is still going.
    fixture.componentRef.setInput('session', { opening: 2 });
    fixture.detectChanges();
    sending.next({ accepted: true });
    sending.complete();

    expect(sent).toHaveBeenCalledWith(first);
    expect(closed).not.toHaveBeenCalled();
  });

  it('says why a search came back empty when Whisparr knows', async () => {
    const api = {
      search: vi.fn().mockReturnValue(
        of({
          movieId: 1,
          releases: [],
          notice: 'Whisparr paused 1 of 2 indexers after errors: NZBgeek.',
          pausedUntil: '2026-11-26T15:40:00.000Z',
        }),
      ),
      grab: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        {
          provide: ReleasesApiService,
          useValue: {
            ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
            prowlarrStatus: noProwlarr,
            ...api,
          },
        },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();

    const text = document.body.textContent;
    expect(text).toContain('Nothing found');
    expect(text).toContain('Whisparr paused 1 of 2 indexers');
    // Back at the time in your own clock, not the server's.
    const local = new Date('2026-11-26T15:40:00.000Z').toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    expect(text).toContain(`They should be back at about ${local}.`);
  });

  it('hides weak matches until asked and filters by name with a count', async () => {
    const api = {
      search: vi.fn().mockReturnValue(
        of({
          movieId: 1,
          releases: [
            release('good', {
              title: 'BrazzersExxtra.24.03.15.Jane.Doe.XXX.1080p',
              match: { strength: 'strong', matched: ['studio', 'date', 'performer'] },
            }),
            release('also', {
              title: 'Jane_Doe.Pool.Day.720p',
              match: { strength: 'partial', matched: ['performer'] },
            }),
            release('wrong', {
              title: 'Other.Studio.23.01.01.XXX.2160p',
              match: { strength: 'weak', matched: [] },
            }),
          ],
        }),
      ),
      grab: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        {
          provide: ReleasesApiService,
          useValue: {
            ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
            prowlarrStatus: noProwlarr,
            ...api,
          },
        },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;
    const titles = () =>
      Array.from(root.querySelectorAll('.release-title')).map((el) => el.textContent?.trim());

    expect(titles()).toEqual([
      'BrazzersExxtra.24.03.15.Jane.Doe.XXX.1080p',
      'Jane_Doe.Pool.Day.720p',
    ]);
    expect(root.textContent).toContain('Good match');
    expect(root.textContent).toContain('Partial match');
    const toggle = root.querySelector('[data-testid="toggle-weak"]') as HTMLButtonElement;
    expect(toggle.textContent).toContain('Show 1 weak match');

    toggle.click();
    fixture.detectChanges();
    expect(titles()).toContain('Other.Studio.23.01.01.XXX.2160p');
    expect(root.textContent).toContain('Nothing in the name matches this scene');

    const input = root.querySelector('.filter input') as HTMLInputElement;
    input.value = 'jane doe';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(titles()).toEqual([
      'BrazzersExxtra.24.03.15.Jane.Doe.XXX.1080p',
      'Jane_Doe.Pool.Day.720p',
    ]);
    expect(root.querySelector('.filter-count')?.textContent?.trim()).toBe('2 of 3');

    input.value = 'nothing here';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(titles()).toEqual([]);
    expect(root.textContent).toContain('No release names match “nothing here”');
  });

  it('says when every release looks like another scene', async () => {
    const api = {
      search: vi.fn().mockReturnValue(
        of({
          movieId: 1,
          releases: [release('wrong', { match: { strength: 'weak', matched: ['studio'] } })],
        }),
      ),
      grab: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        {
          provide: ReleasesApiService,
          useValue: {
            ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
            prowlarrStatus: noProwlarr,
            ...api,
          },
        },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;

    expect(root.textContent).toContain('Nothing found looks like this scene');
    (
      Array.from(root.querySelectorAll('.state .btn')).find((el) =>
        el.textContent?.includes('Show them anyway'),
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Release wrong');
    expect(root.textContent).toContain('Only matches studio; probably another scene');
  });

  describe('through Prowlarr', () => {
    async function renderProwlarr(api: Record<string, ReturnType<typeof vi.fn>>) {
      const notifications = { success: vi.fn(), error: vi.fn() };
      await TestBed.configureTestingModule({
        imports: [ReleasePickerComponent],
        providers: [
          provideRouter([]),
          {
            provide: ReleasesApiService,
            useValue: {
              ownedCopies: vi.fn().mockReturnValue(of({ copies: [] })),
              prowlarrStatus: noProwlarr,
              prowlarrIndexers: vi.fn().mockReturnValue(of([])),
              ...api,
            },
          },
          { provide: AppNotificationsService, useValue: notifications },
        ],
      }).compileComponents();
      const fixture = TestBed.createComponent(ReleasePickerComponent);
      const grabbed = vi.fn();
      fixture.componentInstance.grabbed.subscribe(grabbed);
      fixture.componentRef.setInput('source', 'prowlarr');
      fixture.componentRef.setInput('provider', 'FANSDB');
      fixture.componentRef.setInput('stashId', 'fans-1');
      fixture.componentRef.setInput('open', true);
      fixture.detectChanges();
      return { fixture, root: document.body, notifications, grabbed };
    }

    const prowlarrRelease = (guid: string, overrides: Record<string, unknown> = {}) =>
      release(guid, {
        quality: null,
        resolution: null,
        customFormatScore: null,
        indexerId: 7,
        ...overrides,
      });

    it('searches Prowlarr for the scene’s catalog and gives each release a Download button', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(
          of({
            releases: [
              prowlarrRelease('good', {
                title: 'Jane.Doe.24.03.15.Beach.Day',
                match: { strength: 'strong', matched: ['studio', 'date'] },
              }),
              prowlarrRelease('weak', {
                title: 'Someone.Else.Clip',
                match: { strength: 'weak', matched: [] },
              }),
            ],
          }),
        ),
        grabProwlarr: vi.fn().mockReturnValue(of({ accepted: true })),
      };
      const { fixture, root, notifications, grabbed } = await renderProwlarr(api);

      expect(api.searchProwlarr).toHaveBeenCalledWith('fans-1', 'FANSDB', '', []);
      expect(api.search).not.toHaveBeenCalled();
      expect(root.querySelector('h2')?.textContent).toContain('Find downloads');
      expect(root.textContent).toContain('Good match');
      expect(root.textContent).not.toContain('Someone.Else.Clip');
      expect(root.querySelector('.foot')).toBeNull();

      const buttons = Array.from(
        root.querySelectorAll('.release .download'),
      ) as HTMLButtonElement[];
      expect(buttons).toHaveLength(1);
      expect(buttons[0].getAttribute('aria-label')).toBe('Download Jane.Doe.24.03.15.Beach.Day');
      buttons[0].click();
      fixture.detectChanges();

      expect(api.grabProwlarr).toHaveBeenCalledWith(
        'fans-1',
        'FANSDB',
        expect.objectContaining({ guid: 'good', indexerId: 7, indexer: 'Tracker' }),
      );
      expect(notifications.success).toHaveBeenCalledWith(
        'Downloading',
        'Prowlarr sent it to its download client.',
      );
      expect(grabbed).toHaveBeenCalled();
    });

    it('marks a release SABnzbd couldn’t download before, and says why', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(
          of({
            releases: [
              prowlarrRelease('broken', {
                title: 'Jane.Doe.24.03.15.Beach.Day',
                match: { strength: 'strong', matched: ['studio', 'date'] },
                failedBefore: 'RAR files failed to verify.',
              }),
            ],
          }),
        ),
        grabProwlarr: vi.fn(),
      };
      const { root } = await renderProwlarr(api);

      expect(root.querySelector('[data-testid="failed-before"]')?.textContent).toContain(
        'Failed before',
      );
      expect(root.textContent).toContain(
        'Your download client couldn’t download this before: RAR files failed to verify.',
      );
    });

    it('searches every indexer first, then only the ones you tick', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(
          of({
            releases: [
              prowlarrRelease('a', { indexerId: 2, indexer: 'NZBgeek', protocol: 'usenet' }),
              prowlarrRelease('b', { indexerId: 2, indexer: 'NZBgeek', protocol: 'usenet' }),
            ],
            queries: ['Jane Doe'],
          }),
        ),
        grabProwlarr: vi.fn(),
        prowlarrIndexers: vi.fn().mockReturnValue(
          of([
            { id: 9, name: 'althub', protocol: 'usenet' },
            { id: 2, name: 'NZBgeek', protocol: 'usenet' },
            { id: 4, name: 'Tracker', protocol: 'torrent' },
          ]),
        ),
      };
      const { fixture, root } = await renderProwlarr(api);
      expect(api.searchProwlarr).toHaveBeenLastCalledWith('fans-1', 'FANSDB', '', []);
      const list = root.querySelector('[data-testid="release-indexers"]') as HTMLDetailsElement;
      expect(list.querySelector('summary')?.textContent).toContain('All indexers');
      expect(list.textContent).toContain('Usenet');
      expect(list.textContent).toContain('Torrent');
      // How many releases each found in this search.
      const geek = Array.from(list.querySelectorAll('label.indexer')).find((label) =>
        label.textContent?.includes('NZBgeek'),
      )!;
      expect(geek.textContent).toContain('(2)');

      list.open = true;
      list.dispatchEvent(new Event('toggle'));
      (geek.querySelector('input') as HTMLInputElement).click();
      fixture.detectChanges();
      expect(list.querySelector('summary')?.textContent).toContain('NZBgeek');
      expect(api.searchProwlarr).toHaveBeenCalledTimes(1);

      list.open = false;
      list.dispatchEvent(new Event('toggle'));
      fixture.detectChanges();
      expect(api.searchProwlarr).toHaveBeenCalledTimes(2);
      expect(api.searchProwlarr).toHaveBeenLastCalledWith('fans-1', 'FANSDB', '', [2]);
    });

    it('doesn’t search again on closing the list after searching with those indexers', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi
          .fn()
          .mockReturnValue(
            of({ releases: [prowlarrRelease('a', { indexerId: 2, protocol: 'usenet' })] }),
          ),
        grabProwlarr: vi.fn(),
        prowlarrIndexers: vi
          .fn()
          .mockReturnValue(of([{ id: 2, name: 'NZBgeek', protocol: 'usenet' }])),
      };
      const { fixture, root } = await renderProwlarr(api);
      const list = root.querySelector('[data-testid="release-indexers"]') as HTMLDetailsElement;
      list.open = true;
      list.dispatchEvent(new Event('toggle'));
      const geek = Array.from(list.querySelectorAll('label.indexer')).find((label) =>
        label.textContent?.includes('NZBgeek'),
      )!;
      (geek.querySelector('input') as HTMLInputElement).click();
      fixture.detectChanges();

      // Searched with the list still open...
      (root.querySelector('form.own-search') as HTMLFormElement).dispatchEvent(new Event('submit'));
      expect(api.searchProwlarr).toHaveBeenCalledTimes(2);
      expect(api.searchProwlarr).toHaveBeenLastCalledWith('fans-1', 'FANSDB', '', [2]);

      // ...so closing it changes nothing.
      list.open = false;
      list.dispatchEvent(new Event('toggle'));
      expect(api.searchProwlarr).toHaveBeenCalledTimes(2);
    });

    it('offers no seeders order when every release is usenet', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(
          of({
            releases: [prowlarrRelease('a', { protocol: 'usenet', seeders: null })],
          }),
        ),
        grabProwlarr: vi.fn(),
      };
      const { root } = await renderProwlarr(api);
      const options = Array.from(root.querySelectorAll('[data-testid="release-sort"] option')).map(
        (option) => option.textContent?.trim(),
      );
      expect(options).toContain('Newest');
      expect(options).not.toContain('Most seeders');
    });

    it('keeps one that failed before last, whatever the order picked', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(
          of({
            releases: [
              prowlarrRelease('small', {
                title: 'Jane.Doe.24.03.15.720p',
                size: 1e9,
                match: { strength: 'strong', matched: ['studio', 'date'] },
              }),
              prowlarrRelease('huge-broken', {
                title: 'Jane.Doe.24.03.15.2160p',
                size: 9e9,
                match: { strength: 'strong', matched: ['studio', 'date'] },
                failedBefore: 'Aborted.',
              }),
            ],
          }),
        ),
        grabProwlarr: vi.fn(),
      };
      const { fixture, root } = await renderProwlarr(api);
      const sort = root.querySelector('[data-testid="release-sort"]') as HTMLSelectElement;
      sort.value = 'size-desc';
      sort.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      const titles = Array.from(root.querySelectorAll('.release-title')).map((title) =>
        title.textContent?.trim(),
      );
      expect(titles).toEqual(['Jane.Doe.24.03.15.720p', 'Jane.Doe.24.03.15.2160p']);
    });

    it('says so, by name, when Finished downloads sent it to the download client', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(of({ releases: [prowlarrRelease('a')] })),
        grabProwlarr: vi
          .fn()
          .mockReturnValue(of({ accepted: true, sentTo: 'sabnzbd', client: 'NZBGet' })),
      };
      const { fixture, root, notifications } = await renderProwlarr(api);

      (root.querySelector('.release .download') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(notifications.success).toHaveBeenCalledWith(
        'Downloading',
        'NZBGet is downloading it. Stashboard moves it into your library when it’s done.',
      );
    });

    it('says why a download didn’t go through and keeps the list open', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(of({ releases: [prowlarrRelease('a')] })),
        grabProwlarr: vi
          .fn()
          .mockReturnValue(
            throwError(() => ({ error: { message: 'Prowlarr has no download client.' } })),
          ),
      };
      const { fixture, root, notifications, grabbed } = await renderProwlarr(api);

      (root.querySelector('.release .download') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(notifications.error).toHaveBeenCalledWith(
        'Couldn’t download that one',
        'Prowlarr has no download client.',
      );
      expect(grabbed).not.toHaveBeenCalled();
      expect(root.querySelector('.release .download')).not.toBeNull();
    });

    it('searches Prowlarr for your own words and shows everything it finds', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi
          .fn()
          .mockReturnValueOnce(of({ releases: [], queries: ['Jane Doe 24.03.15'] }))
          .mockReturnValue(
            of({
              releases: [
                prowlarrRelease('mine', {
                  title: 'OnlyFans.Jane.Doe.Clip',
                  match: { strength: 'weak', matched: [] },
                }),
              ],
              queries: ['onlyfans jane doe'],
            }),
          ),
        grabProwlarr: vi.fn(),
      };
      const { fixture, root } = await renderProwlarr(api);
      expect(root.textContent).toContain('Searched for Jane Doe 24.03.15.');

      const input = root.querySelector('.own-search input') as HTMLInputElement;
      input.value = ' onlyfans jane doe ';
      input.form!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();

      expect(api.searchProwlarr).toHaveBeenLastCalledWith(
        'fans-1',
        'FANSDB',
        'onlyfans jane doe',
        [],
      );
      // A typed search shows weak matches too: the scene's details missed them.
      expect(root.textContent).toContain('OnlyFans.Jane.Doe.Clip');
      expect(root.textContent).toContain('Use the scene’s details again');
    });

    it('names Prowlarr when the search fails without a reason', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(throwError(() => ({}))),
        grabProwlarr: vi.fn(),
      };
      const { root } = await renderProwlarr(api);

      expect(root.textContent).toContain('Prowlarr didn’t answer.');
    });

    it('warns about a copy you already have before listing downloads', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(of({ releases: [prowlarrRelease('a')] })),
        grabProwlarr: vi.fn(),
        ownedCopies: vi.fn().mockReturnValue(
          of({
            copies: [
              {
                reason: 'LINKED',
                stashSceneId: '9',
                title: 'Beach Day',
                studio: null,
                date: null,
                path: '/library/beach.mp4',
                imageUrl: null,
                whisparrUrl: null,
              },
            ],
          }),
        ),
      };
      const { fixture, root } = await renderProwlarr(api);

      expect(api.ownedCopies).toHaveBeenCalledWith('fans-1', 'FANSDB');
      expect(root.textContent).toContain('You may already have this');
      expect(root.textContent).toContain('Linked to this scene in Stash');
      expect(root.querySelector('.release .download')).toBeNull();

      (root.querySelector('button.proceed') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(root.textContent).not.toContain('You may already have this');
      expect(root.querySelector('.release .download')).not.toBeNull();
    });

    it('lists downloads as usual when the check fails', async () => {
      const api = {
        search: vi.fn(),
        searchProwlarr: vi.fn().mockReturnValue(of({ releases: [prowlarrRelease('a')] })),
        grabProwlarr: vi.fn(),
        ownedCopies: vi.fn().mockReturnValue(throwError(() => new Error('down'))),
      };
      const { root } = await renderProwlarr(api);

      expect(root.textContent).not.toContain('You may already have this');
      expect(root.querySelector('.release .download')).not.toBeNull();
    });
  });

  it('warns about a copy you already have before picking a Whisparr release', async () => {
    const api = {
      search: vi.fn().mockReturnValue(of({ movieId: 1, releases: [release('a')] })),
      grab: vi.fn(),
      prowlarrStatus: noProwlarr,
      ownedCopies: vi.fn().mockReturnValue(
        of({
          copies: [
            {
              reason: 'FINGERPRINT',
              stashSceneId: '7',
              title: 'Beach Day',
              studio: 'Studio',
              date: '2024-05-01',
              path: '/library/beach.mp4',
              imageUrl: null,
              whisparrUrl: null,
            },
          ],
        }),
      ),
    };
    await TestBed.configureTestingModule({
      imports: [ReleasePickerComponent],
      providers: [
        provideRouter([]),
        { provide: ReleasesApiService, useValue: api },
        { provide: AppNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReleasePickerComponent);
    fixture.componentRef.setInput('stashId', 'abc');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const root = document.body;

    expect(api.ownedCopies).toHaveBeenCalledWith('abc', null);
    expect(root.textContent).toContain('Same file fingerprint');
    expect(root.textContent).toContain('/library/beach.mp4');

    (root.querySelector('button.proceed') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(root.textContent).not.toContain('You may already have this');
  });
});
