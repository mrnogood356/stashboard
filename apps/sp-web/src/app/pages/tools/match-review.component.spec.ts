import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizerApiService } from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { MatchReviewComponent } from './match-review.component';

function card(id: string) {
  return {
    scene: {
      id,
      fileName: `file-${id}.mp4`,
      title: null,
      folder: '/data',
      path: `/data/${id}.mp4`,
    },
    match: {
      id: `c${id}`,
      source: 'StashDB',
      title: `Scene ${id}`,
      date: null,
      studio: null,
      performers: [],
      tags: [],
      imageUrl: null,
      confidence: 'likely',
      reasons: [],
    },
    alternatives: [],
    others: 0,
    foundAt: '2026-01-01T00:00:00Z',
  };
}

describe('MatchReviewComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('doesn’t bring back cards a Dismiss batch removed while a reload was on its way', async () => {
    const cards = ['1', '2', '3'].map(card);
    const reload = new Subject<unknown[]>();
    const proposals = vi.fn().mockReturnValueOnce(of(cards)).mockReturnValueOnce(reload);
    const batches = new Subject<{ left: number; sceneIds: string[] }>();
    await TestBed.configureTestingModule({
      imports: [MatchReviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: OrganizerApiService,
          useValue: { proposals, dismissProposals: vi.fn().mockReturnValue(batches) },
        },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MatchReviewComponent);
    fixture.componentRef.setInput('reloadKey', 1);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const shown = () =>
      [...root.querySelectorAll('[aria-label^="Select the match for "]')].map((entry) =>
        entry.getAttribute('aria-label')!.replace('Select the match for ', ''),
      );
    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4', 'file-3.mp4']);

    // Dismiss the first two; a run finishing asks for the list again before
    // the first batch is done, and that list arrives after it.
    [...root.querySelectorAll<HTMLInputElement>('[aria-label^="Select the match for "]')]
      .slice(0, 2)
      .forEach((box) => box.click());
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Dismiss')!.click();
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    batches.next({ left: 1, sceneIds: ['1', '2'] });
    reload.next(cards);
    reload.complete();
    batches.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-3.mp4']);

    // A list asked for after that still shows a card found again for them.
    proposals.mockReturnValueOnce(of([card('1'), card('3')]));
    fixture.componentRef.setInput('reloadKey', 3);
    fixture.detectChanges();
    expect(shown()).toEqual(['file-1.mp4', 'file-3.mp4']);
  });

  it('still shows a new card that the stale reload brought for a dismissed scene', async () => {
    const cards = ['1', '2'].map(card);
    const reload = new Subject<unknown[]>();
    const proposals = vi.fn().mockReturnValueOnce(of(cards)).mockReturnValueOnce(reload);
    const batches = new Subject<{ left: number; sceneIds: string[] }>();
    await TestBed.configureTestingModule({
      imports: [MatchReviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: OrganizerApiService,
          useValue: { proposals, dismissProposals: vi.fn().mockReturnValue(batches) },
        },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MatchReviewComponent);
    fixture.componentRef.setInput('reloadKey', 1);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const shown = () =>
      [...root.querySelectorAll('[aria-label^="Select the match for "]')].map((entry) =>
        entry.getAttribute('aria-label')!.replace('Select the match for ', ''),
      );

    // Dismiss scene 1; a run finds a new card for it and asks for the list
    // before the dismissal is done, and that list arrives after it.
    root.querySelector<HTMLInputElement>('[aria-label="Select the match for file-1.mp4"]')!.click();
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Dismiss')!.click();
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    batches.next({ left: 0, sceneIds: ['1'] });
    batches.complete();
    reload.next([{ ...card('1'), foundAt: '2026-01-02T00:00:00Z' }, card('2')]);
    reload.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
  });

  it('still shows a new card that a reload brought before the Dismiss finished', async () => {
    const cards = ['1', '2'].map(card);
    const reload = new Subject<unknown[]>();
    const proposals = vi.fn().mockReturnValueOnce(of(cards)).mockReturnValueOnce(reload);
    const batches = new Subject<{ left: number; sceneIds: string[] }>();
    await TestBed.configureTestingModule({
      imports: [MatchReviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: OrganizerApiService,
          useValue: { proposals, dismissProposals: vi.fn().mockReturnValue(batches) },
        },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MatchReviewComponent);
    fixture.componentRef.setInput('reloadKey', 1);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const shown = () =>
      [...root.querySelectorAll('[aria-label^="Select the match for "]')].map((entry) =>
        entry.getAttribute('aria-label')!.replace('Select the match for ', ''),
      );

    // Dismiss scene 1; a run finds a new card for it, and that list arrives
    // before the dismissal is done.
    root.querySelector<HTMLInputElement>('[aria-label="Select the match for file-1.mp4"]')!.click();
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Dismiss')!.click();
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    reload.next([{ ...card('1'), foundAt: '2026-01-02T00:00:00Z' }, card('2')]);
    reload.complete();
    fixture.detectChanges();
    batches.next({ left: 0, sceneIds: ['1'] });
    batches.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
  });

  async function setUp(
    proposals: ReturnType<typeof vi.fn>,
    dismissProposals: ReturnType<typeof vi.fn>,
    more: Record<string, unknown> = {},
  ) {
    await TestBed.configureTestingModule({
      imports: [MatchReviewComponent],
      providers: [
        provideRouter([]),
        { provide: OrganizerApiService, useValue: { proposals, dismissProposals, ...more } },
        {
          provide: AppNotificationsService,
          useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MatchReviewComponent);
    fixture.componentRef.setInput('reloadKey', 1);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const box = (file: string) =>
      root.querySelector<HTMLInputElement>(`[aria-label="Select the match for ${file}"]`);
    const shown = () =>
      [...root.querySelectorAll('[aria-label^="Select the match for "]')].map((entry) =>
        entry.getAttribute('aria-label')!.replace('Select the match for ', ''),
      );
    const dismiss = () =>
      [...root.querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Dismiss')!
        .click();
    return { fixture, box, shown, dismiss };
  }

  it('doesn’t bring back an answered card after its replacement was answered too', async () => {
    const newer = { ...card('1'), foundAt: '2026-01-02T00:00:00Z' };
    const slow = new Subject<unknown[]>();
    const proposals = vi
      .fn()
      .mockReturnValueOnce(of([card('1'), card('2')]))
      .mockReturnValueOnce(slow)
      .mockReturnValueOnce(of([newer, card('2')]));
    const dismissProposals = vi.fn().mockReturnValue(of({ left: 0, sceneIds: ['1'] }));
    const { fixture, box, shown, dismiss } = await setUp(proposals, dismissProposals);

    // A list is asked for and is slow; meanwhile the first card is dismissed,
    // a newer card for it shows up, and that one is dismissed too.
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    box('file-1.mp4')!.click();
    fixture.detectChanges();
    dismiss();
    fixture.componentRef.setInput('reloadKey', 3);
    fixture.detectChanges();
    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
    box('file-1.mp4')!.click();
    fixture.detectChanges();
    dismiss();
    fixture.detectChanges();
    slow.next([card('1'), card('2')]);
    slow.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-2.mp4']);
  });

  it('keeps a new card picked when the Dismiss of the card it replaced finishes', async () => {
    const batches = new Subject<{ left: number; sceneIds: string[] }>();
    const proposals = vi
      .fn()
      .mockReturnValueOnce(of([card('1'), card('2')]))
      .mockReturnValueOnce(of([{ ...card('1'), foundAt: '2026-01-02T00:00:00Z' }, card('2')]));
    const { fixture, box, shown, dismiss } = await setUp(
      proposals,
      vi.fn().mockReturnValue(batches),
    );

    box('file-1.mp4')!.click();
    fixture.detectChanges();
    dismiss();
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    if (!box('file-1.mp4')!.checked) {
      box('file-1.mp4')!.click();
      fixture.detectChanges();
    }
    batches.next({ left: 0, sceneIds: ['1'] });
    batches.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
    expect(box('file-1.mp4')!.checked).toBe(true);
  });

  it('doesn’t let an older list hide a card a newer list brought back', async () => {
    const slow = new Subject<unknown[]>();
    const proposals = vi
      .fn()
      .mockReturnValueOnce(of([card('1'), card('2')]))
      .mockReturnValueOnce(slow)
      .mockReturnValueOnce(of([card('1'), card('2')]));
    const saveProposals = vi.fn().mockReturnValue(of({ id: 'run-1' }));
    const { fixture, shown } = await setUp(proposals, vi.fn(), { saveProposals });
    const root = fixture.nativeElement as HTMLElement;

    // A list is asked for and is slow. The first card is saved, but the save
    // fails on the server, and the list asked for after that brings it back.
    fixture.componentRef.setInput('reloadKey', 2);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[aria-label="Save Scene 1 for file-1.mp4"]')!.click();
    fixture.detectChanges();
    expect(shown()).toEqual(['file-2.mp4']);
    fixture.componentRef.setInput('reloadKey', 3);
    fixture.detectChanges();
    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
    slow.next([card('1'), card('2')]);
    slow.complete();
    fixture.detectChanges();

    expect(shown()).toEqual(['file-1.mp4', 'file-2.mp4']);
  });
});
