import { DataChangesService } from '../../core/todo/data-changes';
import { TodoCountsStore } from '../../core/todo/todo-counts.store';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { lockPageScroll, unlockPageScroll } from '../../core/navigation/page-scroll-lock';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { debounceTime, defer, finalize, merge, of, switchMap, timer } from 'rxjs';
import { catchError, filter } from 'rxjs/operators';
import { AuthService } from '../../core/api/auth.service';
import { ThemeToggleComponent } from '../../shared/theme-toggle/theme-toggle.component';
import { ThemeService } from '../../core/theme/theme.service';
import { ImageObscurationToggleComponent } from '../../shared/image-obscuration-toggle/image-obscuration-toggle.component';
import { RuntimeHealthService } from '../../core/api/runtime-health.service';
import { summarizeRuntimeDegradedState } from '../../core/api/runtime-health.types';
import { SetupService } from '../../core/api/setup.service';
import { SetupStatusStore } from '../../core/api/setup-status.store';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';
import { summarizeDegradedSetupState } from '../../core/api/setup.types';
import { PlaybackSettingsService } from '../../core/playback/playback-settings.service';
import { QuickSearchComponent } from '../../shared/quick-search/quick-search.component';
import { WhatsNewComponent } from '../../shared/whats-new/whats-new.component';
import { NavigationHistoryService } from '../../core/navigation/navigation-history.service';
import { BackScrollService } from '../../core/navigation/back-scroll.service';
import { ArtworkAccentService } from '../../core/theme/artwork-accent.service';
import { PullToRefreshComponent } from '../../shared/pull-to-refresh/pull-to-refresh.component';

interface ShellDegradedState {
  kind: 'setup' | 'runtime';
  eyebrow: string;
  message: string;
}

interface ShellNavItem {
  label: string;
  route: string;
  icon: string;
  exact: boolean;
  activePrefixes?: readonly string[];
  /** Shown only while Settings → Playback has this turned on. */
  playbackFeature?: 'feed';
}

const HOME_NAV_ITEM: ShellNavItem = {
  label: 'Home',
  route: '/home',
  icon: 'pi pi-home',
  exact: true,
};

/** To do: everything waiting on you, with its count. */
const TODO_NAV_ITEM: ShellNavItem = {
  label: 'To do',
  route: '/todo',
  icon: 'pi pi-check-square',
  exact: true,
};

const CALENDAR_NAV_ITEM: ShellNavItem = {
  label: 'Calendar',
  route: '/calendar',
  icon: 'pi pi-calendar',
  exact: true,
};

/** Wanted: everything you asked for, and where each one is. */
const WANTED_NAV_ITEM: ShellNavItem = {
  label: 'Wanted',
  route: '/wanted',
  icon: 'pi pi-star',
  exact: false,
  activePrefixes: ['/wanted'],
};

/** Downloads: what's on its way into the library. */
const DOWNLOADS_NAV_ITEM: ShellNavItem = {
  label: 'Downloads',
  route: '/processing',
  icon: 'pi pi-download',
  exact: false,
  activePrefixes: ['/processing'],
};

/** The phone's Wanted tab: Downloads opens from it, so it stays lit there too. */
const MOBILE_WANTED_NAV_ITEM: ShellNavItem = {
  ...WANTED_NAV_ITEM,
  activePrefixes: ['/wanted', '/processing'],
};

/** Browse: Scenes, People and Studios as tabs of one page. */
const BROWSE_NAV_ITEM: ShellNavItem = {
  label: 'Browse',
  route: '/scenes',
  icon: 'pi pi-compass',
  exact: false,
  activePrefixes: [
    '/scenes',
    '/scene/',
    '/performers',
    '/performer/',
    '/studios',
    '/studio/',
    '/movies',
    '/movie/',
  ],
};

const LIBRARY_NAV_ITEM: ShellNavItem = {
  label: 'Library',
  route: '/library',
  icon: 'pi pi-folder-open',
  exact: false,
  activePrefixes: ['/library'],
};

const FOLLOWING_NAV_ITEM: ShellNavItem = {
  label: 'Following',
  route: '/following',
  icon: 'pi pi-bell',
  exact: true,
};

const SETTINGS_NAV_ITEM: ShellNavItem = {
  label: 'Settings',
  route: '/settings',
  icon: 'pi pi-cog',
  exact: false,
};

