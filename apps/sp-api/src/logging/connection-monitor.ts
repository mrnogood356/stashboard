import { Logger } from '@nestjs/common';
import { readFileSync, readdirSync } from 'node:fs';
import type { Server, Socket } from 'node:net';

/** How often the counts are written (debug), and checked for a pile-up. */
const EVERY_MS = 60_000;
/** One address holding this many connections at once is out of the ordinary. */
export const MANY_FROM_ONE = 30;
/** Share of the open-files limit in use that's worth a warning. */
const FILES_WARN_SHARE = 0.8;
/** Addresses named in one line. */
const LISTED = 5;

type MonitorLogger = Pick<Logger, 'debug' | 'warn'>;

export interface ConnectionCounts {
  total: number;
  /** Open connections per client address, most first. */
  byAddress: Array<[string, number]>;
  /** Files the process has open (sockets included), when the system says. */
  files: number | null;
  filesLimit: number | null;
}

/**
 * Counts the connections clients hold open to Stashboard, by address, and
 * the files the process has open. Written to the log once a minute at
 * debug, and as a warning when one address holds many or the open-files
 * limit is nearly used up: either stops Stashboard taking new connections,
 * which leaves nothing in the log otherwise.
 */
export class ConnectionMonitor {
  private readonly sockets = new Set<Socket>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private warned = false;

  constructor(
    private readonly server: Pick<Server, 'on'>,
    private readonly logger: MonitorLogger = new Logger('Connections'),
    private readonly countFiles: () => {
      files: number | null;
      limit: number | null;
    } = openFiles,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    this.server.on('connection', (socket: Socket) => {
      this.sockets.add(socket);
      socket.once('close', () => this.sockets.delete(socket));
    });
    this.timer = setInterval(() => this.check(), EVERY_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  counts(): ConnectionCounts {
    const byAddress = new Map<string, number>();
    for (const socket of this.sockets) {
      const address = (socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
      byAddress.set(address, (byAddress.get(address) ?? 0) + 1);
    }
    const { files, limit } = this.countFiles();
    return {
      total: this.sockets.size,
      byAddress: [...byAddress].sort((left, right) => right[1] - left[1]),
      files,
      filesLimit: limit,
    };
  }

  /** One look; public for tests. */
  check(): void {
    const counts = this.counts();
    const line = describe(counts);
    const crowded =
      counts.byAddress.some(([, count]) => count >= MANY_FROM_ONE) ||
      (counts.files !== null &&
        counts.filesLimit !== null &&
        counts.files >= counts.filesLimit * FILES_WARN_SHARE);
    if (crowded && !this.warned) {
      this.warned = true;
      this.logger.warn(
        `${line}. That's more than usual; new connections may have to wait.`,
      );
    } else {
      if (!crowded) {
        this.warned = false;
      }
      this.logger.debug(line);
    }
  }
}

function describe(counts: ConnectionCounts): string {
  const from = counts.byAddress
    .slice(0, LISTED)
    .map(([address, count]) => `${count} from ${address}`)
    .join(', ');
  const files =
    counts.files === null
      ? ''
      : `; ${counts.files} files open${counts.filesLimit ? ` of ${counts.filesLimit} allowed` : ''}`;
  return `${counts.total} connections open${from ? ` (${from})` : ''}${files}`;
}

/** Linux only: the process's open files and its limit; null elsewhere. */
function openFiles(): { files: number | null; limit: number | null } {
  try {
    const files = readdirSync('/proc/self/fd').length;
    const limits = readFileSync('/proc/self/limits', 'utf8');
    const match = /^Max open files\s+(\d+)/m.exec(limits);
    return { files, limit: match ? Number(match[1]) : null };
  } catch {
    return { files: null, limit: null };
  }
}
