import { BadGatewayException, BadRequestException } from '@nestjs/common';
import {
  type StashAdapterBaseConfig,
  type StashJob,
  type StashLibraryTask,
} from './stash.types';
import { trimTrailingSeparators } from '../../path-separators';
import { MAX_REMEMBERED_JOBS } from './stash-tools.shared';
import { StashGraphqlClient } from './stash-graphql.client';

/** What Stashboard asks Stash to do in the background, merged by kind. */
export type BackgroundJobKind =
  'scan' | 'quick-scan' | 'generate' | 'identify' | 'preview-scan' | 'task';

const KIND_NAMES: Record<BackgroundJobKind, string> = {
  scan: 'scan',
  'quick-scan': 'quick scan',
  generate: 'Generate',
  identify: 'Identify',
  'preview-scan': 'preview rescan',
  task: 'library task',
};

/** How often to look whether Stash's queue has room again. */
const LANE_POLL_MS = 10_000;
/** A queue stuck this long (a job that never starts) doesn't hold Stashboard up for ever. */
const LANE_MAX_WAIT_MS = 30 * 60_000;
/**
 * A batch waits this long for others of its kind before it goes: one import
 * asks for the new scene's Generate and, a moment later, the replaced one's.
 */
const LANE_GATHER_MS = 2_000;

interface BackgroundBatch {
  kind: BackgroundJobKind;
  items: Set<string>;
  promise: Promise<string | null>;
}

/** Identify settings saved in Stash: the defaults and per-source options. */
export interface StashIdentifySettings {
  /** Stash's IdentifyMetadataOptionsInput, as saved; null when none are. */
  options: Record<string, unknown> | null;
  sources: Array<{
    endpoint: string | null;
    scraperId: string | null;
    options: Record<string, unknown>;
  }>;
}

const IDENTIFY_OPTION_FIELDS_OLD = `
  fieldOptions { field strategy createMissing }
  setCoverImage setOrganized includeMalePerformers`;
const IDENTIFY_OPTION_FIELDS = `${IDENTIFY_OPTION_FIELDS_OLD}
  skipMultipleMatches skipMultipleMatchTag
  skipSingleNamePerformers skipSingleNamePerformerTag`;
/** Stash's answer when it doesn't have a field: an older Stash. */
const UNKNOWN_FIELD = /Cannot query field|Unknown field/i;
/** Which performers' genders Identify adds: newer Stash only. */
const IDENTIFY_OPTION_FIELDS_GENDERS = `${IDENTIFY_OPTION_FIELDS}
  performerGenders`;

/**
 * Saved Identify options as Stash takes them back in metadataIdentify:
 * only what was set, so Stash's own default fills the rest.
 */
function identifyOptionsInput(
  options: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!options || typeof options !== 'object') {
    return null;
  }
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (key === '__typename' || value === null || value === undefined) {
      continue;
    }
    if (key === 'fieldOptions') {
      const fields = Array.isArray(value)
        ? value.flatMap((entry: Record<string, unknown> | null) =>
            entry && typeof entry.field === 'string'
              ? [
                  Object.fromEntries(
                    Object.entries(entry).filter(
                      ([name, item]) =>
                        name !== '__typename' &&
                        item !== null &&
                        item !== undefined,
                    ),
                  ),
                ]
              : [],
          )
        : [];
      if (fields.length > 0) {
        input[key] = fields;
      }
      continue;
    }
    input[key] = value;
  }
  return Object.keys(input).length > 0 ? input : null;
}

/** A job running at 100% this long is stuck, not finishing up. */
export const STUCK_AFTER_MS = 10 * 60_000;

/** What to tell you about a job stuck at 100%. */
export const STUCK_JOB_HELP =
  'Stash finished it but never ended the job (a Stash bug, stashapp/stash#7450), so every job after it waits. Restart Stash to clear its queue.';

