import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  DuplicateGroup,
  DuplicateScene,
  LocalLibraryService,
} from '../../core/api/local-library.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { DuplicatesPageComponent } from './duplicates-page.component';

function scene(id: string, height: number, size = 2 * 1024 * 1024 * 1024): DuplicateScene {
  return {
    id,
    title: `Scene ${id}`,
    date: null,
    studio: null,
    playCount: 0,
    organized: false,
    imageUrl: null,
    file: {
      path: `/data/${id}.mp4`,
      basename: `${id}.mp4`,
      size,
      width: Math.round((height * 16) / 9),
      height,
      duration: 125,
      videoCodec: 'hevc',
      bitRate: 8_000_000,
      frameRate: 30,
    },
  };
}

async function render(library: Record<string, unknown>) {
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [DuplicatesPageComponent],
    providers: [
      provideRouter([]),
      {
        provide: LocalLibraryService,
        useValue: {
          ignoredDuplicates: () => of({ count: 0 }),
          ignoreDuplicates: vi.fn(() => of(undefined)),
          clearIgnoredDuplicates: vi.fn(() => of(undefined)),
          ...library,
        },
      },
      { provide: AppNotificationsService, useValue: notifications },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(DuplicatesPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, notifications };
}

/** The delete runs one copy at a time; let it finish. */
async function settle(fixture: { detectChanges(): void }): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
  fixture.detectChanges();
}

/** Looks in the whole page too: the confirmation sheet sits at the end of it. */
function button(root: HTMLElement, text: string): HTMLButtonElement {
  const scope = root.isConnected ? document.body : root;
  return Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((entry) =>
    entry.textContent?.includes(text),
  )!;
}

