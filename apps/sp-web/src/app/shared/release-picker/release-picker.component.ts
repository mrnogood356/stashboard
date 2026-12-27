import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Observable, Subscription, map } from 'rxjs';
import { OwnedCopy } from '../../core/api/discover.types';
import { CatalogProviderType } from '../../core/api/integrations.types';
import {
  ProwlarrIndexer,
  ReleaseSearchResult,
  ReleasesApiService,
  WhisparrRelease,
  fromProwlarr,
} from '../../core/api/releases.service';
import { SmallerCopiesApiService } from '../../core/api/smaller-copies.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { SheetComponent } from '../sheet/sheet.component';
import { OwnedCopiesWarningComponent } from '../owned-copies-warning/owned-copies-warning.component';

export type ReleaseSort =
  'best' | 'newest' | 'oldest' | 'size-desc' | 'size-asc' | 'seeders' | 'indexer' | 'title';

/**
 * Where releases come from: Whisparr for its own scenes, Prowlarr for any
 * scene, or "replacement": Prowlarr's releases for a library scene, to
 * replace its file (Better copies), each saying why your rules would pass
 * it by. Its stashId is then the Stash scene's id.
 */
export type ReleaseSource = 'whisparr' | 'prowlarr' | 'replacement';

const SORTS: Array<{ id: ReleaseSort; label: string }> = [
  { id: 'best', label: 'Best match' },
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'size-desc', label: 'Biggest' },
  { id: 'size-asc', label: 'Smallest' },
  { id: 'seeders', label: 'Most seeders' },
  { id: 'indexer', label: 'Indexer (A–Z)' },
  { id: 'title', label: 'Name (A–Z)' },
];

/**
 * The releases in this order. One that failed before would fail again, so
 * it goes last whatever the order; so does one missing what's sorted on (a
 * usenet release has no seeders). Ties keep the best-match order.
 */
export function sortReleases(list: WhisparrRelease[], sort: ReleaseSort): WhisparrRelease[] {
  if (sort === 'best') {
    return list;
  }
  const byText = (pick: (release: WhisparrRelease) => string | null) => {
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    return (left: WhisparrRelease, right: WhisparrRelease) => {
      const a = pick(left)?.trim() || null;
      const b = pick(right)?.trim() || null;
      return a === null || b === null ? missingLast(a, b) : collator.compare(a, b);
    };
  };
  const byNumber = (pick: (release: WhisparrRelease) => number | null, descending: boolean) => {
    return (left: WhisparrRelease, right: WhisparrRelease) => {
      const a = pick(left);
      const b = pick(right);
      if (a === null || b === null) {
        return missingLast(a, b);
      }
      return descending ? b - a : a - b;
    };
  };
  const compare = {
    newest: byNumber((release) => release.ageHours, false),
    oldest: byNumber((release) => release.ageHours, true),
    'size-desc': byNumber((release) => release.size, true),
    'size-asc': byNumber((release) => release.size, false),
    seeders: byNumber((release) => release.seeders, true),
    indexer: byText((release) => release.indexer),
    title: byText((release) => release.title),
  }[sort];
  return [...list].sort(
    (left, right) =>
      Number(!!left.failedBefore) - Number(!!right.failedBefore) || compare(left, right),
  );
}

/** Whichever side is missing goes after the other. */
function missingLast(left: unknown, right: unknown): number {
  return Number(left === null) - Number(right === null);
}

/**
 * "Pick a release": Whisparr's interactive search as a sheet. Shows every
 * release the indexers found, with size, quality, seeders and age, and
 * downloads the one you choose. Indexers match loosely, so releases whose
 * name doesn't fit the scene are hidden until you ask for them, and you can
 * type to narrow the list by name.
 *
 * With source "prowlarr" it's "Find downloads" instead: the same list from
 * Prowlarr's indexers, for scenes Whisparr can't request, and each release
 * has its own Download button. When Whisparr finds nothing, the sheet offers
 * the same Prowlarr search for the scene.
 */
@Component({
  selector: 'app-release-picker',
  imports: [NgTemplateOutlet, OwnedCopiesWarningComponent, SheetComponent],
  templateUrl: './release-picker.component.html',
  styleUrl: './release-picker.component.scss',
})
export class ReleasePickerComponent implements OnChanges, OnDestroy {
  private readonly api = inject(ReleasesApiService);
  private readonly smallerCopies = inject(SmallerCopiesApiService);
  private readonly notifications = inject(AppNotificationsService);
  private readonly releaseSearch = inject(ReleaseSearchService);

