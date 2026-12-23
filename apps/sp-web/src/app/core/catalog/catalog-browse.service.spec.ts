import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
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
    try {
      browse.ensureLoaded();
      TestBed.inject(HttpTestingController)
        .expectOne('/api/catalog/providers')
        .flush(withThePornDb);
      expect(browse.selected()).toBe('THEPORNDB');

      // A StashDB row's link on Home.
      await router.navigateByUrl('/scenes?provider=STASHDB&sort=DATE');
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
