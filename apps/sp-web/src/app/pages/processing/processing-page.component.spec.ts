import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DownloadHandoffApiService,
  DropInWatchStatus,
  Processing,
  ProcessingDropIn,
  ProcessingHandoff,
  WhisparrImports,
} from '../../core/api/download-handoff.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { FindMissingApiService } from '../../core/api/find-missing.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ProcessingPageComponent } from './processing-page.component';
import { fileSize, relativeTime } from './processing.format';

const NOW = '2026-10-22T10:00:00.000Z';

function handoff(overrides: Partial<ProcessingHandoff> = {}): ProcessingHandoff {
  return {
    id: 'h1',
    source: 'stashboard',
    sceneId: 'scene-1',
    provider: 'STASHDB',
    releaseTitle: 'Jane.Doe.Beach.Day.1080p',
    status: 'downloading',
    error: null,
    finalPath: null,
    stashSceneId: null,
    matchedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    stage: 'downloading',
    progress: 42,
    timeLeft: '0:05:00',
    detail: null,
    canRetry: false,
    canIgnore: true,
    ...overrides,
  };
}

function dropIn(overrides: Partial<ProcessingDropIn> = {}): ProcessingDropIn {
  return {
    id: 'd1',
    sourcePath: '/downloads/complete/stashboard-downloads/Clip.mp4',
    name: 'Clip.mp4',
    status: 'imported',
    error: null,
    finalPath: '/data/fansdb/Clip.mp4',
    stashSceneId: '88',
    matchedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    canRetry: false,
    ...overrides,
  };
}

function watch(overrides: Partial<DropInWatchStatus> = {}): DropInWatchStatus {
  return {
    state: 'watching',
    reason: null,
    message: null,
    hint: null,
    category: 'stashboard',
    folder: '/mnt/sab/complete/stashboard-downloads',
    sabFolder: '/downloads/complete/stashboard-downloads',
    checking: false,
    lastCheckAt: NOW,
    lastResult: 'No new videos.',
    nextCheckAt: NOW,
    settleSeconds: 45,
    settling: [],
    skipped: [],
    lastError: null,
    ...overrides,
  };
}

function processing(overrides: Partial<Processing> = {}): Processing {
  return {
    handoff: {
      enabled: true,
      sabnzbdReady: true,
      category: 'stashboard',
      sabnzbdUnreachable: false,
    },
    handoffs: [],
    recentHandoffs: [],
    dropIns: { watch: watch(), active: [], recent: [] },
    activeCount: 0,
    problemCount: 0,
    ...overrides,
  };
}

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

