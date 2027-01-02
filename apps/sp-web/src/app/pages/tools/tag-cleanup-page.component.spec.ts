import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalLibraryService, SimilarTagGroup } from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { TagCleanupPageComponent } from './tag-cleanup-page.component';

const GROUPS: SimilarTagGroup[] = [
  {
    keepId: '2',
    tags: [
      { id: '2', name: 'blondes', aliases: [], sceneCount: 300 },
      { id: '1', name: 'Blonde', aliases: [], sceneCount: 40 },
      { id: '3', name: 'BLONDE', aliases: [], sceneCount: 1 },
    ],
  },
];

async function render(library: Record<string, unknown>) {
  TestBed.resetTestingModule();
  const notifications = { success: vi.fn(), error: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [TagCleanupPageComponent],
    providers: [
      provideRouter([]),
      { provide: LocalLibraryService, useValue: library },
      { provide: AppNotificationsService, useValue: notifications },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(TagCleanupPageComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, notifications };
}

describe('TagCleanupPageComponent', () => {
  afterEach(() => vi.useRealTimers());

  it('finds a tag, opens it as Stash has it, and saves a new name', async () => {
    vi.useFakeTimers();
    const tag = {
      id: '4',
      name: 'Beach',
      aliases: [],
      description: null,
      sceneCount: 12,
      parents: [],
      children: [],
      descendantIds: [],
      descriptionSupported: true,
    };
    const library = {
      similarTags: vi.fn(() => of([])),
      searchTags: vi.fn(() => of([{ id: '4', name: 'Beach' }])),
      tag: vi.fn(() => of(tag)),
      updateTag: vi.fn(() => of({ ...tag, name: 'Beaches' })),
    };
    const { fixture, root, notifications } = await render(library);

    const find = root.querySelector<HTMLInputElement>('[data-testid="tag-find"]')!;
    find.value = 'bea';
    find.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    expect(library.searchTags).toHaveBeenCalledWith('bea');
    root.querySelector<HTMLButtonElement>('[data-testid="tag-find-result"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(library.tag).toHaveBeenCalledWith('4');

    const sheet = document.querySelector('[data-testid="tag-edit-sheet"]') as HTMLElement;
    const name = sheet.querySelector<HTMLInputElement>('[data-testid="tag-edit-name"]')!;
    name.value = 'Beaches';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="tag-edit-save"]')!.click();
    fixture.detectChanges();

    expect(library.updateTag).toHaveBeenCalledWith('4', { name: 'Beaches' });
    expect(notifications.success).toHaveBeenCalledWith('Saved', 'Beaches is saved in Stash.');
    expect(root.querySelector('[data-testid="tag-find-result"]')?.textContent).toContain('Beaches');
    expect(document.querySelector('[data-testid="tag-edit-sheet"]')).toBeNull();
    // Reloaded: a new name can change which tags look alike.
    expect(library.similarTags).toHaveBeenCalledTimes(2);
  });

  it('merges the picked tags into the kept one only after a second tap', async () => {
    const mergeTags = vi.fn().mockReturnValue(of(undefined));
    const { fixture, root, notifications } = await render({
      similarTags: () => of(GROUPS),
      mergeTags,
    });
    const merge = () => root.querySelector<HTMLButtonElement>('[data-testid="merge-tags"]')!;
    expect(merge().textContent).toContain('Merge 2 into blondes');

    // Leave "BLONDE" out of this merge.
    const boxes = root.querySelectorAll<HTMLInputElement>('.fold input');
    boxes[1].click();
    fixture.detectChanges();
    merge().click();
    fixture.detectChanges();
    expect(mergeTags).not.toHaveBeenCalled();
    expect(merge().textContent).toContain('Tap again to merge 1 into blondes');

    merge().click();
    fixture.detectChanges();
    expect(mergeTags).toHaveBeenCalledWith('2', ['1']);
    expect(notifications.success).toHaveBeenCalledWith('Merged', '1 tag merged into blondes.');
    // blondes and BLONDE are still two ways of writing it.
    expect(root.querySelectorAll('.tag-row').length).toBe(2);
  });

  it('asks again before merging after an edit reloads the groups', async () => {
    vi.useFakeTimers();
    const tag = {
      id: '4',
      name: 'Beach',
      aliases: [],
      description: null,
      sceneCount: 12,
      parents: [],
      children: [],
      descendantIds: [],
      descriptionSupported: true,
    };
    const mergeTags = vi.fn().mockReturnValue(of(undefined));
    const { fixture, root } = await render({
      similarTags: () => of(GROUPS),
      mergeTags,
      searchTags: () => of([{ id: '4', name: 'Beach' }]),
      tag: () => of(tag),
      updateTag: () => of({ ...tag, name: 'Beaches' }),
    });
    const merge = () => root.querySelector<HTMLButtonElement>('[data-testid="merge-tags"]')!;
    // Leave "BLONDE" out, then tap Merge once.
    root.querySelectorAll<HTMLInputElement>('.fold input')[1].click();
    fixture.detectChanges();
    merge().click();
    fixture.detectChanges();

    // Edit and save another tag, which reloads the groups.
    const find = root.querySelector<HTMLInputElement>('[data-testid="tag-find"]')!;
    find.value = 'bea';
    find.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="tag-find-result"]')!.click();
    fixture.detectChanges();
    const sheet = document.querySelector('[data-testid="tag-edit-sheet"]') as HTMLElement;
    const name = sheet.querySelector<HTMLInputElement>('[data-testid="tag-edit-name"]')!;
    name.value = 'Beaches';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="tag-edit-save"]')!.click();
    fixture.detectChanges();

    // The old first tap no longer counts, and BLONDE is still left out.
    expect(merge().textContent).toContain('Merge 1 into blondes');
    merge().click();
    fixture.detectChanges();
    expect(mergeTags).not.toHaveBeenCalled();
    merge().click();
    expect(mergeTags).toHaveBeenCalledWith('2', ['1']);
  });

  it('keeps what you left out when an edit adds a tag to the group', async () => {
    vi.useFakeTimers();
    const tag = {
      id: '4',
      name: 'Blond',
      aliases: [],
      description: null,
      sceneCount: 2,
      parents: [],
      children: [],
      descendantIds: [],
      descriptionSupported: true,
    };
    const grown: SimilarTagGroup[] = [
      {
        keepId: '2',
        tags: [...GROUPS[0].tags, { id: '4', name: 'blonde', aliases: [], sceneCount: 2 }],
      },
    ];
    const similarTags = vi.fn().mockReturnValueOnce(of(GROUPS)).mockReturnValue(of(grown));
    const mergeTags = vi.fn().mockReturnValue(of(undefined));
    const { fixture, root } = await render({
      similarTags,
      mergeTags,
      searchTags: () => of([{ id: '4', name: 'Blond' }]),
      tag: () => of(tag),
      updateTag: () => of({ ...tag, name: 'blonde' }),
    });
    const merge = () => root.querySelector<HTMLButtonElement>('[data-testid="merge-tags"]')!;
    // Leave "BLONDE" out.
    root.querySelectorAll<HTMLInputElement>('.fold input')[1].click();
    fixture.detectChanges();

    // Renaming tag 4 brings it into the group.
    const find = root.querySelector<HTMLInputElement>('[data-testid="tag-find"]')!;
    find.value = 'blo';
    find.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="tag-find-result"]')!.click();
    fixture.detectChanges();
    const sheet = document.querySelector('[data-testid="tag-edit-sheet"]') as HTMLElement;
    const name = sheet.querySelector<HTMLInputElement>('[data-testid="tag-edit-name"]')!;
    name.value = 'blonde';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    sheet.querySelector<HTMLButtonElement>('[data-testid="tag-edit-save"]')!.click();
    fixture.detectChanges();

    // BLONDE is still left out, and the new tag starts left out too.
    expect(merge().textContent).toContain('Merge 1 into blondes');
    merge().click();
    fixture.detectChanges();
    merge().click();
    expect(mergeTags).toHaveBeenCalledWith('2', ['1']);
  });

  it('finds a tag by a one-letter name', async () => {
    vi.useFakeTimers();
    const searchTags = vi.fn(() => of([{ id: '7', name: 'X' }]));
    const { fixture, root } = await render({ similarTags: () => of([]), searchTags });

    const find = root.querySelector<HTMLInputElement>('[data-testid="tag-find"]')!;
    find.value = 'x';
    find.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    expect(searchTags).toHaveBeenCalledWith('x');
  });

  it('keeps another tag when picked, and never merges a tag into itself', async () => {
    const mergeTags = vi.fn().mockReturnValue(of(undefined));
    const { fixture, root } = await render({ similarTags: () => of(GROUPS), mergeTags });
    root.querySelectorAll<HTMLInputElement>('.keep input')[1].click();
    fixture.detectChanges();
    const merge = root.querySelector<HTMLButtonElement>('[data-testid="merge-tags"]')!;
    merge.click();
    fixture.detectChanges();
    merge.click();
    expect(mergeTags).toHaveBeenCalledWith('1', ['2', '3']);
  });

  it('keeps the tag you kept as the default after leaving one out', async () => {
    const mergeTags = vi.fn().mockReturnValue(of(undefined));
    const { fixture, root } = await render({ similarTags: () => of(GROUPS), mergeTags });
    // Keep "Blonde" (1), merge "blondes" (2), leave "BLONDE" (3) out.
    root.querySelectorAll<HTMLInputElement>('.keep input')[1].click();
    fixture.detectChanges();
    root.querySelectorAll<HTMLInputElement>('.fold input')[1].click();
    fixture.detectChanges();
    const merge = () => root.querySelector<HTMLButtonElement>('[data-testid="merge-tags"]')!;
    merge().click();
    fixture.detectChanges();
    merge().click();
    fixture.detectChanges();

    expect(mergeTags).toHaveBeenCalledWith('1', ['2']);
    expect(root.querySelector('.tag-row.kept .tag-name')?.textContent).toBe('Blonde');
    // The one left out stays out until ticked.
    expect(merge().disabled).toBe(true);
    root.querySelector<HTMLInputElement>('.fold input')!.click();
    fixture.detectChanges();
    expect(merge().textContent).toContain('Merge 1 into Blonde');
  });

  it('says when there is nothing to merge, or Stash can’t be read', async () => {
    expect((await render({ similarTags: () => of([]) })).root.textContent).toContain(
      'No tags written more than one way',
    );
    expect(
      (await render({ similarTags: () => throwError(() => new Error('x')) })).root.textContent,
    ).toContain('Couldn’t read your tags');
  });
});
