import { createServer } from 'node:http';
import { KEEP_ALIVE_MS, keepIdleConnectionsOpen } from './http-keep-alive';

describe('keepIdleConnectionsOpen', () => {
  it('keeps idle connections open for two minutes, not Node’s 5s', () => {
    const server = createServer();
    keepIdleConnectionsOpen(server);
    expect(server.keepAliveTimeout).toBe(120_000);
    expect(KEEP_ALIVE_MS).toBe(120_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});