  @Input() open = false;
  @Input() stashId: string | null = null;
  /** Which opening of the picker this is: named back with each send, as `sent`. */
  @Input() session: object | null = null;
  @Input() sceneTitle: string | null = null;
  @Input() source: ReleaseSource = 'whisparr';
  /** The catalog the scene is from; Prowlarr searches need it. */
  @Input() provider: CatalogProviderType | null = null;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly grabbed = new EventEmitter<WhisparrRelease>();
  /** The opening a release was sent from (its `session`), even if the picker moved on since. */
  @Output() readonly sent = new EventEmitter<object | null>();

  /** The orders that mean something here: seeders only when a release has some (usenet has none). */
  protected readonly sorts = computed(() =>
    this.releases().some((release) => release.seeders !== null)
      ? SORTS
      : SORTS.filter((option) => option.id !== 'seeders'),
  );
  /** The order picked, or best match when it isn't offered for these releases. */
  protected readonly activeSort = computed(() => {
    const sort = this.sort();
    return this.sorts().some((option) => option.id === sort) ? sort : 'best';
  });
  /** Prowlarr's indexers, once asked for; null until then or when they couldn't be read. */
  protected readonly indexers = signal<ProwlarrIndexer[] | null>(null);
  /** The indexers to search; none picked is every one. */
  protected readonly pickedIndexers = signal<number[]>([]);
  /** What the list held when it was opened, to search again only when it changed. */
  private indexersWhenOpened: string | null = null;
  /** The indexers by protocol, as Prowlarr groups them, with how many releases each found. */
  protected readonly indexerGroups = computed(() => {
    const found = new Map<number, number>();
    for (const release of this.releases()) {
      found.set(release.indexerId, (found.get(release.indexerId) ?? 0) + 1);
    }
    const groups: Array<{
      label: string;
      indexers: Array<ProwlarrIndexer & { found: number }>;
    }> = [];
    for (const [protocol, label] of [
      ['usenet', 'Usenet'],
      ['torrent', 'Torrent'],
      [null, 'Other'],
    ] as const) {
      const indexers = (this.indexers() ?? [])
        .filter((indexer) => indexer.protocol === protocol)
        .map((indexer) => ({ ...indexer, found: found.get(indexer.id) ?? 0 }));
      if (indexers.length > 0) {
        groups.push({ label, indexers });
      }
    }
    return groups;
  });
  /** "All indexers", the one picked, or how many. */
  protected readonly indexerSummary = computed(() => {
    const picked = this.pickedIndexers();
    if (picked.length === 0) {
      return 'All indexers';
    }
    if (picked.length === 1) {
      return this.indexers()?.find((indexer) => indexer.id === picked[0])?.name ?? '1 indexer';
    }
    return `${picked.length} indexers`;
  });
  /** Where this search goes: what was asked for, or Prowlarr after Whisparr found nothing. */
  private readonly activeSource = signal<ReleaseSource>('whisparr');
  /** Whether Prowlarr can be offered when Whisparr finds nothing. */
  protected readonly prowlarrReady = this.releaseSearch.prowlarrReady;
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Why the search may have come back empty, on Whisparr's side. */
  protected readonly notice = signal<string | null>(null);
  protected readonly releases = signal<WhisparrRelease[]>([]);
  protected readonly sort = signal<ReleaseSort>('best');
  protected readonly showSkipped = signal(false);
  protected readonly showWeak = signal(false);
  /** What Prowlarr was asked for, so you can see it and search your own way. */
  protected readonly queries = signal<string[]>([]);
  /** Your own Prowlarr search, when you typed one. */
  protected readonly typedQuery = signal('');
  /** Words every shown release name has to contain. */
  protected readonly filterText = signal('');
  protected readonly selected = signal<string | null>(null);
  protected readonly grabbing = signal(false);
  /** The release being sent, for its button's spinner. */
  private readonly grabbingKey = signal<string | null>(null);
  /** Copies you likely already have; the release list waits behind them. */
  protected readonly ownedCopies = signal<OwnedCopy[]>([]);
  protected readonly ownedAcknowledged = signal(false);
  protected readonly showOwnedWarning = computed(
    () => this.ownedCopies().length > 0 && !this.ownedAcknowledged(),
  );

