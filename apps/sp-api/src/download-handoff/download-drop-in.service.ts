import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DownloadDropIn, DownloadHandoffSettings } from '@prisma/client';
import { createHash } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import * as path from 'node:path';
import { ActivityService } from '../activity/activity.service';
import { SettleTracker } from '../automation/folder-watch.util';
import { OrganizerService } from '../organizer/organizer.service';
import { mapPath } from '../organizer/whisparr-handoff.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  SabnzbdAdapter,
  SabnzbdAdapterBaseConfig,
  SabnzbdHistoryEntry,
  SabnzbdQueueEntry,
  downloadClientName,
  downloadClientPlaces,
} from '../providers/sabnzbd/sabnzbd.adapter';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { manualCutoff, manualSkipReason } from './download-handoff.adopt';
import {
  type DropInSkipReason,
  isInside,
  placeVideoAndSay,
  removeJobFolder,
  scanDropInFolder,
} from './download-handoff.files';
import {
  DownloadHandoffService,
  insideLibrary,
  ownedBy,
  placedLines,
  type SabFolders,
  StashBusyError,
} from './download-handoff.service';
import {
  DEFAULT_HANDOFF_CATEGORY,
  MANUAL_HANDOFF_SOURCE,
  type DownloadDropInDto,
  type DropInSkippedDto,
  type DropInSkippedReason,
  type DropInStatus,
  type DropInWatchReason,
  type DropInWatchState,
  type DropInWatchStatusDto,
  matchedByOf,
} from './download-handoff.model';
import {
  trimTrailingSeparators,
  trimTrailingSeparatorsKeepFirst,
} from '../path-separators';

/** How often the category's folder is looked at when nothing is settling. */
const WATCH_INTERVAL_MS = 2 * 60_000;
/** How often the schedule is looked at; a check runs only when it's due. */
const TICK_MS = 15_000;
/**
 * How long a file has to stay the same (size and modified time) before it's
 * brought in. While files are settling, the folder is looked at this often,
 * so a dropped file is in within a minute or so of being noticed.
 */
const SETTLE_MS = 45_000;
/** Settled files brought in per check; the rest wait for the next one. */
const MAX_PER_CHECK = 10;
/** Checks in a row Stash may miss the file before giving up. */
const MAX_LINK_ATTEMPTS = 5;
/** Finished SABnzbd downloads remembered, so their folders are never taken. */
const TRACKED_LIMIT = 500;
/** How far back folders things were moved out of are checked for leftovers. */
const SWEEP_WINDOW_MS = 3 * 24 * 3600_000;
/** Folders checked for leftovers per look. */
const MAX_SWEEP = 20;
const RECENT_LIMIT = 20;

function mappingHint(client: string): string {
  return `Make sure that folder is mounted into Stashboard’s container. If Stashboard sees it at a different path than ${client} does, set “Path in ${client}” and “Same folder in Stashboard” in Settings → Integrations → ${client} → Finished downloads.`;
}

function manualSwitch(client: string): string {
  return `“Also bring in downloads I add to this category in ${client} myself”`;
}

/** Why one of the download client's own jobs in the folder is left alone. */
function sabJobDetails(client: string) {
  return {
    sent: `Sent to ${client} by Stashboard; Finished downloads takes care of it.`,
    manual: `${client} download — brought in by Finished downloads.`,
    manualQueued: `${client} download, not finished there yet — brought in by Finished downloads once ${client} is done with it.`,
    manualBefore: `${client} download that finished before ${manualSwitch(client)} was turned on, so it’s left alone.`,
    manualOff: `${client}’s own download, left alone. To bring in downloads you add to this category in ${client} yourself, turn on ${manualSwitch(client)} in Settings → Integrations → ${client} → Finished downloads.`,
    other: `${client}’s own download (in its queue or history), not finished there; left alone.`,
  } as const;
}

function skipDetails(client: string): Record<DropInSkipReason, string> {
  return {
    'sab-job': `${client}’s own download (in its queue or history); Finished downloads takes care of it.`,
    'sab-working': `${client} is still unpacking this, or it failed there.`,
    sample: 'Looks like a sample (“sample” in its name or folder).',
    'not-video': 'Not a video file Stash would scan.',
    hidden:
      'A hidden file (its name starts with a dot); a copy still in progress often looks like this.',
    link: 'A link; links aren’t followed.',
    'too-deep': 'Nested more than 4 folders deep, so it isn’t looked inside.',
  };
}

/** The watcher's state, kept in memory and shown on the Processing page. */
interface WatchStatus {
  state: DropInWatchState;
  reason: DropInWatchReason | null;
  message: string | null;
  hint: string | null;
  folder: string | null;
  sabFolder: string | null;
}

/**
 * Drop-ins: with "Also bring in files I put in this folder" on, videos put
 * straight into SABnzbd's folder for Stashboard's category (by hand, or by
 * anything but SABnzbd) are brought into the library too, like finished
 * downloads: moved (or copied) into the destination, found by Stash,
 * identified the way new files are, given previews, and put in their
 * pattern folder once matched.
 *
 * Never touched: SABnzbd's own downloads (anything in its queue or history
 * for the category, or tracked as a finished download; ones added in SABnzbd
 * by hand are Finished downloads' to bring in), files still being
 * written, samples and links. A copied file is remembered, so it isn't
 * brought in twice. Off by default.
 *
 * What it's doing is kept in memory (status()) for the Processing page:
 * whether it's watching and why not, the folder, what's settling and what
 * was left alone. Starting, stopping and problems are logged once each, and
 * noticed, brought-in and failed files go to Activity.
 */
