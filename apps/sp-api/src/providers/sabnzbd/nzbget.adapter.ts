import { noteClientHasIt } from './client-may-have-it';
import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { fetchWithTimeout } from '../fetch-with-timeout';
import {
  describeErrorResponse,
  ProviderResponseError,
  readJsonResponse,
} from '../provider-response';
import {
  trimTrailingSeparators,
  trimTrailingSeparatorsKeepFirst,
} from '../../path-separators';
import type {
  SabnzbdAdapterBaseConfig,
  SabnzbdCategoryFolders,
  SabnzbdHistoryEntry,
  SabnzbdQueueEntry,
} from './sabnzbd.adapter';

const UPLOAD_TIMEOUT_MS = 60_000;
/** As many as SABnzbd is asked for at once (SABNZBD_LIST_LIMIT). */
const LIST_LIMIT = 200;

/**
 * Talks to NZBGet's JSON-RPC API, answering as SabnzbdAdapter does: the
 * same calls, with NZBGet's queue, history and categories turned into
 * SABnzbd's shapes ("Completed", "Failed" and so on), so everything that
 * works with SABnzbd works with NZBGet too. It never retries or pauses
 * anything; it only removes a failed download from the history.
 *
 * Signs in with NZBGet's ControlUsername and ControlPassword (Settings →
 * Security); `apiKey` holds the password.
 */
@Injectable()
export class NzbgetAdapter {
  private readonly logger = new Logger(NzbgetAdapter.name);

  /** Throws unless it answers like NZBGet: with its version. */
  async testConnection(config: SabnzbdAdapterBaseConfig): Promise<void> {
    if (!(await this.getVersion(config))) {
      throw new Error(
        'That address answered, but not like NZBGet (it gave no version). Check the address.',
      );
    }
  }

  async getVersion(config: SabnzbdAdapterBaseConfig): Promise<string | null> {
    return readString(await this.call(config, 'version'));
  }

  /** The categories set up in NZBGet (Settings → Categories). */
  async listCategories(config: SabnzbdAdapterBaseConfig): Promise<string[]> {
    return categoriesOf(await this.settings(config)).map((entry) => entry.name);
  }

  async categoryFolder(
    config: SabnzbdAdapterBaseConfig,
    category: string,
  ): Promise<string | null> {
    return (await this.categoryFolders(config, category)).category;
  }

  /**
   * NZBGet's DestDir (where finished downloads go), and where one
   * category's go, both as NZBGet sees them: the category's own DestDir,
   * or DestDir with the category's name added when AppendCategoryDir is
   * on, or DestDir itself. NZBGet always gives each download a folder of
   * its own.
   */
  async categoryFolders(
    config: SabnzbdAdapterBaseConfig,
    category: string,
  ): Promise<SabnzbdCategoryFolders> {
    const options = await this.settings(config);
    const rawDestDir = options.get('destdir');
    const destDir = rawDestDir
      ? trimTrailingSeparatorsKeepFirst(expand(rawDestDir, options))
      : null;
    const entry = categoriesOf(options).find(
      (item) => item.name.toLowerCase() === category.toLowerCase(),
    );
    const ownDir = entry?.destDir
      ? trimTrailingSeparatorsKeepFirst(expand(entry.destDir, options))
      : null;
    const appendsCategory = /^yes$/i.test(
      options.get('appendcategorydir') ?? 'yes',
    );
    const flags = {
      found: entry !== undefined,
      ownFolder: ownDir !== null || (entry !== undefined && appendsCategory),
      jobFolders: true,
    };
    if (ownDir && /^([\\/]|[a-z]:[\\/])/i.test(ownDir)) {
      return { completed: destDir, category: ownDir, ...flags };
    }
    if (!destDir) {
      return { completed: null, category: null, ...flags };
    }
    const sub = ownDir ?? (entry && appendsCategory ? entry.name : null);
    return {
      completed: destDir,
      category: sub
        ? `${trimTrailingSeparators(destDir)}/${sub.replace(/^[\\/]+/, '')}`
        : destDir,
      ...flags,
    };
  }

  /**
   * Adds an NZB to NZBGet under one category and returns its id. The file
   * is uploaded, so NZBGet doesn't have to reach Prowlarr itself; its name
   * becomes the download's name.
   */
  async addNzb(
    config: SabnzbdAdapterBaseConfig,
    nzb: {
      content: Uint8Array;
      fileName: string;
      category: string;
      name: string;
    },
  ): Promise<string> {
    const id = await this.call(
      config,
      'append',
      [
        // NZBGet names the download (and its folder) after the file.
        nzbgetFileName(nzb.name),
        Buffer.from(nzb.content).toString('base64'),
        nzb.category,
        0, // Priority: normal.
        false, // Not to the top of the queue.
        false, // Not paused.
        '', // No duplicate key: Stashboard checks for copies itself.
        0,
        'FORCE',
        [],
      ],
      UPLOAD_TIMEOUT_MS,
    );
    if (typeof id !== 'number' || id <= 0) {
      throw new BadGatewayException('NZBGet didn’t take the download.');
    }
    return String(id);
  }