const SEARCH_NAV_ITEM: ShellNavItem = {
  label: 'Search',
  route: '/search',
  icon: 'pi pi-search',
  exact: true,
};

const FEED_NAV_ITEM: ShellNavItem = {
  label: 'Swipe feed',
  route: '/feed',
  icon: 'pi pi-mobile',
  exact: true,
  playbackFeature: 'feed',
};

const TOOLS_NAV_ITEM: ShellNavItem = {
  label: 'Tools',
  route: '/tools',
  icon: 'pi pi-wrench',
  exact: false,
  activePrefixes: ['/tools'],
};

const WATCH_LATER_NAV_ITEM: ShellNavItem = {
  label: 'Watch later',
  route: '/watch-later',
  icon: 'pi pi-bookmark',
  exact: true,
};

const HISTORY_NAV_ITEM: ShellNavItem = {
  label: 'History',
  route: '/history',
  icon: 'pi pi-history',
  exact: true,
};

const CHAPTERS_NAV_ITEM: ShellNavItem = {
  label: 'Chapters',
  route: '/chapters',
  icon: 'pi pi-list',
  exact: true,
};

/** The phone's Browse tab: also lit for Search, Calendar and Following, which it leads to. */
const MOBILE_BROWSE_NAV_ITEM: ShellNavItem = {
  ...BROWSE_NAV_ITEM,
  activePrefixes: [...(BROWSE_NAV_ITEM.activePrefixes ?? []), '/search', '/calendar', '/following'],
};

interface ShellNavGroup {
  /** Shown above the group in the sidebar; none for the first and last. */
  label: string | null;
  items: readonly ShellNavItem[];
}

const DESKTOP_NAV_GROUPS: readonly ShellNavGroup[] = [
  { label: null, items: [HOME_NAV_ITEM, SEARCH_NAV_ITEM] },
  {
    label: 'Browse',
    items: [BROWSE_NAV_ITEM, CALENDAR_NAV_ITEM, FOLLOWING_NAV_ITEM],
  },
  { label: 'Your library', items: [LIBRARY_NAV_ITEM, FEED_NAV_ITEM, TOOLS_NAV_ITEM] },
  { label: null, items: [TODO_NAV_ITEM, WANTED_NAV_ITEM, DOWNLOADS_NAV_ITEM] },
  { label: null, items: [SETTINGS_NAV_ITEM] },
];

// Browse holds search and everything to look through; Library, To do and
// Wanted are checked often, so they get tabs too. Downloads is in More, and
// a button on Wanted.
const MOBILE_PRIMARY_NAV_ITEMS: readonly ShellNavItem[] = [
  HOME_NAV_ITEM,
  MOBILE_BROWSE_NAV_ITEM,
  LIBRARY_NAV_ITEM,
  TODO_NAV_ITEM,
  MOBILE_WANTED_NAV_ITEM,
];

/** More, on a phone: the rest, in a few short groups. */
const MOBILE_SECONDARY_NAV_GROUPS: readonly ShellNavGroup[] = [
  { label: 'Browse', items: [FOLLOWING_NAV_ITEM, CALENDAR_NAV_ITEM, SEARCH_NAV_ITEM] },
  {
    label: 'Watching',
    items: [WATCH_LATER_NAV_ITEM, HISTORY_NAV_ITEM, CHAPTERS_NAV_ITEM, FEED_NAV_ITEM],
  },
  { label: 'Your library', items: [DOWNLOADS_NAV_ITEM, TOOLS_NAV_ITEM] },
  { label: null, items: [SETTINGS_NAV_ITEM] },
];

