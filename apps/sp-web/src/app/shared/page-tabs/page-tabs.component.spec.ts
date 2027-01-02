import { FilterRestoreService } from '../../core/navigation/filter-restore.service';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { BROWSE_TABS, PageTabsComponent } from './page-tabs.component';

describe('PageTabsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  const catalogs = {
    options: signal<Array<{ key: string; label: string; browseOnly: boolean }>>([]),
    ensureLoaded: vi.fn(),
  };

  async function render(tabs = BROWSE_TABS, search = true) {
    await TestBed.configureTestingModule({
      imports: [PageTabsComponent],
      providers: [provideRouter([]), { provide: CatalogBrowseService, useValue: catalogs }],
    }).compileComponents();
    const fixture = TestBed.createComponent(PageTabsComponent);
    fixture.componentRef.setInput('title', 'Browse');
    fixture.componentRef.setInput('tabs', tabs);
    fixture.componentRef.setInput('search', search);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows Browse with Search and a link per tab', async () => {
    const root = await render();
    expect(root.querySelector('h1')?.textContent).toBe('Browse');
    expect(root.querySelector('[data-testid="page-tabs-search-input"]')).toBeTruthy();
    const tabs = Array.from(root.querySelectorAll('.page-tab'));
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(['Scenes', 'Performers', 'Studios']);
    expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual([
      '/scenes',
      '/performers',
      '/studios',
    ]);
  });

  it('shows Movies only once ThePornDB is set up', async () => {
    catalogs.options.set([{ key: 'THEPORNDB', label: 'ThePornDB', browseOnly: true }]);
    const root = await render();
    expect(catalogs.ensureLoaded).toHaveBeenCalled();
    const tabs = Array.from(root.querySelectorAll('.page-tab'));
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Scenes',
      'Performers',
      'Studios',
      'Movies',
    ]);
    expect(tabs[3].getAttribute('href')).toBe('/movies');
    catalogs.options.set([]);
  });

  it('searches the tab you are on as you type, and keeps the words across tabs', async () => {
    const root = await render();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const input = root.querySelector('[data-testid="page-tabs-search-input"]') as HTMLInputElement;
    input.value = 'golden';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { q: 'golden' }, replaceUrl: true }),
    );
  });

  async function renderFixture() {
    await TestBed.configureTestingModule({
      imports: [PageTabsComponent],
      providers: [provideRouter([]), { provide: CatalogBrowseService, useValue: catalogs }],
    }).compileComponents();
    const fixture = TestBed.createComponent(PageTabsComponent);
    fixture.componentRef.setInput('title', 'Browse');
    fixture.componentRef.setInput('tabs', BROWSE_TABS);
    fixture.componentRef.setInput('search', true);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector('[data-testid="page-tabs-search-input"]') as HTMLInputElement;
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { fixture, root, input, type };
  }

  it('carries the words typed to the other tabs before the search runs', async () => {
    vi.useFakeTimers();
    try {
      const { root, type } = await renderFixture();
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      type('golden');
      const performers = root.querySelector('[data-testid="browse-tab-performers"]');
      expect(performers?.getAttribute('href')).toContain('q=golden');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a Clear is not undone by typing that was still waiting', async () => {
    vi.useFakeTimers();
    try {
      const { root, type, fixture } = await renderFixture();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      type('golden');
      fixture.detectChanges();
      (root.querySelector('.page-tabs-search button') as HTMLButtonElement).click();
      vi.advanceTimersByTime(1000);
      // The search waiting for "golden" never runs, and the tabs carry no words.
      const searched = navigate.mock.calls.map(
        (call) => (call[1] as { queryParams: unknown }).queryParams,
      );
      expect(searched).not.toContainEqual({ q: 'golden' });
      fixture.detectChanges();
      expect(
        root.querySelector('[data-testid="browse-tab-performers"]')?.getAttribute('href'),
      ).not.toContain('q=');
    } finally {
      vi.useRealTimers();
    }
  });

  it('typing still waiting doesn’t replace words put in the address from elsewhere', async () => {
    vi.useFakeTimers();
    try {
      const { type, fixture } = await renderFixture();
      const router = TestBed.inject(Router);
      type('golden');
      // A saved filter put back, say, before the typing was searched.
      await router.navigateByUrl('/?q=beach');
      fixture.detectChanges();
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      vi.advanceTimersByTime(1000);

      expect(navigate).not.toHaveBeenCalled();
      expect(router.url).toBe('/?q=beach');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a saved filter with the same words still drops typing that was waiting', async () => {
    vi.useFakeTimers();
    try {
      const { type, fixture, input } = await renderFixture();
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/?q=beach');
      fixture.detectChanges();
      type('golden');
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      TestBed.inject(FilterRestoreService).restored();
      fixture.detectChanges();
      await fixture.whenStable();
      vi.advanceTimersByTime(1000);

      expect(navigate).not.toHaveBeenCalled();
      expect(input.value).toBe('beach');
    } finally {
      vi.useRealTimers();
    }
  });

  it('searches the same words again after a Clear', async () => {
    const { type } = await renderFixture();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    const pause = () => new Promise((resolve) => setTimeout(resolve, 400));
    type('golden');
    await pause();
    type('');
    await pause();
    type('golden');
    await pause();
    const searched = navigate.mock.calls.map(
      (call) => (call[1] as { queryParams: unknown }).queryParams,
    );
    expect(searched).toEqual([{ q: 'golden' }, { q: null }, { q: 'golden' }]);
  });

  it('keeps a space typed after a word once the search runs', async () => {
    const { input, type, fixture } = await renderFixture();
    const pause = () => new Promise((resolve) => setTimeout(resolve, 400));
    type('golden ');
    await pause();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/?q=golden');
    expect(input.value).toBe('golden ');
  });

  it('still shows the words a Back or a link brings', async () => {
    const { input, type, fixture } = await renderFixture();
    const router = TestBed.inject(Router);
    type('golden ');
    await router.navigateByUrl('/?q=beach');
    fixture.detectChanges();
    expect(input.value).toBe('beach');
  });

  it('keeps words still being typed when only another filter changes', async () => {
    const { input, type, fixture } = await renderFixture();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/?q=golden');
    fixture.detectChanges();
    type('golden villa');
    await router.navigateByUrl('/?q=golden&lib=1');
    fixture.detectChanges();
    expect(input.value).toBe('golden villa');
  });
});
