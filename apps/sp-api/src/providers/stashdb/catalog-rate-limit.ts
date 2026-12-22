/**
 * Follows each catalog server's own rules. StashDB and FansDB publish no
 * limit, so their requests go straight through; JAVStash allows 60 a
 * minute, so its requests wait for room. ThePornDB's API publishes no limit
 * either, but Cloudflare turns away more than about 20 requests in 10
 * seconds (429, "error 1015", no Retry-After, lifted within about 20
 * seconds), while 90 a minute spread out is fine. So it's kept to 15 in any
 * 10 seconds. Every server is left alone while it has asked to wait (HTTP
 * 429, Retry-After).
 */

/** Servers with a limit: at most `max` requests per `windowMs`. */
const LIMITS = new Map<string, { max: number; windowMs: number }>([
  ['javstash.org', { max: 60, windowMs: 60_000 }],
  ['api.theporndb.net', { max: 15, windowMs: 10_000 }],
]);

/** When each limited server's recent requests were sent. */
const sentAt = new Map<string, number[]>();

/** "JAVStash.org:443" and "www.javstash.org" are the same server. */
function serverOf(host: string): string {
  return host
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
}

/** How long until the server's limit has room for one more request. */
function waitForRoom(host: string, now: number): number {
  const server = serverOf(host);
  const limit = LIMITS.get(server);
  if (!limit) {
    return 0;
  }
  const recent = (sentAt.get(server) ?? []).filter(
    (at) => now - at < limit.windowMs,
  );
  sentAt.set(server, recent);
  return recent.length < limit.max ? 0 : recent[0] + limit.windowMs - now;
}

function noteSent(host: string, now: number): void {
  const server = serverOf(host);
  if (LIMITS.has(server)) {
    sentAt.set(server, [...(sentAt.get(server) ?? []), now]);
  }
}

/** How long to wait after a 429 that doesn't say. */
const DEFAULT_BACKOFF_MS = 30_000;
/** The longest a server's "Retry-After" is honoured for. */
const MAX_BACKOFF_MS = 5 * 60_000;

/** When each server said it would take requests again. */
const pausedUntil = new Map<string, number>();

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

/**
 * Runs one request to the host, once any pause it asked for is over and
 * its limit, if it has one, has room.
 */
export async function withCatalogSlot<T>(
  host: string,
  request: () => Promise<T>,
): Promise<T> {
  // Re-read after each wait: another answer may have made the pause longer.
  for (;;) {
    const now = Date.now();
    const wait = Math.max(
      (pausedUntil.get(host) ?? 0) - now,
      waitForRoom(host, now),
    );
    if (wait <= 0) {
      // Counted before the request starts, so requests made at the same
      // moment can't all slip through.
      noteSent(host, now);
      return request();
    }
    await sleep(wait);
  }
}

/**
 * The server said "too many requests": nothing more goes to it until the
 * time it gave (Retry-After, in seconds or as a date) or half a minute.
 * Returns how long that is.
 */
export function pauseCatalog(
  host: string,
  retryAfter: string | null,
  now = Date.now(),
): number {
  let wait = DEFAULT_BACKOFF_MS;
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      wait = seconds * 1000;
    } else if (Number.isFinite(at)) {
      wait = Math.max(0, at - now);
    }
  }
  wait = Math.min(wait, MAX_BACKOFF_MS);
  pausedUntil.set(host, Math.max(pausedUntil.get(host) ?? 0, now + wait));
  return wait;
}

/** For tests: forget every host's state. */
export function resetCatalogRateLimit(): void {
  pausedUntil.clear();
  sentAt.clear();
}

/** For tests: a server's limit, or none. */
export function setCatalogLimitForTests(
  server: string,
  limit: { max: number; windowMs: number } | null,
): void {
  if (limit) {
    LIMITS.set(server, limit);
  } else {
    LIMITS.delete(server);
  }
}