async function render(
  data: Processing,
  whisparrImports: WhisparrImports = {
    configured: true,
    whisparrQueueUrl: 'http://whisparr/activity/queue',
    items: [],
    unreachable: false,
  },
) {
  const api = {
    processing: vi.fn().mockReturnValue(of(data)),
    checkDropIns: vi.fn().mockReturnValue(of(data)),
    retryHandoff: vi.fn().mockReturnValue(of(data)),
    retryDropIn: vi.fn().mockReturnValue(of(data)),
    clearHandoff: vi.fn().mockReturnValue(of(processing())),
    clearDropIn: vi.fn().mockReturnValue(of(processing())),
    clearHistory: vi.fn().mockReturnValue(of(processing())),
    whisparrImports: vi.fn().mockReturnValue(of(whisparrImports)),
    importFromWhisparr: vi.fn().mockReturnValue(of({ ...whisparrImports, items: [] })),
    removeFromWhisparr: vi.fn().mockReturnValue(of({ ...whisparrImports, items: [] })),
    ignore: vi.fn().mockReturnValue(of({})),
    reviewHandoff: vi.fn().mockReturnValue(of(processing())),
  };
  const notifications = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  const releaseSearch = { open: vi.fn(), grabbed: new Subject<string>() };
  const findMissing = {
    searchFailed: vi
      .fn()
      .mockReturnValue(
        of({ notice: '1 scene whose download failed is searched again first, one a minute.' }),
      ),
  };
  await TestBed.configureTestingModule({
    imports: [ProcessingPageComponent],
    providers: [
      provideRouter([]),
      { provide: DownloadHandoffApiService, useValue: api },
      { provide: AppNotificationsService, useValue: notifications },
      { provide: ReleaseSearchService, useValue: releaseSearch },
      { provide: FindMissingApiService, useValue: findMissing },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ProcessingPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    fixture,
    root: fixture.nativeElement as HTMLElement,
    api,
    notifications,
    releaseSearch,
    findMissing,
  };
}

describe('ProcessingPageComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('clears one finished download, or the whole history', async () => {
    const { root, api, fixture } = await render(
      processing({
        recentHandoffs: [
          handoff({ id: 'h2', status: 'failed', stage: 'failed', canRetry: true, canClear: true }),
        ],
        dropIns: {
          watch: watch(),
          active: [],
          recent: [dropIn({ canClear: true })],
        },
      }),
    );

    (root.querySelector('[data-testid="clear-handoff"]') as HTMLButtonElement).click();
    expect(api.clearHandoff).toHaveBeenCalledWith('h2');
    fixture.detectChanges();
    // The answer has nothing left, so neither the row nor Clear history shows.
    expect(root.querySelector('[data-testid="recent-handoff"]')).toBeNull();
    expect(root.querySelector('[data-testid="clear-history"]')).toBeNull();
  });

  it('lists downloads waiting in Whisparr, imports one and removes another after asking', async () => {
    const item = {
      queueId: 7,
      downloadId: 'nzo_1',
      title: 'Beach.Day.1080p',
      movieId: 42,
      movieTitle: 'Beach Day',
      state: 'importBlocked',
      status: 'completed',
      messages: ['Not an upgrade'],
      outputPath: null,
      added: NOW,
      canImport: true,
    };
    const { root, api, fixture } = await render(processing(), {
      configured: true,
      whisparrQueueUrl: 'http://whisparr/activity/queue',
      unreachable: false,
      items: [item, { ...item, queueId: 8, movieId: null, movieTitle: null, canImport: false }],
    });

    const rows = root.querySelectorAll('[data-testid="whisparr-import"]');
    expect(rows.length).toBe(2);
    expect(text(rows[0])).toContain('Not an upgrade');
    expect(rows[1].querySelector('[data-testid="whisparr-import-button"]')).toBeNull();
    expect(text(rows[1])).toContain('Manual');

    (rows[0].querySelector('[data-testid="whisparr-import-button"]') as HTMLButtonElement).click();
    expect(api.importFromWhisparr).toHaveBeenCalledWith(7);
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="whisparr-imports"]')).toBeNull();
  });

  it('asks before removing a download from Whisparr', async () => {
    const item = {
      queueId: 8,
      downloadId: 'nzo_2',
      title: 'Unknown.Release',
      movieId: null,
      movieTitle: null,
      state: 'importPending',
      status: 'completed',
      messages: [],
      outputPath: null,
      added: NOW,
      canImport: false,
    };
    const { root, api, fixture } = await render(processing(), {
      configured: true,
      whisparrQueueUrl: null,
      unreachable: false,
      items: [item],
    });
    const remove = root.querySelector(
      '[data-testid="whisparr-remove-button"]',
    ) as HTMLButtonElement;
    remove.click();
    fixture.detectChanges();
    expect(api.removeFromWhisparr).not.toHaveBeenCalled();
    expect(text(remove)).toContain('Tap again');
    remove.click();
    expect(api.removeFromWhisparr).toHaveBeenCalledWith(8, true);
  });

  it('says when a download turned out to be another scene, or may be the wrong one', async () => {
    const { root } = await render(
      processing({
        recentHandoffs: [
          handoff({
            id: 'h1',
            status: 'imported',
            stage: 'done',
            verdict: 'different',
            actualTitle: 'Pool Day',
          }),
          handoff({
            id: 'h2',
            status: 'imported',
            stage: 'done',
            verdict: 'held',
            verdictDetail: 'It runs 8 min where the scene runs 34 min.',
          }),
        ],
      }),
    );
    expect(root.querySelector('[data-testid="wrong-scene"]')?.textContent).toContain('“Pool Day”');
    expect(root.querySelector('[data-testid="wrong-scene"]')?.textContent).toContain(
      'still wanted',
    );
    expect(root.querySelector('[data-testid="held-download"]')?.textContent).toContain('8 min');
  });

  it('marks the scene picture shown when the download’s own file can’t be told', async () => {
    const { root } = await render(
      processing({
        recentHandoffs: [
          handoff({
            id: 'h1',
            status: 'imported',
            stage: 'done',
            verdict: 'unconfirmed',
            review: {
              wanted: {
                id: 'want-1',
                title: 'Beach House',
                imageUrl: null,
                studio: null,
                date: null,
                performers: [],
                duration: null,
              },
              arrived: {
                imageUrl: 'http://img/scene.jpg',
                duration: null,
                resolution: null,
                fileName: null,
              },
              actual: null,
            },
          }),
        ],
      }),
    );
    const arrived = root.querySelector('[data-testid="review-arrived"]');
    expect(arrived?.querySelector('img')?.getAttribute('alt')).toBe(
      'The picture of the Stash scene it landed on',
    );
    expect(text(arrived?.querySelector('[data-testid="review-scene-picture"]'))).toBe(
      'Scene picture',
    );
  });

  it('shows a download that may be the wrong scene beside the scene it was grabbed for', async () => {
    const wanted = {
      id: 'want-1',
      title: 'Beach House',
      imageUrl: 'http://img/wanted.jpg',
      studio: 'Sunny',
      date: '2026-05-01',
      performers: ['Ava', 'Mia'],
      duration: 2040,
    };
    const actual = { ...wanted, id: 'real-1', title: 'Pool Day', imageUrl: 'http://img/pool.jpg' };
    const { root, api, fixture } = await render(
      processing({
        recentHandoffs: [
          handoff({
            id: 'h0',
            status: 'imported',
            stage: 'done',
            verdict: 'unconfirmed',
            review: {
              wanted,
              arrived: { imageUrl: null, duration: null, resolution: null, fileName: null },
              actual: null,
            },
          }),
          handoff({
            id: 'h1',
            status: 'imported',
            stage: 'done',
            verdict: 'different',
            verdictDetail: 'The file is “Pool Day”.',
            review: {
              wanted,
              arrived: {
                imageUrl: 'http://img/frame.jpg',
                duration: 3723,
                resolution: '1080p',
                fileName: 'beach.house.mp4',
              },
              actual,
            },
          }),
          handoff({ id: 'h2', status: 'imported', stage: 'done' }),
        ],
      }),
    );
    const cards = root.querySelectorAll('[data-testid="review-card"]');
    expect(cards.length).toBe(2);
    // The one it caught as a different scene comes first.
    const card = cards[0];
    expect(card.getAttribute('data-verdict')).toBe('different');
    expect(text(card.querySelector('[data-testid="review-wanted"]'))).toContain('Beach House');
    expect(text(card.querySelector('[data-testid="review-wanted"]'))).toContain('34:00');
    expect(text(card.querySelector('[data-testid="review-wanted"]'))).toContain('Ava, Mia');
    const arrived = card.querySelector('[data-testid="review-arrived"]');
    expect(arrived?.querySelector('img')?.getAttribute('src')).toBe('http://img/frame.jpg');
    expect(text(arrived)).toContain('1:02:03');
    expect(text(arrived)).toContain('1080p');
    expect(text(card.querySelector('[data-testid="review-actual"]'))).toContain('Pool Day');
    expect(text(card.querySelector('[data-testid="review-wrong"]'))).toContain('“Pool Day”');
    expect(cards[1].querySelector('[data-testid="review-actual"]')).toBeNull();
    // A frame of the download isn't marked as the scene's picture.
    expect(card.querySelector('[data-testid="review-scene-picture"]')).toBeNull();
    // With no file name to show, the release it grabbed is named instead.
    expect(text(cards[1].querySelector('[data-testid="review-file"]'))).toBe(
      'Jane.Doe.Beach.Day.1080p',
    );

    // A tap shows the whole file name; another trails it off again.
    const file = card.querySelector('[data-testid="review-file"]') as HTMLButtonElement;
    expect(text(file)).toBe('beach.house.mp4');
    expect(file.classList.contains('open')).toBe(false);
    file.click();
    fixture.detectChanges();
    expect(file.classList.contains('open')).toBe(true);
    expect(file.getAttribute('aria-expanded')).toBe('true');
    file.click();
    fixture.detectChanges();
    expect(file.classList.contains('open')).toBe(false);

    (card.querySelector('[data-testid="review-right"]') as HTMLButtonElement).click();
    expect(api.reviewHandoff).toHaveBeenCalledWith('h1', 'right');
    fixture.detectChanges();
  });

  it('drops a refresh that was on its way when an answer is sent', async () => {
    const card = handoff({
      id: 'h1',
      status: 'imported',
      stage: 'done',
      verdict: 'held',
      review: {
        wanted: null,
        arrived: { imageUrl: null, duration: 60, resolution: null, fileName: 'x.mp4' },
        actual: null,
      },
    });
    const { root, api, fixture } = await render(processing({ recentHandoffs: [card] }));
    const pending = new Subject<Processing>();
    api.processing.mockReturnValue(pending);
    // A poll goes out, then the answer comes back first.
    (fixture.componentInstance as unknown as { refresh(): void }).refresh();
    (root.querySelector('[data-testid="review-right"]') as HTMLButtonElement).click();
    // Answering drops the poll that was on its way.
    expect(pending.observed).toBe(false);
    pending.next(processing({ recentHandoffs: [card] }));
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="review-card"]').length).toBe(0);
    expect(api.reviewHandoff).toHaveBeenCalledTimes(1);
  });

  it('doesn’t refresh while an answer is on its way, even when the tab comes back', async () => {
    const card = handoff({
      id: 'h1',
      status: 'imported',
      stage: 'done',
      verdict: 'held',
      review: {
        wanted: null,
        arrived: { imageUrl: null, duration: 60, resolution: null, fileName: 'x.mp4' },
        actual: null,
      },
    });
    const { root, api } = await render(processing({ recentHandoffs: [card] }));
    const answer = new Subject<Processing>();
    api.reviewHandoff.mockReturnValue(answer);
    api.processing.mockClear();
    (root.querySelector('[data-testid="review-right"]') as HTMLButtonElement).click();
    // The tab is visible again: only the answer on its way holds it back.
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.processing).not.toHaveBeenCalled();
    visibility.mockRestore();
    answer.next(processing());
    answer.complete();
  });

  it('asks for nothing more once you left the page, when an answer fails later', async () => {
    const card = handoff({
      id: 'h1',
      status: 'imported',
      stage: 'done',
      verdict: 'held',
      review: {
        wanted: null,
        arrived: { imageUrl: null, duration: 60, resolution: null, fileName: 'x.mp4' },
        actual: null,
      },
    });
    const { root, api, fixture } = await render(processing({ recentHandoffs: [card] }));
    const answer = new Subject<Processing>();
    api.reviewHandoff.mockReturnValue(answer);
    (root.querySelector('[data-testid="review-right"]') as HTMLButtonElement).click();
    api.processing.mockClear();
    fixture.destroy();
    answer.error({ error: { message: 'Stash is down' } });
    expect(api.processing).not.toHaveBeenCalled();
  });

  it('keeps an answered card away when an older snapshot comes back last', async () => {
    const card = (id: string) =>
      handoff({
        id,
        status: 'imported',
        stage: 'done',
        verdict: 'held',
        review: {
          wanted: null,
          arrived: { imageUrl: null, duration: 60, resolution: null, fileName: `${id}.mp4` },
          actual: null,
        },
      });
    const { root, api, fixture } = await render(
      processing({ recentHandoffs: [card('a'), card('b')] }),
    );
    const first = new Subject<Processing>();
    const second = new Subject<Processing>();
    api.reviewHandoff.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const buttons = () =>
      root.querySelectorAll('[data-testid="review-right"]') as NodeListOf<HTMLButtonElement>;
    buttons()[0].click();
    buttons()[1].click();
    // B's answer comes back first, then A's, built before B's was saved.
    second.next(processing({ recentHandoffs: [card('a')] }));
    first.next(processing({ recentHandoffs: [card('b')] }));
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="review-card"]').length).toBe(0);
  });

  it('asks before deleting a wrong download', async () => {
    const { root, api, fixture } = await render(
      processing({
        recentHandoffs: [
          handoff({
            id: 'h1',
            status: 'imported',
            stage: 'done',
            verdict: 'held',
            review: {
              wanted: null,
              arrived: { imageUrl: null, duration: 60, resolution: null, fileName: 'x.mp4' },
              actual: null,
            },
          }),
        ],
      }),
    );
    const remove = root.querySelector('[data-testid="review-delete"]') as HTMLButtonElement;
    remove.click();
    fixture.detectChanges();
    expect(api.reviewHandoff).not.toHaveBeenCalled();
    expect(text(remove)).toContain('Tap again');
    remove.click();
    expect(api.reviewHandoff).toHaveBeenCalledWith('h1', 'wrong-delete');
  });

  it('offers Clear history while there is any', async () => {
    const { root, api } = await render(
      processing({ recentHandoffs: [handoff({ id: 'h2', status: 'imported', stage: 'done' })] }),
    );
    (root.querySelector('[data-testid="clear-history"]') as HTMLButtonElement).click();
    expect(api.clearHistory).toHaveBeenCalled();
  });

  it('shows downloads in SABnzbd with their stage and progress', async () => {
    const { root, api, fixture } = await render(
      processing({
        handoffs: [handoff()],
        recentHandoffs: [
          handoff({
            id: 'h2',
            releaseTitle: 'Other.Release',
            status: 'failed',
            stage: 'failed',
            detail: 'SABnzbd couldn’t download it: Out of retention.',
            progress: null,
            canRetry: true,
            canIgnore: false,
          }),
        ],
      }),
    );

    const item = root.querySelector('[data-testid="handoff"]');
    expect(text(item?.querySelector('.card-title'))).toBe('Jane.Doe.Beach.Day.1080p');
    expect(text(item?.querySelector('.pill'))).toBe('Downloading');
    expect(item?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
    expect(text(item?.querySelector('.meta'))).toBe('42% · 5 min left');
    // The same four steps as Wanted: one done, Downloading current.
    const steps = [...(item?.querySelectorAll('.stage-track li') ?? [])].map((step) =>
      step.getAttribute('data-state'),
    );
    expect(steps).toEqual(['done', 'current', 'todo', 'todo']);

    const failed = root.querySelector('[data-testid="recent-handoff"]');
    expect(text(failed)).toContain('Out of retention');
    (failed?.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.retryHandoff).toHaveBeenCalledWith('h2');

    (item?.querySelector('button') as HTMLButtonElement).click();
    expect(api.ignore).toHaveBeenCalledWith('h1');
  });

  it('says what searching again did when the failed download was gone', async () => {
    const failed = processing({
      recentHandoffs: [
        handoff({
          id: 'h2',
          releaseTitle: 'Other.Release',
          status: 'failed',
          stage: 'failed',
          detail: 'SABnzbd couldn’t download it: Repair failed.',
          progress: null,
          canRetry: true,
          canIgnore: false,
        }),
      ],
    });
    const { root, api, fixture, notifications } = await render(failed);
    api.retryHandoff.mockReturnValue(
      of({ ...failed, notice: 'Searched again and grabbed another release: New.Release.' }),
    );
    (root.querySelector('[data-testid="recent-handoff"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(notifications.success).toHaveBeenCalledWith(
      'Searched again and grabbed another release: New.Release.',
    );

    // Still there to watch again: the usual words.
    api.retryHandoff.mockReturnValue(of(failed));
    (root.querySelector('[data-testid="recent-handoff"] button') as HTMLButtonElement).click();
    expect(notifications.success).toHaveBeenLastCalledWith('Trying “Other.Release” again');
  });

  it('opens Find downloads for a failed download’s scene that isn’t on Wanted', async () => {
    const failed = processing({
      recentHandoffs: [
        handoff({
          id: 'h2',
          sceneId: 'scene-9',
          provider: 'FANSDB',
          releaseTitle: 'Other.Release',
          status: 'failed',
          stage: 'failed',
          detail: 'SABnzbd couldn’t download it: Repair failed.',
          progress: null,
          canRetry: true,
          canIgnore: false,
        }),
      ],
    });
    const { root, api, fixture, notifications, releaseSearch } = await render(failed);
    api.retryHandoff.mockReturnValue(
      of({
        ...failed,
        notice: 'SABnzbd doesn’t have this download any more. Pick another release for the scene.',
        pickRelease: { sceneId: 'scene-9', provider: 'FANSDB' },
      }),
    );
    (root.querySelector('[data-testid="recent-handoff"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(releaseSearch.open).toHaveBeenCalledWith(
      expect.objectContaining({ stashId: 'scene-9', source: 'prowlarr', provider: 'FANSDB' }),
      expect.any(Function),
    );
    expect(notifications.success).toHaveBeenCalledWith(
      'SABnzbd doesn’t have this download any more. Pick another release for the scene.',
    );

    // A release sent from that picker takes its place, even after you've
    // left the page.
    expect(api.clearHandoff).not.toHaveBeenCalled();
    fixture.destroy();
    (releaseSearch.open.mock.calls[0][1] as () => void)();
    expect(api.clearHandoff).toHaveBeenCalledWith('h2');
  });

  it('doesn’t open Find downloads once you’ve left the page', async () => {
    const failed = processing({
      recentHandoffs: [
        handoff({
          id: 'h2',
          sceneId: 'scene-9',
          releaseTitle: 'Other.Release',
          status: 'failed',
          stage: 'failed',
          detail: 'SABnzbd couldn’t download it: Repair failed.',
          progress: null,
          canRetry: true,
          canIgnore: false,
        }),
      ],
    });
    const { root, api, fixture, releaseSearch } = await render(failed);
    const answer = new Subject<Processing>();
    api.retryHandoff.mockReturnValue(answer);
    (root.querySelector('[data-testid="recent-handoff"] button') as HTMLButtonElement).click();
    fixture.destroy();
    answer.next({ ...failed, pickRelease: { sceneId: 'scene-9', provider: null } });
    answer.complete();
    expect(releaseSearch.open).not.toHaveBeenCalled();
  });

  const failedRow = handoff({
    id: 'h2',
    status: 'failed',
    stage: 'failed',
    detail: 'SABnzbd couldn’t download it: Repair failed.',
    progress: null,
    canRetry: true,
    canIgnore: false,
  });

  it('searches every failed download’s scene again from one button', async () => {
    // Offered only when the server counts some the client couldn't download.
    const none = await render(processing({ clientFailed: 0, recentHandoffs: [failedRow] }));
    expect(none.root.querySelector('[data-testid="search-all-failed"]')).toBeNull();
    TestBed.resetTestingModule();

    // Counted whether or not they're among those listed.
    const { root, fixture, findMissing, notifications } = await render(
      processing({ clientFailed: 14, recentHandoffs: [failedRow] }),
    );
    const answer = new Subject<{ notice: string }>();
    findMissing.searchFailed.mockReturnValue(answer);
    const button = root.querySelector('[data-testid="search-all-failed"]') as HTMLButtonElement;
    expect(button.textContent).toContain('Search again for all 14 failed');
    button.click();
    fixture.detectChanges();
    // Once at a time.
    expect(button.disabled).toBe(true);
    button.click();
    expect(findMissing.searchFailed).toHaveBeenCalledTimes(1);
    answer.next({ notice: '14 scenes whose download failed are searched again first.' });
    answer.complete();
    fixture.detectChanges();
    expect(notifications.success).toHaveBeenCalledWith(
      '14 scenes whose download failed are searched again first.',
    );
    expect(button.disabled).toBe(false);
  });

  it('still offers it, uncounted, when the server couldn’t count them', async () => {
    const { root } = await render(processing({ clientFailed: null, recentHandoffs: [failedRow] }));
    const button = root.querySelector('[data-testid="search-all-failed"]') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe('Search again for all failed');
  });

  it('says when searching every failed download again didn’t work', async () => {
    const { root, fixture, findMissing, notifications } = await render(
      processing({ clientFailed: 2, recentHandoffs: [failedRow] }),
    );
    findMissing.searchFailed.mockReturnValue(
      throwError(() => ({ error: { message: 'Find missing is busy.' } })),
    );
    const button = root.querySelector('[data-testid="search-all-failed"]') as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
    expect(notifications.error).toHaveBeenCalledWith(
      'Couldn’t search them again',
      'Find missing is busy.',
    );
    expect(button.disabled).toBe(false);
  });

  it('names NZBGet when it is the download client', async () => {
    const { root } = await render(
      processing({
        handoff: {
          enabled: true,
          sabnzbdReady: true,
          downloadClient: 'NZBGet',
          category: 'stashboard',
          sabnzbdUnreachable: true,
        },
      }),
    );
    expect(text(root.querySelector('#processing-downloads'))).toBe('NZBGet');
    expect(text(root)).toContain('Couldn’t reach NZBGet just now');
    expect(text(root)).not.toContain('SABnzbd');
  });

  it('links downloads Find missing sent to its page in Tools', async () => {
    const { root } = await render(
      processing({
        handoffs: [handoff({ id: 'f1', requestedBy: 'find-missing' }), handoff({ id: 'h1' })],
        recentHandoffs: [
          handoff({
            id: 'f2',
            requestedBy: 'find-missing',
            status: 'imported',
            stage: 'done',
            progress: null,
          }),
        ],
      }),
    );

    const [found, mine] = [...root.querySelectorAll('[data-testid="handoff"]')];
    const tag = found.querySelector('[data-testid="from-find-missing"]');
    expect(text(tag)).toBe('Found by Find missing');
    expect(tag?.getAttribute('href')).toBe('/wanted/find-missing');
    expect(mine.querySelector('[data-testid="from-find-missing"]')).toBeNull();
    const finished = root.querySelector('[data-testid="recent-handoff"]');
    expect(text(finished?.querySelector('[data-testid="from-find-missing"]'))).toBe(
      'Found by Find missing',
    );
  });

  it('labels downloads added in SABnzbd by hand, with the same steps and retry', async () => {
    const { root, api, fixture } = await render(
      processing({
        handoffs: [
          handoff({
            id: 'm1',
            source: 'sabnzbd-manual',
            sceneId: null,
            provider: null,
            releaseTitle: 'Manual.Release',
            status: 'completed',
            stage: 'linking',
            // The download is finished; that's not progress through linking.
            progress: 100,
            timeLeft: null,
            detail: 'Moved to /data/Manual.mkv; waiting for Stash to pick it up and identify it.',
          }),
          handoff(),
        ],
        recentHandoffs: [
          handoff({
            id: 'm2',
            source: 'sabnzbd-manual',
            sceneId: null,
            provider: null,
            releaseTitle: 'Other.Manual',
            status: 'failed',
            stage: 'failed',
            progress: null,
            detail: 'No video file in …',
            canRetry: true,
            canIgnore: false,
          }),
        ],
      }),
    );

    const [manual, sent] = [...root.querySelectorAll('[data-testid="handoff"]')];
    expect(text(manual.querySelector('[data-testid="added-in-sab"]'))).toBe('Added in SABnzbd');
    expect(sent.querySelector('[data-testid="added-in-sab"]')).toBeNull();
    const steps = [...manual.querySelectorAll('.stage-track li')].map((step) =>
      step.getAttribute('data-state'),
    );
    // Waiting for Stash: the third of the same four steps as Wanted.
    expect(steps).toEqual(['done', 'done', 'current', 'todo']);
    expect(manual.querySelector('[role="progressbar"]')).toBeNull();
    expect(text(manual)).toContain('identify it');

    const failed = root.querySelector('[data-testid="recent-handoff"]');
    expect(text(failed?.querySelector('[data-testid="added-in-sab"]'))).toBe('Added in SABnzbd');
    (failed?.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.retryHandoff).toHaveBeenCalledWith('m2');
  });

  it('says why the drop-in folder isn’t watched, with both paths and a link to settings', async () => {
    const { root } = await render(
      processing({
        dropIns: {
          watch: watch({
            state: 'problem',
            reason: 'folder-unreadable',
            message:
              'Stashboard can’t open the drop-in folder /mnt/sab/complete/stashboard-downloads (SABnzbd calls it /downloads/complete/stashboard-downloads): it doesn’t exist inside Stashboard’s container.',
            hint: 'Make sure that folder is mounted into Stashboard’s container.',
          }),
          active: [],
          recent: [],
        },
      }),
    );

    const card = root.querySelector('[data-testid="watch-card"]');
    expect(card?.getAttribute('data-state')).toBe('problem');
    expect(text(card?.querySelector('.watch-state'))).toBe('Can’t watch');
    expect(text(card)).toContain('doesn’t exist inside Stashboard’s container');
    expect(text(card)).toContain('mounted into Stashboard’s container');
    expect(text(card)).toContain('/downloads/complete/stashboard-downloads');
    expect(text(card?.querySelector('[data-testid="watch-folder"]'))).toBe(
      '/mnt/sab/complete/stashboard-downloads',
    );
    expect(card?.querySelector('a[href="/settings/integrations"]')).not.toBeNull();
  });

  it('lists files settling, brought in, failed and left alone', async () => {
    const { root, api, fixture } = await render(
      processing({
        dropIns: {
          watch: watch({
            settling: [
              {
                path: '/mnt/sab/complete/stashboard-downloads/New.mp4',
                name: 'New.mp4',
                size: 1_572_864,
                firstSeenAt: NOW,
                unchangedSince: NOW,
              },
            ],
            skipped: [
              {
                path: '/mnt/sab/complete/stashboard-downloads/Sample.mp4',
                name: 'Sample.mp4',
                reason: 'sample',
                detail: 'Looks like a sample.',
              },
            ],
          }),
          active: [dropIn({ id: 'd3', status: 'placed', name: 'Waiting.mp4' })],
          recent: [
            dropIn(),
            dropIn({
              id: 'd2',
              name: 'Taken.mp4',
              status: 'failed',
              error: 'Something is already at /data/fansdb/Taken.mp4.',
              canRetry: true,
            }),
          ],
        },
      }),
    );

    expect(text(root.querySelector('[data-testid="settling"]'))).toContain('1.5 MB');
    expect(text(root.querySelector('[data-testid="settling"]'))).toContain('45 s');
    expect(text(root.querySelector('[data-testid="drop-in-active"]'))).toContain('Waiting.mp4');
    expect(text(root.querySelector('[data-testid="drop-in-done"]'))).toContain('Clip.mp4');
    expect(text(root.querySelector('[data-testid="skipped"]'))).toContain('Looks like a sample.');
    const failed = root.querySelector('[data-testid="drop-in-failed"]');
    expect(text(failed)).toContain('Something is already at');
    (failed?.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.retryDropIn).toHaveBeenCalledWith('d2');
  });

  it('says how each file you brought in was matched, with a way to match one that wasn’t', async () => {
    const { root } = await render(
      processing({
        recentHandoffs: [
          handoff({
            id: 'h5',
            source: 'sabnzbd-manual',
            status: 'imported',
            stage: 'done',
            stashSceneId: '91',
            matchedBy: 'proposed',
          }),
        ],
        dropIns: {
          watch: watch(),
          active: [],
          recent: [
            dropIn({ id: 'd1', name: 'Known.mp4', matchedBy: 'name' }),
            dropIn({ id: 'd2', name: 'Mystery.mp4', stashSceneId: '89', matchedBy: 'none' }),
          ],
        },
      }),
    );

    const rows = Array.from(root.querySelectorAll('[data-testid="drop-in-done"]'));
    expect(text(rows[0])).toContain('Matched by its name');
    expect(rows[0].querySelector('[data-testid="find-match"]')).toBeNull();
    expect(text(rows[1])).toContain('Not matched yet');
    const find = rows[1].querySelector('[data-testid="find-match"]') as HTMLAnchorElement;
    expect(find.getAttribute('href')).toBe('/library/scene/89?edit=1&returnTo=%2Fprocessing');

    const manual = root.querySelector('[data-testid="recent-handoff"]');
    expect(text(manual)).toContain('Check this match');
    expect(manual?.querySelector('[data-testid="check-match"]')?.getAttribute('href')).toBe(
      '/tools/match',
    );
  });

  it('checks the folder now on request', async () => {
    const { root, api, fixture, notifications } = await render(processing());
    (root.querySelector('[data-testid="check-now"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.checkDropIns).toHaveBeenCalledTimes(1);

    api.checkDropIns.mockReturnValue(throwError(() => ({ error: { message: 'Nope' } })));
    (root.querySelector('[data-testid="check-now"]') as HTMLButtonElement).click();
    expect(notifications.error).toHaveBeenCalledWith('Couldn’t check the folder', 'Nope');
  });

  it('says when there’s nothing downloading and when Finished downloads is off', async () => {
    const { root } = await render(
      processing({
        handoff: {
          enabled: false,
          sabnzbdReady: true,
          category: 'stashboard',
          sabnzbdUnreachable: false,
        },
      }),
    );
    expect(text(root.querySelector('[data-testid="no-downloads"]'))).toBe(
      'Nothing downloading right now.',
    );
    expect(text(root)).toContain('Finished downloads is off');
    expect(root.querySelector('a[href="/wanted"]')).not.toBeNull();
  });

  it('refreshes every few seconds, and stops while the page is hidden', async () => {
    vi.useFakeTimers();
    const { api, fixture } = await render(processing());
    expect(api.processing).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.processing).toHaveBeenCalledTimes(2);

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.processing).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.processing).toHaveBeenCalledTimes(3);
    visibility.mockRestore();
    fixture.destroy();
  });
});

