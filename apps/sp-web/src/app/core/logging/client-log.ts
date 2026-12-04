import { ErrorHandler, Injectable } from '@angular/core';

type Level = 'error' | 'warn' | 'info' | 'debug';

/** A send the server hasn't answered by then is given up, so it can't hold things up. */
export const DELIVER_TIMEOUT_MS = 15_000;
/** At most this many entries a page load, and the same one not again within a minute. */
const MAX_PER_LOAD = 25;
const REPEAT_MS = 60_000;
let sent = 0;
const lastSent = new Map<string, number>();

/**
 * Writes to Stashboard's own log (docker logs) from the web app, so problems in
 * the app installed on a phone, which has no console, can still be seen.
 * Uses fetch directly, never the app's HTTP client, so a broken page or a
 * locked app can't stop it or loop on it. Never throws.
 */
export function reportToServer(
  level: Level,
  message: string,
  error?: unknown,
  /**
   * `every`: a line that tells what happened each time (App Lock leaving
   * and coming back), sent even when the same line went out a moment ago.
   * The server still limits how many a minute it writes.
   */
  options: { every?: boolean } = {},
): void {
  try {
    console[level === 'info' ? 'log' : level](message, error ?? '');
    const text = message.slice(0, 2000);
    const now = Date.now();
    if (
      !options.every &&
      (sent >= MAX_PER_LOAD || now - (lastSent.get(text) ?? -Infinity) < REPEAT_MS)
    ) {
      return;
    }
    if (!options.every) {
      sent += 1;
      lastSent.set(text, now);
    }
    void deliverToServer(level, text, error);
  } catch {
    // Logging must never break the app.
  }
}

/**
 * Sends one entry to the server log; true once the server took it. A
 * keepalive request (one that outlives the page) only while the app is
 * being hidden or closed: on an iPhone, those can keep a connection to the
 * server tied up after they're answered, and with a handful of them the
 * app can't reach Stashboard for minutes. Given up (false) after
 * DELIVER_TIMEOUT_MS with no answer.
 */
export async function deliverToServer(
  level: Level,
  message: string,
  error?: unknown,
): Promise<boolean> {
  const abort = typeof AbortController === 'undefined' ? null : new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const sending = fetch('/api/client-log', {
      method: 'POST',
      signal: abort?.signal,
      credentials: 'same-origin',
      keepalive: document.visibilityState === 'hidden',
      headers: {
        'Content-Type': 'application/json',
        ...(standalone ? { 'X-Stashboard-App': 'phone' } : {}),
      },
      body: JSON.stringify({
        level,
        message: message.slice(0, 2000),
        detail: describe(error)?.slice(0, 8000),
        page: window.location.pathname.slice(0, 500),
      }),
    });
    const timedOut = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        abort?.abort();
        resolve(null);
      }, DELIVER_TIMEOUT_MS);
    });
    const response = await Promise.race([sending, timedOut]);
    return response?.ok ?? false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function describe(error: unknown): string | undefined {
  if (error === undefined || error === null) {
    return undefined;
  }
  if (error instanceof Error) {
    return error.stack || `${error.name}: ${error.message}`;
  }
  if (typeof error === 'object') {
    const value = error as { status?: unknown; message?: unknown; url?: unknown };
    if (value.status !== undefined) {
      return `HTTP ${String(value.status)} ${String(value.url ?? '')} ${String(value.message ?? '')}`.trim();
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

/** The browser's "Script error.": all it says about another origin's script. */
function isOpaqueScriptError(error: unknown): boolean {
  const message =
    error instanceof Error || error instanceof ErrorEvent
      ? error.message
      : typeof error === 'string'
        ? error
        : null;
  return message?.trim() === 'Script error.';
}

/** Every uncaught error in the app also goes to the server log. */
@Injectable()
export class ReportingErrorHandler extends ErrorHandler {
  override handleError(error: unknown): void {
    super.handleError(error);
    if (isOpaqueScriptError(error)) {
      // A script from another site (a browser extension, mostly): the browser
      // hides what went wrong, and it isn't Stashboard's code.
      return;
    }
    const message =
      error instanceof Error ? `${error.name}: ${error.message}` : 'Unexpected error in the app';
    reportToServer('error', message, error);
  }
}
