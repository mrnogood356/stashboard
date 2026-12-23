import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { NavigationStart, Router, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { CatalogBrowseService, type CatalogBrowseProviders } from './catalog-browse.service';

describe('CatalogBrowseService', () => {
  afterEach(() => TestBed.resetTestingModule());

  const stashdbOnly: CatalogBrowseProviders = {
    instance: 'STASHDB',
    available: [{ key: 'STASHDB', label: 'StashDB', browseOnly: false }],
  };
  const withThePornDb: CatalogBrowseProviders = {
    instance: 'STASHDB',
    available: [
      { key: 'STASHDB', label: 'StashDB', browseOnly: false },
      { key: 'THEPORNDB', label: 'ThePornDB', browseOnly: true },
    ],
  };

  function setup() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    return {
      browse: TestBed.inject(CatalogBrowseService),
      http: TestBed.inject(HttpTestingController),
    };
  }

  it('shows a catalog set up since the app loaded, the next time a browse page opens', () => {
    const { browse, http } = setup();

    browse.ensureLoaded();
    http.expectOne('/api/catalog/providers').flush(stashdbOnly);
    expect(browse.hasChoice()).toBe(false);

    // ThePornDB is set up in Settings; then Browse is opened again.
    browse.ensureLoaded();
    http.expectOne('/api/catalog/providers').flush(withThePornDb);

    expect(browse.hasChoice()).toBe(true);
    expect(browse.options().map((option) => option.key)).toEqual(['STASHDB', 'THEPORNDB']);
    http.verify();
  });

  it('drops a catalog remembered from an earlier visit once it turns out not to be ready', async () => {
    localStorage.setItem('stashboard.browseProvider', 'FANSDB');
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'scenes', component: Blank }]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const http = TestBed.inject(HttpTestingController);
    try {
      await TestBed.inject(Router).navigateByUrl('/scenes');
      // Before the server answers, the remembered catalog is all there is.
      expect(browse.currentCatalog()).toBe('FANSDB');

      browse.ensureLoaded();
      http.expectOne('/api/catalog/providers').flush(stashdbOnly);

      expect(browse.currentCatalog()).toBe('STASHDB');
      expect(browse.providerForRequest()).toBeNull();
    } finally {
      localStorage.clear();
    }
  });

  it('keeps Home on the main catalog even with a catalog in its address', async () => {
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'home', component: Blank },
          { path: 'scene/:id', component: Blank },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    browse.ensureLoaded();
    TestBed.inject(HttpTestingController).expectOne('/api/catalog/providers').flush(withThePornDb);
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/home?provider=THEPORNDB');
    expect(browse.providerForRequest()).toBeNull();

    // A scene opened with a catalog in its address still uses it.
    await router.navigateByUrl('/scene/1?provider=THEPORNDB');
    expect(browse.providerForRequest()).toBe('THEPORNDB');
  });

  it('browses the catalog a link names from then on, not the one browsed last', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'home', component: Blank },
          { path: 'scenes', component: Blank },
          { path: 'scene/:id', component: Blank },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      browse.ensureLoaded();
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('THEPORNDB');

      // A StashDB row's link on Home.
      await router.navigateByUrl('/scenes?provider=STASHDB&sort=DATE');
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('STASHDB');
      expect(browse.providerForRequest()).toBeNull();

      // Back to Browse later, from the menu: still StashDB.
      await router.navigateByUrl('/home');
      await router.navigateByUrl('/scenes');
      expect(browse.currentCatalog()).toBe('STASHDB');
      expect(localStorage.getItem('stashboard.browseProvider')).toBe('STASHDB');

      // A scene page's catalog in its address doesn't change Browse's.
      await router.navigateByUrl('/scene/1?provider=THEPORNDB');
      expect(browse.selected()).toBe('STASHDB');
      http.verify();
    } finally {
      localStorage.clear();
    }
  });

  it('reads a linked catalog past a #fragment, and keeps your choice for a catalog that isn’t ready', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'scenes', component: Blank }]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      browse.ensureLoaded();
      http.expectOne('/api/catalog/providers').flush(withThePornDb);

      // FansDB isn't set up: the link doesn't replace ThePornDB, and the
      // page's lists come from the main catalog, as the server answers for
      // FansDB, before the fresh answer and after it.
      await router.navigateByUrl('/scenes?provider=FANSDB#top');
      expect(browse.providerForRequest()).toBe('FANSDB');
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.currentCatalog()).toBe('STASHDB');
      expect(browse.providerForRequest()).toBeNull();
      expect(browse.selected()).toBe('THEPORNDB');
      expect(localStorage.getItem('stashboard.browseProvider')).toBe('THEPORNDB');

      await router.navigateByUrl('/scenes?provider=STASHDB#top');
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('STASHDB');
    } finally {
      localStorage.clear();
    }
  });

  it('decides a linked catalog once it knows which are ready, opened before it knew', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'scenes', component: Blank },
          { path: 'home', component: Blank },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      await router.navigateByUrl('/scenes?provider=STASHDB');
      browse.ensureLoaded();
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('STASHDB');

      // A link left behind before the answer came doesn't count.
      localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([
            { path: 'scenes', component: Blank },
            { path: 'home', component: Blank },
          ]),
        ],
      });
      const fresh = TestBed.inject(CatalogBrowseService);
      const freshRouter = TestBed.inject(Router);
      await freshRouter.navigateByUrl('/scenes?provider=STASHDB');
      await freshRouter.navigateByUrl('/home');
      fresh.ensureLoaded();
      TestBed.inject(HttpTestingController)
        .expectOne('/api/catalog/providers')
        .flush(withThePornDb);
      expect(fresh.selected()).toBe('THEPORNDB');
    } finally {
      localStorage.clear();
    }
  });

  it('drops a waiting link as soon as you leave its page, even if the answer comes mid-way', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'scenes', component: Blank },
          { path: 'home', component: Blank },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      await router.navigateByUrl('/scenes?provider=STASHDB');
      browse.ensureLoaded();
      const request = http.expectOne('/api/catalog/providers');
      // The answer arrives after leaving starts, before the next page ends.
      const answered = router.events.subscribe((event) => {
        if (event instanceof NavigationStart) {
          request.flush(withThePornDb);
        }
      });
      await router.navigateByUrl('/home');
      answered.unsubscribe();
      expect(browse.selected()).toBe('THEPORNDB');
    } finally {
      localStorage.clear();
    }
  });

  it('judges a linked catalog by a fresh answer, not by what it knew before', async () => {
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'scenes', component: Blank }]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      browse.ensureLoaded();
      http.expectOne('/api/catalog/providers').flush(stashdbOnly);

      // ThePornDB is set up in Settings; then a link to it is opened. Its
      // first lists come from ThePornDB, before the fresh answer says so.
      await router.navigateByUrl('/scenes?provider=THEPORNDB');
      expect(browse.providerForRequest()).toBe('THEPORNDB');
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('THEPORNDB');
      expect(localStorage.getItem('stashboard.browseProvider')).toBe('THEPORNDB');

      // ThePornDB is removed; a request asked before the next link doesn't decide it.
      localStorage.clear();
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([{ path: 'scenes', component: Blank }]),
        ],
      });
      const fresh = TestBed.inject(CatalogBrowseService);
      const freshRouter = TestBed.inject(Router);
      const freshHttp = TestBed.inject(HttpTestingController);
      fresh.ensureLoaded();
      const early = freshHttp.expectOne('/api/catalog/providers');
      await freshRouter.navigateByUrl('/scenes?provider=THEPORNDB');
      early.flush(withThePornDb);
      expect(fresh.selected()).toBe('STASHDB');
      freshHttp.expectOne('/api/catalog/providers').flush(stashdbOnly);
      expect(fresh.selected()).toBe('STASHDB');
      expect(localStorage.getItem('stashboard.browseProvider')).toBeNull();
      freshHttp.verify();
    } finally {
      localStorage.clear();
    }
  });

  it('keeps a waiting link when leaving its page is cancelled', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    let allowLeave = false;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'scenes', component: Blank },
          { path: 'home', component: Blank, canActivate: [() => allowLeave] },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      await router.navigateByUrl('/scenes?provider=STASHDB');
      const request = http.expectOne('/api/catalog/providers');
      await router.navigateByUrl('/home');
      expect(router.url).toBe('/scenes?provider=STASHDB');
      request.flush(withThePornDb);
      expect(browse.selected()).toBe('STASHDB');
      allowLeave = true;
    } finally {
      localStorage.clear();
    }
  });

  it('keeps your choice when a link’s answer comes mid-way and its page is cancelled', async () => {
    localStorage.setItem('stashboard.browseProvider', 'THEPORNDB');
    @Component({ template: '' })
    class Blank {}
    let allow = true;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'scenes', component: Blank },
          { path: 'performers', component: Blank, canActivate: [() => allow] },
        ]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      // A request on its way, then a FansDB link: it asks again afterwards.
      browse.ensureLoaded();
      const first = http.expectOne('/api/catalog/providers');
      await router.navigateByUrl('/scenes?provider=FANSDB');
      // A StashDB link whose page is refused; both answers come before that.
      allow = false;
      const answered = router.events.subscribe((event) => {
        if (event instanceof NavigationStart) {
          first.flush(withThePornDb);
          http.expectOne('/api/catalog/providers').flush(withThePornDb);
        }
      });
      await router.navigateByUrl('/performers?provider=STASHDB');
      answered.unsubscribe();
      expect(router.url).toBe('/scenes?provider=FANSDB');
      expect(browse.selected()).toBe('THEPORNDB');
      expect(localStorage.getItem('stashboard.browseProvider')).toBe('THEPORNDB');
      // The page you stayed on asks again for its own link.
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('THEPORNDB');
      http.verify();
    } finally {
      localStorage.clear();
    }
  });

  it('keeps a catalog you pick while a link still waits', async () => {
    @Component({ template: '' })
    class Blank {}
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'scenes', component: Blank }]),
      ],
    });
    const browse = TestBed.inject(CatalogBrowseService);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    try {
      await router.navigateByUrl('/scenes?provider=STASHDB');
      browse.select('THEPORNDB');
      http.expectOne('/api/catalog/providers').flush(withThePornDb);
      expect(browse.selected()).toBe('THEPORNDB');
    } finally {
      localStorage.clear();
    }
  });

  it('asks once while an answer is on its way, keeping what it knows', () => {
    const { browse, http } = setup();

    browse.ensureLoaded();
    http.expectOne('/api/catalog/providers').flush(withThePornDb);
    browse.ensureLoaded();
    browse.ensureLoaded();
    const request = http.expectOne('/api/catalog/providers');

    expect(browse.hasChoice()).toBe(true);
    request.flush(withThePornDb);
    http.verify();
  });
});