describe('processing format', () => {
  it('dates finished downloads and files by when they came in, not their last change', async () => {
    const now = Date.now();
    const cameIn = new Date(now - 3 * 86_400_000).toISOString();
    const touched = new Date(now - 5 * 60_000).toISOString();
    const { root } = await render(
      processing({
        recentHandoffs: [
          handoff({
            source: 'sabnzbd-manual',
            status: 'imported',
            stage: 'done',
            matchedBy: 'later',
            finishedAt: cameIn,
            updatedAt: touched,
          }),
        ],
        dropIns: {
          watch: watch(),
          active: [],
          recent: [dropIn({ finishedAt: cameIn, updatedAt: touched })],
        },
      }),
    );

    for (const row of [
      root.querySelector('[data-testid="added-in-sab"]')?.closest('li'),
      root.querySelector('[data-testid="drop-in-done"]'),
    ]) {
      expect(text(row)).toContain('3 d ago');
      expect(text(row)).not.toContain('5 min ago');
    }
  });

  it('says how long ago or until', () => {
    const now = Date.parse(NOW);
    expect(relativeTime(NOW, now)).toBe('just now');
    expect(relativeTime(new Date(now - 30_000).toISOString(), now)).toBe('30 s ago');
    expect(relativeTime(new Date(now + 120_000).toISOString(), now)).toBe('in 2 min');
    expect(relativeTime(null, now)).toBeNull();
  });

  it('writes sizes plainly', () => {
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(1_572_864)).toBe('1.5 MB');
    expect(fileSize(5 * 1024 ** 3)).toBe('5.0 GB');
    expect(fileSize(null)).toBeNull();
  });
});