@Component({
  selector: 'app-shell-layout',
  imports: [
    PullToRefreshComponent,
    RouterLink,
    RouterOutlet,
    ThemeToggleComponent,
    ImageObscurationToggleComponent,
    QuickSearchComponent,
    WhatsNewComponent,
  ],
  templateUrl: './app-shell-layout.component.html',
  styleUrl: './app-shell-layout.component.scss',
})
export class AppShellLayoutComponent implements OnInit, OnDestroy {
  private static readonly SETUP_STATUS_POLL_INTERVAL_MS = 30_000;
  private static readonly ATTENTION_POLL_INTERVAL_MS = 60_000;
  /** Changes that come together (several answers in a row) are read once. */
  private static readonly CHANGE_SETTLE_MS = 300;
  private static readonly PHONE_SHELL_MEDIA_QUERY = '(max-width: 720px)';
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly setupService = inject(SetupService);
  private readonly todoCounts = inject(TodoCountsStore);
  private readonly dataChanges = inject(DataChangesService);
  private readonly runtimeHealthService = inject(RuntimeHealthService);
  private readonly setupStatusStore = inject(SetupStatusStore);
  private readonly notifications = inject(AppNotificationsService);
  private readonly appLock = inject(AppLockService);
  private readonly themeService = inject(ThemeService);
  private readonly playbackSettings = inject(PlaybackSettingsService);
  private readonly navigationHistory = inject(NavigationHistoryService);
  private readonly backScroll = inject(BackScrollService);
  /** Accent "Match the artwork": runs for as long as the app is open. */
  protected readonly artworkAccent = inject(ArtworkAccentService);
  private readonly phoneShellMediaQuery = this.createPhoneShellMediaQuery();
  private readonly phoneShellMediaChangeHandler = (event: MediaQueryListEvent) => {
    this.mobileShell.set(event.matches);
    if (!event.matches) {
      this.moreMenuOpen.set(false);
    }
  };

  protected readonly desktopNavGroups = computed(() =>
    DESKTOP_NAV_GROUPS.map((group) => ({
      label: group.label,
      items: this.visibleNavItems(group.items),
    })).filter((group) => group.items.length > 0),
  );
  protected readonly mobilePrimaryNavItems = computed(() =>
    this.visibleNavItems(MOBILE_PRIMARY_NAV_ITEMS),
  );
  protected readonly mobileSecondaryNavGroups = computed(() =>
    MOBILE_SECONDARY_NAV_GROUPS.map((group) => ({
      label: group.label,
      items: this.visibleNavItems(group.items),
    })).filter((group) => group.items.length > 0),
  );
  protected readonly mobileSecondaryNavItems = computed(() =>
    this.mobileSecondaryNavGroups().flatMap((group) => group.items),
  );
  /** Everything waiting on you, shown as a count on To do. */
  protected readonly todoCount = this.todoCounts.total;
  protected readonly collapsed = signal(false);
  protected readonly isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
  protected readonly mobileShell = signal(this.phoneShellMediaQuery?.matches ?? false);
  protected readonly moreMenuOpen = signal(false);
  private readonly shellDocument = inject(DOCUMENT);
  private moreMenuLocked = false;
  /** The page behind the More menu stays put while it's open. */
  private readonly lockBehindMoreMenu = effect(() => {
    const open = this.moreMenuOpen();
    if (open === this.moreMenuLocked) {
      return;
    }
    this.moreMenuLocked = open;
    const doc = this.shellDocument;
    if (open) {
      lockPageScroll(doc);
    } else {
      unlockPageScroll(doc);
    }
  });
  protected readonly loggingOut = signal(false);
  protected readonly currentUrl = signal(this.router.url);
  protected readonly authStatus = this.authService.status;
  protected readonly runtimeHealth = this.runtimeHealthService.status;
  protected readonly degradedState = computed<ShellDegradedState | null>(() => {
    const setupState = summarizeDegradedSetupState(this.setupStatusStore.status());
    if (setupState) {
      return {
        kind: 'setup',
        eyebrow: 'Repair needed',
        message: setupState.message,
      };
    }

    const runtimeState = summarizeRuntimeDegradedState(
      this.runtimeHealth(),
      this.setupStatusStore.status()?.catalogProvider ?? null,
    );
    if (!runtimeState) {
      return null;
    }

    return {
      kind: 'runtime',
      eyebrow: 'Runtime outage',
      message: runtimeState.message,
    };
  });
  /** More is lit for a page only it leads to: not one a tab already lights (Search for Scenes). */
  protected readonly moreNavActive = computed(() => {
    const currentUrl = this.currentUrl();
    if (this.mobilePrimaryNavItems().some((item) => this.matchesNavItem(item, currentUrl))) {
      return false;
    }
    return this.mobileSecondaryNavItems().some((item) => this.matchesNavItem(item, currentUrl));
  });