/** Stash's jobs: scans, library tasks, the job queue, and finding what Generate still has to make. */
export abstract class StashJobsApi extends StashGraphqlClient {
  /**
   * Jobs Stashboard queued, by what they do. Stash runs one job at a time, so
   * while one still waits its turn, asking again for the same scan or the
   * same scenes' previews gets that job back instead of a copy behind it.
   */
  protected readonly queuedJobs = new Map<string, Promise<string | null>>();

  /**
   * Stashboard's background jobs, one Stash at a time: each waits until
   * nothing is waiting in Stash's queue (anyone's jobs), so Stashboard never
   * has more than one job waiting there. Asks that come in meanwhile join the
   * batch of their kind: ten downloads make one scan, one Generate and one
   * Identify, not thirty jobs.
   */
  private readonly lanes = new Map<string, Promise<unknown>>();
  private readonly batches = new Map<string, BackgroundBatch>();
  /** Batches being handed to Stash right now, until it answers with an id. */
  private readonly starting = new Map<
    string,
    { items: Set<string>; promise: Promise<string | null> }
  >();
  /** Jobs Stashboard started, by Stash and id, so the jobs page can say whose is whose. */
  private readonly ourJobs = new Set<string>();
  /**
   * When each running job was first seen at 100%, by Stash and id. Stash can
   * leave a scan running at 100% forever after "Scan finished", with every
   * other job waiting behind it (stashapp/stash#7450).
   */
  private readonly fullSince = new Map<
    string,
    { since: number; instance: string }
  >();
  /** How long a job may sit running at 100% before it counts as stuck. */
  protected stuckAfterMs = STUCK_AFTER_MS;
  /** Swapped in tests. */
  protected clock: () => number = Date.now;

  protected noteOurJob(
    config: StashAdapterBaseConfig,
    job: string | null,
  ): void {
    if (!job) {
      return;
    }
    this.ourJobs.add(`${config.baseUrl}|${job}`);
    while (this.ourJobs.size > MAX_REMEMBERED_JOBS * 10) {
      const oldest = this.ourJobs.values().next().value;
      if (oldest === undefined) {
        break;
      }
      this.ourJobs.delete(oldest);
    }
  }

  /** Item → the job that took it, for asks that check back later. */
  private readonly startedFor = new Map<string, string>();
  /** For tests: how long to wait between looks at Stash's queue. */
  protected lanePollMs = LANE_POLL_MS;
  protected laneMaxWaitMs = LANE_MAX_WAIT_MS;
  protected laneGatherMs = LANE_GATHER_MS;
  protected laneSleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  /**
   * Adds these items to the waiting batch of this kind (or starts one), and
   * resolves with the job that does them once Stash has room for it.
   */
  protected async inBackground(
    config: StashAdapterBaseConfig,
    kind: BackgroundJobKind,
    items: string[],
    start: (items: string[]) => Promise<string | null>,
    /** Batches of one kind that mustn't join, such as Scan and Clean. */
    group: string = kind,
  ): Promise<string | null> {
    // Already in a job of ours that's still waiting or running (a download's
    // scan, and the folder watcher noticing the same file): that one does it.
    const covering = await this.activeJobFor(config, group, items);
    if (covering) {
      return covering;
    }
    return this.enqueue(config, kind, group, items, start);
  }

  /** The one job of ours, still waiting or running, that has all these items. */
  private async activeJobFor(
    config: StashAdapterBaseConfig,
    group: string,
    items: string[],
  ): Promise<string | null> {
    const batchKey = `${config.baseUrl}|${group}`;
    if (items.length === 0 || this.batches.get(batchKey)) {
      return null;
    }
    // Being handed to Stash this very moment: that one does it.
    const starting = this.starting.get(batchKey);
    if (starting && items.every((item) => starting.items.has(item))) {
      return starting.promise;
    }
    const jobs = new Set(
      items.map((item) => this.startedFor.get(`${batchKey}|${item}`) ?? null),
    );
    const [job] = [...jobs];
    if (jobs.size !== 1 || !job) {
      return null;
    }
    const queue = await this.getJobQueue(config).catch(() => []);
    const entry = queue.find((candidate) => candidate.id === job);
    return entry && (entry.status === 'READY' || entry.status === 'RUNNING')
      ? job
      : null;
  }