  protected readonly skippedCount = computed(
    () => this.releases().filter((release) => release.rejected).length,
  );
  /** Weak matches among the ones not already hidden as skipped. */
  protected readonly weakCount = computed(
    () =>
      this.releases().filter(
        (release) => isWeak(release) && (this.showSkipped() || !release.rejected),
      ).length,
  );
  /** Shown before the name filter: skipped and weak ones only when asked. */
  private readonly unfiltered = computed(() =>
    this.releases().filter(
      (release) =>
        (this.showSkipped() || !release.rejected) && (this.showWeak() || !isWeak(release)),
    ),
  );
  private readonly filterWords = computed(() => words(this.filterText()));
  protected readonly filtering = computed(() => this.filterWords().length > 0);
  /** How many of the shown releases the typed words leave. */
  protected readonly filterCount = computed(() => this.visible().length);
  protected readonly unfilteredCount = computed(() => this.unfiltered().length);
  protected readonly visible = computed(() => {
    const terms = this.filterWords();
    const list = terms.length
      ? this.unfiltered().filter((release) => {
          const name = words(release.title).join(' ');
          return terms.every((term) => name.includes(term));
        })
      : this.unfiltered();
    return sortReleases(list, this.activeSort());
  });
  protected readonly selectedRelease = computed(
    () => this.releases().find((release) => key(release) === this.selected()) ?? null,
  );

