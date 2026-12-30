import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { NavigationHistoryService, pageLabel } from './navigation-history.service';
import { samePage } from '../../pages/watch/watch-page.component';

@Component({ template: '' })
class BlankComponent {}

describe('NavigationHistoryService', () => {
  it('remembers the page before this one', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: BlankComponent }])],
    });
    const router = TestBed.inject(Router);
    const history = TestBed.inject(NavigationHistoryService);
    history.start();

    await router.navigateByUrl('/wanted');
    expect(history.previous()).toBeNull();
    await router.navigateByUrl('/performers');
    expect(history.previous()).toBe('/wanted');
  });

  it('knows the page behind this one in the browser, after replaced addresses and Back and Forward', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      // A history that sends Back and Forward on to the router, like a browser's.
      providers: [
        provideRouter([{ path: '**', component: BlankComponent }]),
        provideLocationMocks(),
      ],
    });
    const router = TestBed.inject(Router);
    const history = TestBed.inject(NavigationHistoryService);
    const location = TestBed.inject(Location);
    // As the app does on start: from now on the router follows Back and Forward.
    router.initialNavigation();
    const popped = () =>
      new Promise<void>((resolve) => {
        const sub = router.events.subscribe((event) => {
          if (event instanceof NavigationEnd) {
            sub.unsubscribe();
            resolve();
          }
        });
      });
    history.start();

    await router.navigateByUrl('/search?q=anna');
    await router.navigateByUrl('/library/scene/1');
    expect(history.behind()).toBe('/search?q=anna');

    // Back to the search, and new words typed into it (the address is replaced).
    let done = popped();
    location.back();
    await done;
    await router.navigateByUrl('/search?q=beth', { replaceUrl: true });
    // Forward to the scene: what's behind it now is the "beth" search.
    done = popped();
    location.forward();
    await done;
    expect(router.url).toBe('/library/scene/1');
    expect(history.behind()).toBe('/search?q=beth');

    // From the scene, a new search, then Back to the scene.
    await router.navigateByUrl('/search');
    await router.navigateByUrl('/search?q=anna', { replaceUrl: true });
    done = popped();
    location.back();
    await done;
    expect(router.url).toBe('/library/scene/1');
    // The page the router just left was "anna", but the browser's Back leads to "beth".
    expect(history.previous()).toBe('/search?q=anna');
    expect(history.behind()).toBe('/search?q=beth');
  });

  it('lets the player go back to the feed only when the feed is behind it in the browser', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankComponent }]),
        provideLocationMocks(),
      ],
    });
    const router = TestBed.inject(Router);
    const history = TestBed.inject(NavigationHistoryService);
    const location = TestBed.inject(Location);
    router.initialNavigation();
    const popped = () =>
      new Promise<void>((resolve) => {
        const sub = router.events.subscribe((event) => {
          if (event instanceof NavigationEnd) {
            sub.unsubscribe();
            resolve();
          }
        });
      });
    // The player's Back, as it decides: back in history, or open the feed.
    const playerBack = async () => {
      if (samePage(history.behind(), '/feed')) {
        const done = popped();
        location.back();
        await done;
      } else {
        await router.navigateByUrl('/feed');
      }
    };
    history.start();

    // Opened straight on the player: nothing known behind it, so Back opens the feed.
    await router.navigateByUrl('/watch/1?returnTo=%2Ffeed');
    await playerBack();
    expect(router.url).toBe('/feed');
    // The browser's Back returns to the player; its Back still opens the feed.
    let done = popped();
    location.back();
    await done;
    expect(router.url).toBe('/watch/1?returnTo=%2Ffeed');
    await playerBack();
    expect(router.url).toBe('/feed');

    // Home, the feed, Play: the player's Back goes back to the feed, and the
    // feed's own Back (its X) then leaves for Home, not the player again.
    await router.navigateByUrl('/home');
    await router.navigateByUrl('/feed');
    await router.navigateByUrl('/watch/2?returnTo=%2Ffeed');
    await playerBack();
    expect(router.url).toBe('/feed');
    done = popped();
    location.back();
    await done;
    expect(router.url).toBe('/home');
  });

  it('names pages for the back button', () => {
    expect(pageLabel(null)).toBe('Home');
    expect(pageLabel('/wanted?lifecycle=FAILED')).toBe('Wanted');
    expect(pageLabel('/settings/indexing')).toBe('Indexing');
    expect(pageLabel('/scene/abc?returnTo=%2Fscenes')).toBe('Scene');
    expect(pageLabel('/library/performer/7')).toBe('Performer');
    expect(pageLabel('/somewhere/else')).toBe('Back');
  });
});
