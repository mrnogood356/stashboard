import { TestBed } from '@angular/core/testing';
import { ViewSwitchComponent } from './view-switch.component';
import { readListView, saveListView } from './view-switch';

describe('list views', () => {
  afterEach(() => {
    localStorage.removeItem('stashboard.listView.test');
    vi.restoreAllMocks();
  });

  it('remembers the view per page, and falls back for anything else', () => {
    expect(readListView('test')).toBe('grid');
    expect(readListView('test', 'compact')).toBe('compact');

    saveListView('test', 'list');
    expect(readListView('test')).toBe('list');

    localStorage.setItem('stashboard.listView.test', 'mosaic');
    expect(readListView('test')).toBe('grid');
  });

  it('keeps working when the browser won’t store anything', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(() => saveListView('test', 'list')).not.toThrow();
    expect(readListView('test', 'compact')).toBe('compact');
  });

  it('marks the picked view and says when another is picked', async () => {
    await TestBed.configureTestingModule({ imports: [ViewSwitchComponent] }).compileComponents();
    const fixture = TestBed.createComponent(ViewSwitchComponent);
    fixture.componentInstance.view = 'grid';
    const picked: string[] = [];
    fixture.componentInstance.viewChange.subscribe((view) => picked.push(view));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="view-grid"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
    (root.querySelector('[data-testid="view-grid"]') as HTMLButtonElement).click();
    (root.querySelector('[data-testid="view-list"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(picked).toEqual(['list']);
    expect(root.querySelector('[data-testid="view-list"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});