@Injectable()
export class DownloadDropInService {
  private readonly logger = new Logger(DownloadDropInService.name);
  private running: Promise<void> | null = null;
  /** Files seen in the folder, until they stop changing. */
  readonly settling: SettleTracker;

  private watchStatus: WatchStatus = {
    state: 'off',
    reason: 'starting',
    message: 'Stashboard hasn’t looked at the folder yet since it started.',
    hint: null,
    folder: null,
    sabFolder: null,
  };
  /** The state last logged, so each change is said once, not every check. */
  private announcedKey: string | null = null;
  /** Drop-ins are off; only finished downloads' other videos are looked for. */
  private extrasOnly = false;
  private category = DEFAULT_HANDOFF_CATEGORY;
  private lastCheckAt: number | null = null;
  private lastResult: string | null = null;
  private nextCheckAt = Date.now() + TICK_MS;
  private lastError: { message: string; at: number } | null = null;
  private skipped: DropInSkippedDto[] = [];
  /** Originals a move left behind that still can't be removed, and why. */
  private readonly leftWarned = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly handoff: DownloadHandoffService,
    private readonly sabnzbd: SabnzbdAdapter,
    private readonly stash: StashAdapter,
    private readonly organizer: OrganizerService,
  ) {
    this.settling = new SettleTracker(undefined, SETTLE_MS);
  }

  @Optional()
  @Inject(ActivityService)
  private readonly activity?: ActivityService;

  /** The latest videos brought in, newest first. */
  async recent(limit = RECENT_LIMIT): Promise<DownloadDropInDto[]> {
    const rows = await this.prisma.downloadDropIn.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toDropInDto);
  }

  /** What the watcher is doing, as of its last check. */
  status(): DropInWatchStatusDto {
    const iso = (value: number | null) =>
      value === null ? null : new Date(value).toISOString();
    const status = this.watchStatus;
    return {
      state: status.state,
      reason: status.state === 'watching' ? null : status.reason,
      message: status.state === 'watching' ? null : status.message,
      hint: status.state === 'watching' ? null : status.hint,
      category: this.category,
      folder: status.folder,
      sabFolder: status.sabFolder,
      checking: this.running !== null,
      lastCheckAt: iso(this.lastCheckAt),
      lastResult: this.lastResult,
      nextCheckAt: iso(this.nextCheckAt),
      settleSeconds: Math.round(SETTLE_MS / 1000),
      settling: this.settling.list().map((file) => ({
        path: file.path,
        name: path.basename(file.path),
        size: file.size,
        firstSeenAt: new Date(file.firstSeen).toISOString(),
        unchangedSince: iso(file.stableSince),
      })),
      skipped: this.skipped,
      lastError: this.lastError
        ? {
            message: this.lastError.message,
            at: new Date(this.lastError.at).toISOString(),
          }
        : null,
    };
  }

  /** Looks at the folder now, instead of waiting for the next check. */
  async checkNow(): Promise<DropInWatchStatusDto> {
    if (this.running) {
      // One is already on its way; wait for it, then look again so what
      // was dropped just now is seen.
      await this.running;
    }
    await this.watch();
    return this.status();
  }

  /**
   * Tries a failed drop-in again: one already moved goes back to waiting
   * for Stash; one that never moved is forgotten, so it's picked up again
   * if it's still in the folder.
   */
  async retry(id: string): Promise<DownloadDropInDto | null> {
    const row = await this.prisma.downloadDropIn.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('That file isn’t listed any more.');
    }
    if (row.status !== 'failed') {
      return toDropInDto(row);
    }
    this.logger.log(`Trying drop-in ${row.sourcePath} again.`);
    let result: DownloadDropInDto | null;
    if (row.finalPath) {
      result = toDropInDto(
        await this.prisma.downloadDropIn.update({
          where: { id },
          data: {
            status: 'placed',
            attempts: 0,
            error: null,
            finishedAt: null,
          },
        }),
      );
    } else {
      await this.prisma.downloadDropIn.delete({ where: { id } });
      result = null;
    }
    this.nextCheckAt = Date.now();
    return result;
  }

  /** Runs a check when one is due (every 2 minutes, sooner while files settle). */
  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (Date.now() >= this.nextCheckAt) {
      await this.watch();
    }
  }

  /**
   * One check, unless one is running. Never throws: a problem is logged and
   * tried again next time.
   */
  async watch(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = this.check()
      .catch((error: unknown) => {
        this.lastError = { message: messageOf(error), at: Date.now() };
        this.logger.warn(`Checking drop-ins failed: ${messageOf(error)}`);
      })
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }

  /** One pass; exposed for tests. */
  async check(now = Date.now()): Promise<void> {
    this.lastCheckAt = now;
    try {
      await this.look(now);
    } finally {
      this.nextCheckAt =
        Date.now() + (this.settling.size > 0 ? SETTLE_MS : WATCH_INTERVAL_MS);
    }
  }

  private async look(now: number): Promise<void> {
    const settings = await this.handoff.getSettings();
    this.category = settings.category || DEFAULT_HANDOFF_CATEGORY;
    const off = offReason(settings);
    // Drop-ins off, the other videos of a finished download are still
    // brought in: Finished downloads moves only its main video.
    const extrasOnly =
      off?.reason === 'drop-ins-off' && settings.importMode !== 'copy';
    this.extrasOnly = extrasOnly;
    if (off) {
      this.skipped = [];
      // Named for the client set up now, read before it's said.
      this.client = downloadClientName(await this.handoff.sabConfig());
      this.setOff(off.reason, off.message);
      if (!extrasOnly) {
        this.settling.keepOnly(new Set());
        return;
      }
    }
    // Moved on an earlier check: Stash still has to pick them up.
    const placed = await this.prisma.downloadDropIn.findMany({
      where: { status: 'placed' },
      orderBy: { createdAt: 'asc' },
      take: MAX_PER_CHECK,
    });
    for (const row of placed) {
      await this.identify(row).catch((error: unknown) =>
        this.logger.warn(
          `Identifying ${row.sourcePath} failed: ${messageOf(error)}`,
        ),
      );
    }

    const config = await this.handoff.sabConfig();
    // This look's own client, named in everything it says.
    this.client = downloadClientName(config);
    if (!config) {
      await this.setProblem({
        reason: 'sab-not-set-up',
        message:
          'No download client (SABnzbd or NZBGet) is set up, so Stashboard can’t tell which folder to watch.',
        hint: 'Add SABnzbd or NZBGet in Settings → Integrations and Save & Test it.',
      });
      return;
    }
    const found = await this.candidates(config, settings, extrasOnly);
    if (!found) {
      return;
    }
    if (!extrasOnly) {
      this.setWatching(found.folder, found.sabFolder);
    }
    this.lastError = null;
    for (const file of found.files) {
      if (this.settling.add(file, now)) {
        await this.noticed(file);
      }
    }
    this.settling.keepOnly(new Set(found.files));
    const ready = (await this.settling.settled(now)).slice(0, MAX_PER_CHECK);
    if (!extrasOnly) {
      this.lastResult = summary(
        found.files.length,
        ready.length,
        found.skipped,
      );
    }
    if (found.files.length > 0) {
      this.logger.debug(
        `Drop-ins in ${found.folder}: ${found.files.length} new video(s), ${ready.length} ready to bring in.`,
      );
    }
    for (const file of ready) {
      await this.bringIn(config, settings, file, found.folder).catch(
        (error: unknown) => {
          this.lastError = {
            message: `Bringing in ${file} failed: ${messageOf(error)}`,
            at: Date.now(),
          };
          this.logger.warn(`Bringing in ${file} failed: ${messageOf(error)}`);
        },
      );
    }
    if (settings.importMode !== 'copy') {
      await this.sweepEmptied(found, now).catch((error: unknown) =>
        this.logger.warn(
          `Tidying emptied folders in ${found.folder} failed: ${messageOf(error)}`,
        ),
      );
    }
  }

  /**
   * Folders videos were moved out of lately, and finished downloads whose
   * videos are all in: removed once only leftovers (release notes,
   * samples, artwork) are left. A folder something is still being copied
   * into, or that has any other file, stays.
   */
  private async sweepEmptied(
    found: {
      folder: string;
      completed: string | null;
      files: string[];
      released: string[];
    },
    now: number,
  ): Promise<void> {
    const moved = await this.prisma.downloadDropIn.findMany({
      where: {
        status: { in: ['placed', 'imported'] },
        updatedAt: { gte: new Date(now - SWEEP_WINDOW_MS) },
        sourcePath: { startsWith: `${found.folder}${path.sep}` },
      },
      select: { sourcePath: true },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const tops = new Set<string>();
    for (const source of [
      ...moved.map((row) => row.sourcePath),
      ...found.released.map((job) => path.join(job, '_')),
    ]) {
      const inner = path.relative(found.folder, source).split(/[\\/]/);
      if (inner.length > 1 && inner[0] && inner[0] !== '..') {
        tops.add(path.join(found.folder, inner[0]));
      }
    }
    const busy = (top: string) =>
      found.files.some((file) => isInside(file, top));
    // Folders already gone don't count: only the ones looked into.
    let looked = 0;
    for (const top of [...tops].filter((top) => !busy(top))) {
      if (looked >= MAX_SWEEP) {
        break;
      }
      const result = await removeJobFolder({
        folder: top,
        categoryFolder: found.folder,
        completedFolder: found.completed,
        client: this.client,
      });
      if (result.result !== 'gone') {
        looked += 1;
      }
      if (result.result === 'removed') {
        this.logger.log(
          `Removed ${top}: everything in it has been brought in.`,
        );
      }
    }
  }

  /**
   * Videos in the category's folder that are fair game: not SABnzbd's own
   * (queued, unpacking, finished or tracked), not brought in before. Null
   * when that can't be told (SABnzbd or the folder can't be read); the
   * status says why.
   */
  private async candidates(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
    extrasOnly = false,
  ): Promise<{
    folder: string;
    sabFolder: string;
    completed: string | null;
    files: string[];
    skipped: DropInSkippedDto[];
    /** Finished downloads whose other videos are fair game. */
    released: string[];
  } | null> {
    let folders: SabFolders;
    try {
      folders = await this.handoff.sabFolders(config, settings);
    } catch (error) {
      await this.setProblem({
        reason: 'sab-unreachable',
        message: `Couldn’t ask ${this.client} where its “${settings.category}” downloads go: ${messageOf(error)}`,
        hint: `Check that ${this.client} is running and its address and ${downloadClientPlaces(this.client).signIn} in Settings → Integrations still work.`,
      });
      return null;
    }
    const folder = folders.category
      ? trimTrailingSeparatorsKeepFirst(folders.category)
      : null;
    const client = this.client;
    const places = downloadClientPlaces(client);
    const sabFolder = folders.sabCategory;
    const where = { folder, sabFolder };
    if (!folders.found) {
      await this.setProblem({
        reason: 'category-missing',
        message: `${client} has no “${settings.category}” category.`,
        hint: `Add a “${settings.category}” category in ${client} (${places.categories}) with a folder of its own, like “stashboard-downloads”, or pick the right category in Settings → Integrations → ${client} → Finished downloads.`,
        ...where,
      });
      return null;
    }
    if (!folder || !sabFolder) {
      await this.setProblem({
        reason: 'folder-unknown',
        message: `${client} didn’t say where its “${settings.category}” downloads go.`,
        hint: `Check the ${places.completedFolder} in ${client} (${places.folders}) and the category’s folder (${places.categories}).`,
        ...where,
      });
      return null;
    }
    if (!folders.ownFolder) {
      // Everything the client finishes, for every category, lands there.
      await this.setProblem({
        reason: 'shared-folder',
        message: `${client}’s “${settings.category}” category has no folder of its own, so its downloads land in the shared ${places.completedFolder} (${sabFolder}) with everything else; Stashboard won’t take files from there.`,
        hint: `Give the category a folder in ${client} (${places.categories} → ${places.categoryFolder}), like “stashboard-downloads”, and drop files there.`,
        ...where,
      });
      return null;
    }
    if (!folders.jobFolders) {
      await this.setProblem({
        reason: 'no-job-folders',
        message: `${client}’s “${settings.category}” folder ends in “*”, so its downloads don’t get folders of their own and can’t be told apart from files you put there.`,
        hint: `Remove the “*” from the category’s ${places.categoryFolder} in ${client} (${places.categories}).`,
        ...where,
      });
      return null;
    }
    if (!path.isAbsolute(folder)) {
      await this.setProblem({
        reason: 'relative-folder',
        message: `${client} gives its folder as ${sabFolder}, which isn’t a full path, so Stashboard can’t tell where it is.`,
        hint: `Set the ${places.completedFolder} in ${client} (${places.folders}) to a full path like /downloads/complete.`,
        ...where,
      });
      return null;
    }
    try {
      const stat = await fs.stat(folder);
      if (!stat.isDirectory()) {
        throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' });
      }
      await fs.readdir(folder);
    } catch (error) {
      await this.setProblem({
        reason: 'folder-unreadable',
        message: `Stashboard can’t open the drop-in folder ${folder}${folder !== sabFolder ? ` (${client} calls it ${sabFolder})` : ''}: ${fsProblem(error)}.`,
        hint:
          folder === sabFolder && !settings.sabPathFrom
            ? `No folder mapping is set, so Stashboard looks for ${client}’s path as is. ${mappingHint(client)}`
            : codeOf(error) === 'EACCES' || codeOf(error) === 'EPERM'
              ? 'Give Stashboard’s user (its PUID/PGID) permission to read and write that folder.'
              : mappingHint(client),
        ...where,
      });
      return null;
    }

    const [history, queue] = await Promise.all([
      this.sabnzbd.history(config, settings.category).catch(() => null),
      this.sabnzbd.queue(config, settings.category).catch(() => null),
    ]);
    if (!history || !queue) {
      await this.setProblem({
        reason: 'sab-lists-unreadable',
        message: `Couldn’t read ${client}’s queue or history, so its own downloads can’t be told apart from yours; nothing is brought in until it can.`,
        hint: `Check that ${client} is running and reachable.`,
        ...where,
      });
      return null;
    }
    const tracked = await this.prisma.downloadHandoff.findMany({
      where: { sabPath: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: TRACKED_LIMIT,
      select: { sabPath: true, status: true, client: true },
    });
    const mapped = (value: string) =>
      mapPath(value, settings.sabPathFrom, settings.sabPathTo);
    const clean = (entry: string) => trimTrailingSeparators(entry);
    // Finished downloads moved their main video in: whatever other videos
    // the job holds are brought in like drop-ins, not left behind.
    const released = new Set(
      settings.importMode === 'copy'
        ? []
        : tracked.flatMap((row) =>
            // Only this client's: another's path can't vouch for a folder here.
            row.status === 'imported' && row.sabPath && ownedBy(row, config)
              ? [clean(mapped(row.sabPath))]
              : [],
          ),
    );
    // What each of SABnzbd's own jobs is, to say why it's left alone.
    const kinds = await this.sabJobKinds(settings, history, queue);
    const jobs: Array<{ path: string; detail: string }> = [
      ...history.flatMap((entry) =>
        entry.storage
          ? [
              {
                path: clean(mapped(entry.storage)),
                detail:
                  kinds.get(entry.nzoId) ?? sabJobDetails(this.client).other,
              },
            ]
          : [],
      ),
      ...tracked.flatMap((row) =>
        row.sabPath
          ? [
              {
                path: clean(mapped(row.sabPath)),
                detail: sabJobDetails(this.client).sent,
              },
            ]
          : [],
      ),
      // A job's folder once it's done is named after the job. NZBGet with
      // no InterDir downloads into "<name>.#<id>" there until it's done.
      ...queue.flatMap((entry) =>
        entry.name
          ? [
              entry.name,
              ...(config.client === 'NZBGET'
                ? [`${entry.name}.#${entry.nzoId}`]
                : []),
            ].map((name) => ({
              path: clean(path.join(folder, name)),
              detail:
                kinds.get(entry.nzoId) ?? sabJobDetails(this.client).other,
            }))
          : [],
      ),
    ];
    const skip = jobs
      .map((job) => job.path)
      .filter((job) => !released.has(job))
      .concat(settings.destination ? [clean(settings.destination)] : [])
      // Never the whole folder, or anything holding it.
      .filter((entry) => entry && !isInside(folder, entry));
    const scan = await scanDropInFolder(folder, skip, {
      nzbget: config.client === 'NZBGET',
    });
    const skipped: DropInSkippedDto[] = scan.skipped.map((entry) =>
      skippedDto(
        entry.path,
        entry.reason,
        entry.reason === 'sab-job'
          ? (jobs.find((job) => job.path && isInside(entry.path, job.path))
              ?.detail ?? skipDetails(this.client)[entry.reason])
          : skipDetails(this.client)[entry.reason],
      ),
    );
    const known = new Map(
      scan.videos.length === 0
        ? []
        : (
            await this.prisma.downloadDropIn.findMany({
              where: { sourcePath: { in: scan.videos } },
              select: {
                id: true,
                sourcePath: true,
                size: true,
                status: true,
                error: true,
                finalPath: true,
                placedAt: true,
              },
            })
          ).map((row) => [row.sourcePath, row]),
    );
    const fresh: string[] = [];
    /** Originals a move left behind that still can't be removed. */
    const stuck: DropInSkippedDto[] = [];
    for (const file of scan.videos) {
      const row = known.get(file);
      if (!row) {
        fresh.push(file);
        continue;
      }
      // Brought in before (a copy, or one that couldn't be moved): only a
      // different file at the same path counts as new.
      const stat = await fs.stat(file).catch(() => null);
      // Moved out before (placedAt is only set by a move, whatever became
      // of it since: matching it may even have failed), so a file at that
      // path changed after the move was put there since: dropped in again,
      // say, even at the same size. A copy, or one that never moved, is
      // still the same file.
      const movedOutAt = row.placedAt?.getTime() ?? null;
      if (
        stat &&
        (BigInt(stat.size) !== row.size ||
          (movedOutAt !== null && stat.ctimeMs > movedOutAt))
      ) {
        fresh.push(file);
      } else if (row.status === 'failed') {
        skipped.push(
          skippedDto(
            file,
            'failed-before',
            `Couldn’t be brought in before${row.error ? `: ${row.error}` : ''}. Retry it on the Processing page.`,
          ),
        );
      } else if (
        settings.importMode !== 'copy' &&
        movedOutAt === null &&
        // Drop-ins off, only a finished download's other videos are
        // Stashboard's to tidy.
        (!extrasOnly || [...released].some((job) => isInside(file, job)))
      ) {
        // Moved, but its original stayed behind (deleting it after the
        // copy across disks failed): tried again, once the library's copy
        // is checked to be the same file.
        // Timed before the delete, so a file put there after counts as new.
        const removedAt = new Date();
        const left = await removeLeftOriginal(file, row.finalPath);
        if (left === null) {
          await this.prisma.downloadDropIn.update({
            where: { id: row.id },
            data: { placedAt: removedAt },
          });
          this.leftWarned.delete(file);
          this.logger.log(
            `Removed ${file}: it was already brought in, to ${row.finalPath}.`,
          );
        } else {
          // Said once per reason, not on every check.
          if (this.leftWarned.get(file) !== left) {
            this.leftWarned.set(file, left);
            this.logger.warn(
              `Couldn't remove ${file}, already brought in to ${row.finalPath}: ${left}`,
            );
          }
          const entry = skippedDto(
            file,
            'brought-in',
            `Already brought in, but this original couldn’t be removed: ${left}`,
          );
          skipped.push(entry);
          stuck.push(entry);
        }
      } else {
        skipped.push(
          skippedDto(file, 'brought-in', 'Already brought in (same file).'),
        );
      }
    }
    if (scan.truncated) {
      this.logger.warn(
        `The drop-in folder ${folder} holds too many files to look through in one check; some were left for later.`,
      );
    }
    const files = extrasOnly
      ? fresh.filter((file) => [...released].some((job) => isInside(file, job)))
      : fresh;
    // Drop-ins off, only why a finished download's leftover original is
    // still there is said; nothing else in the folder is Stashboard's.
    this.skipped = extrasOnly ? stuck : skipped;
    return {
      folder,
      sabFolder,
      completed: folders.completed,
      files,
      skipped,
      released: [...released],
    };
  }

  /**
   * Why each of SABnzbd's own jobs in the category is left alone here, by
   * SABnzbd's id: sent by Stashboard, or added in SABnzbd by hand and then
   * brought in by Finished downloads (or not, and why).
   */
  private async sabJobKinds(
    settings: DownloadHandoffSettings,
    history: SabnzbdHistoryEntry[],
    queue: SabnzbdQueueEntry[],
  ): Promise<Map<string, string>> {
    const ids = [...history, ...queue].map((entry) => entry.nzoId);
    const followed = new Map(
      ids.length === 0
        ? []
        : (
            await this.prisma.downloadHandoff.findMany({
              where: { nzoId: { in: ids } },
              select: {
                nzoId: true,
                source: true,
                status: true,
                error: true,
                clearedAt: true,
              },
            })
          ).map((row) => [row.nzoId, row]),
    );
    const on = settings.sabManualJobs;
    const tracked = new Set(followed.keys());
    const cutoff = manualCutoff(settings);
    const kinds = new Map<string, string>();
    const followedDetail = (id: string) => {
      const row = followed.get(id)!;
      // Taken in charge but not brought in: say why, not that it's handled.
      if (row.status === 'failed') {
        const why = `Finished downloads couldn’t bring it in: ${row.error ?? 'no reason given'}`;
        // Cleared from Downloads, it has no Retry there any more.
        return row.clearedAt
          ? `${why} It was cleared from Downloads, so it’s left here.`
          : `${why} Retry it on Downloads once that’s fixed.`;
      }
      return row.source === MANUAL_HANDOFF_SOURCE
        ? sabJobDetails(this.client).manual
        : sabJobDetails(this.client).sent;
    };
    for (const entry of queue) {
      kinds.set(
        entry.nzoId,
        followed.has(entry.nzoId)
          ? followedDetail(entry.nzoId)
          : on
            ? sabJobDetails(this.client).manualQueued
            : sabJobDetails(this.client).manualOff,
      );
    }
    for (const entry of history) {
      if (followed.has(entry.nzoId)) {
        kinds.set(entry.nzoId, followedDetail(entry.nzoId));
        continue;
      }
      if (!on) {
        kinds.set(entry.nzoId, sabJobDetails(this.client).manualOff);
        continue;
      }
      const reason = manualSkipReason(entry, {
        category: settings.category,
        cutoff,
        tracked,
      });
      kinds.set(
        entry.nzoId,
        reason === null
          ? sabJobDetails(this.client).manual
          : reason === 'before-cutoff' || reason === 'no-completed-time'
            ? sabJobDetails(this.client).manualBefore
            : reason === 'not-completed' &&
                entry.status.toLowerCase() !== 'failed'
              ? sabJobDetails(this.client).manualQueued
              : sabJobDetails(this.client).other,
      );
    }
    return kinds;
  }

  /** First sight of a file: said once, in the log and in Activity. */
  private async noticed(file: string): Promise<void> {
    const name = path.basename(file);
    this.logger.log(
      `Noticed ${file} in the drop-in folder; bringing it in once it stops changing.`,
    );
    await this.activity?.record({
      kind: 'download',
      title: `Noticed “${name}” in the drop-in folder`,
      detail: `${file}\nIt’s brought in once it has stopped changing for ${Math.round(SETTLE_MS / 1000)} seconds.`,
    });
  }

  private setWatching(folder: string, sabFolder: string): void {
    const key = `watching:${folder}`;
    if (this.announcedKey !== key) {
      const before = this.watchStatus;
      this.logger.log(
        before.state === 'watching' && before.folder !== folder
          ? `The drop-in folder changed to ${folder} (${this.client}: ${sabFolder}); watching that instead of ${before.folder}.`
          : `Watching ${folder} (${this.client}: ${sabFolder}) for drop-ins; videos put there are brought in once they stop changing.`,
      );
      this.announcedKey = key;
    }
    this.watchStatus = {
      state: 'watching',
      reason: null,
      message: null,
      hint: null,
      folder,
      sabFolder,
    };
  }

  /** The download client the current look is about, by name. */
  private client = 'SABnzbd';

  private setOff(reason: DropInWatchReason, message: string): void {
    const key = `off:${reason}`;
    if (this.announcedKey !== key) {
      // Said only when it was on (or trying to be): not at every start.
      if (this.announcedKey !== null) {
        this.logger.log(`Stopped watching for drop-ins: ${message}`);
      }
      this.announcedKey = key;
    }
    this.watchStatus = {
      state: 'off',
      reason,
      message,
      hint: offHint(reason, this.client),
      folder: null,
      sabFolder: null,
    };
    this.lastResult = message;
  }

  /** Warned once per distinct problem, not every check. */
  private async setProblem(problem: {
    reason: DropInWatchReason;
    message: string;
    hint: string;
    folder?: string | null;
    sabFolder?: string | null;
  }): Promise<void> {
    if (this.extrasOnly) {
      // Drop-ins are off: the status says so, and a finished download's
      // other videos wait for the next check.
      this.logger.debug(
        `Couldn't bring in the other videos of finished downloads: ${problem.message}`,
      );
      return;
    }
    this.settling.keepOnly(new Set());
    this.skipped = [];
    this.watchStatus = {
      state: 'problem',
      reason: problem.reason,
      message: problem.message,
      hint: problem.hint,
      folder: problem.folder ?? null,
      sabFolder: problem.sabFolder ?? null,
    };
    this.lastResult = problem.message;
    const key = `problem:${problem.reason}:${problem.folder ?? ''}`;
    if (this.announcedKey === key) {
      return;
    }
    this.announcedKey = key;
    this.logger.warn(
      `Can't watch for drop-ins: ${problem.message} ${problem.hint}`,
    );
    await this.activity?.record({
      kind: 'download',
      title: 'Can’t watch the drop-in folder',
      detail: `${problem.message}\n${problem.hint}`,
      status: 'failed',
    });
  }

  /** Moves (or copies) one settled video into the destination, then identifies it. */
  private async bringIn(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
    file: string,
    folder: string,
  ): Promise<void> {
    const destination = settings.destination;
    const stat = await fs.stat(file).catch(() => null);
    if (!destination || !stat?.isFile()) {
      return;
    }
    // The destination is checked again: Stash's library folders can change.
    const stash = await this.handoff.stashConfig();
    const roots = stash
      ? await this.stash.getLibraryRoots(stash).catch((error: unknown) => {
          this.logger.warn(
            `Couldn't read Stash's library folders: ${messageOf(error)}`,
          );
          return null;
        })
      : null;
    if (!roots) {
      // Stash can't be asked right now; it's looked at again next time.
      const reason = `Waiting to bring in ${file}: Stash ${stash ? 'could not be reached' : 'is not set up'}.`;
      this.lastError = { message: reason, at: Date.now() };
      this.logger.warn(reason);
      return;
    }
    const name = path.basename(file);
    this.logger.log(`Picked up drop-in ${file}.`);
    const mode = settings.importMode === 'copy' ? 'copy' : 'move';
    let finalPath: string;
    let sourceRemoved = false;
    // Timed before the move, so a file put at the source after it counts
    // as newer.
    const movedAt = new Date();
    try {
      if (!insideLibrary(destination, roots)) {
        throw new Error(
          `The destination ${destination} isn’t inside one of Stash’s library folders any more; left it where it is.`,
        );
      }
      ({ path: finalPath, sourceRemoved } = await placeVideoAndSay({
        source: file,
        destination,
        mode,
        tag: `dropin-${createHash('sha1').update(file).digest('hex').slice(0, 16)}`,
        within: folder,
        client: this.client,
      }));
    } catch (error) {
      this.logger.error(
        `Couldn't bring in drop-in ${file}: ${messageOf(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      await this.save(file, stat.size, {
        status: 'failed',
        error: messageOf(error),
        finishedAt: new Date(),
      });
      await this.activity?.record({
        kind: 'download',
        title: `Couldn’t bring in “${name}”`,
        detail: `${file}\n${messageOf(error)}`,
        status: 'failed',
      });
      return;
    }
    // Only a move that took the file away empties the source path. A copy
    // leaves the same file, and so does a move across disks whose original
    // couldn't be deleted: that one mustn't count as dropped in again.
    const emptied = mode === 'move' && sourceRemoved;
    const row = await this.save(file, stat.size, {
      status: 'placed',
      finalPath,
      placedAt: emptied ? movedAt : null,
      error: null,
    });
    this.logger.log(
      `${mode === 'copy' ? 'Copied' : 'Moved'} drop-in “${name}” to ${finalPath}.`,
    );
    if (mode === 'move' && !sourceRemoved) {
      this.logger.warn(
        `Couldn't remove the original of “${name}” after copying it to ${finalPath}; trying again on the next check.`,
      );
    }

    // Moved out of a folder of its own: tidy that folder away, like a
    // finished download's. Other videos in it are brought in next, and the
    // last one out removes it, so those aren't worth a word.
    const inner = path.relative(folder, file).split(/[\\/]/);
    if (mode === 'move' && inner.length > 1) {
      await this.handoff.cleanUpJobFolder(
        config,
        settings,
        path.join(folder, inner[0]),
        name,
        { quietAboutVideos: true },
      );
    }
    await this.identify(row);
  }

  /**
   * Has Stash scan the folder the file went to, finds its scene by the
   * exact path, and identifies it the same way as new files: a fingerprint
   * match is saved, a likely one waits in "Check these matches". Matched,
   * it goes into its pattern folder. Previews follow Automation's setting.
   */
  private async identify(row: DownloadDropIn): Promise<void> {
    const config = await this.handoff.stashConfig();
    if (!config || !row.finalPath) {
      this.logger.debug(
        `Can't identify drop-in ${row.sourcePath} yet: ${config ? 'its new path is unknown' : 'Stash is not set up'}.`,
      );
      return;
    }
    const finalPath = row.finalPath;
    let sceneId: string | undefined;
    try {
      sceneId = await this.handoff.findInStash(config, finalPath);
    } catch (error) {
      if (error instanceof StashBusyError) {
        await this.prisma.downloadDropIn.update({
          where: { id: row.id },
          data: { error: error.message },
        });
        return;
      }
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but Stash couldn’t scan it: ${messageOf(error)}`,
      );
      return;
    }
    if (!sceneId) {
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but Stash hasn’t picked it up.`,
      );
      return;
    }

    const { identified, outcome, matchedBy, error } =
      await this.handoff.identifyScene(sceneId);
    if (error) {
      // Tried again on the next checks (the catalog may be back by then),
      // rather than counted in with nothing said about how it matched.
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but identifying it failed: ${error}`,
      );
      return;
    }
    const placed = identified
      ? await this.handoff.placeInFolder(sceneId, finalPath)
      : { to: finalPath, reason: null };
    await this.handoff.generatePreviews(config, sceneId);

    await this.prisma.downloadDropIn.update({
      where: { id: row.id },
      data: {
        status: 'imported',
        stashSceneId: sceneId,
        finalPath: placed.to,
        matchedBy,
        error: null,
        finishedAt: new Date(),
      },
    });
    this.logger.log(
      `Brought drop-in “${path.basename(row.sourcePath)}” into the library as Stash scene ${sceneId}: ${outcome}`,
    );
    if (placed.reason) {
      this.logger.warn(placed.reason);
    }
    await this.activity?.record({
      kind: 'download',
      title: `Brought “${path.basename(row.sourcePath)}” into your library`,
      detail: [
        `${row.sourcePath} → ${finalPath}`,
        ...placedLines(finalPath, placed),
        outcome,
      ].join('\n'),
      ...(placed.reason ? { status: 'partial' as const } : {}),
    });
  }

  /** Waits for the next check; after a few misses, gives up with the reason. */
  private async retryLater(row: DownloadDropIn, reason: string): Promise<void> {
    const attempts = row.attempts + 1;
    if (attempts < MAX_LINK_ATTEMPTS) {
      this.logger.warn(
        `Drop-in ${path.basename(row.sourcePath)}: ${reason} Trying again (attempt ${attempts} of ${MAX_LINK_ATTEMPTS}).`,
      );
      await this.prisma.downloadDropIn.update({
        where: { id: row.id },
        data: { attempts, error: `${reason} Trying again shortly.` },
      });
      return;
    }
    this.logger.error(
      `Gave up bringing in drop-in ${path.basename(row.sourcePath)}: ${reason}`,
    );
    await this.prisma.downloadDropIn.update({
      where: { id: row.id },
      data: {
        attempts,
        status: 'failed',
        error: reason,
        finishedAt: new Date(),
      },
    });
    await this.activity?.record({
      kind: 'download',
      title: `Couldn’t bring “${path.basename(row.sourcePath)}” into your library`,
      detail: `${reason} Scan it in Stash and identify it in Library Tools.`,
      status: 'failed',
    });
  }

  /** Remembers a file by its path (a different file there replaces the old row). */
  private save(
    sourcePath: string,
    size: number,
    data: Partial<
      Pick<
        DownloadDropIn,
        'status' | 'finalPath' | 'placedAt' | 'error' | 'finishedAt'
      >
    >,
  ): Promise<DownloadDropIn> {
    const fields = {
      size: BigInt(size),
      attempts: 0,
      stashSceneId: null,
      finalPath: null,
      placedAt: null,
      matchedBy: null,
      finishedAt: null,
      // A new file at an old path isn't hidden by the old one's Clear.
      clearedAt: null,
      ...data,
    };
    return this.prisma.downloadDropIn.upsert({
      where: { sourcePath },
      create: { sourcePath, ...fields },
      update: fields,
    });
  }
}

/** Why drop-ins are off by the settings; null when they're on. */
function offReason(
  settings: DownloadHandoffSettings,
): { reason: DropInWatchReason; message: string } | null {
  if (!settings.enabled) {
    return {
      reason: 'handoff-off',
      message:
        'Finished downloads is off, so the drop-in folder isn’t watched.',
    };
  }
  if (!settings.dropIns) {
    return {
      reason: 'drop-ins-off',
      message:
        '“Also bring in files I put in this folder” is off, so the folder isn’t watched.',
    };
  }
  if (!settings.destination) {
    return {
      reason: 'no-destination',
      message:
        'No destination folder is set, so there’s nowhere to bring files in to.',
    };
  }
  return null;
}

function offHint(reason: DropInWatchReason, client: string): string | null {
  switch (reason) {
    case 'handoff-off':
    case 'drop-ins-off':
      return `Turn it on in Settings → Integrations → ${client} → Finished downloads.`;
    case 'no-destination':
      return `Pick where files go (“Move them to”) in Settings → Integrations → ${client} → Finished downloads.`;
    default:
      return null;
  }
}

function summary(
  fresh: number,
  ready: number,
  skipped: DropInSkippedDto[],
): string {
  const parts = [
    fresh === 0
      ? 'No new videos'
      : `${fresh} new video${fresh === 1 ? '' : 's'}${ready > 0 ? `, ${ready} ready to bring in` : ', waiting for them to stop changing'}`,
  ];
  if (skipped.length > 0) {
    parts.push(`${skipped.length} left alone`);
  }
  return `${parts.join('; ')}.`;
}

function skippedDto(
  file: string,
  reason: DropInSkippedReason,
  detail: string,
): DropInSkippedDto {
  return { path: file, name: path.basename(file), reason, detail };
}

export function toDropInDto(row: DownloadDropIn): DownloadDropInDto {
  return {
    id: row.id,
    sourcePath: row.sourcePath,
    status: row.status as DropInStatus,
    error: row.error,
    finalPath: row.finalPath,
    stashSceneId: row.stashSceneId,
    matchedBy: matchedByOf(row.matchedBy),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** How much of each end of a file is compared to tell it's the same one. */
const SAME_FILE_BYTES = 1024 * 1024;

/**
 * Removes the original of a video already moved into the library, once the
 * library's copy is checked to be the same file (same size, same start and
 * end). Null once it's gone; otherwise why it was left, in plain words.
 */
export async function removeLeftOriginal(
  source: string,
  finalPath: string | null,
): Promise<string | null> {
  let original: Stats;
  try {
    original = await fs.stat(source);
  } catch (error) {
    // Already gone; anything else, it may still be there.
    return codeOf(error) === 'ENOENT' ? null : `${fsProblem(error)}.`;
  }
  const copy = finalPath ? await fs.stat(finalPath).catch(() => null) : null;
  if (!finalPath || !copy?.isFile()) {
    return `the copy in your library isn’t at ${finalPath ?? 'a known place'} any more to check it against. Delete it yourself if you don’t need it.`;
  }
  if (
    copy.size !== original.size ||
    !(await sameEnds(source, finalPath, original.size))
  ) {
    return `it isn’t the same as the copy in your library (${finalPath}). Delete it yourself if you don’t need it.`;
  }
  try {
    await fs.unlink(source);
    return null;
  } catch (error) {
    return codeOf(error) === 'EACCES' || codeOf(error) === 'EPERM'
      ? 'permission denied. Give Stashboard’s user (its PUID/PGID) permission to delete files in that folder.'
      : `${fsProblem(error)}.`;
  }
}

/** True when both files start and end with the same bytes. */
async function sameEnds(a: string, b: string, size: number): Promise<boolean> {
  const length = Math.min(SAME_FILE_BYTES, size);
  const starts = [0, Math.max(0, size - length)];
  const read = async (file: string) => {
    const handle = await fs.open(file, 'r');
    try {
      return await Promise.all(
        starts.map(async (start) => {
          const buffer = Buffer.alloc(length);
          await handle.read(buffer, 0, length, start);
          return buffer;
        }),
      );
    } finally {
      await handle.close();
    }
  };
  try {
    const [left, right] = await Promise.all([read(a), read(b)]);
    return left.every((part, index) => part.equals(right[index]));
  } catch {
    return false;
  }
}

function fsProblem(error: unknown): string {
  switch (codeOf(error)) {
    case 'ENOENT':
      return 'it doesn’t exist inside Stashboard’s container';
    case 'EACCES':
    case 'EPERM':
      return 'permission denied';
    case 'ENOTDIR':
      return 'it isn’t a folder';
    default:
      return messageOf(error);
  }
}

function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'unknown error';
}