  /** Finished and failed downloads in one category, newest first. */
  async history(
    config: SabnzbdAdapterBaseConfig,
    category: string,
    start = 0,
  ): Promise<SabnzbdHistoryEntry[]> {
    return (await this.allHistory(config))
      .filter(
        (entry) => entry.category?.toLowerCase() === category.toLowerCase(),
      )
      .slice(start, start + LIST_LIMIT);
  }

  /**
   * Where these downloads are now, whatever their category (as SABnzbd's
   * jobs). Each is found by NZBGet's id, or by the "drone" id Whisparr
   * (like Sonarr and Radarr) gives what it sends NZBGet and knows it by.
   */
  async jobs(
    config: SabnzbdAdapterBaseConfig,
    nzoIds: string[],
  ): Promise<{ queue: SabnzbdQueueEntry[]; history: SabnzbdHistoryEntry[] }> {
    if (nzoIds.length === 0) {
      return { queue: [], history: [] };
    }
    const ids = new Set(nzoIds);
    const [queue, history] = await Promise.all([
      this.allQueue(config, true),
      this.allHistory(config, true),
    ]);
    // By NZBGet's id, or by the one Whisparr knows it by: as asked.
    const asked = <T extends { nzoId: string; drone?: string | null }>(
      entries: T[],
    ): Array<Omit<T, 'drone'>> =>
      entries.flatMap(({ drone, ...entry }) => {
        const id = ids.has(entry.nzoId)
          ? entry.nzoId
          : drone && ids.has(drone)
            ? drone
            : null;
        return id ? [{ ...entry, nzoId: id }] : [];
      });
    return { queue: asked(queue), history: asked(history) };
  }

  /**
   * Removes a failed download from NZBGet's history for good. Any files it
   * left in its folder are Stashboard's to remove, as with SABnzbd.
   */
  async deleteFailed(
    config: SabnzbdAdapterBaseConfig,
    nzoId: string,
  ): Promise<void> {
    const id = Number(nzoId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadGatewayException(`NZBGet has no download “${nzoId}”.`);
    }
    const done = await this.call(config, 'editqueue', [
      'HistoryFinalDelete',
      '',
      [id],
    ]);
    if (done !== true) {
      throw new BadGatewayException('NZBGet didn’t remove it.');
    }
  }

  /** Downloads still waiting, downloading or being unpacked in one category. */
  async queue(
    config: SabnzbdAdapterBaseConfig,
    category: string,
  ): Promise<SabnzbdQueueEntry[]> {
    // All of them: one left out would look gone to the watcher.
    return (await this.allQueue(config)).filter(
      (entry) => entry.category?.toLowerCase() === category.toLowerCase(),
    );
  }

  private async allQueue(
    config: SabnzbdAdapterBaseConfig,
    withDrone = false,
  ): Promise<Array<SabnzbdQueueEntry & { drone?: string | null }>> {
    const groups = await this.call(config, 'listgroups', [0]);
    const rows = Array.isArray(groups)
      ? (groups as Array<Record<string, unknown>>)
      : [];
    // Time left comes from the download speed, asked for only when needed.
    const rate = rows.some((row) => queueStatus(row.Status) === 'Downloading')
      ? await this.downloadRate(config)
      : 0;
    return rows.flatMap(
      (row): Array<SabnzbdQueueEntry & { drone?: string | null }> => {
        const id = readId(row.NZBID);
        if (!id) {
          return [];
        }
        const total = readNumber(row.FileSizeMB);
        const remaining = readNumber(row.RemainingSizeMB);
        const status = queueStatus(row.Status);
        return [
          {
            nzoId: id,
            name: readString(row.NZBName),
            category: readString(row.Category),
            status,
            percentage:
              total !== null && total > 0 && remaining !== null
                ? ((total - remaining) / total) * 100
                : null,
            timeLeft:
              status === 'Downloading' && rate > 0 && remaining !== null
                ? clock((remaining * 1024 * 1024) / rate)
                : null,
            ...(withDrone ? { drone: droneOf(row) } : {}),
          },
        ];
      },
    );
  }

