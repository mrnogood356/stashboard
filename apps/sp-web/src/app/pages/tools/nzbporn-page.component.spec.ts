import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  NzbpornApiService,
  type NzbpornPage,
  type NzbpornRelease,
  type NzbpornStatus,
} from '../../core/api/nzbporn.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { NzbpornPageComponent } from './nzbporn-page.component';

const release = (id: string, scene = true): NzbpornRelease => ({
  id,
  title: `Site.Release.${id}.XXX.1080p`,
  size: 2 * 1024 ** 3,
  postedAt: '2026-12-21T10:00:00.000Z',
  category: 'XXX > x264',
  scene: scene
    ? {
        title: `Scene ${id}`,
        studio: 'Studio East',
        releaseDate: '2026-01-02',
        performers: ['Jane Doe'],
        images: [`https://cdn/${id}.jpg`],
      }
    : null,
});

const page = (releases: NzbpornRelease[], extra: Partial<NzbpornPage> = {}): NzbpornPage => ({
  releases,
  page: 0,
  hasMore: false,
  previews: 'on',
  previewsError: null,
  ...extra,
});

const ready: NzbpornStatus = {
  nzbporn: true,
  prdb: true,
  client: 'SABnzbd',
  categories: [
    { id: 6000, name: 'Everything' },
    { id: 6040, name: 'x264' },
  ],
};

async function render(status: NzbpornStatus, api: Partial<Record<string, unknown>> = {}) {
  TestBed.resetTestingModule();
  const service = {
    status: vi.fn().mockReturnValue(of(status)),
    releases: vi.fn().mockReturnValue(of(page([release('a'), release('b', false)]))),
    send: vi
      .fn()
      .mockReturnValue(of({ client: 'SABnzbd', category: 'stashboard', broughtIn: true })),
    ...api,
  };
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [NzbpornPageComponent],
    providers: [
      provideRouter([]),
      { provide: NzbpornApiService, useValue: service },
      { provide: AppNotificationsService, useValue: notifications },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(NzbpornPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    root,
    service,
    notifications,
    all: (id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)],
  };
}

describe('NzbpornPageComponent', () => {
  it('lists releases with their scene, and the release name when PRDB can’t tell', async () => {
    const { all, root } = await render(ready);

    const cards = all('nzbporn-release');
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('.name')?.textContent).toContain('Scene a');
    expect(cards[0].textContent).toContain('Studio East');
    expect(cards[0].textContent).toContain('Jane Doe');
    expect(cards[0].textContent).toContain('Site.Release.a.XXX.1080p');
    expect(cards[0].textContent).toContain('2.0 GB');
    expect(cards[0].querySelector('img')?.getAttribute('src')).toBe('https://cdn/a.jpg');
    expect(cards[1].querySelector('.name')?.textContent).toContain('Site.Release.b.XXX.1080p');
    expect(cards[1].querySelector('img')).toBeNull();
    expect(root.querySelector('[data-testid="nzbporn-send"]')?.textContent).toContain(
      'Send to SABnzbd',
    );
  });

  it('sends a release to the download client and says where it goes', async () => {
    const { all, service, notifications, fixture } = await render(ready);

    all('nzbporn-send')[0].click();
    fixture.detectChanges();

    expect(service.send).toHaveBeenCalledWith('a');
    expect(notifications.success).toHaveBeenCalledWith(
      'Sent to SABnzbd',
      'Once it’s done, Finished downloads brings it into your library.',
    );
    expect(all('nzbporn-send')[0].textContent).toContain('Sent');
  });

  it('says why a send failed', async () => {
    const { all, notifications, fixture } = await render(ready, {
      send: vi.fn().mockReturnValue(throwError(() => ({ error: { message: 'Gone.' } }))),
    });

    all('nzbporn-send')[0].click();
    fixture.detectChanges();

    expect(notifications.error).toHaveBeenCalledWith('Couldn’t send it', 'Gone.');
    expect(all('nzbporn-send')[0].textContent).toContain('Send to SABnzbd');
  });

  it('searches from the first page, and loads more after', async () => {
    const releases = vi
      .fn()
      .mockReturnValueOnce(of(page([release('a')], { hasMore: true })))
      .mockReturnValueOnce(of(page([release('b'), release('a')], { page: 1 })))
      .mockReturnValueOnce(of(page([release('c')])));
    const { all, service, fixture, root } = await render(ready, { releases });

    all('nzbporn-more')[0].click();
    fixture.detectChanges();
    expect(service.releases).toHaveBeenLastCalledWith({ query: '', category: 6000, page: 1 });
    // One listed again on the next page shows once.
    expect(all('nzbporn-release')).toHaveLength(2);
    expect(all('nzbporn-more')).toHaveLength(0);

    const input = root.querySelector<HTMLInputElement>('[data-testid="nzbporn-query"]')!;
    input.value = ' becca ';
    input.dispatchEvent(new Event('input'));
    all('nzbporn-search')[0].click();
    fixture.detectChanges();
    expect(service.releases).toHaveBeenLastCalledWith({ query: 'becca', category: 6000, page: 0 });
    expect(all('nzbporn-release')).toHaveLength(1);
  });

  it('drops an older search’s answer that comes after a newer one', async () => {
    const slow = new Subject<NzbpornPage>();
    const releases = vi
      .fn()
      .mockReturnValueOnce(slow)
      .mockReturnValueOnce(of(page([release('new')])));
    const { all, fixture } = await render(ready, { releases });

    all('nzbporn-search')[0].click();
    fixture.detectChanges();
    slow.next(page([release('old')]));
    fixture.detectChanges();

    expect(all('nzbporn-release').map((card) => card.querySelector('.name')?.textContent)).toEqual([
      'Scene new',
    ]);
  });

  it('says what to set up: nzbporn, a download client, PRDB for previews', async () => {
    const unset = await render({ ...ready, nzbporn: false });
    expect(unset.all('nzbporn-not-set-up')).toHaveLength(1);
    expect(unset.service.releases).not.toHaveBeenCalled();

    const noClient = await render(
      { ...ready, client: null },
      { releases: vi.fn().mockReturnValue(of(page([release('a')], { previews: 'not-set-up' }))) },
    );
    expect(noClient.all('nzbporn-no-client')).toHaveLength(1);
    expect(noClient.all('nzbporn-previews-off')).toHaveLength(1);
    expect((noClient.all('nzbporn-send')[0] as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows why previews are missing, and why the list couldn’t load', async () => {
    const failed = await render(ready, {
      releases: vi.fn().mockReturnValue(
        of(
          page([release('a', false)], {
            previews: 'failed',
            previewsError: 'PRDB took too long to answer.',
          }),
        ),
      ),
    });
    expect(failed.all('nzbporn-previews-failed')[0].textContent).toContain(
      'PRDB took too long to answer.',
    );

    const down = await render(ready, {
      releases: vi
        .fn()
        .mockReturnValue(throwError(() => ({ error: { message: 'Couldn’t reach nzbporn.' } }))),
    });
    expect(down.all('nzbporn-error')[0].textContent).toContain('Couldn’t reach nzbporn.');
  });
});
