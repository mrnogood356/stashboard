import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DataChangesService, dataChangesInterceptor } from './data-changes';

describe('dataChangesInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let changes: number;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([dataChangesInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
    changes = 0;
    TestBed.inject(DataChangesService).changed$.subscribe(() => (changes += 1));
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('says something changed once a change is answered', () => {
    http.post('/api/find-missing/grab', { sceneId: 's1' }).subscribe();
    expect(changes).toBe(0);

    httpTesting.expectOne('/api/find-missing/grab').flush({});
    expect(changes).toBe(1);
  });

  it('says so when a change fails too: it may have changed meanwhile', () => {
    http.delete('/api/local/scenes/1').subscribe({ error: () => undefined });

    httpTesting
      .expectOne('/api/local/scenes/1')
      .flush({ message: 'Already gone' }, { status: 409, statusText: 'Conflict' });
    expect(changes).toBe(1);
  });

  it('says nothing for reads, sign-in or App Lock', () => {
    http.get('/api/home/todo').subscribe();
    http.post('/api/auth/login', {}).subscribe();
    http.post('/api/app-lock/unlock', {}).subscribe();

    httpTesting.expectOne('/api/home/todo').flush({});
    httpTesting.expectOne('/api/auth/login').flush({});
    httpTesting.expectOne('/api/app-lock/unlock').flush({});
    expect(changes).toBe(0);
  });
});