  private async allHistory(
    config: SabnzbdAdapterBaseConfig,
    withDrone = false,
  ): Promise<Array<SabnzbdHistoryEntry & { drone?: string | null }>> {
    const items = await this.call(config, 'history', [false]);
    const rows = Array.isArray(items)
      ? (items as Array<Record<string, unknown>>)
      : [];
    return rows
      .flatMap(
        (
          row,
        ): Array<
          SabnzbdHistoryEntry & { time: number; drone?: string | null }
        > => {
          const id = readId(row.NZBID);
          const raw = readString(row.Status);
          if (!id || !raw) {
            return [];
          }
          const time = readNumber(row.HistoryTime) ?? 0;
          const outcome = historyOutcome(raw);
          return [
            {
              nzoId: id,
              name: readString(row.Name),
              category: readString(row.Category),
              status: outcome.status,
              storage: readString(row.FinalDir) ?? readString(row.DestDir),
              failMessage: outcome.failMessage,
              completedAt: time > 0 ? new Date(time * 1000) : null,
              time,
              ...(withDrone ? { drone: droneOf(row) } : {}),
            },
          ];
        },
      )
      .sort((left, right) => right.time - left.time)
      .map(({ time: _time, ...entry }) => entry);
  }

  /** How fast NZBGet is downloading, in bytes a second. */
  private async downloadRate(
    config: SabnzbdAdapterBaseConfig,
  ): Promise<number> {
    const status = (await this.call(config, 'status').catch(() => null)) as {
      DownloadRate?: unknown;
    } | null;
    return readNumber(status?.DownloadRate) ?? 0;
  }

  /** NZBGet's settings, by lowercase name. */
  private async settings(
    config: SabnzbdAdapterBaseConfig,
  ): Promise<Map<string, string>> {
    const entries = await this.call(config, 'config');
    const options = new Map<string, string>();
    for (const entry of Array.isArray(entries)
      ? (entries as Array<Record<string, unknown>>)
      : []) {
      const name = readString(entry?.Name);
      if (name && typeof entry.Value === 'string') {
        options.set(name.toLowerCase(), entry.Value.trim());
      }
    }
    return options;
  }

  private async call(
    config: SabnzbdAdapterBaseConfig,
    method: string,
    params: unknown[] = [],
    timeoutMs?: number,
  ): Promise<unknown> {
    const url = new URL(config.baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/jsonrpc`;
    url.search = '';
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    const username = config.username?.trim() ?? '';
    const password = config.apiKey?.trim() ?? '';
    if (username || password) {
      headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    }
    this.logger.debug(`NZBGet request ${method}.`);

    let response: Response;
    try {
      response = await fetchWithTimeout(
        url.toString(),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ method, params, id: 1 }),
        },
        timeoutMs,
      );
    } catch (error) {
      this.logger.warn(
        `NZBGet request ${method} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      const failure = new BadGatewayException(
        isAbort(error)
          ? 'NZBGet took too long to answer.'
          : 'Couldn’t reach NZBGet. Check that it’s running and its address.',
      );
      // An upload that timed out may have reached NZBGet all the same.
      if (method === 'append' && isAbort(error)) {
        noteClientHasIt(failure);
      }
      throw failure;
    }

    if (!response.ok) {
      const message = await describeErrorResponse(response, 'NZBGet');
      this.logger.warn(`NZBGet ${method}: ${message}`);
      throw new BadGatewayException(
        response.status === 401 || response.status === 403
          ? 'NZBGet refused the username or password. Check them in Settings → Integrations.'
          : message,
      );
    }

    let payload: unknown;
    try {
      payload = await readJsonResponse(response, 'NZBGet');
    } catch (error) {
      this.logger.warn(
        `NZBGet's answer to ${method} couldn't be read: ${error instanceof Error ? error.message : String(error)}`,
      );
      const failure = new BadGatewayException(
        error instanceof ProviderResponseError
          ? error.message
          : 'NZBGet replied with something unreadable.',
      );
      // An upload answered, then its answer stalled or came garbled: NZBGet
      // may have taken it.
      if (method === 'append') {
        noteClientHasIt(failure);
      }
      throw failure;
    }
    const body = (payload ?? {}) as { result?: unknown; error?: unknown };
    if (body.error) {
      const message = readString(
        (body.error as { message?: unknown } | null)?.message,
      );
      this.logger.warn(`NZBGet ${method}: ${message ?? 'error'}`);
      throw new BadGatewayException(
        message ? `NZBGet: ${message}` : `NZBGet couldn’t do ${method}.`,
      );
    }
    return body.result;
  }
}

/**
 * The file name NZBGet is given: the download's name with what can't be in
 * a file name (a slash would make NZBGet read part of it as a folder)
 * replaced by spaces.
 */
