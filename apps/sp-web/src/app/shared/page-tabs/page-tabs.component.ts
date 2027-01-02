import { FilterRestoreService } from '../../core/navigation/filter-restore.service';
import { ImageObscurationToggleComponent } from '../image-obscuration-toggle/image-obscuration-toggle.component';
import {
  Component,
  DestroyRef,
  Input,
  OnInit,
  booleanAttribute,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { EMPTY, Subject, map, of, switchMap, timer } from 'rxjs';
import {
  CatalogBrowseService,
  type CatalogProviderKey,
} from '../../core/catalog/catalog-browse.service';

export interface PageTab {
  label: string;
  route: string;
  testId: string;
  /** Shown only when this catalog is set up and ready. */
  needsCatalog?: CatalogProviderKey;
}

/** Browse: Scenes, Performers and Studios, one page with a tab each. */
export const BROWSE_TABS: readonly PageTab[] = [
  { label: 'Scenes', route: '/scenes', testId: 'browse-tab-scenes' },
  { label: 'Performers', route: '/performers', testId: 'browse-tab-performers' },
  { label: 'Studios', route: '/studios', testId: 'browse-tab-studios' },
  // Full movies, a catalog of their own: only ThePornDB has them (issue #193).
  { label: 'Movies', route: '/movies', testId: 'browse-tab-movies', needsCatalog: 'THEPORNDB' },
];

/**
 * The top of a page made of tabs (Browse, Requests): its title, Search when
 * asked for, and underline tabs that are links, so each keeps its own URL,
 * filters and Back.
 */
@Component({
  selector: 'app-page-tabs',
  imports: [ImageObscurationToggleComponent, RouterLink, RouterLinkActive],
  template: `
    <div class="page-tabs-head">
      <div class="page-tabs-title">
        <h1>{{ title }}</h1>
        <app-image-obscuration-toggle class="phone-eye" />
      </div>
      @if (search) {
        <label class="page-tabs-search" data-testid="page-tabs-search">
          <i class="pi pi-search" aria-hidden="true"></i>
          <input
            type="search"
            enterkeyhint="search"
            autocomplete="off"
            [placeholder]="'Search ' + searchHint"
            [attr.aria-label]="'Search ' + searchHint"
            [value]="query()"
            (input)="onType($any($event.target).value)"
            (keydown.enter)="onType($any($event.target).value, true)"
            data-testid="page-tabs-search-input"
          />
          @if (draft()) {
            <button
              type="button"
              class="page-tabs-clear"
              aria-label="Clear search"
              (click)="onType('', true)"
            >
              <i class="pi pi-times" aria-hidden="true"></i>
            </button>
          }
        </label>
      }
      <nav class="page-tabs" [attr.aria-label]="title">
        @for (tab of shownTabs(); track tab.route) {
          <a
            class="page-tab"
            [routerLink]="tab.route"
            [queryParams]="draft() ? { q: draft() } : {}"
            routerLinkActive="is-active"
            [routerLinkActiveOptions]="{
              paths: 'exact',
              queryParams: 'ignored',
              matrixParams: 'ignored',
              fragment: 'ignored',
            }"
            #active="routerLinkActive"
            [attr.aria-current]="active.isActive ? 'page' : null"
            [attr.data-testid]="tab.testId"
            >{{ tab.label }}</a
          >
        }
      </nav>
    </div>
  `,
  styleUrl: './page-tabs.component.scss',
})
export class PageTabsComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly restore = inject(FilterRestoreService);
  private readonly catalogs = inject(CatalogBrowseService);
  /** What's typed, and whether to search now (Enter, Clear) or once typing pauses. */
  /** What's typed; null drops anything still waiting. */
  private readonly typed = new Subject<{ value: string; now: boolean } | null>();

  @Input({ required: true }) title = '';
  @Input({ required: true })
  set tabs(tabs: readonly PageTab[]) {
    this.allTabs.set(tabs);
  }
  private readonly allTabs = signal<readonly PageTab[]>([]);
  /** The tabs, without those of a catalog that isn't set up. */
  protected readonly shownTabs = computed(() => {
    const tabs = this.allTabs();
    if (!tabs.some((tab) => tab.needsCatalog)) {
      return tabs;
    }
    const ready = new Set(this.catalogs.options().map((option) => option.key));
    return tabs.filter((tab) => !tab.needsCatalog || ready.has(tab.needsCatalog));
  });
  /**
   * A search box that searches the tab you're on, as you type ("q" in the
   * URL, which Scenes, Performers and Studios each read), and goes with you to
   * the other tabs.
   */
  @Input({ transform: booleanAttribute }) search = false;
  /** What the search box looks through, said in it: "scenes", "people"... */
  @Input() searchHint = 'this list';

  protected readonly query = signal('');
  /**
   * The words in the box right now, before the pause that searches: the tab
   * links carry these, so switching tabs mid-typing keeps them.
   */
  protected readonly draft = signal('');
  /** The words in the address last time it changed; null before the first. */
  private urlWords: string | null = null;

  ngOnInit(): void {
    if (this.allTabs().some((tab) => tab.needsCatalog)) {
      this.catalogs.ensureLoaded();
    }
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const words = params.get('q') ?? '';
      // Only another filter changed: what's being typed is left be.
      if (words === this.urlWords) {
        return;
      }
      this.urlWords = words;
      // The address changed from elsewhere (a saved filter put back, say):
      // words typed just before mustn't then replace it.
      this.typed.next(null);
      this.draft.set(words);
      // The box already says it (maybe with a space typed after): left as
      // typed, or the space would vanish once the search runs.
      if (this.query().trim() !== words) {
        this.query.set(words);
      }
    });
    // Filters put back all at once (a saved filter): drop what's waiting,
    // and show the words the address has, even if they didn't change.
    this.restore.restored$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.typed.next(null);
      const words = this.urlWords ?? '';
      this.draft.set(words);
      this.query.set(words);
    });
    // Each new input replaces whatever was waiting: a Clear or Enter can't be
    // undone by typing from just before it, and the same words can be
    // searched again after a Clear (apply skips what the address has already).
    this.typed
      .pipe(
        switchMap((input) =>
          input === null
            ? EMPTY
            : input.now
              ? of(input.value)
              : timer(350).pipe(map(() => input.value)),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((value) => this.apply(value));
  }

  protected onType(value: string, now = false): void {
    const words = value.trim();
    this.draft.set(words);
    // What's in the box, as typed: a Back to other words can then put those in.
    this.query.set(value);
    this.typed.next({ value: words, now });
  }

  private apply(value: string): void {
    if ((this.route.snapshot.queryParamMap.get('q') ?? '') === value) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: value || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