describe('DuplicatesPageComponent', () => {
  it('asks for exact matches first and shows each copy with its details', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 2160), scene('b', 720, 300 * 1024 * 1024)] },
    ];
    const library = { duplicates: vi.fn().mockReturnValue(of(groups)), deleteScene: vi.fn() };
    const { root } = await render(library);

    expect(library.duplicates).toHaveBeenCalledWith('exact');
    expect(root.textContent).toContain('1 set of copies');
    const [best, other] = Array.from(root.querySelectorAll('.copy'));
    expect(best.classList).toContain('best');
    expect(best.textContent).toContain('Best copy');
    expect(best.textContent).toContain('Keep this one');
    expect(best.textContent).toContain('4K');
    expect(best.textContent).toContain('2.0 GB');
    expect(best.textContent).toContain('8.0 Mbps');
    expect(best.textContent).toContain('2:05');
    expect(best.textContent).toContain('HEVC');
    expect(best.querySelector('button')).toBeNull();
    expect(other.textContent).toContain('720p');
    expect(other.textContent).toContain('300 MB');
    expect(other.textContent).toContain('Remove this copy');
  });

  it('asks again when another accuracy is picked', async () => {
    const library = { duplicates: vi.fn().mockReturnValue(of([])), deleteScene: vi.fn() };
    const { fixture, root } = await render(library);

    expect(root.textContent).toContain('No duplicates found.');
    button(root, 'Very close').click();
    fixture.detectChanges();
    expect(library.duplicates).toHaveBeenLastCalledWith('high');
    expect(button(root, 'Very close').getAttribute('aria-selected')).toBe('true');

    // Picking the same one again doesn't ask twice.
    button(root, 'Very close').click();
    expect(library.duplicates).toHaveBeenCalledTimes(2);
  });

  it('shows an error when Stash cannot be asked', async () => {
    const library = {
      duplicates: vi.fn().mockReturnValue(throwError(() => new Error('down'))),
      deleteScene: vi.fn(),
    };
    const { root } = await render(library);

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't ask Stash for duplicates",
    );
    expect(root.textContent).not.toContain('No duplicates found.');
  });

  it('can remove a copy from Stash only and keeps the set while two copies are left', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), scene('c', 480)] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root, notifications } = await render(library);

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[1].click();
    fixture.detectChanges();
    expect(document.querySelector('.sheet')?.textContent).toContain('c.mp4');
    button(root, 'Remove from Stash only').click();
    await settle(fixture);

    expect(library.deleteScene).toHaveBeenCalledWith('c', false, false, 'a');
    expect(notifications.success).toHaveBeenCalledWith(
      'Removed from Stash',
      'The file was left on disk.',
    );
    expect(document.querySelector('.sheet')).toBeNull();
    expect(Array.from(root.querySelectorAll('.copy-title')).map((el) => el.textContent)).toEqual([
      'Scene a',
      'Scene b',
    ]);
  });

  it('lets you keep another copy, so the best one can be removed', async () => {
    const groups: DuplicateGroup[] = [
      {
        suggestedKeepId: 'a',
        keepReason: 'Highest resolution.',
        scenes: [scene('a', 2160), scene('b', 1080), scene('c', 720)],
      },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root } = await render(library);

    root
      .querySelectorAll<HTMLButtonElement>('.copy')[1]
      .querySelector<HTMLButtonElement>('[data-testid="keep-instead"]')!
      .click();
    fixture.detectChanges();
    const [best, picked] = Array.from(root.querySelectorAll('.copy'));
    // Still marked the best, but no longer kept: it can be removed now.
    expect(best.textContent).toContain('Best copy');
    expect(best.textContent).toContain('Remove this copy');
    expect(picked.classList).toContain('best');
    expect(picked.textContent).toContain('Your pick over the best copy');
    expect(picked.querySelector('button')).toBeNull();

    // Removing the rest keeps your pick, and carries details over to it.
    root.querySelector<HTMLButtonElement>('[data-testid="remove-extras"]')!.click();
    fixture.detectChanges();
    button(root, 'Remove from Stash only').click();
    await settle(fixture);
    expect(library.deleteScene.mock.calls).toEqual([
      ['a', false, false, 'b'],
      ['c', false, false, 'b'],
    ]);
  });

  it('cancel closes the sheet without removing anything', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720)] },
    ];
    const library = { duplicates: vi.fn().mockReturnValue(of(groups)), deleteScene: vi.fn() };
    const { fixture, root } = await render(library);

    root.querySelector<HTMLButtonElement>('.copy .btn.danger')!.click();
    fixture.detectChanges();
    button(root, 'Cancel').click();
    fixture.detectChanges();

    expect(document.querySelector('.sheet')).toBeNull();
    expect(library.deleteScene).not.toHaveBeenCalled();
    expect(root.querySelectorAll('.copy').length).toBe(2);
  });

  it('keeps the copy and says so when the delete fails', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720)] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(throwError(() => new Error('nope'))),
    };
    const { fixture, root, notifications } = await render(library);

    root.querySelector<HTMLButtonElement>('.copy .btn.danger')!.click();
    fixture.detectChanges();
    button(root, 'Delete the file from disk').click();
    await settle(fixture);

    expect(library.deleteScene).toHaveBeenCalledWith('b', true, true, 'a');
    expect(notifications.error).toHaveBeenCalledWith(
      "Couldn't delete that scene",
      expect.any(String),
    );
    expect(notifications.success).not.toHaveBeenCalled();
    expect(root.querySelectorAll('.copy').length).toBe(2);
    // The sheet stays open and usable so the user can try again.
    expect(button(root, 'Delete the file from disk').disabled).toBe(false);
  });

  it('asks again when a list asked for before a delete answers after it', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), scene('c', 480)] },
    ];
    const late = new Subject<DuplicateGroup[]>();
    const deleted = new Subject<void>();
    const library = {
      duplicates: vi
        .fn()
        .mockReturnValueOnce(of(groups))
        .mockReturnValueOnce(late)
        .mockReturnValue(of([{ ...groups[0], scenes: groups[0].scenes.slice(0, 2) }])),
      deleteScene: vi.fn().mockReturnValue(deleted),
    };
    const { fixture, root } = await render(library);

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[1].click();
    fixture.detectChanges();
    button(root, 'Remove from Stash only').click();
    // Another accuracy picked while the delete is on its way.
    (fixture.componentInstance as any).setAccuracy('high');
    late.next(groups);
    deleted.next();
    deleted.complete();
    await settle(fixture);

    expect(library.duplicates).toHaveBeenCalledTimes(3);
    expect(Array.from(root.querySelectorAll('.copy-title')).map((el) => el.textContent)).toEqual([
      'Scene a',
      'Scene b',
    ]);
  });

  it('removes every copy but the best in a set, or in every set, one at a time', async () => {
    const groups: DuplicateGroup[] = [
      {
        suggestedKeepId: 'a',
        keepReason: 'Highest resolution.',
        scenes: [scene('a', 1080), scene('b', 720), scene('c', 480)],
      },
      { suggestedKeepId: 'd', scenes: [scene('d', 1080), scene('e', 720)] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root, notifications } = await render(library);
    expect(root.textContent).toContain('Highest resolution.');

    root.querySelector<HTMLButtonElement>('[data-testid="remove-all-extras"]')!.click();
    fixture.detectChanges();
    expect(document.querySelector('.sheet h2')?.textContent).toContain('Remove 3 copies?');
    button(root, 'Remove from Stash only').click();
    await settle(fixture);

    expect(library.deleteScene.mock.calls.map((call) => call[0])).toEqual(['b', 'c', 'e']);
    expect(notifications.success).toHaveBeenCalledWith(
      'Removed from Stash',
      '3 copies removed, files left on disk.',
    );
    expect(root.querySelectorAll('.copy').length).toBe(0);
  });

  it('only offers removing every extra copy at once for exact matches', async () => {
    const scene = (id: string) => ({
      id,
      title: id,
      date: null,
      imageUrl: null,
      studio: null,
      playCount: 0,
      organized: false,
      file: null,
    });
    const groups = [
      { suggestedKeepId: 'a', scenes: [scene('a'), scene('b')] },
      { suggestedKeepId: 'c', scenes: [scene('c'), scene('d')] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root } = await render(library);
    expect(root.querySelector('[data-testid="remove-all-extras"]')).not.toBeNull();
    button(root, 'Close').click();
    await settle(fixture);
    // A looser match can pair two different scenes: set by set only.
    expect(root.querySelector('[data-testid="remove-all-extras"]')).toBeNull();
    expect(root.querySelector('[data-testid="check-each-set"]')).not.toBeNull();
  });

  it('stops at the first copy that fails and keeps the rest to try again', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), scene('c', 480)] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi
        .fn()
        .mockReturnValueOnce(of(undefined))
        .mockReturnValueOnce(throwError(() => new Error('nope'))),
    };
    const { fixture, root } = await render(library);

    root.querySelector<HTMLButtonElement>('[data-testid="remove-extras"]')!.click();
    fixture.detectChanges();
    button(root, 'Delete the files from disk').click();
    await settle(fixture);

    expect(document.querySelector('.sheet h2')?.textContent).toContain('Remove this copy?');
    expect(document.querySelector('.sheet')?.textContent).toContain('c.mp4');
  });

  it('deletes only the copy’s own file from a scene with more than one file', async () => {
    const multi = {
      ...scene('c', 480),
      fileCount: 2,
      fileMatched: true,
      // The copy of the kept one is its second file, not the one shown.
      filesNear: [
        { path: '/data/c.mp4', scenes: [] },
        { path: '/data/c-copy.mp4', scenes: ['a'] },
      ],
    };
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), multi] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root, notifications } = await render(library);

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[1].click();
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="multi-file-note"]')?.textContent).toContain(
      'deletes only c-copy.mp4',
    );
    button(root, 'Delete the file from disk').click();
    await settle(fixture);
    // Its own file only, and nothing carried over: the scene stays.
    expect(library.deleteScene.mock.calls).toEqual([
      ['c', true, true, undefined, '/data/c-copy.mp4'],
    ]);
    expect(notifications.success).toHaveBeenCalledWith(
      'Deleted',
      'c-copy.mp4 was deleted; the scene keeps its other files.',
    );
    // The scene stays and may still be a copy, so the list is asked for again.
    expect(library.duplicates).toHaveBeenCalledTimes(2);
  });

  it('deletes a scene whose files are all copies of the kept one', async () => {
    // Two files, both the same video as the one kept.
    const multi = {
      ...scene('c', 480),
      fileCount: 2,
      fileMatched: false,
      filesNear: [
        { path: '/data/c.mp4', scenes: ['a'] },
        { path: '/data/c-720.mp4', scenes: ['a'] },
      ],
    };
    const groups: DuplicateGroup[] = [{ suggestedKeepId: 'a', scenes: [scene('a', 1080), multi] }];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root, notifications } = await render(library);

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[0].click();
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="multi-file-note"]')?.textContent).toContain(
      'every one is a copy of the kept one',
    );
    button(root, 'Delete the file from disk').click();
    await settle(fixture);
    // The whole scene, with its details carried to the kept one.
    expect(library.deleteScene.mock.calls).toEqual([
      ['c', true, false, 'a', undefined, ['/data/c.mp4', '/data/c-720.mp4']],
    ]);
    expect(notifications.success).toHaveBeenCalledWith(
      'Deleted',
      'Scene c and its 2 files were deleted.',
    );
  });

  it('loads the list again when the scene’s files changed since it was loaded', async () => {
    const multi = {
      ...scene('c', 480),
      fileCount: 2,
      fileMatched: false,
      filesNear: [
        { path: '/data/c.mp4', scenes: ['a'] },
        { path: '/data/c-720.mp4', scenes: ['a'] },
      ],
    };
    const groups: DuplicateGroup[] = [{ suggestedKeepId: 'a', scenes: [scene('a', 1080), multi] }];
    const message =
      'This scene’s files have changed since the list was loaded, so nothing was deleted. Refresh and try again.';
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi
        .fn()
        .mockReturnValue(
          throwError(
            () => new HttpErrorResponse({ status: 400, error: { statusCode: 400, message } }),
          ),
        ),
    };
    const { fixture, root, notifications } = await render(library);
    const loads = library.duplicates.mock.calls.length;

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[0].click();
    fixture.detectChanges();
    button(root, 'Delete the file from disk').click();
    await settle(fixture);

    // Not "check Stash and try again": the same files would be refused again.
    expect(notifications.error).toHaveBeenCalledWith(
      "Couldn't delete that scene",
      'This scene’s files have changed since the list was loaded, so nothing was deleted. The list has been loaded again, so check it and try again.',
    );
    expect(library.duplicates.mock.calls.length).toBe(loads + 1);
    expect(button(root, 'Delete the file from disk')).toBeUndefined();
  });

  it('says which scenes go whole and which lose one file before removing extras', async () => {
    const whole = {
      ...scene('b', 720),
      fileCount: 2,
      filesNear: [
        { path: '/data/b.mp4', scenes: ['a'] },
        { path: '/data/b-720.mp4', scenes: ['a'] },
      ],
    };
    const oneFile = {
      ...scene('c', 480),
      fileCount: 2,
      filesNear: [
        { path: '/data/c.mp4', scenes: ['a'] },
        { path: '/data/other.mp4', scenes: [] },
      ],
    };
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), whole, oneFile] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root } = await render(library);

    root.querySelector<HTMLButtonElement>('[data-testid="remove-extras"]')!.click();
    fixture.detectChanges();
    const note = document.querySelector('[data-testid="multi-file-note"]')?.textContent ?? '';
    expect(note).toContain('For 1, deleting from disk deletes only the copy’s own file');
    expect(note).toContain('For 1, every file is a copy of the kept one');
  });

  it('never deletes from disk a file that isn’t a copy of the kept one', async () => {
    // Its file matches b, but a is the one kept.
    const multi = {
      ...scene('c', 480),
      fileCount: 2,
      fileMatched: true,
      filesNear: [
        { path: '/data/c.mp4', scenes: ['b'] },
        { path: '/data/other.mp4', scenes: [] },
      ],
    };
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), multi] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root } = await render(library);

    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[1].click();
    fixture.detectChanges();
    expect(button(root, 'Delete the file from disk').disabled).toBe(true);
  });

  it('never deletes from disk a scene with more than one file when the matching one isn’t known', async () => {
    // Which of its files made it a copy isn't known.
    const multi = { ...scene('c', 480), fileCount: 2, fileMatched: false };
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 1080), scene('b', 720), multi] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root, notifications } = await render(library);

    // Only that one: deleting from disk isn't offered.
    root.querySelectorAll<HTMLButtonElement>('.copy .btn.danger')[1].click();
    fixture.detectChanges();
    expect(button(root, 'Delete the file from disk').disabled).toBe(true);
    button(root, 'Cancel').click();
    fixture.detectChanges();

    // With others: they're deleted, it's left in place.
    root.querySelector<HTMLButtonElement>('[data-testid="remove-extras"]')!.click();
    fixture.detectChanges();
    // Told before confirming which are skipped.
    expect(document.querySelector('[data-testid="multi-file-note"]')?.textContent).toContain(
      'For 1 of them',
    );
    button(root, 'Delete the files from disk').click();
    await settle(fixture);
    expect(library.deleteScene.mock.calls).toEqual([['b', true, true, 'a']]);
    expect(notifications.info).toHaveBeenCalledWith('1 left in place', expect.any(String));
  });

  it('hides a set you say isn’t duplicates, and shows hidden sets again', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 2160), scene('b', 720)] },
    ];
    const ignore = vi.fn(() => of(undefined));
    const clear = vi.fn(() => of(undefined));
    await TestBed.configureTestingModule({
      imports: [DuplicatesPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: LocalLibraryService,
          useValue: {
            duplicates: vi.fn().mockReturnValue(of(groups)),
            deleteScene: vi.fn(),
            ignoredDuplicates: () => of({ count: 2 }),
            ignoreDuplicates: ignore,
            clearIgnoredDuplicates: clear,
          },
        },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DuplicatesPageComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="hidden-note"]')?.textContent).toContain('2 sets');

    (root.querySelector('[data-testid="not-duplicates"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(ignore).toHaveBeenCalledWith(['a', 'b']);
    expect(root.querySelectorAll('.group').length).toBe(0);
    expect(root.querySelector('[data-testid="hidden-note"]')?.textContent).toContain('3 sets');

    button(root, 'Show them again').click();
    expect(clear).toHaveBeenCalled();
  });

  it('removes without carrying details over when that’s unticked', async () => {
    const groups: DuplicateGroup[] = [
      { suggestedKeepId: 'a', scenes: [scene('a', 2160), scene('b', 720)] },
    ];
    const library = {
      duplicates: vi.fn().mockReturnValue(of(groups)),
      deleteScene: vi.fn().mockReturnValue(of(undefined)),
    };
    const { fixture, root } = await render(library);
    button(root, 'Remove this copy').click();
    fixture.detectChanges();
    await fixture.whenStable();
    const carry = document.querySelector('input[name="carryOver"]') as HTMLInputElement;
    expect(carry.checked).toBe(true);
    carry.click();
    fixture.detectChanges();
    button(root, 'Remove from Stash only').click();
    await settle(fixture);
    expect(library.deleteScene).toHaveBeenCalledWith('b', false, false, undefined);
  });
});