function nzbgetFileName(name: string): string {
  const base = name
    .replace(/\.nzb$/i, '')
    .replace(/[\\/:*?"<>|\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return `${base || 'download'}.nzb`;
}

/**
 * The "drone" post-processing parameter Whisparr (like Sonarr and Radarr)
 * adds to what it sends NZBGet: the id Whisparr knows the download by.
 */
function droneOf(row: Record<string, unknown>): string | null {
  const parameters = Array.isArray(row.Parameters) ? row.Parameters : [];
  for (const parameter of parameters) {
    const entry = parameter as { Name?: unknown; Value?: unknown } | null;
    if (
      typeof entry?.Name === 'string' &&
      entry.Name.toLowerCase() === 'drone'
    ) {
      return readString(entry.Value);
    }
  }
  return null;
}

/** NZBGet's categories ("Category1.Name", "Category1.DestDir", …). */
function categoriesOf(
  options: Map<string, string>,
): Array<{ name: string; destDir: string | null }> {
  const found: Array<{ index: number; name: string; destDir: string | null }> =
    [];
  for (const [key, value] of options) {
    const match = /^category(\d+)\.name$/.exec(key);
    if (match && value) {
      found.push({
        index: Number(match[1]),
        name: value,
        destDir: options.get(`category${match[1]}.destdir`) || null,
      });
    }
  }
  return found
    .sort((left, right) => left.index - right.index)
    .map(({ name, destDir }) => ({ name, destDir }));
}

/** A setting with NZBGet's ${MainDir}-style variables filled in. */
function expand(value: string, options: Map<string, string>): string {
  let result = value;
  // Variables can name variables (DestDir is "${MainDir}/completed").
  for (let pass = 0; pass < 3 && /\$\{[^}]+\}/.test(result); pass += 1) {
    result = result.replace(
      /\$\{([^}]+)\}/g,
      (whole, name: string) => options.get(name.toLowerCase()) ?? whole,
    );
  }
  return result;
}

/** NZBGet's queue status, in SABnzbd's words where there is one. */
function queueStatus(value: unknown): string {
  const status = readString(value)?.toUpperCase() ?? '';
  switch (status) {
    case 'DOWNLOADING':
    case 'FETCHING':
      return 'Downloading';
    case 'PAUSED':
      return 'Paused';
    case 'QUEUED':
    case '':
      return 'Queued';
    case 'PP_QUEUED':
      return 'Waiting to unpack';
    case 'LOADING_PARS':
    case 'VERIFYING_SOURCES':
    case 'VERIFYING_REPAIRED':
      return 'Verifying';
    case 'REPAIRING':
      return 'Repairing';
    case 'RENAMING':
      return 'Renaming';
    case 'UNPACKING':
      return 'Unpacking';
    case 'MOVING':
      return 'Moving';
    case 'EXECUTING_SCRIPT':
      return 'Running scripts';
    default:
      return 'Finishing';
  }
}

/**
 * An NZBGet history status ("SUCCESS/ALL", "FAILURE/PAR", …) as SABnzbd's
 * "Completed" or "Failed". A download whose files are all there counts as
 * completed, even if a script NZBGet ran after it failed.
 */
function historyOutcome(raw: string): {
  status: 'Completed' | 'Failed';
  failMessage: string | null;
} {
  const [kind, detail = ''] = raw.toUpperCase().split('/');
  if (kind === 'SUCCESS' || (kind === 'WARNING' && detail === 'SCRIPT')) {
    return { status: 'Completed', failMessage: null };
  }
  const reasons: Record<string, string> = {
    PAR: 'repairing it failed',
    UNPACK: 'unpacking it failed',
    MOVE: 'moving it failed',
    HEALTH: 'too much of it was missing',
    BAD: 'it was marked bad',
    SPACE: 'the disk was full',
    PASSWORD: 'it needs a password',
    DAMAGED: 'its files are damaged',
    REPAIRABLE: 'it still needs repairing',
    FETCH: 'its NZB couldn’t be fetched',
    SCAN: 'its NZB couldn’t be read',
    DUPE: 'it was a duplicate',
    COPY: 'it was a copy',
    MANUAL: 'it was deleted in NZBGet',
  };
  return {
    status: 'Failed',
    failMessage:
      reasons[detail] ??
      (kind === 'DELETED'
        ? 'it was deleted in NZBGet'
        : `NZBGet says ${raw.toLowerCase()}`),
  };
}

/** Seconds as SABnzbd shows time left: "0:12:30". */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function readId(value: unknown): string | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? String(value)
    : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'AbortError' || name === 'TimeoutError';
}
