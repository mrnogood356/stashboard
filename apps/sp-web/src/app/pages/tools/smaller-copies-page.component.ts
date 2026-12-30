import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  SmallerCopies,
  SmallerCopiesApiService,
  SmallerCopySettings,
} from '../../core/api/smaller-copies.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { SmallerCopyTry } from '../../core/api/smaller-copies.service';
import {
  CutoffCheck,
  FindMissingApiService,
  cutoffProblemText,
} from '../../core/api/find-missing.service';

const OUTCOMES: Record<string, string> = {
  grabbed: 'Grabbed',
  found: 'Match waiting',
  'none-found': 'Nothing yet',
  'no-catalog-id': 'Not matched',
  failed: 'Failed',
  replaced: 'Replaced',
  'kept-both': 'Kept both',
  removed: 'New copy removed',
};

export type BetterCopiesTab = 'overview' | 'matches' | 'tried' | 'rules';
export type TriedFilter = 'all' | 'failed' | 'replaced' | 'kept-both' | 'grabbed';

/** How often the page reads the status again while it's open. */
const REFRESH_MS = 30_000;
export type BetterCopiesPreset = 'save-space' | 'better-quality' | 'both';

type PresetRules = Pick<
  SmallerCopySettings,
  | 'replaceHigher'
  | 'upgradeLower'
  | 'maxGbPerHour'
  | 'minSavingsPercent'
  | 'minNewGbPerHour'
  | 'codec'
  | 'prefer'
>;

/**
 * What each preset means. "Heavy" at 1080p is over about 6 GB an hour; a new
 * copy under 1.5 GB an hour is usually a starved re-encode.
 */
export const PRESETS: Record<
  BetterCopiesPreset,
  { label: string; detail: string; rules: PresetRules }
> = {
  'save-space': {
    label: 'Save space',
    detail: 'Swap 4K and heavy files for a lighter copy that looks the same.',
    rules: {
      replaceHigher: true,
      upgradeLower: false,
      maxGbPerHour: 6,
      minSavingsPercent: 25,
      minNewGbPerHour: 1.5,
      codec: 'prefer-efficient',
      prefer: 'largest',
    },
  },
  'better-quality': {
    label: 'Better quality',
    detail: 'Swap low-resolution files for one at your resolution, even if bigger.',
    rules: {
      replaceHigher: false,
      upgradeLower: true,
      maxGbPerHour: null,
      minSavingsPercent: 0,
      minNewGbPerHour: 2,
      codec: 'any',
      prefer: 'largest',
    },
  },
  both: {
    label: 'Both',
    detail: 'Lighter copies of heavy files, and better ones of low-resolution files.',
    rules: {
      replaceHigher: true,
      upgradeLower: true,
      maxGbPerHour: 6,
      minSavingsPercent: 25,
      minNewGbPerHour: 1.5,
      codec: 'prefer-efficient',
      prefer: 'largest',
    },
  },
};

/**
 * Library tools → Better copies: finds a better copy of a scene (smaller, or
 * higher quality, as the rules say), grabs it, and swaps it in once Stash
 * has it and it checks out. Overview of what it's doing, the matches waiting
 * for you, and the rules, as three tabs.
 */