  ngOnInit(): void {
    // So the back button on More's sections knows where you came from.
    this.navigationHistory.start();
    // Browser Back returns to where you were on the page, once it has loaded.
    this.backScroll.start();
    void this.appLock.refresh();
    // The saved theme may have changed on another device.
    void this.themeService.syncFromServer();
    // Whether Play buttons, previews and the swipe feed are shown.
    void this.playbackSettings.ensureLoaded();
    this.runtimeHealthService.ensureStarted();
    this.currentUrl.set(this.normalizeUrl(this.router.url));

    if (this.phoneShellMediaQuery) {
      this.mobileShell.set(this.phoneShellMediaQuery.matches);
      this.phoneShellMediaQuery.addEventListener('change', this.phoneShellMediaChangeHandler);
    }

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.currentUrl.set(this.normalizeUrl(event.urlAfterRedirects));
        this.moreMenuOpen.set(false);
      });

    merge(
      of(null),
      this.router.events.pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      ),
      timer(
        AppShellLayoutComponent.SETUP_STATUS_POLL_INTERVAL_MS,
        AppShellLayoutComponent.SETUP_STATUS_POLL_INTERVAL_MS,
      ),
    )
      .pipe(
        switchMap(() => this.setupService.getStatus().pipe(catchError(() => of(null)))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((setupStatus) => {
        if (!setupStatus) {
          return;
        }

        this.setupStatusStore.sync(setupStatus);
      });

    merge(
      of(null),
      this.router.events.pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      ),
      timer(
        AppShellLayoutComponent.ATTENTION_POLL_INTERVAL_MS,
        AppShellLayoutComponent.ATTENTION_POLL_INTERVAL_MS,
      ),
      // Read again as soon as something changes, so the count goes the
      // moment you deal with what it was for.
      this.dataChanges.changed$.pipe(debounceTime(AppShellLayoutComponent.CHANGE_SETTLE_MS)),
    )
      .pipe(
        filter(() => typeof document === 'undefined' || document.visibilityState !== 'hidden'),
        switchMap(() =>
          defer(() => this.todoCounts.load() ?? of(null)).pipe(catchError(() => of(null))),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((counts) => {
        if (counts) {
          this.todoCounts.set(counts);
        }
      });
  }

  ngOnDestroy(): void {
    if (this.moreMenuLocked) {
      unlockPageScroll(this.shellDocument);
    }
    this.phoneShellMediaQuery?.removeEventListener('change', this.phoneShellMediaChangeHandler);
    this.runtimeHealthService.stop();
  }

  protected toggleCollapsed(): void {
    this.collapsed.update((value) => !value);
  }

  protected toggleMoreMenu(): void {
    this.moreMenuOpen.update((value) => !value);
  }

  protected closeMoreMenu(): void {
    this.moreMenuOpen.set(false);
  }

  protected isNavItemActive(item: ShellNavItem): boolean {
    return this.matchesNavItem(item, this.currentUrl());
  }

  protected logout(): void {
    if (this.loggingOut()) {
      return;
    }

    this.loggingOut.set(true);

    this.authService
      .logout()
      .pipe(
        finalize(() => {
          this.loggingOut.set(false);
        }),
      )
      .subscribe({
        next: () => {
          this.notifications.info('Signed out');
          void this.router.navigateByUrl('/login');
        },
        error: () => {
          this.authService.clearStatus();
          void this.router.navigateByUrl('/login');
        },
      });
  }

  /** Hides entries for playback features turned off in Settings → Playback. */
  private visibleNavItems(items: readonly ShellNavItem[]): readonly ShellNavItem[] {
    const feed = this.playbackSettings.feedEnabled();
    return items.filter((item) => item.playbackFeature !== 'feed' || feed);
  }

  private createPhoneShellMediaQuery(): MediaQueryList | null {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return null;
    }

    return window.matchMedia(AppShellLayoutComponent.PHONE_SHELL_MEDIA_QUERY);
  }

  private matchesNavItem(item: ShellNavItem, currentUrl: string): boolean {
    const normalizedUrl = this.normalizeUrl(currentUrl);
    if (item.exact) {
      return normalizedUrl === item.route;
    }

    const activePrefixes = item.activePrefixes?.length ? item.activePrefixes : [item.route];
    return activePrefixes.some((prefix) => this.matchesRoutePrefix(normalizedUrl, prefix));
  }

  private matchesRoutePrefix(url: string, prefix: string): boolean {
    if (prefix.endsWith('/')) {
      return url.startsWith(prefix);
    }

    return url === prefix || url.startsWith(`${prefix}/`);
  }

  private normalizeUrl(url: string): string {
    return url.split('?')[0]?.split('#')[0] || '/';
  }
}