  private enqueue(
    config: StashAdapterBaseConfig,
    kind: BackgroundJobKind,
    group: string,
    items: string[],
    start: (items: string[]) => Promise<string | null>,
  ): Promise<string | null> {
    const batchKey = `${config.baseUrl}|${group}`;
    const waiting = this.batches.get(batchKey);
    if (waiting) {
      items.forEach((item) => waiting.items.add(item));
      return waiting.promise;
    }
    const batch: BackgroundBatch = {
      kind,
      items: new Set(items),
      promise: Promise.resolve(null),
    };
    const previous = this.lanes.get(config.baseUrl) ?? Promise.resolve();
    batch.promise = previous
      .catch(() => undefined)
      .then(async () => {
        if (this.laneGatherMs > 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, this.laneGatherMs);
            timer.unref?.();
          });
        }
        await this.untilStashHasRoom(config);
        // From here on, new asks start a batch of their own; ones for the
        // same items wait for this job's id.
        this.batches.delete(batchKey);
        // A batch ahead of this one may have taken all of it meanwhile (asked
        // again while that one was being started): that job does it. Looked
        // up inside the hand-off, so asks arriving meanwhile wait on it too.
        let covered = false;
        const handing = (async () => {
          const covering = await this.activeJobFor(config, group, [
            ...batch.items,
          ]);
          if (covering) {
            covered = true;
            return covering;
          }
          return start([...batch.items]);
        })();
        this.starting.set(batchKey, { items: batch.items, promise: handing });
        const job = await handing.finally(() => {
          if (this.starting.get(batchKey)?.promise === handing) {
            this.starting.delete(batchKey);
          }
        });
        if (covered) {
          return job;
        }
        this.logger.debug(
          `Started Stash's ${KIND_NAMES[kind]} for ${batch.items.size} ${kind.endsWith('scan') ? 'folder(s)' : kind === 'task' ? 'library task' : 'scene(s)'}${job ? ` (job ${job})` : ''}.`,
        );
        this.noteOurJob(config, job);
        if (job) {
          for (const item of batch.items) {
            this.startedFor.set(`${batchKey}|${item}`, job);
          }
          while (this.startedFor.size > MAX_REMEMBERED_JOBS * 10) {
            const oldest = this.startedFor.keys().next().value;
            if (oldest === undefined) {
              break;
            }
            this.startedFor.delete(oldest);
          }
        }
        return job;
      });
    this.batches.set(batchKey, batch);
    this.lanes.set(
      config.baseUrl,
      batch.promise.catch(() => undefined),
    );
    return batch.promise;
  }

  /**
   * Where an item stands without waiting: 'waiting' while its batch waits for
   * room in Stash, the job's id once started, null when it was never asked.
   */
  protected backgroundStatus(
    config: StashAdapterBaseConfig,
    kind: BackgroundJobKind,
    item: string,
  ): string | null {
    const batchKey = `${config.baseUrl}|${kind}`;
    if (this.batches.get(batchKey)?.items.has(item)) {
      return 'waiting';
    }
    return this.startedFor.get(`${batchKey}|${item}`) ?? null;
  }

  protected forgetBackground(
    config: StashAdapterBaseConfig,
    kind: BackgroundJobKind,
    item: string,
  ): void {
    this.startedFor.delete(`${config.baseUrl}|${kind}|${item}`);
  }

  /**
   * Waits until no job is waiting its turn in Stash's queue, or until it has
   * waited laneMaxWaitMs: a stuck queue gets one job of ours, not none for ever.
   */
  private async untilStashHasRoom(
    config: StashAdapterBaseConfig,
  ): Promise<void> {
    const since = Date.now();
    for (;;) {
      const queue = await this.getJobQueue(config).catch(() => null);
      // Can't ask: go ahead rather than wait for ever; Stash queues it.
      if (!queue || !queue.some((job) => job.status === 'READY')) {
        return;
      }
      if (Date.now() - since >= this.laneMaxWaitMs) {
        this.logger.warn(
          `Stash's job queue hasn't moved in ${Math.round(this.laneMaxWaitMs / 60_000)} minutes; adding Stashboard's job anyway. Check Stash's Tasks page for a stuck job.`,
        );
        return;
      }
      await this.laneSleep(this.lanePollMs);
    }
  }

  protected async queueOnce(
    config: StashAdapterBaseConfig,
    key: string,
    start: () => Promise<string | null>,
    alsoReuse: string[] = [],
  ): Promise<string | null> {
    const fullKey = `${config.baseUrl}|${key}`;
    const candidates = [
      fullKey,
      ...alsoReuse.map((k) => `${config.baseUrl}|${k}`),
    ];
    const earlier = candidates
      .map((candidate) => this.queuedJobs.get(candidate))
      .filter((job): job is Promise<string | null> => !!job);
    if (earlier.length > 0) {
      const ids = (
        await Promise.all(earlier.map((job) => job.catch(() => null)))
      ).filter((id): id is string => !!id);
      if (ids.length > 0) {
        const queue = await this.getJobQueue(config).catch(() => []);
        const waiting = ids.find((id) =>
          queue.some((job) => job.id === id && job.status === 'READY'),
        );
        if (waiting) {
          return waiting;
        }
      }
    }
    const started = start().then((job) => {
      this.noteOurJob(config, job);
      return job;
    });
    this.queuedJobs.delete(fullKey);
    this.queuedJobs.set(fullKey, started);
    started.catch(() => {
      if (this.queuedJobs.get(fullKey) === started) {
        this.queuedJobs.delete(fullKey);
      }
    });
    // Only recent jobs are worth reusing: each import adds a key (its scene
    // or folder), so the oldest are forgotten rather than kept for ever.
    while (this.queuedJobs.size > MAX_REMEMBERED_JOBS) {
      const oldest = this.queuedJobs.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.queuedJobs.delete(oldest);
    }
    return started;
  }

  protected async getStashBoxEndpoints(
    config: StashAdapterBaseConfig,
  ): Promise<string[]> {
    const payload = (await this.executeQuery(
      config,
      `query Boxes { configuration { general { stashBoxes { endpoint } } } }`,
    )) as unknown as {
      data?: {
        configuration?: {
          general?: { stashBoxes?: Array<{ endpoint?: unknown }> };
        };
      };
    };
    return (payload.data?.configuration?.general?.stashBoxes ?? [])
      .map((box) => this.normalizeOptionalString(box.endpoint))
      .filter((endpoint): endpoint is string => !!endpoint);
  }

  /**
   * The Identify settings saved in Stash (Settings → Tasks → Identify):
   * the default options, and any a source has of its own. Stash only uses
   * them when Identify is started from its own screen, so Stashboard passes
   * them along itself; otherwise "Set organized" and the rest would be
   * ignored. Null when Stash has none saved or can't be asked.
   */
  async getIdentifySettings(
    config: StashAdapterBaseConfig,
  ): Promise<StashIdentifySettings | null> {
    const ask = (fields: string) =>
      this.executeQuery(
        config,
        `query IdentifySettings { configuration { defaults { identify {
          options { ${fields} }
          sources { source { stash_box_endpoint scraper_id } options { ${fields} } }
        } } } }`,
        undefined,
        // Older Stash lacks some fields: not Stash being unwell.
        false,
      );
    // Fewer fields only when Stash says it doesn't know one: after any other
    // failure, one more try with the same fields, so a blip doesn't quietly
    // drop a setting (like the performer genders) Stash does have.
    const askAll = async (): Promise<unknown> => {
      for (const fields of [
        IDENTIFY_OPTION_FIELDS_GENDERS,
        IDENTIFY_OPTION_FIELDS,
        IDENTIFY_OPTION_FIELDS_OLD,
      ]) {
        for (let attempt = 0; ; attempt++) {
          try {
            return await ask(fields);
          } catch (error) {
            if (UNKNOWN_FIELD.test(this.errorMessage(error))) {
              break;
            }
            if (attempt > 0) {
              return null;
            }
          }
        }
      }
      return null;
    };
    const payload = (await askAll()) as {
      data?: {
        configuration?: {
          defaults?: {
            identify?: {
              options?: Record<string, unknown> | null;
              sources?: Array<{
                source?: {
                  stash_box_endpoint?: unknown;
                  scraper_id?: unknown;
                } | null;
                options?: Record<string, unknown> | null;
              }> | null;
            } | null;
          } | null;
        } | null;
      };
    } | null;
    const identify = payload?.data?.configuration?.defaults?.identify;
    if (!identify) {
      return null;
    }
    return {
      options: identifyOptionsInput(identify.options),
      sources: (identify.sources ?? []).flatMap((entry) => {
        const options = identifyOptionsInput(entry.options);
        if (!options) {
          return [];
        }
        return [
          {
            endpoint: this.normalizeOptionalString(
              entry.source?.stash_box_endpoint,
            ),
            scraperId: this.normalizeOptionalString(entry.source?.scraper_id),
            options,
          },
        ];
      }),
    };
  }

  async getJobQueue(config: StashAdapterBaseConfig): Promise<StashJob[]> {
    const payload = (await this.executeQuery(
      config,
      `query Jobs { jobQueue { id status description progress subTasks addTime startTime } }`,
    )) as unknown as {
      data?: { jobQueue?: Array<Record<string, unknown>> | null };
    };
    const now = this.clock();
    const seen = new Set<string>();
    const jobs = (payload.data?.jobQueue ?? []).flatMap((job) => {
      const id = this.normalizeOptionalString(job.id);
      if (!id) {
        return [];
      }
      const status = this.normalizeOptionalString(job.status) ?? 'READY';
      const progress = typeof job.progress === 'number' ? job.progress : null;
      const key = `${config.baseUrl}|${id}`;
      let stuck = false;
      // At 100% only: Stash counts a unit once it's done, so 99.9% can
      // still be a long last task at work.
      if (
        (status === 'RUNNING' || status === 'STOPPING') &&
        progress !== null &&
        progress >= 1
      ) {
        seen.add(key);
        // Stash numbers its jobs afresh after a restart: one with the same
        // id but another start is another job, and starts its own clock.
        const instance = `${this.normalizeOptionalString(job.addTime) ?? ''}|${this.normalizeOptionalString(job.startTime) ?? ''}`;
        const known = this.fullSince.get(key);
        const since = known && known.instance === instance ? known.since : now;
        this.fullSince.set(key, { since, instance });
        stuck = now - since >= this.stuckAfterMs;
      }
      return [
        {
          id,
          status,
          description:
            this.normalizeOptionalString(job.description) ?? 'Stash task',
          progress,
          subTasks: Array.isArray(job.subTasks)
            ? job.subTasks.filter(
                (task): task is string => typeof task === 'string',
              )
            : [],
          addTime: this.normalizeOptionalString(job.addTime),
          startTime: this.normalizeOptionalString(job.startTime),
          byStashboard: this.ourJobs.has(key),
          ...(stuck ? { stuck: true } : {}),
        },
      ];
    });
    // A job no longer at 100% (or gone) starts over.
    for (const key of [...this.fullSince.keys()]) {
      if (key.startsWith(`${config.baseUrl}|`) && !seen.has(key)) {
        this.fullSince.delete(key);
      }
    }
    return jobs;
  }

  /**
   * Waits for a Stash job to finish. Stash drops finished jobs from its queue
   * shortly after, so "gone from the queue" also counts as finished.
   */
  async waitForJob(
    config: StashAdapterBaseConfig,
    jobId: string,
    options: {
      pollMs?: number;
      timeoutMs?: number;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ): Promise<'FINISHED' | 'FAILED' | 'CANCELLED' | 'TIMEOUT' | 'STUCK'> {
    const pollMs = options.pollMs ?? 5000;
    const deadline = Date.now() + (options.timeoutMs ?? 3 * 3600_000);
    const sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    while (Date.now() < deadline) {
      const queue = await this.getJobQueue(config);
      const job = queue.find((entry) => entry.id === jobId);
      if (!job || job.status === 'FINISHED') {
        return 'FINISHED';
      }
      if (job.status === 'FAILED' || job.status === 'CANCELLED') {
        return job.status;
      }
      // Done but never ended (stashapp/stash#7450): it won't finish now,
      // and only a restart of Stash clears it.
      if (job.stuck) {
        return 'STUCK';
      }
      // Waiting behind one that is: it would wait for good.
      if (
        job.status === 'READY' &&
        queue.some((entry) => entry.id !== jobId && entry.stuck)
      ) {
        return 'STUCK';
      }
      await sleep(pollMs);
    }
    return 'TIMEOUT';
  }

  async stopJob(config: StashAdapterBaseConfig, jobId: string): Promise<void> {
    const id = this.normalizeEntityId(jobId);
    if (!id) {
      return;
    }
    await this.executeQuery(
      config,
      `mutation StopJob($id: ID!) { stopJob(job_id: $id) }`,
      { id },
      false,
    );
  }

  /** Starts one of Stash's library tasks and returns its job id. */
  /**
   * Scans only these folders, without generating covers, previews, sprites or
   * phashes — just enough for Stash to find new files and follow moved ones
   * (it recognizes a moved file by its fingerprint and keeps the scene).
   */
  async scanPaths(
    config: StashAdapterBaseConfig,
    paths: string[],
  ): Promise<string | null> {
    const unique = [
      ...new Set(
        paths.map((path) => trimTrailingSeparators(path)).filter(Boolean),
      ),
    ];
    if (unique.length === 0) {
      return null;
    }
    return this.inBackground(config, 'quick-scan', unique, async (batch) => {
      const payload = (await this.executeQuery(
        config,
        `mutation QuickScan($input: ScanMetadataInput!) { metadataScan(input: $input) }`,
        {
          input: {
            paths: batch,
            scanGenerateCovers: false,
            scanGeneratePreviews: false,
            scanGenerateImagePreviews: false,
            scanGenerateSprites: false,
            scanGeneratePhashes: false,
            scanGenerateThumbnails: false,
            scanGenerateClipPreviews: false,
          },
        },
      )) as unknown as { data?: { metadataScan?: unknown } };
      const job = payload.data?.metadataScan;
      return typeof job === 'string' || typeof job === 'number'
        ? String(job)
        : null;
    });
  }

  /**
   * Scans only these folders, with Stash's own scan settings (covers and the
   * rest as the library's default scan would make them).
   */
  async scanLibraryFolders(
    config: StashAdapterBaseConfig,
    folders: string[],
  ): Promise<string | null> {
    const paths = [
      ...new Set(
        folders.map((path) => trimTrailingSeparators(path)).filter(Boolean),
      ),
    ];
    if (paths.length === 0) {
      return null;
    }
    return this.inBackground(config, 'scan', paths, (batch) =>
      this.startFolderScan(config, batch),
    );
  }

  /**
   * Asks for a folder scan without waiting for it: 'waiting' while it waits
   * its turn behind Stash's other jobs, then the job's id, running or done.
   * Once a finished scan has been looked at, forgetFolderScan lets the next
   * ask queue a new one: an ask never turns into a scan every check.
   */
  requestFolderScan(
    config: StashAdapterBaseConfig,
    folder: string,
  ): Promise<string> {
    const path = trimTrailingSeparators(folder);
    // The scan asked for last time didn't start: say so once, so it counts
    // as a try rather than "waiting" for ever.
    const failureKey = `${config.baseUrl}|${path}`;
    const failed = this.folderScanFailures.get(failureKey);
    if (failed) {
      this.folderScanFailures.delete(failureKey);
      return Promise.reject(new BadGatewayException(failed));
    }
    const status = this.backgroundStatus(config, 'scan', path);
    if (status) {
      return Promise.resolve(status);
    }
    // With Stash free it starts at once: wait a moment for that, so the
    // same check can follow it, rather than saying "busy" until the next.
    // One that doesn't start (an error, or no job back) is said on the next
    // ask, so the download counts a try instead of waiting for ever.
    const started = this.scanLibraryFolders(config, [path])
      .then((job) => {
        if (!job) {
          this.folderScanFailures.set(
            failureKey,
            'Stash didn’t start the scan.',
          );
        }
        return job;
      })
      .catch((error: unknown) => {
        this.folderScanFailures.set(
          failureKey,
          `Stash couldn’t start the scan: ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      });
    return Promise.race([
      started.then((job) => job ?? 'waiting'),
      new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('waiting'), this.startGraceMs);
        timer.unref?.();
      }),
    ]);
  }

  /** How long an ask waits for its scan to start before saying "waiting". */
  protected startGraceMs = 15_000;

  /** The folder's last scan has been looked at: the next ask scans again. */
  forgetFolderScan(config: StashAdapterBaseConfig, folder: string): void {
    this.forgetBackground(config, 'scan', trimTrailingSeparators(folder));
  }

  /** Folder scans that didn't start, by Stash and folder, until asked about. */
  private readonly folderScanFailures = new Map<string, string>();

  private async startFolderScan(
    config: StashAdapterBaseConfig,
    paths: string[],
  ): Promise<string | null> {
    const payload = (await this.executeQuery(
      config,
      `mutation ScanFolders($input: ScanMetadataInput!) { metadataScan(input: $input) }`,
      { input: { paths } },
      false,
    )) as unknown as { data?: { metadataScan?: unknown } };
    const job = payload.data?.metadataScan;
    return typeof job === 'string' || typeof job === 'number'
      ? String(job)
      : null;
  }

  /**
   * Starts one of Stash's library tasks. In the background (the default)
   * it waits its turn behind Stash's other jobs and joins others of its kind;
   * `now` starts it straight away, for something you just tapped.
   * `overwrite` (Generate for named scenes): makes previews, thumbnails,
   * chapter clips and fingerprints again even where Stash thinks it has
   * them. Covers are left out, so a picked or downloaded cover stays.
   */
  async startLibraryTask(
    config: StashAdapterBaseConfig,
    task: StashLibraryTask,
    sceneIds?: string[],
    options: { now?: boolean; overwrite?: boolean } = {},
  ): Promise<string | null> {
    const ids = sceneIds
      ?.map((id) => this.normalizeEntityId(id))
      .filter((id): id is string => !!id);
    // Scenes were named but none is a real id: never fall through to the
    // whole library.
    if (sceneIds && ids?.length === 0) {
      throw new BadRequestException('None of those is a scene Stash knows.');
    }
    let mutation: string;
    let variables: Record<string, unknown> = {};
    switch (task) {
      case 'scan':
        mutation = `mutation Scan($input: ScanMetadataInput!) { metadataScan(input: $input) }`;
        variables = { input: {} };
        break;
      case 'generate':
        mutation = `mutation Generate($input: GenerateMetadataInput!) { metadataGenerate(input: $input) }`;
        variables = {
          input: {
            covers: !options.overwrite,
            sprites: true,
            previews: true,
            markers: true,
            markerScreenshots: true,
            phashes: true,
            ...(options.overwrite && ids?.length ? { overwrite: true } : {}),
            ...(ids?.length ? { sceneIDs: ids } : {}),
          },
        };
        break;
      case 'identify': {
        const endpoints = await this.getStashBoxEndpoints(config);
        if (endpoints.length === 0) {
          throw new BadGatewayException(
            'Stash has no StashDB-style source set up. Add one in Stash under Settings → Metadata Providers.',
          );
        }
        const saved = await this.getIdentifySettings(config);
        mutation = `mutation Identify($input: IdentifyMetadataInput!) { metadataIdentify(input: $input) }`;
        variables = {
          input: {
            sources: endpoints.map((endpoint) => {
              const own = saved?.sources.find(
                (entry) => entry.endpoint === endpoint,
              )?.options;
              return {
                source: { stash_box_endpoint: endpoint },
                ...(own ? { options: own } : {}),
              };
            }),
            // Your saved Identify options ("Set organized" and the rest).
            ...(saved?.options ? { options: saved.options } : {}),
            ...(ids?.length ? { sceneIDs: ids } : {}),
          },
        };
        break;
      }
      case 'auto-tag':
        mutation = `mutation AutoTag($input: AutoTagMetadataInput!) { metadataAutoTag(input: $input) }`;
        variables = {
          input: { performers: ['*'], studios: ['*'], tags: ['*'] },
        };
        break;
      case 'clean':
        mutation = `mutation Clean($input: CleanMetadataInput!) { metadataClean(input: $input) }`;
        variables = { input: { dryRun: false } };
        break;
    }
    const run = async (vars: Record<string, unknown>) => {
      const payload = (await this.executeQuery(
        config,
        mutation,
        vars,
        false,
      )) as unknown as {
        data?: Record<string, unknown>;
      };
      const value = Object.values(payload.data ?? {})[0];
      return typeof value === 'string' || typeof value === 'number'
        ? String(value)
        : null;
    };
    const scope = ids?.length ? [...ids].sort().join(',') : '*';
    // Made again always starts on its own: never gathered with plain asks.
    if (options.now || options.overwrite) {
      // Made again is its own ask: never folded into a plain Generate.
      const kind = options.overwrite ? `${task}+overwrite` : task;
      return this.queueOnce(config, `${kind}:${scope}`, () => run(variables));
    }
    // Scenes' Generate or Identify: one job for every scene asked meanwhile.
    if (ids?.length && (task === 'generate' || task === 'identify')) {
      return this.inBackground(config, task, ids, (batch) => {
        const input = variables['input'] as Record<string, unknown>;
        return run({ input: { ...input, sceneIDs: batch } });
      });
    }
    // A whole-library task: once, whoever asks while it waits.
    return this.inBackground(
      config,
      'task',
      [task],
      () => run(variables),
      `task:${task}`,
    );
  }

  /**
   * Whether Stash transcodes with the GPU (Settings → System → Transcoding,
   * hardware encoding). Null when this Stash doesn't have the setting.
   */
  async getTranscodeHardwareAcceleration(
    config: StashAdapterBaseConfig,
  ): Promise<boolean | null> {
    try {
      const payload = (await this.executeQuery(
        config,
        `query Transcoding { configuration { general { transcodeHardwareAcceleration } } }`,
        undefined,
        // Older Stash has no such field: that's not Stash being unwell.
        false,
      )) as unknown as {
        data?: {
          configuration?: {
            general?: { transcodeHardwareAcceleration?: unknown };
          };
        };
      };
      const value =
        payload.data?.configuration?.general?.transcodeHardwareAcceleration;
      return typeof value === 'boolean' ? value : null;
    } catch {
      // Older Stash: no such field.
      return null;
    }
  }
}
