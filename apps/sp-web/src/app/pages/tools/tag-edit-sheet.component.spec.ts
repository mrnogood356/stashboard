import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalLibraryService, type LocalTag } from '../../core/api/local-library.service';
import { TagEditSheetComponent } from './tag-edit-sheet.component';

function tag(overrides: Partial<LocalTag> = {}): LocalTag {
  return {
    id: '4',
    name: 'Beach',
    aliases: ['Seaside'],
    description: 'Sand and sea',
    sceneCount: 12,
    parents: [{ id: '1', name: 'Outdoor' }],
    children: [{ id: '9', name: 'Nude beach' }],
    descendantIds: ['9', '12'],
    descriptionSupported: true,
    ...overrides,
  };
}

async function render(library: Record<string, unknown>, value: LocalTag = tag()) {
  await TestBed.configureTestingModule({
    imports: [TagEditSheetComponent],
    providers: [{ provide: LocalLibraryService, useValue: library }],
  }).compileComponents();
  const fixture = TestBed.createComponent(TagEditSheetComponent);
  fixture.componentRef.setInput('tag', value);
  fixture.componentRef.setInput('open', true);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = () => document.querySelector('[data-testid="tag-edit-sheet"]') as HTMLElement;
  const type = (testId: string, text: string) => {
    const input = root().querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[data-testid="${testId}"]`,
    )!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const save = () => root().querySelector<HTMLButtonElement>('[data-testid="tag-edit-save"]')!;
  return { fixture, root, type, save };
}

describe('TagEditSheetComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('sends only what changed', async () => {
    const updateTag = vi.fn().mockReturnValue(of(tag()));
    const { type, save } = await render({ updateTag });

    type('tag-edit-aliases', 'Seaside\nShore\nShore');
    save().click();

    expect(updateTag).toHaveBeenCalledWith('4', { aliases: ['Seaside', 'Shore'] });
  });

  it('takes it out from under a tag, and won’t offer itself or a tag under it as a parent', async () => {
    vi.useFakeTimers();
    const updateTag = vi.fn().mockReturnValue(of(tag({ parents: [] })));
    const searchTags = vi.fn().mockReturnValue(
      of([
        { id: '4', name: 'Beach' },
        { id: '9', name: 'Nude beach' },
        // Under Nude beach, so under Beach too.
        { id: '12', name: 'Nude beach at night' },
        { id: '2', name: 'Summer' },
      ]),
    );
    const { fixture, root, type, save } = await render({ updateTag, searchTags });

    root()
      .querySelector<HTMLButtonElement>('[aria-label="Take it out from under Outdoor"]')!
      .click();
    root().querySelector<HTMLButtonElement>('[data-testid="tag-edit-add-parent"]')!.click();
    fixture.detectChanges();
    type('tag-edit-parent-search', 'sum');
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    const options = Array.from(
      root().querySelectorAll<HTMLButtonElement>('.people-results button'),
    );
    expect(options.map((option) => option.textContent?.trim())).toEqual(['Summer']);
    options[0].click();
    fixture.detectChanges();
    save().click();

    expect(updateTag).toHaveBeenCalledWith('4', { parentIds: ['2'] });
  });

  it('has no Description on a Stash without tag descriptions, and never sends one', async () => {
    const updateTag = vi.fn().mockReturnValue(of(tag()));
    const { root, type, save } = await render(
      { updateTag },
      tag({ description: null, descriptionSupported: false }),
    );

    expect(root().querySelector('textarea[name="description"]')).toBeNull();
    expect(root().textContent).not.toContain('Description');
    type('tag-edit-name', 'Beaches');
    save().click();

    expect(updateTag).toHaveBeenCalledWith('4', { name: 'Beaches' });
  });

  it('finds a parent by a one-letter name', async () => {
    vi.useFakeTimers();
    const searchTags = vi.fn().mockReturnValue(of([{ id: '7', name: 'X' }]));
    const { fixture, root, type } = await render({ searchTags });

    root().querySelector<HTMLButtonElement>('[data-testid="tag-edit-add-parent"]')!.click();
    fixture.detectChanges();
    type('tag-edit-parent-search', 'x');
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    expect(searchTags).toHaveBeenCalledWith('x');
  });

  it('won’t save without a name, and says why Stash refused', async () => {
    const updateTag = vi.fn().mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { message: 'Nude beach is under this tag, so it can’t be above it too.' },
          }),
      ),
    );
    const { fixture, root, type, save } = await render({ updateTag });

    type('tag-edit-name', '  ');
    expect(save().disabled).toBe(true);
    expect(root().textContent).toContain('A tag needs a name.');

    type('tag-edit-name', 'Beaches');
    save().click();
    fixture.detectChanges();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(
      'Couldn’t save that to Stash. Nude beach is under this tag',
    );
  });
});
