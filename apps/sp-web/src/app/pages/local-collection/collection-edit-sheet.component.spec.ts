import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalLibraryService,
  type LocalPerformer,
  type LocalStudio,
} from '../../core/api/local-library.service';
import { CollectionEditSheetComponent } from './collection-edit-sheet.component';

function performer(overrides: Partial<LocalPerformer> = {}): LocalPerformer {
  return {
    id: 'p1',
    name: 'Ana Rivers',
    disambiguation: null,
    gender: 'FEMALE',
    birthdate: '1990-02-03',
    country: 'US',
    details: 'About Ana',
    favorite: false,
    imageUrl: null,
    sceneCount: 3,
    aliases: ['Annie'],
    urls: ['https://example.com/ana'],
    viewUrl: 'http://stash/performers/p1',
    ...overrides,
  };
}

function studio(overrides: Partial<LocalStudio> = {}): LocalStudio {
  return {
    id: 's1',
    name: 'Harbor',
    favorite: false,
    imageUrl: null,
    sceneCount: 9,
    parent: { id: 's0', name: 'Harbor Group' },
    children: [],
    aliases: [],
    details: null,
    urls: [],
    viewUrl: 'http://stash/studios/s1',
    ...overrides,
  };
}

async function render(entity: LocalPerformer | LocalStudio, library: Record<string, unknown>) {
  await TestBed.configureTestingModule({
    imports: [CollectionEditSheetComponent],
    providers: [{ provide: LocalLibraryService, useValue: library }],
  }).compileComponents();
  const fixture = TestBed.createComponent(CollectionEditSheetComponent);
  fixture.componentRef.setInput('entity', entity);
  fixture.componentRef.setInput('open', true);
  fixture.detectChanges();
  // The form's fields register a beat after they appear.
  await fixture.whenStable();
  const root = () => document.querySelector('[data-testid="collection-edit-sheet"]') as HTMLElement;
  const type = (testId: string, value: string) => {
    const input = root().querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[data-testid="${testId}"]`,
    )!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const click = (testId: string) => {
    root().querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
    fixture.detectChanges();
  };
  const save = () =>
    root().querySelector<HTMLButtonElement>('[data-testid="collection-edit-save"]')!;
  return { fixture, root, type, click, save };
}

describe('CollectionEditSheetComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('fills in the performer as Stash has them', async () => {
    const { root } = await render(performer(), {});

    expect(
      root().querySelector<HTMLInputElement>('[data-testid="collection-edit-name"]')!.value,
    ).toBe('Ana Rivers');
    expect(
      root().querySelector<HTMLTextAreaElement>('[data-testid="collection-edit-aliases"]')!.value,
    ).toBe('Annie');
    expect(
      root().querySelector<HTMLInputElement>('[data-testid="collection-edit-birthdate"]')!.value,
    ).toBe('1990-02-03');
    expect(root().querySelector('h2')?.textContent).toContain('Edit performer');
  });

  it('sends only what changed, clearing a field left empty', async () => {
    const updatePerformer = vi.fn().mockReturnValue(of(performer({ country: null })));
    const { fixture, type, save } = await render(performer(), { updatePerformer });
    const saved = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);

    type('collection-edit-urls', 'https://example.com/ana\nhttps://example.com/ana2');
    const country = document.querySelector<HTMLInputElement>('input[name="country"]')!;
    country.value = '  ';
    country.dispatchEvent(new Event('input'));
    type('collection-edit-image', 'https://example.com/new.jpg');
    save().click();

    expect(updatePerformer).toHaveBeenCalledWith('p1', {
      urls: ['https://example.com/ana', 'https://example.com/ana2'],
      country: null,
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(saved).toHaveBeenCalled();
  });

  it('closes without asking Stash when nothing changed', async () => {
    const updatePerformer = vi.fn();
    const { fixture, save } = await render(performer(), { updatePerformer });
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);

    save().click();

    expect(updatePerformer).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalled();
  });

  it('won’t save without a name, or with a link or picture that isn’t one', async () => {
    const { root, type, save } = await render(performer(), { updatePerformer: vi.fn() });

    type('collection-edit-name', ' ');
    expect(save().disabled).toBe(true);
    expect(root().textContent).toContain('A performer needs a name.');

    type('collection-edit-name', 'Ana');
    type('collection-edit-urls', 'example.com/ana');
    expect(save().disabled).toBe(true);
    expect(root().textContent).toContain('isn’t a link');

    type('collection-edit-urls', '');
    type('collection-edit-image', 'ftp://example.com/a.jpg');
    expect(save().disabled).toBe(true);
    expect(root().textContent).toContain('picture’s address starts with http');
  });

  it('keeps to one link on an older Stash that has room for only one', async () => {
    const updatePerformer = vi.fn();
    const { root, type, save } = await render(performer({ oneLinkOnly: true }), {
      updatePerformer,
    });

    type('collection-edit-urls', 'https://example.com/ana\nhttps://example.com/more');
    expect(save().disabled).toBe(true);
    expect(root().textContent).toContain('This version of Stash keeps only one link.');

    type('collection-edit-urls', 'https://example.com/other');
    expect(save().disabled).toBe(false);
  });

  it('doesn’t show an earlier performer’s failed save on the next one', async () => {
    const saving = new Subject<LocalPerformer>();
    const updatePerformer = vi.fn().mockReturnValue(saving);
    const { fixture, root, type, save } = await render(performer(), { updatePerformer });
    type('collection-edit-name', 'Ana B');
    save().click();
    fixture.detectChanges();
    expect(save().textContent).toContain('Saving…');

    fixture.componentRef.setInput('entity', performer({ id: 'p2', name: 'Bea Lake' }));
    fixture.detectChanges();
    saving.error(new HttpErrorResponse({ status: 500, error: { message: 'Stash is down.' } }));
    fixture.detectChanges();

    expect(root().querySelector('[role="alert"]')).toBeNull();
    expect(save().textContent).toContain('Save');
    expect(save().textContent).not.toContain('Saving');
  });

  it('says what went wrong when Stash refuses, and stays open', async () => {
    const updatePerformer = vi
      .fn()
      .mockReturnValue(
        throwError(
          () => new HttpErrorResponse({ status: 400, error: { message: 'Name already used.' } }),
        ),
      );
    const { fixture, root, type, save } = await render(performer(), { updatePerformer });

    type('collection-edit-name', 'Taken');
    save().click();
    fixture.detectChanges();

    expect(root().querySelector('[role="alert"]')?.textContent).toContain(
      'Couldn’t save that to Stash. Name already used.',
    );
  });

  it('moves a studio under another one found in Stash, but never under itself', async () => {
    vi.useFakeTimers();
    const updateStudio = vi.fn().mockReturnValue(of(studio()));
    const searchPeople = vi.fn().mockReturnValue(
      of({
        performers: [],
        studios: [
          { id: 's1', name: 'Harbor' },
          { id: 's5', name: 'Harbor Pictures' },
        ],
      }),
    );
    const { fixture, root, type, click, save } = await render(studio(), {
      updateStudio,
      searchPeople,
    });
    expect(root().querySelector('[data-testid="collection-edit-parent"]')?.textContent).toContain(
      'Harbor Group',
    );

    click('collection-edit-pick-parent');
    type('collection-edit-parent-search', 'harb');
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    expect(searchPeople).toHaveBeenCalledWith('harb');
    const options = Array.from(
      root().querySelectorAll<HTMLButtonElement>('.people-results button'),
    );
    expect(options.map((button) => button.textContent?.trim())).toEqual(['Harbor Pictures']);
    options[0].click();
    fixture.detectChanges();
    save().click();

    expect(updateStudio).toHaveBeenCalledWith('s1', { parentId: 's5' });
  });

  it('makes a studio top-level', async () => {
    const updateStudio = vi.fn().mockReturnValue(of(studio({ parent: null })));
    const { fixture, root, save } = await render(studio(), { updateStudio });

    Array.from(root().querySelectorAll<HTMLButtonElement>('.picked-row .link-button'))
      .find((button) => button.textContent?.includes('Remove'))!
      .click();
    fixture.detectChanges();
    save().click();

    expect(updateStudio).toHaveBeenCalledWith('s1', { parentId: null });
  });
});