  private subscription: Subscription | null = null;
  private indexersSubscription: Subscription | null = null;
  private ownedSubscription: Subscription | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if ((changes['open'] || changes['stashId']) && this.open && this.stashId) {
      this.typedQuery.set('');
      // Every indexer first; picking some is up to you.
      this.pickedIndexers.set([]);
      this.activeSource.set(this.source);
      if (this.source === 'whisparr') {
        this.releaseSearch.checkProwlarr();
      }
      // Replacing a file you have: there's no copy to warn about.
      if (this.source === 'replacement') {
        // Another scene's check still on its way mustn't bring its copies back.
        this.ownedSubscription?.unsubscribe();
        this.ownedCopies.set([]);
      } else {
        this.checkOwnedCopies(this.stashId);
      }
      this.search();
    }
    if (changes['open'] && !this.open) {
      this.subscription?.unsubscribe();
      this.ownedSubscription?.unsubscribe();
    }
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    this.ownedSubscription?.unsubscribe();
    this.indexersSubscription?.unsubscribe();
  }

  protected downloadAnyway(): void {
    this.ownedAcknowledged.set(true);
  }

  /**
   * Before a download (Prowlarr to SABnzbd, or a Whisparr release): is there
   * a copy you already have? The search runs meanwhile; a failed check just
   * means no warning.
   */
  private checkOwnedCopies(stashId: string): void {
    this.ownedSubscription?.unsubscribe();
    this.ownedCopies.set([]);
    this.ownedAcknowledged.set(false);
    this.ownedSubscription = this.api.ownedCopies(stashId, this.provider).subscribe({
      next: (result) => this.ownedCopies.set(result.copies ?? []),
      error: () => this.ownedCopies.set([]),
    });
  }

  protected search(): void {
    if (!this.stashId) {
      return;
    }
    this.subscription?.unsubscribe();
    // Searched with these indexers now: closing the list needn't search again.
    if (this.indexersWhenOpened !== null) {
      this.indexersWhenOpened = this.pickedIndexersKey();
    }
    this.loading.set(true);
    this.error.set(null);
    this.selected.set(null);
    this.releases.set([]);
    this.notice.set(null);
    this.filterText.set('');
    // Your own words find what the scene's details didn't: show everything.
    this.showWeak.set(!!this.typedQuery());
    if (this.viaProwlarr()) {
      this.loadIndexers();
    }
    this.subscription = this.runSearch(this.stashId).subscribe({
      next: (result) => {
        this.loading.set(false);
        this.releases.set(result.releases);
        this.queries.set(result.queries ?? []);
        this.notice.set(withPausedUntil(result.notice, result.pausedUntil));
        this.showSkipped.set(
          result.releases.length > 0 && result.releases.every((release) => release.rejected),
        );
      },
      error: (error: { error?: { message?: string } }) => {
        this.loading.set(false);
        this.error.set(
          error?.error?.message ??
            `${this.serviceName()} didn’t answer. Check that it’s running and try again.`,
        );
      },
    });
  }

  /** Read once: the indexers don't change while the sheet is open. */
  private loadIndexers(): void {
    if (this.indexers() !== null || this.indexersSubscription) {
      return;
    }
    this.indexersSubscription = this.api.prowlarrIndexers().subscribe({
      next: (indexers) => {
        this.indexersSubscription = null;
        this.indexers.set(indexers);
      },
      // Without the list, every indexer is searched, as before.
      error: () => {
        this.indexersSubscription = null;
      },
    });
  }

  protected isPicked(id: number): boolean {
    return this.pickedIndexers().includes(id);
  }

  protected toggleIndexer(id: number): void {
    const picked = this.pickedIndexers();
    this.pickedIndexers.set(
      picked.includes(id) ? picked.filter((value) => value !== id) : [...picked, id],
    );
  }

  protected pickAllIndexers(): void {
    this.pickedIndexers.set([]);
  }

  /** Searches again when the list closes with other indexers picked than when it opened. */
  protected onIndexersToggled(event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    const now = this.pickedIndexersKey();
    if (open) {
      this.indexersWhenOpened = now;
      return;
    }
    if (this.indexersWhenOpened !== null && this.indexersWhenOpened !== now) {
      this.search();
    }
    this.indexersWhenOpened = null;
  }

  private pickedIndexersKey(): string {
    return [...this.pickedIndexers()].sort((a, b) => a - b).join(',');
  }

  protected pickSort(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const picked = this.sorts().find((option) => option.id === value);
    if (picked) {
      this.sort.set(picked.id);
    }
  }

  protected close(): void {
    this.subscription?.unsubscribe();
    this.closed.emit();
  }

  protected choose(release: WhisparrRelease): void {
    this.selected.set(this.selected() === key(release) ? null : key(release));
  }

  protected isSelected(release: WhisparrRelease): boolean {
    return this.selected() === key(release);
  }

  protected viaProwlarr(): boolean {
    return this.activeSource() === 'prowlarr';
  }

  /** Choosing a replacement for a file in your library (Better copies). */
  protected replacing(): boolean {
    return this.activeSource() === 'replacement';
  }

  /** Prowlarr is asked, so your own words can be searched too. */
  protected searchable(): boolean {
    return this.viaProwlarr() || this.replacing();
  }

  /** Who would skip a "skipped" release: Whisparr, or your Better copies rules. */
  protected skipper(): string {
    return this.replacing() ? 'your rules would' : 'Whisparr would';
  }

  /** Whisparr found nothing usable: the same scene, searched through Prowlarr. */
  protected searchProwlarr(): void {
    this.activeSource.set('prowlarr');
    this.typedQuery.set('');
    this.search();
  }

  /** Offered once Whisparr's search is in and has nothing to pick. */
  protected offerProwlarr(): boolean {
    return this.source === 'whisparr' && !this.viaProwlarr() && this.prowlarrReady() === true;
  }

  protected isGrabbing(release: WhisparrRelease): boolean {
    return this.grabbingKey() === key(release);
  }

  /** Downloads the release given (a row's button), or the chosen one. */
  protected grab(release: WhisparrRelease | null = this.selectedRelease()): void {
    if (!release || !this.stashId || this.grabbing()) {
      return;
    }
    this.grabbing.set(true);
    this.grabbingKey.set(key(release));
    const stashId = this.stashId;
    const session = this.session;
    this.runGrab(stashId, release).subscribe({
      next: (result) => {
        this.grabbing.set(false);
        this.grabbingKey.set(null);
        this.notifications.success(
          'Downloading',
          this.replacing()
            ? `${clientOf(result)} is downloading it. Once it’s in, it’s checked like any better copy before the old file goes.`
            : result.sentTo === 'sabnzbd'
              ? `${clientOf(result)} is downloading it. Stashboard moves it into your library when it’s done.`
              : this.viaProwlarr()
                ? 'Prowlarr sent it to its download client.'
                : 'Whisparr sent it to your download client.',
        );
        this.grabbed.emit(release);
        this.sent.emit(session);
        // Opened again meanwhile (for another download): that one stays open.
        if (this.session === session) {
          this.close();
        }
      },
      error: (error: { error?: { message?: string } }) => {
        this.grabbing.set(false);
        this.grabbingKey.set(null);
        this.notifications.error(
          'Couldn’t download that one',
          error?.error?.message ?? 'Try another release.',
        );
      },
    });
  }

  private serviceName(): string {
    return this.searchable() ? 'Prowlarr' : 'Whisparr';
  }

  private runSearch(stashId: string): Observable<ReleaseSearchResult> {
    if (this.replacing()) {
      return this.smallerCopies.releases(stashId, this.typedQuery()).pipe(
        map((result) => ({
          // Ones your rules would pick first; the rest are "skipped", with why.
          releases: [...result.releases]
            .sort((left, right) => left.problems.length - right.problems.length)
            .map((release) => ({
              ...fromProwlarr({ ...release, failedBefore: undefined }),
              rejected: release.problems.length > 0,
              rejections: release.problems,
            })),
          queries: result.queries,
          ...(result.notice ? { notice: result.notice } : {}),
        })),
      );
    }
    return this.viaProwlarr()
      ? this.api.searchProwlarr(
          stashId,
          this.provider ?? 'STASHDB',
          this.typedQuery(),
          this.pickedIndexers(),
        )
      : this.api.search(stashId);
  }

  private runGrab(
    stashId: string,
    release: WhisparrRelease,
  ): Observable<{ accepted: true; sentTo?: 'prowlarr' | 'sabnzbd'; client?: string }> {
    if (this.replacing()) {
      return this.smallerCopies
        .grabChosen(stashId, release)
        .pipe(map(() => ({ accepted: true as const, sentTo: 'sabnzbd' as const })));
    }
    return this.viaProwlarr()
      ? this.api.grabProwlarr(stashId, this.provider ?? 'STASHDB', release)
      : this.api.grab(stashId, release);
  }

  /** Searches Prowlarr for your own words; empty goes back to the scene's details. */
  protected searchFor(value: string): void {
    this.typedQuery.set(value.trim());
    this.search();
  }

  protected onFilterInput(value: string): void {
    this.filterText.set(value);
  }

  protected clearFilter(): void {
    this.filterText.set('');
  }

  protected matchLabel(release: WhisparrRelease): string | null {
    switch (release.match?.strength) {
      case 'strong':
        return 'Good match';
      case 'partial':
        return 'Partial match';
      case 'weak':
        return 'Weak match';
      default:
        return null;
    }
  }

  /** "Matches studio, date" or, for a weak one, why it's weak. */
  protected matchDetail(release: WhisparrRelease): string | null {
    const match = release.match;
    if (!match) {
      return null;
    }
    if (match.strength === 'weak') {
      return match.matched.length
        ? `Only matches ${match.matched.join(', ')}; probably another scene`
        : 'Nothing in the name matches this scene';
    }
    return `Matches ${match.matched.join(', ')}`;
  }

  protected trackKey(_: number, release: WhisparrRelease): string {
    return key(release);
  }

  protected size(bytes: number | null): string {
    if (!bytes || bytes <= 0) {
      return '—';
    }
    const gb = bytes / 1024 ** 3;
    return gb >= 1 ? `${gb.toFixed(gb >= 10 ? 0 : 1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
  }

  protected age(hours: number | null): string | null {
    if (hours === null) {
      return null;
    }
    if (hours < 1) {
      return 'just now';
    }
    if (hours < 48) {
      return `${Math.round(hours)}h old`;
    }
    const days = Math.round(hours / 24);
    if (days < 60) {
      return `${days}d old`;
    }
    const months = Math.round(days / 30);
    return months < 24 ? `${months}mo old` : `${Math.round(days / 365)}y old`;
  }
}

function key(release: WhisparrRelease): string {
  return `${release.indexerId}:${release.guid}`;
}

function isWeak(release: WhisparrRelease): boolean {
  return release.match?.strength === 'weak';
}

/** Lowercase words, so "jane doe" finds "Jane.Doe" and "Jane_Doe". */
function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** The notice, and when Whisparr's paused indexers are back, in your own time. */
function withPausedUntil(notice: string | undefined, until: string | undefined): string | null {
  if (!notice) {
    return null;
  }
  const at = until ? new Date(until) : null;
  if (!at || Number.isNaN(at.getTime())) {
    return notice;
  }
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${notice} They should be back at about ${time}.`;
}

/** The download client a grab went to, by name when the answer says. */
function clientOf(result: { client?: string }): string {
  return result.client ?? 'Your download client';
}
