import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HomeService, localDay } from './home.service';

describe('HomeService', () => {
  // West of UTC, so a UTC day would be the wrong one here (CI runs in UTC).
  const zone = process.env['TZ'];
  beforeAll(() => {
    process.env['TZ'] = 'America/Chicago';
  });
  afterAll(() => {
    if (zone === undefined) {
      delete process.env['TZ'];
    } else {
      process.env['TZ'] = zone;
    }
  });
  afterEach(() => TestBed.resetTestingModule());

  it('asks for a row with the day it is here, for Coming Soon', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(HomeService);
    // Late in the evening of the 23rd here, whatever the clock says in UTC.
    const evening = new Date(2026, 11, 23, 23, 30);

    api.getRailItems('coming soon', evening).subscribe();

    const request = TestBed.inject(HttpTestingController).expectOne(
      (req) => req.url === '/api/home/rails/coming%20soon/items',
    );
    expect(request.request.params.get('today')).toBe('2026-12-23');
    request.flush({ items: [] });
  });

  it('writes a day as YYYY-MM-DD, padded', () => {
    expect(localDay(new Date(2027, 0, 5, 0, 1))).toBe('2027-01-05');
  });
});
