import { FilterRestoreService } from '../../core/navigation/filter-restore.service';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SavedFilter, SavedFiltersApiService } from '../../core/api/saved-filters.service';
import { SavedFiltersComponent } from './saved-filters.component';

const KEYS = ['sort', 'tags', 'tagNames', 'q'];

function filter(overrides: Partial<SavedFilter> = {}): SavedFilter {
  return {
    id: 'f1',
    page: 'browse',
    name: 'Outdoor, newest',
    query: { sort: 'date', tags: 't1', tagNames: 'Outdoor' },
    ...overrides,
  };
}

async function render(
  query: Record<string, string>,
  api: Partial<Record<keyof SavedFiltersApiService, unknown>>,
) {
  const params = new BehaviorSubject(convertToParamMap(query));
  await TestBed.configureTestingModule({
    imports: [SavedFiltersComponent],
    providers: [
      provideRouter([]),
      { provide: SavedFiltersApiService, useValue: api },
      { provide: ActivatedRoute, useValue: { queryParamMap: params } },
    ],
  }).compileComponents();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(SavedFiltersComponent);
  fixture.componentRef.setInput('page', 'browse');
  fixture.componentRef.setInput('keys', KEYS);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const open = async () => {
    root.querySelector<HTMLButtonElement>('[data-testid="saved-filters"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, open, navigate, params };
}

describe('SavedFiltersComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('names the saved filter that’s on now on its chip', async () => {
    const { root } = await render(
      { sort: 'date', tags: 't1', tagNames: 'Outdoor', page: '3' },
      { list: vi.fn().mockReturnValue(of([filter()])) },
    );

    // The page number isn't one of the filters, so it doesn't count.
    expect(root.querySelector('[data-testid="saved-filters"]')?.textContent).toContain(
      'Outdoor, newest',
    );
  });

  it('puts a saved filter back, clearing the filters it doesn’t have', async () => {
    const { root, open, navigate } = await render(
      { q: 'beach', sort: 'title' },
      { list: vi.fn().mockReturnValue(of([filter()])) },
    );
    await open();

    const restored = vi.spyOn(TestBed.inject(FilterRestoreService), 'restored');
    root.querySelector<HTMLButtonElement>('[data-testid="saved-filters-apply"]')!.click();

    // Boxes still waiting to apply typing drop it.
    expect(restored).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith([], {
      relativeTo: expect.anything(),
      queryParams: { sort: 'date', tags: 't1', tagNames: 'Outdoor', q: null },
      queryParamsHandling: 'merge',
    });
  });

  it('saves the filters set now under a name', async () => {
    const save = vi
      .fn()
      .mockReturnValue(of(filter({ id: 'f2', name: 'Beach', query: { q: 'beach' } })));
    const { fixture, root, open } = await render(
      { q: 'beach', page: '2' },
      { list: vi.fn().mockReturnValue(of([])), save },
    );
    await open();

    const name = root.querySelector<HTMLInputElement>('[data-testid="saved-filters-name"]')!;
    name.value = ' Beach ';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="saved-filters-save"]')!.click();
    fixture.detectChanges();

    expect(save).toHaveBeenCalledWith('browse', 'Beach', { q: 'beach' });
    expect(root.querySelector('[data-testid="saved-filters"]')?.textContent).toContain('Beach');
  });

  it('keeps Save off until the saved filters have loaded, so the list can’t undo a save', async () => {
    const list = new Subject<SavedFilter[]>();
    const { fixture, root, open } = await render({ q: 'beach' }, { list: vi.fn(() => list) });
    await open();
    const name = root.querySelector<HTMLInputElement>('[data-testid="saved-filters-name"]')!;
    name.value = 'Beach';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const save = () => root.querySelector<HTMLButtonElement>('[data-testid="saved-filters-save"]')!;
    expect(save().disabled).toBe(true);

    list.next([]);
    fixture.detectChanges();
    expect(save().disabled).toBe(false);
  });

  it('offers no Save when no filter is set', async () => {
    const { root, open } = await render({ page: '2' }, { list: vi.fn().mockReturnValue(of([])) });
    await open();

    expect(root.querySelector('[data-testid="saved-filters-name"]')).toBeNull();
    expect(root.textContent).toContain('Set some filters, then save them here');
  });

  it('deletes a saved filter, and drops one that was already gone', async () => {
    const remove = vi
      .fn()
      .mockReturnValueOnce(of(undefined))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    const { fixture, root, open } = await render(
      {},
      {
        list: vi.fn().mockReturnValue(of([filter(), filter({ id: 'f2', name: 'Gone already' })])),
        remove,
      },
    );
    await open();

    const buttons = () =>
      root.querySelectorAll<HTMLButtonElement>('[data-testid="saved-filters-remove"]');
    buttons()[0].click();
    fixture.detectChanges();
    buttons()[0].click();
    fixture.detectChanges();

    expect(remove.mock.calls.map((call) => call[0])).toEqual(['f1', 'f2']);
    expect(buttons()).toHaveLength(0);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('says what went wrong when saving fails', async () => {
    const save = vi.fn().mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { message: 'You can save up to 50 filters here. Delete one first.' },
          }),
      ),
    );
    const { fixture, root, open } = await render(
      { q: 'x' },
      { list: vi.fn().mockReturnValue(of([])), save },
    );
    await open();
    const name = root.querySelector<HTMLInputElement>('[data-testid="saved-filters-name"]')!;
    name.value = 'One more';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="saved-filters-save"]')!.click();
    fixture.detectChanges();

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'You can save up to 50 filters here.',
    );
  });
});
