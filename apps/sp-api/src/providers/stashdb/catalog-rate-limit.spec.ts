import {
  pauseCatalog,
  resetCatalogRateLimit,
  setCatalogLimitForTests,
  withCatalogSlot,
} from './catalog-rate-limit';

describe('catalog rate limit', () => {
  beforeEach(() => resetCatalogRateLimit());

  describe('a server with a published limit', () => {
    afterEach(() =>
      setCatalogLimitForTests('javstash.org', {
        max: 60,
        windowMs: 60_000,
      }),
    );

    it('holds JAVStash to 60 requests a minute', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      try {
        for (let i = 0; i < 60; i++) {
          await withCatalogSlot('javstash.org', () => Promise.resolve());
        }
        let sent = false;
        void withCatalogSlot('javstash.org', () => {
          sent = true;
          return Promise.resolve();
        });
        await Promise.resolve();
        expect(sent).toBe(false);
      } finally {
        now.mockRestore();
      }
    });

    it('holds ThePornDB’s API to 15 requests in 10 seconds', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      try {
        // Its limit is a burst one: more than about 20 in 10 seconds is
        // turned away, so 16 at once must not all go.
        for (let i = 0; i < 15; i++) {
          await withCatalogSlot('api.theporndb.net', () => Promise.resolve());
        }
        let sent = false;
        void withCatalogSlot('api.theporndb.net:443', () => {
          sent = true;
          return Promise.resolve();
        });
        await Promise.resolve();
        expect(sent).toBe(false);
      } finally {
        now.mockRestore();
      }
    });

    it('sends the next one once the oldest is a window old', async () => {
      setCatalogLimitForTests('javstash.org', { max: 2, windowMs: 300 });
      const started = Date.now();
      await Promise.all(
        [1, 2, 3].map(() =>
          withCatalogSlot('www.JAVStash.org', () => Promise.resolve()),
        ),
      );
      expect(Date.now() - started).toBeGreaterThanOrEqual(280);
    });

    it('leaves servers without a limit alone', async () => {
      const started = Date.now();
      await Promise.all(
        Array.from({ length: 100 }, () =>
          withCatalogSlot('stashdb.org', () => Promise.resolve()),
        ),
      );
      expect(Date.now() - started).toBeLessThan(150);
    });
  });

  it('keeps servers apart', async () => {
    const started = Date.now();
    await Promise.all([
      withCatalogSlot('stashdb.org', () => Promise.resolve()),
      withCatalogSlot('fansdb.cc', () => Promise.resolve()),
    ]);
    expect(Date.now() - started).toBeLessThan(150);
  });

  it('reads Retry-After as seconds or a date, and holds at most five minutes', () => {
    const now = Date.parse('2026-10-28T12:00:00Z');
    expect(pauseCatalog('a', '12', now)).toBe(12_000);
    expect(pauseCatalog('b', 'Wed, 28 Oct 2026 12:01:00 GMT', now)).toBe(
      60_000,
    );
    expect(pauseCatalog('c', null, now)).toBe(30_000);
    expect(pauseCatalog('d', '86400', now)).toBe(5 * 60_000);
  });

  it('keeps waiting when the pause grows while it waits', async () => {
    pauseCatalog('stashdb.org', '0.2');
    const started = Date.now();
    setTimeout(() => pauseCatalog('stashdb.org', '0.4'), 100);
    await withCatalogSlot('stashdb.org', () => Promise.resolve());
    expect(Date.now() - started).toBeGreaterThanOrEqual(480);
  });

  it('waits out a pause before the next request', async () => {
    pauseCatalog('stashdb.org', '0.3');
    const started = Date.now();
    await withCatalogSlot('stashdb.org', () => Promise.resolve());
    expect(Date.now() - started).toBeGreaterThanOrEqual(280);
  });
});
