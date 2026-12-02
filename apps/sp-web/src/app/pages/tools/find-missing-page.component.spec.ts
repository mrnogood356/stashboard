import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  FindMissing,
  FindMissingApiService,
  FindMissingScene,
} from '../../core/api/find-missing.service';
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

async function render(data: FindMissing) {
  const api = {
    status: vi.fn().mockReturnValue(of(data)),
    save: vi.fn().mockReturnValue(of(data)),
    searchNow: vi.fn().mockReturnValue(of(data)),
    grab: vi.fn().mockReturnValue(of(status())),
    skip: vi.fn().mockReturnValue(of(status())),
  };
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [FindMissingPageComponent],
    providers: [
      provideRouter([]),
      { provide: FindMissingApiService, useValue: api },
      { provide: AppNotificationsService, useValue: notifications },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(FindMissingPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, api, notifications };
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
    const { root, api } = await render(status({ found: [match], recent: [match] }));
    const card = root.querySelector('[data-testid="find-missing-match"]');
    expect(card?.textContent).toContain('Studio.Beach.House.1080p');
    expect(card?.textContent).toContain('2.0 GB');
    (root.querySelector('[data-testid="find-missing-grab"]') as HTMLButtonElement).click();
    expect(api.grab).toHaveBeenCalledWith('s1');
    (root.querySelector('[data-testid="find-missing-skip"]') as HTMLButtonElement).click();
    expect(api.skip).toHaveBeenCalledWith('s1');
    // A waiting match isn't listed again under Searched.
    expect(root.querySelectorAll('[data-testid="find-missing-searched"]').length).toBe(0);
  });

  it('shows each search with when it’s next looked for', async () => {
    const { root } = await render(
      status({
        recent: [scene(), scene({ sceneId: 's2', title: 'Gone', nextSearchAt: null })],
      }),
    );
    const rows = root.querySelectorAll('[data-testid="find-missing-searched"]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('next');
    expect(rows[1].textContent).toContain('no longer wanted');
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
