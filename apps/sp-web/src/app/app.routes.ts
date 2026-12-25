import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { libraryStudioRedirectGuard } from './core/guards/library-studio-redirect.guard';
import { libraryPerformerRedirectGuard } from './core/guards/library-performer-redirect.guard';
import {
  bootstrapOnlyWhenRequiredGuard,
  loginOnlyWhenLoggedOutGuard,
  requireAuthenticatedGuard,
} from './core/guards/auth-route.guard';
import { requireFeedGuard, requirePlaybackGuard } from './core/guards/playback-route.guard';
import {
  requireSetupCompleteGuard,
  setupOnlyWhenIncompleteGuard,
} from './core/guards/setup-route.guard';
import { unsavedChangesGuard } from './core/navigation/unsaved-changes.guard';
import { AppShellLayoutComponent } from './layouts/app-shell-layout/app-shell-layout.component';
import { UnreachablePageComponent } from './features/unreachable/unreachable-page.component';

export const routes: Routes = [
  {
    path: 'bootstrap',
    loadComponent: () =>
      import('./features/auth/bootstrap-page.component').then((m) => m.BootstrapPageComponent),
    canActivate: [bootstrapOnlyWhenRequiredGuard],
  },
  {
    path: 'unreachable',
    // In the main bundle: it's what shows when the rest can't be fetched.
    component: UnreachablePageComponent,
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./features/auth/login-page.component').then((m) => m.LoginPageComponent),
    canActivate: [loginOnlyWhenLoggedOutGuard],
  },
  {
    path: 'setup',
    loadComponent: () =>
      import('./features/setup/setup-page.component').then((m) => m.SetupPageComponent),
    canActivate: [requireAuthenticatedGuard, setupOnlyWhenIncompleteGuard],
  },
  {
    // Full-screen player, outside the app shell (no navigation bars).
    path: 'watch/:sceneId',
    canActivate: [requireAuthenticatedGuard, requireSetupCompleteGuard, requirePlaybackGuard],
    loadComponent: () =>
      import('./pages/watch/watch-page.component').then((m) => m.WatchPageComponent),
  },
  {
    // Full-screen swipe feed of preview clips, outside the app shell.
    path: 'feed',
    canActivate: [requireAuthenticatedGuard, requireSetupCompleteGuard, requireFeedGuard],
    loadComponent: () =>
      import('./pages/feed/feed-page.component').then((m) => m.FeedPageComponent),
  },
  {
    path: '',
    component: AppShellLayoutComponent,
    canActivate: [requireAuthenticatedGuard, requireSetupCompleteGuard],
    children: [
      // Pull to refresh passes through here to rebuild the page in place.
      {
        path: 'refreshing',
        loadComponent: () =>
          import('./shared/pull-to-refresh/refreshing-page.component').then(
            (m) => m.RefreshingPageComponent,
          ),
      },
      {
        path: 'home',
        loadComponent: () =>
          import('./pages/home/home-page.component').then((module) => module.HomePageComponent),
      },
      {
        path: 'scene/:stashId',
        loadComponent: () =>
          import('./pages/scene/scene-page.component').then((m) => m.ScenePageComponent),
      },
      {
        path: 'tools',
        loadComponent: () =>
          import('./pages/tools/tools-page.component').then((m) => m.ToolsPageComponent),
      },
      {
        path: 'tools/activity',
        loadComponent: () =>
          import('./pages/tools/activity-page.component').then((m) => m.ActivityPageComponent),
      },
      {
        path: 'tools/fix',
        loadComponent: () =>
          import('./pages/tools/fix-library-page.component').then((m) => m.FixLibraryPageComponent),
      },
      {
        // Match & rename was one page: its links land on Match scenes or Rename files.
        path: 'tools/organize',
        pathMatch: 'full',
        redirectTo: ({ queryParams }) => {
          const tab = queryParams['tab'];
          const toMatch = tab === 'review' || tab === 'match' || !!queryParams['q'];
          return inject(Router).createUrlTree([toMatch ? '/tools/match' : '/tools/rename'], {
            queryParams: toMatch
              ? { ...(queryParams['q'] ? { q: queryParams['q'] } : {}) }
              : tab === 'settings' || tab === 'rename'
                ? { tab }
                : {},
          });
        },
      },
      {
        path: 'tools/match',
        data: { tool: 'match' },
        loadComponent: () =>
          import('./pages/tools/organize-page.component').then((m) => m.OrganizePageComponent),
      },
      {
        path: 'tools/rename',
        data: { tool: 'rename' },
        loadComponent: () =>
          import('./pages/tools/organize-page.component').then((m) => m.OrganizePageComponent),
      },
      {
        path: 'tools/jobs',
        loadComponent: () =>
          import('./pages/tools/stash-jobs-page.component').then((m) => m.StashJobsPageComponent),
      },
      {
        path: 'tools/samples',
        loadComponent: () =>
          import('./pages/tools/samples-page.component').then((m) => m.SamplesPageComponent),
      },
      {
        path: 'tools/stats',
        loadComponent: () =>
          import('./pages/tools/library-stats-page.component').then(
            (m) => m.LibraryStatsPageComponent,
          ),
      },
      {
        path: 'tools/tags',
        loadComponent: () =>
          import('./pages/tools/tag-cleanup-page.component').then((m) => m.TagCleanupPageComponent),
      },
      {
        path: 'tools/broken',
        loadComponent: () =>
          import('./pages/tools/broken-files-page.component').then(
            (m) => m.BrokenFilesPageComponent,
          ),
      },
      {
        path: 'tools/merge',
        loadComponent: () =>
          import('./pages/tools/merge-page.component').then((m) => m.MergePageComponent),
      },
      {
        // Its old name; links and bookmarks still land.
        path: 'tools/smaller-copies',
        redirectTo: 'tools/better-copies',
        pathMatch: 'full',
      },
      {
        path: 'tools/better-copies',
        loadComponent: () =>
          import('./pages/tools/smaller-copies-page.component').then(
            (m) => m.SmallerCopiesPageComponent,
          ),
      },
      {
        // Searches Prowlarr for wanted scenes Whisparr hasn't found: part of Wanted.
        path: 'wanted/find-missing',
        loadComponent: () =>
          import('./pages/tools/find-missing-page.component').then(
            (m) => m.FindMissingPageComponent,
          ),
      },
      {
        path: 'tools/schedules',
        loadComponent: () =>
          import('./pages/tools/schedules-page.component').then((m) => m.SchedulesPageComponent),
      },
      {
        path: 'tools/duplicates',
        loadComponent: () =>
          import('./pages/tools/duplicates-page.component').then((m) => m.DuplicatesPageComponent),
      },
      {
        path: 'search',
        loadComponent: () =>
          import('./pages/search/search-page.component').then((m) => m.SearchPageComponent),
      },
      {
        path: 'scenes',
        loadComponent: () =>
          import('./pages/scenes/scenes-page.component').then((m) => m.ScenesPageComponent),
      },
      {
        path: 'calendar',
        loadComponent: () =>
          import('./pages/calendar/calendar-page.component').then((m) => m.CalendarPageComponent),
      },
      {
        path: 'watch-later',
        loadComponent: () =>
          import('./pages/watch-later/watch-later-page.component').then(
            (m) => m.WatchLaterPageComponent,
          ),
      },
      {
        path: 'chapters',
        loadComponent: () =>
          import('./pages/chapters/chapters-page.component').then((m) => m.ChaptersPageComponent),
      },
      {
        path: 'history',
        loadComponent: () =>
          import('./pages/history/history-page.component').then((m) => m.HistoryPageComponent),
      },
      {
        path: 'you-may-enjoy',
        loadComponent: () =>
          import('./pages/you-may-enjoy/you-may-enjoy-page.component').then(
            (m) => m.YouMayEnjoyPageComponent,
          ),
      },
      {
        path: 'following',
        loadComponent: () =>
          import('./pages/following/following-page.component').then(
            (m) => m.FollowingPageComponent,
          ),
      },
      {
        // Everything waiting on you, in one place.
        path: 'todo',
        loadComponent: () =>
          import('./pages/todo/todo-page.component').then((m) => m.TodoPageComponent),
      },
      {
        // Everything you asked for, and where each one is.
        path: 'wanted',
        loadComponent: () =>
          import('./pages/acquisition/acquisition-page.component').then(
            (m) => m.AcquisitionPageComponent,
          ),
      },
      {
        // Its old address: links and bookmarks still land, filters and all.
        path: 'acquisition',
        redirectTo: 'wanted',
        pathMatch: 'full',
      },
      {
        // Downloads and drop-ins on their way into the library.
        path: 'processing',
        loadComponent: () =>
          import('./pages/processing/processing-page.component').then(
            (m) => m.ProcessingPageComponent,
          ),
      },
      {
        // Its older addresses, from Queue and then Library tools.
        path: 'find-missing',
        redirectTo: 'wanted/find-missing',
        pathMatch: 'full',
      },
      {
        path: 'tools/find-missing',
        redirectTo: 'wanted/find-missing',
        pathMatch: 'full',
      },
      {
        // A scene in your own Stash library: details and a Play button.
        path: 'library/scene/:sceneId',
        loadComponent: () =>
          import('./pages/local-scene/local-scene-page.component').then(
            (m) => m.LocalScenePageComponent,
          ),
      },
      {
        // From a library scene's performer: their catalog page when they're linked, else their library page.
        path: 'library/performer/:id/all',
        canActivate: [libraryPerformerRedirectGuard],
        children: [],
      },
      {
        path: 'library/performer/:id',
        data: { kind: 'performer' },
        loadComponent: () =>
          import('./pages/local-collection/local-collection-page.component').then(
            (m) => m.LocalCollectionPageComponent,
          ),
      },
      {
        // From a library scene's studio: its catalog page when it's linked, else its library page.
        path: 'library/studio/:id/all',
        canActivate: [libraryStudioRedirectGuard],
        children: [],
      },
      {
        path: 'library/studio/:id',
        data: { kind: 'studio' },
        loadComponent: () =>
          import('./pages/local-collection/local-collection-page.component').then(
            (m) => m.LocalCollectionPageComponent,
          ),
      },
      {
        path: 'library',
        loadComponent: () =>
          import('./pages/library/library-page.component').then((m) => m.LibraryPageComponent),
      },
      {
        path: 'performers',
        loadComponent: () =>
          import('./pages/performers/performers-page.component').then(
            (m) => m.PerformersPageComponent,
          ),
      },
      {
        path: 'studios',
        loadComponent: () =>
          import('./pages/studios/studios-page.component').then((m) => m.StudiosPageComponent),
      },
      {
        // Full movies from ThePornDB, a catalog of their own (issue #193).
        path: 'movies',
        loadComponent: () =>
          import('./pages/movies/movies-page.component').then((m) => m.MoviesPageComponent),
      },
      {
        path: 'movie/:movieId',
        loadComponent: () =>
          import('./pages/movie/movie-page.component').then((m) => m.MoviePageComponent),
      },
      {
        path: 'performer/:performerId',
        loadComponent: () =>
          import('./pages/performer/performer-page.component').then(
            (m) => m.PerformerPageComponent,
          ),
      },
      {
        path: 'studio/:studioId',
        loadComponent: () =>
          import('./pages/studio/studio-page.component').then((m) => m.StudioPageComponent),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./pages/settings/settings-page.component').then((m) => m.SettingsPageComponent),
        children: [
          {
            path: '',
            loadComponent: () =>
              import('./pages/settings/settings-overview-page.component').then(
                (m) => m.SettingsOverviewPageComponent,
              ),
          },
          {
            path: 'integrations',
            loadComponent: () =>
              import('./pages/settings/settings-integrations-page.component').then(
                (m) => m.SettingsIntegrationsPageComponent,
              ),
          },
          {
            path: 'indexing',
            loadComponent: () =>
              import('./pages/settings/indexing-settings-page.component').then(
                (m) => m.IndexingSettingsPageComponent,
              ),
          },
          {
            path: 'notifications',
            canDeactivate: [unsavedChangesGuard],
            loadComponent: () =>
              import('./pages/settings/settings-notifications-page.component').then(
                (m) => m.SettingsNotificationsPageComponent,
              ),
          },
          {
            path: 'automation',
            loadComponent: () =>
              import('./pages/settings/settings-automation-page.component').then(
                (m) => m.SettingsAutomationPageComponent,
              ),
          },
          {
            path: 'hidden',
            canDeactivate: [unsavedChangesGuard],
            loadComponent: () =>
              import('./pages/settings/settings-hidden-page.component').then(
                (m) => m.SettingsHiddenPageComponent,
              ),
          },
          {
            path: 'setup-check',
            loadComponent: () =>
              import('./pages/settings/settings-setup-check-page.component').then(
                (m) => m.SettingsSetupCheckPageComponent,
              ),
          },
          {
            path: 'appearance',
            canDeactivate: [unsavedChangesGuard],
            loadComponent: () =>
              import('./pages/settings/settings-appearance-page.component').then(
                (m) => m.SettingsAppearancePageComponent,
              ),
          },
          {
            path: 'playback',
            loadComponent: () =>
              import('./pages/settings/settings-playback-page.component').then(
                (m) => m.SettingsPlaybackPageComponent,
              ),
          },
          {
            path: 'privacy',
            loadComponent: () =>
              import('./pages/settings/settings-privacy-page.component').then(
                (m) => m.SettingsPrivacyPageComponent,
              ),
          },
          {
            path: 'account',
            loadComponent: () =>
              import('./pages/settings/settings-account-page.component').then(
                (m) => m.SettingsAccountPageComponent,
              ),
          },
          {
            path: 'about',
            loadComponent: () =>
              import('./pages/settings/settings-about-page.component').then(
                (m) => m.SettingsAboutPageComponent,
              ),
          },
          {
            path: 'logs',
            loadComponent: () =>
              import('./pages/settings/settings-logs-page.component').then(
                (m) => m.SettingsLogsPageComponent,
              ),
          },
        ],
      },
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'home',
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
