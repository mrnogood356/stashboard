import type { Server } from 'node:http';

/**
 * How long an idle connection stays open for the app to reuse. Node closes
 * them after 5s by default. A phone that is away from the app for a few
 * seconds (or waits a few seconds before typing its PIN again) may not hear
 * that, and over a VPN the gateway then drops what it sends on the closed
 * connection without telling it: the app waits minutes for an answer while
 * nothing reaches the server. Kept open longer than browsers keep idle
 * connections themselves, the phone closes them first and never reuses a
 * dead one.
 */
export const KEEP_ALIVE_MS = 120_000;

/** Keeps idle connections open for {@link KEEP_ALIVE_MS}. */
export function keepIdleConnectionsOpen(server: Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  // Must outlast the keep-alive, or a request that starts just before it
  // ends can be cut off while its headers arrive.
  server.headersTimeout = KEEP_ALIVE_MS + 5_000;
}
