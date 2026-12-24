import { localDay, sinceDayLabel, sinceDaysAgo, sinceOptionFor } from './follows.service';

describe('sinceOptionFor', () => {
  const now = new Date('2026-11-11T15:00:00Z');

  it('matches a start to the choice it was made with, counted from today', () => {
    expect(sinceOptionFor('2026-11-11', now)).toBe(0);
    expect(sinceOptionFor('2026-10-12', now)).toBe(30);
    expect(sinceOptionFor('2026-08-13', now)).toBe(90);
    expect(sinceOptionFor('2025-11-11', now)).toBe(365);
  });

  it('has no choice for a start chosen a while ago', () => {
    // "New scenes only", followed ten days ago.
    expect(sinceOptionFor('2026-11-01', now)).toBeNull();
    expect(sinceDayLabel('2026-11-01')).toContain('2026');
  });
});

describe('the start day', () => {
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

  it('is your today, not UTC’s, in the evening', () => {
    // 7 pm on 23 Dec where you are; already 24 Dec by UTC west of it.
    const evening = new Date(2026, 11, 23, 19, 0, 0);
    expect(localDay(evening)).toBe('2026-12-23');
    expect(sinceDaysAgo(0, evening)).toBe('2026-12-23');
    expect(sinceDaysAgo(30, evening)).toBe('2026-11-23');
    expect(sinceOptionFor('2026-12-23', evening)).toBe(0);
  });
});