@Component({
  selector: 'app-better-copies-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './smaller-copies-page.component.html',
  styleUrls: ['./tools-shared.scss', './smaller-copies-page.component.scss'],
})
export class SmallerCopiesPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(SmallerCopiesApiService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly releaseSearch = inject(ReleaseSearchService);
  private readonly findMissing = inject(FindMissingApiService);

  /** Library scenes below their Whisparr profile's cutoff; null until read (or when it can't be). */
  protected readonly cutoff = signal<CutoffCheck | null>(null);
  protected readonly queueingCutoff = signal(false);
  protected readonly cutoffProblemText = cutoffProblemText;
  /** "12 to 1080p, 3 to 2160p": what the scenes below their cutoff would be upgraded to. */
  protected readonly cutoffTargets = computed(() =>
    Object.entries(this.cutoff()?.byTarget ?? {})
      .filter(([, count]) => (count ?? 0) > 0)
      .sort(([a], [b]) => parseInt(b, 10) - parseInt(a, 10))
      .map(([target, count]) => `${count} to ${target}`)
      .join(', '),
  );

  protected readonly data = signal<SmallerCopies | null>(null);
  protected readonly error = signal(false);
  protected readonly saving = signal(false);
  protected readonly searching = signal(false);
  /** Scenes with a grab on its way; each button stays off until its own answer. */
  protected readonly grabbing = signal<ReadonlySet<string>>(new Set());
  /** The form's copy, saved with Save. */
  protected form: SmallerCopySettings | null = null;
  protected studios = '';
  protected readonly hours = Array.from({ length: 24 }, (_, hour) => hour);
  protected readonly tab = signal<BetterCopiesTab>('overview');
  protected readonly presets = Object.entries(PRESETS).map(([id, preset]) => ({
    id: id as BetterCopiesPreset,
    ...preset,
  }));
  /** The preset the rules match now; null when fine-tuned past them. */
  protected readonly preset = signal<BetterCopiesPreset | null>(null);
  /** Matches waiting for you to grab. */
  protected readonly matches = computed(() =>
    (this.data()?.recent ?? []).filter((row) => row.canGrab),
  );
  /** Everything else it did lately. */
  protected readonly activity = computed(() =>
    (this.data()?.recent ?? []).filter((row) => !row.canGrab),
  );
  /** Scenes with a recheck on its way. */
  protected readonly rechecking = signal<ReadonlySet<string>>(new Set());
  /** "Check all again" asks once more before it goes. */
  protected readonly confirmingRecheckAll = signal(false);
  protected readonly recheckingAll = signal(false);
  protected readonly recheckingFailed = signal(false);
  /** The try whose "Remove it" was tapped once, waiting for the second tap. */
  protected readonly confirmingRemove = signal<string | null>(null);
  protected readonly removing = signal<string | null>(null);
  /** Scenes whose last try failed, still waiting to be looked at again. */
  protected readonly failed = computed(() => this.data()?.failed ?? 0);
  protected readonly triedFilter = signal<TriedFilter>('all');
  /** Leaving the tab or the filter takes back a first "Remove it" tap. */
  private readonly forgetRemove = effect(() => {
    this.tab();
    this.triedFilter();
    untracked(() => this.confirmingRemove.set(null));
  });
  protected readonly triedFilters: Array<{ id: TriedFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'failed', label: 'Failed' },
    { id: 'replaced', label: 'Replaced' },
    { id: 'kept-both', label: 'Kept both' },
    { id: 'grabbed', label: 'On the way' },
  ];
  /** Releases tried, narrowed to the filter picked. */
  protected readonly tried = computed(() => {
    const filter = this.triedFilter();
    const tries = this.data()?.tries ?? [];
    if (filter === 'all') {
      return tries;
    }
    if (filter === 'failed') {
      return this.stillFailedRows();
    }
    return tries.filter((row) => row.outcome === filter);
  });
  /**
   * The Failed list: only scenes still failing, as the server marks them;
   * one grabbed, replaced or kept since has fallen off. An older server
   * says nothing, so each scene's newest try decides.
   */
  private readonly stillFailedRows = computed(() => {
    const latest = this.latestTryIds();
    return (this.data()?.tries ?? []).filter((row) =>
      row.stillFailed === undefined
        ? row.outcome === 'failed' && latest.has(row.id)
        : row.stillFailed,
    );
  });
  /**
   * An older server, which doesn't say which failures are current: the
   * Failed list and its count come only from the tries loaded.
   */
  protected readonly failedFromLoaded = computed(() => {
    const data = this.data();
    if (!data) {
      return false;
    }
    // With no tries to look at, only a current server sends tryTotal.
    if ((data.tries ?? []).length === 0) {
      return data.tryTotal === undefined;
    }
    return data.tries.some((row) => row.stillFailed === undefined);
  });
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private grabbedSubscription: import('rxjs').Subscription | null = null;
  /**
   * Bumped when a change made from the page starts and again when its answer
   * lands: a refresh read before or during it would put the old state (old
   * rules, say) back, so its answer is dropped.
   */
  private changes = 0;

  ngOnInit(): void {
    this.api.status().subscribe({
      next: (data) => this.show(data),
      error: () => this.error.set(true),
    });
    // Read once: it lists all of Whisparr, so it isn't refreshed with the rest.
    this.findMissing.cutoff().subscribe({
      next: (check) => this.cutoff.set(check),
      error: () => undefined,
    });
    // The total and the lists move while the page is open: read them again,
    // leaving the rules form as it is.
    this.refreshTimer = setInterval(() => this.refresh(), REFRESH_MS);
    // A release you chose was sent: show it on its way.
    this.grabbedSubscription = this.releaseSearch.grabbed.subscribe(() => {
      this.changes += 1;
      this.refresh();
    });
  }

  ngOnDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
    this.grabbedSubscription?.unsubscribe();
  }

  /**
   * "Choose a release": everything the indexers found for the scene, each
   * saying why your rules would pass it by, to grab the one you want.
   */
  protected chooseRelease(stashSceneId: string, title: string): void {
    this.releaseSearch.open({ stashId: stashSceneId, title, source: 'replacement' });
  }

  /**
   * Offered on a scene's latest try when it didn't end well (failed, both
   * kept, or the new copy removed), and nothing's on its way for it.
   */
  protected canChoose(row: SmallerCopyTry): boolean {
    return (
      ['failed', 'kept-both', 'removed'].includes(row.outcome) && this.latestTryIds().has(row.id)
    );
  }

  private refresh(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    const changes = this.changes;
    this.api.status().subscribe({
      next: (data) => {
        if (changes !== this.changes) {
          return;
        }
        // The first load failed and this one worked: fill the rules form
        // too. After that the form keeps whatever is being edited.
        if (!this.form) {
          this.error.set(false);
          this.show(data);
          return;
        }
        this.data.set(data);
      },
      error: () => undefined,
    });
  }

  /** How many tries ended this way; every try for "all". */
  protected triedCount(filter: TriedFilter): number {
    const data = this.data();
    const counts = data?.tryCounts ?? {};
    if (filter === 'all') {
      return data?.tryTotal ?? Object.values(counts).reduce((sum, count) => sum + count, 0);
    }
    // An older server counts every failure ever; the list then shows only
    // the scenes still failing, so its count is the list's.
    if (filter === 'failed' && this.failedFromLoaded()) {
      return this.stillFailedRows().length;
    }
    return counts[filter] ?? 0;
  }

  protected isRechecking(stashSceneId: string): boolean {
    return this.rechecking().has(stashSceneId);
  }

  /** Each scene's newest try: only that one can be a failure still worth retrying. */
  protected readonly latestTryIds = computed(() => {
    const seen = new Set<string>();
    const latest = new Set<string>();
    // Newest first, as the server lists them.
    for (const row of this.data()?.tries ?? []) {
      if (!seen.has(row.stashSceneId)) {
        seen.add(row.stashSceneId);
        latest.add(row.id);
      }
    }
    return latest;
  });

  /** Each scene's newest try, by scene. */
  private readonly latestTryOf = computed(() => {
    const latest = new Map<string, SmallerCopyTry>();
    for (const row of this.data()?.tries ?? []) {
      if (!latest.has(row.stashSceneId)) {
        latest.set(row.stashSceneId, row);
      }
    }
    return latest;
  });

  /**
   * For a failed try the scene has moved on from: how its newest try went,
   * so the Failed list says which scenes still need another copy.
   */
  protected laterOutcome(row: SmallerCopyTry): string | null {
    if (row.outcome !== 'failed') {
      return null;
    }
    const latest = this.latestTryOf().get(row.stashSceneId);
    // The latest failed too: that row offers the retry.
    if (!latest || latest.id === row.id || latest.outcome === 'failed') {
      return null;
    }
    return latest.outcome === 'grabbed' ? 'On the way' : this.outcomeLabel(latest.outcome);
  }

  protected recheck(stashSceneId: string, onlyIfFailed = false): void {
    if (this.rechecking().has(stashSceneId)) {
      return;
    }
    const done = () =>
      this.rechecking.update((set) => {
        const next = new Set(set);
        next.delete(stashSceneId);
        return next;
      });
    this.rechecking.update((set) => new Set(set).add(stashSceneId));
    this.changes += 1;
    const started = this.changes;
    (onlyIfFailed
      ? this.api.recheck(stashSceneId, true)
      : this.api.recheck(stashSceneId)
    ).subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        done();
        if (current) {
          this.data.set(data);
        }
        this.notifications.success('Checked again soon', 'It’s looked at on the next search.');
      },
      error: (error: { error?: { message?: string } }) => {
        this.changes += 1;
        done();
        this.notifications.error(
          "Couldn't do that",
          error.error?.message ?? 'Try again in a moment.',
        );
      },
    });
  }

  /** Moving off the button takes back its first tap. */
  protected cancelRemove(tryId: string): void {
    if (this.confirmingRemove() === tryId) {
      this.confirmingRemove.set(null);
    }
  }

  /** Kept both: the new copy is deleted from disk, so it takes a second tap. */
  protected removeNewCopy(tryId: string): void {
    if (this.removing()) {
      return;
    }
    if (this.confirmingRemove() !== tryId) {
      this.confirmingRemove.set(tryId);
      return;
    }
    this.confirmingRemove.set(null);
    this.removing.set(tryId);
    this.changes += 1;
    const started = this.changes;
    this.api.removeNewCopy(tryId).subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        this.removing.set(null);
        if (current) {
          this.data.set(data);
        }
        this.notifications.success(
          'New copy removed',
          'Its scene and file are gone; the old file stays.',
        );
      },
      error: (error: { error?: { message?: string } }) => {
        this.changes += 1;
        this.removing.set(null);
        this.notifications.error(
          "Couldn't remove it",
          error.error?.message ?? 'Try again in a moment.',
        );
      },
    });
  }

  protected recheckAll(): void {
    if (!this.confirmingRecheckAll()) {
      this.confirmingRecheckAll.set(true);
      return;
    }
    this.confirmingRecheckAll.set(false);
    this.recheckingAll.set(true);
    this.changes += 1;
    const started = this.changes;
    this.api.recheckAll().subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        this.recheckingAll.set(false);
        if (current) {
          this.data.set(data);
        }
        this.notifications.success(
          'Looking at everything again',
          `${data.due} scene${data.due === 1 ? '' : 's'} to look at, a few an hour.`,
        );
      },
      error: () => {
        this.changes += 1;
        this.recheckingAll.set(false);
        this.notifications.error("Couldn't do that", 'Try again in a moment.');
      },
    });
  }

  /** Only the scenes whose last try failed: no need to ask twice, it's narrow. */
  protected recheckFailed(): void {
    if (this.recheckingFailed()) {
      return;
    }
    this.recheckingFailed.set(true);
    this.changes += 1;
    const started = this.changes;
    this.api.recheckFailed().subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        this.recheckingFailed.set(false);
        if (current) {
          this.data.set(data);
        }
        this.notifications.success(
          'Checking the failed ones first',
          'They’re searched before any other scene, at your usual pace (or tap Search one now); releases that failed are skipped.',
        );
      },
      error: () => {
        this.changes += 1;
        this.recheckingFailed.set(false);
        this.notifications.error("Couldn't do that", 'Try again in a moment.');
      },
    });
  }

  /** Puts every library scene below its profile's cutoff on the upgrade list. */
  protected queueCutoff(): void {
    if (this.queueingCutoff()) {
      return;
    }
    this.queueingCutoff.set(true);
    this.findMissing.queueCutoff().subscribe({
      next: (check) => {
        this.queueingCutoff.set(false);
        const added = check.added ?? 0;
        if (!check.available && added === 0) {
          // Whisparr was turned off since the page opened: nothing went on.
          this.notifications.error(
            'Nothing queued',
            'Whisparr isn’t set up now, so the profiles can’t be read.',
          );
          return;
        }
        // Queued, though Whisparr may have gone since: the count stays as it
        // was rather than read as empty.
        if (check.available) {
          this.cutoff.set(check);
        }
        this.notifications.success(
          `${added} scene${added === 1 ? '' : 's'} to upgrade`,
          this.data()?.settings.enabled
            ? 'They’re looked at a few an hour, as usual.'
            : 'They’re looked at once you turn Better copies on.',
        );
        this.refresh();
      },
      error: () => {
        this.queueingCutoff.set(false);
        this.notifications.error(
          "Couldn't do that",
          'Whisparr couldn’t be read. Try again in a moment.',
        );
      },
    });
  }

  protected pickPreset(id: BetterCopiesPreset): void {
    if (!this.form) {
      return;
    }
    this.form = { ...this.form, ...PRESETS[id].rules };
    this.preset.set(id);
  }

  /** After a rule is changed by hand: which preset it still matches, if any. */
  protected rulesChanged(): void {
    this.preset.set(this.form ? presetOf(this.form) : null);
  }

  /** The on/off switch saves at once; the rest waits for Save. */
  protected toggleEnabled(enabled: boolean): void {
    const data = this.data();
    if (!data) {
      return;
    }
    if (this.form) {
      this.form = { ...this.form, enabled };
    }
    this.persist(
      { ...data.settings, enabled },
      enabled ? 'Better copies is on.' : 'Better copies is off.',
    );
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected outcomeLabel(outcome: string): string {
    return OUTCOMES[outcome] ?? outcome;
  }

  protected gb(bytes: number | null): string {
    return bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : '';
  }

  /** The running total, or nothing before the first replacement. */
  protected savedText(saved: SmallerCopies['saved'] | undefined): string {
    if (!saved || saved.scenes <= 0) {
      return '';
    }
    const scenes = `${saved.scenes} scene${saved.scenes === 1 ? '' : 's'}`;
    // In whole GB up to 10 TB, so each replacement shows.
    const size = (bytes: number) =>
      bytes >= 10 * 1024 ** 4
        ? `${(bytes / 1024 ** 4).toFixed(2)} TB`
        : bytes >= 100 * 1024 ** 3
          ? `${Math.round(bytes / 1024 ** 3).toLocaleString('en-US')} GB`
          : this.gb(bytes) || '0 GB';
    return saved.bytes >= 0
      ? `Given back ${size(saved.bytes)} so far, across ${scenes} replaced.`
      : `${scenes} replaced so far, using ${size(-saved.bytes)} more than before (upgrades are bigger).`;
  }

  protected when(iso: string | null): string {
    if (!iso) {
      return '';
    }
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? iso
      : date.toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        });
  }

  protected save(): void {
    if (!this.form) {
      return;
    }
    const settings: SmallerCopySettings = {
      ...this.form,
      studioNames: this.studios
        .split(/\n|,/)
        .map((name) => name.trim())
        .filter(Boolean),
    };
    this.persist(settings, 'Better copies uses the new rules.');
  }

  private persist(settings: SmallerCopySettings, done: string): void {
    this.changes += 1;
    this.saving.set(true);
    this.api.save(settings).subscribe({
      next: (data) => {
        this.changes += 1;
        this.saving.set(false);
        this.show(data);
        this.notifications.success('Saved', data.blocked ?? done);
      },
      error: () => {
        this.changes += 1;
        this.saving.set(false);
        this.notifications.error("Couldn't save that", 'Check the numbers and try again.');
      },
    });
  }

  protected searchNow(): void {
    this.changes += 1;
    this.searching.set(true);
    const started = this.changes;
    this.api.searchNow().subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        this.searching.set(false);
        if (current) {
          this.data.set(data);
        }
        if (data.notice) {
          this.notifications.info('Nothing searched', data.notice);
        }
      },
      error: () => {
        this.changes += 1;
        this.searching.set(false);
        this.notifications.error("Couldn't search", 'Try again in a moment.');
      },
    });
  }

  protected isGrabbing(stashSceneId: string): boolean {
    return this.grabbing().has(stashSceneId);
  }

  protected grab(stashSceneId: string): void {
    if (this.grabbing().has(stashSceneId)) {
      return;
    }
    const done = () =>
      this.grabbing.update((set) => {
        const next = new Set(set);
        next.delete(stashSceneId);
        return next;
      });
    this.grabbing.update((set) => new Set(set).add(stashSceneId));
    this.changes += 1;
    const started = this.changes;
    this.api.grab(stashSceneId).subscribe({
      next: (data) => {
        // Another change started since: its answer is the newer one.
        const current = this.changes === started;
        this.changes += 1;
        done();
        if (current) {
          this.data.set(data);
        }
        this.notifications.success('Grabbed', 'Sent to your download client.');
      },
      error: (error: { error?: { message?: string } }) => {
        this.changes += 1;
        done();
        this.notifications.error(
          "Couldn't grab it",
          error.error?.message ?? 'Try again in a moment.',
        );
      },
    });
  }

  private show(data: SmallerCopies): void {
    this.data.set(data);
    this.form = { ...data.settings };
    this.studios = data.settings.studioNames.join('\n');
    this.preset.set(presetOf(data.settings));
  }
}

/** The preset these rules are, or null when they've been fine-tuned past all of them. */
export function presetOf(settings: SmallerCopySettings): BetterCopiesPreset | null {
  for (const [id, preset] of Object.entries(PRESETS)) {
    const same = (Object.keys(preset.rules) as Array<keyof PresetRules>).every(
      (key) => settings[key] === preset.rules[key],
    );
    if (same) {
      return id as BetterCopiesPreset;
    }
  }
  return null;
}
