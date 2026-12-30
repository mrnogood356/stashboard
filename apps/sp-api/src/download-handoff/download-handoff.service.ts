import { randomUUID } from 'node:crypto';
import {
  clientMayHaveIt,
  noteClientHasIt,
} from '../providers/sabnzbd/client-may-have-it';
import { readDownloadClientConfig } from '../providers/sabnzbd/download-client-config';
import {
  DEFAULT_RULES,
  checkNewCopy,
  reasonFor,
  fileResolution,
  RANK,
  rulesOf,
  type CopyFile,
  upgradeRulesOf,
  upgradeTargetOf,
} from '../smaller-copies/smaller-copies.util';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import {
  DownloadHandoff,
  DownloadHandoffSettings,
  IntegrationStatus,
  Prisma,
} from '@prisma/client';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { jobHeartbeats } from '../about/job-heartbeats';
import { ActivityService } from '../activity/activity.service';
import type { DownloadVerdict } from '../organizer/organizer.model';
import { OrganizerService } from '../organizer/organizer.service';
import { findRoot } from '../organizer/rename.util';
import { mapPath } from '../organizer/whisparr-handoff.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CATALOG_PROVIDER_KEYS,
  type CatalogProviderKey,
  getCatalogProviderLabel,
} from '../providers/catalog/catalog-provider.util';
import {
  downloadClientName,
  SabnzbdAdapter,
  SABNZBD_LIST_LIMIT,
  SabnzbdAdapterBaseConfig,
  SabnzbdHistoryEntry,
} from '../providers/sabnzbd/sabnzbd.adapter';
import {
  StashAdapter,
  StashAdapterBaseConfig,
} from '../providers/stash/stash.adapter';
import { manualCutoff, manualSkipReason } from './download-handoff.adopt';
import {
  isClientWorkFolder,
  findMainVideo,
  HandoffFileError,
  isInside,
  type JobFolderCleanup,
  placeVideo,
  removeFailedFolder,
  removeJobFolder,
} from './download-handoff.files';
import {
  DEFAULT_HANDOFF_CATEGORY,
  HANDOFF_SETTINGS_KEY,
  MANUAL_HANDOFF_SOURCE,
  OPEN_HANDOFF_STATUSES,
  type DownloadHandoffDto,
  type DownloadHandoffSettingsDto,
  type DownloadHandoffSettingsUpdate,
  type HandoffImportMode,
  type HandoffSource,
  type DownloadReviewAnswer,
  type HandoffStatus,
  type MatchedBy,
  matchedByOf,
} from './download-handoff.model';
import { trimTrailingSeparators } from '../path-separators';

/** When to ask Whisparr again to take a replaced scene's new file. */
const WHISPARR_RETRY_DELAYS_MS = [60_000, 3 * 60_000, 10 * 60_000];
/** How often SABnzbd is asked about open downloads. */
const WATCH_INTERVAL_MS = 2 * 60_000;
/**
 * Moved downloads looked at per check (each may wait on a Stash scan),
 * the ones looked at longest ago first, so none is starved by others.
 */
const MAX_OPEN = 50;
/**
 * Downloads still with SABnzbd looked at per check: one look at its history
 * and queue covers them all, so many more.
 */
const MAX_WAITING = 500;
/** Tries at remembering a download SABnzbd has just taken, and the pause between. */
const SAVE_TRIES = 3;
const SAVE_RETRY_MS = 1_000;
/** Waiting this long for Stash to scan a moved download, it's given up on. */
const STASH_WAIT_MAX_MS = 7 * 24 * 3600_000;
/**
 * How long one check waits for Stash's scan. Longer than that (Stash busy
 * with other jobs, say), the scan is remembered and looked at next check.
 */
const SCAN_WAIT_MS = 2 * 60_000;

/** Stash hasn't got to the scan yet: not a failed attempt, just not yet. */
export class StashBusyError extends Error {
  constructor(folder: string) {
    super(
      `Waiting for Stash to scan ${folder}; it’s busy with other jobs. Checked again shortly.`,
    );
  }
}
/**
 * Try again on a failed download its client no longer has: carries the
 * scene it was for, so a fresh search for another release can follow.
 */
export { clientMayHaveIt, noteClientHasIt };

export class DownloadGone extends ConflictException {
  constructor(
    message: string,
    readonly sceneId: string | null,
    /** The release that failed: left out of the search for another. */
    readonly releaseTitle: string,
    /** The scene's catalog, for picking another release by hand. */
    readonly provider: string | null = null,
    /** A Better copies replacement: the library scene it was to replace. */
    readonly replacesStashSceneId: string | null = null,
  ) {
    super(message);
  }
}

/** Checks in a row Stash may miss the moved file (or linking may fail) before giving up. */
const MAX_LINK_ATTEMPTS = 5;
/** How far apart Stash's clock and ours may be when telling new scenes from old. */
const CLOCK_SLACK_MS = 10 * 60_000;
/** SABnzbd's folders for a download it's still unpacking, or that failed. */
const SAB_WORK_FOLDER = /^_(UNPACK|FAILED)_/i;
/** Not in SABnzbd's queue or history this long after sending: it was removed there. */
const FORGOTTEN_AFTER_MS = 3 * 24 * 3600_000;
const RECENT_LIMIT = 20;
/** Pages of SABnzbd history read when looking for jobs added by hand. */
const MAX_HISTORY_PAGES = 10;

/**
 * Finished downloads: "Find downloads" sends usenet releases to SABnzbd
 * under one category, and this follows them. When SABnzbd finishes one, its
 * main video is moved (or copied) into a folder in your Stash library, Stash
 * scans it, and it's linked to the exact catalog scene it was downloaded for,
 * renamed, and given previews.
 *
 * Downloads added to the same category in SABnzbd by hand are picked up
 * too once SABnzbd has finished them, unless "Also bring in downloads I add
 * to this category in SABnzbd myself" is off (see adoptManualJobs): those
 * have no catalog scene, so they're identified against the catalog instead,
 * like drop-ins.
 *
 * Only downloads followed by SABnzbd's id are ever touched; everything else
 * in SABnzbd is left alone, and nothing in SABnzbd is ever deleted, retried
 * or paused. Off by default.
 */
@Injectable()
export class DownloadHandoffService {
  private readonly logger = new Logger(DownloadHandoffService.name);
  /** Downloads whose review answer is being applied by this server now. */
  private readonly answering = new Set<string>();
  /**
   * Downloads whose wait on a busy Stash ended (Stash answered) but whose
   * saved wait couldn't be cleared yet.
   */
  private readonly stashWaitEnded = new Set<string>();
  private watching = false;
  /** The last problem picking up SABnzbd's own downloads, said once. */
  private manualProblem: string | null = null;
  /** The Stash scan queued for each moved file, until it has run. */
  private readonly scans = new Map<string, string>();
  /** Used by tests to avoid real waiting. */
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  /** Runs something later without holding up shutdown; swapped in tests. */
  later: (task: () => void, ms: number) => void = (task, ms) => {
    setTimeout(task, ms).unref?.();
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly sabnzbd: SabnzbdAdapter,
    private readonly stash: StashAdapter,
    private readonly organizer: OrganizerService,
  ) {}

  @Optional()
  @Inject(ActivityService)
  private readonly activity?: ActivityService;

  // ---------- settings ----------

  async getSettings(): Promise<DownloadHandoffSettings> {
    return (
      (await this.prisma.downloadHandoffSettings.findUnique({
        where: { key: HANDOFF_SETTINGS_KEY },
      })) ??
      this.prisma.downloadHandoffSettings.upsert({
        where: { key: HANDOFF_SETTINGS_KEY },
        create: { key: HANDOFF_SETTINGS_KEY },
        update: {},
      })
    );
  }

  async getSettingsDto(): Promise<DownloadHandoffSettingsDto> {
    return this.toSettingsDto(await this.getSettings());
  }

  /**
   * Saves the settings. The destination has to be inside one of Stash's
   * library folders, or nothing is saved.
   */
  async updateSettings(
    update: DownloadHandoffSettingsUpdate,
  ): Promise<DownloadHandoffSettingsDto> {
    const current = await this.getSettings();
    const category =
      update.category !== undefined ? update.category.trim() : current.category;
    if (!category || category === '*') {
      throw new BadRequestException(
        'Pick a download client category of its own for Stashboard, like “stashboard”.',
      );
    }
    let destination = current.destination;
    if (update.destination !== undefined) {
      destination = update.destination.trim()
        ? await this.checkDestination(update.destination)
        : null;
    }
    const enabled = update.enabled ?? current.enabled;
    const sabManualJobs = update.sabManualJobs ?? current.sabManualJobs;
    // Turned on now (either switch): only what SABnzbd finishes from here on
    // is picked up, so its history isn't swept.
    const manualTurnedOn =
      enabled && sabManualJobs && !(current.enabled && current.sabManualJobs);
    if (enabled && !destination) {
      throw new BadRequestException(
        'Pick the folder finished downloads go to first.',
      );
    }
    const saved = await this.prisma.downloadHandoffSettings.update({
      where: { key: HANDOFF_SETTINGS_KEY },
      data: {
        enabled,
        category,
        destination,
        ...(update.sabPathFrom !== undefined
          ? { sabPathFrom: cleanFolder(update.sabPathFrom) }
          : {}),
        ...(update.sabPathTo !== undefined
          ? { sabPathTo: cleanFolder(update.sabPathTo) }
          : {}),
        ...(update.importMode !== undefined
          ? { importMode: update.importMode }
          : {}),
        ...(update.dropIns !== undefined ? { dropIns: update.dropIns } : {}),
        sabManualJobs,
        ...(manualTurnedOn ? { sabManualSince: new Date() } : {}),
      },
    });
    // Named for the client set up now, read here rather than remembered.
    const client = downloadClientName(await this.sabConfig());
    this.logger.log(
      `Finished downloads settings saved: ${saved.enabled ? 'on' : 'off'}, category “${saved.category}”, destination ${saved.destination ?? 'not set'}, ${importModeOf(saved.importMode)} mode, drop-ins ${saved.dropIns ? 'on' : 'off'}, downloads added in ${client} ${saved.sabManualJobs ? 'on' : 'off'}.`,
    );
    if (manualTurnedOn) {
      this.logger.log(
        `Downloads added to ${client}’s “${saved.category}” category by hand are brought in once ${client} finishes them, from now on.`,
      );
    }
    return this.toSettingsDto(saved);
  }

  /** A folder inside one of Stash's library folders, or a plain refusal. */
  private async checkDestination(value: string): Promise<string> {
    const wanted = trimTrailingSeparators(value.trim());
    if (
      !/^([\\/]|[a-z]:[\\/])/i.test(wanted) ||
      wanted.split(/[\\/]/).some((part) => part === '..' || part === '.')
    ) {
      throw new BadRequestException(
        'Write the destination as a full folder path, like /data/downloads.',
      );
    }
    const config = await this.stashConfig();
    if (!config) {
      throw new ConflictException(
        'Set up Stash first: the destination has to be one of its library folders.',
      );
    }
    let roots: string[];
    try {
      roots = await this.stash.getLibraryRoots(config);
    } catch (error) {
      this.logger.warn(
        `Couldn't read Stash's library folders to check the destination: ${messageOf(error)}`,
      );
      throw new ConflictException(
        'Couldn’t ask Stash for its library folders, so the destination wasn’t saved.',
      );
    }
    if (!insideLibrary(wanted, roots)) {
      throw new BadRequestException(
        `Pick a folder inside one of Stash’s library folders (${roots.join(', ') || 'none set up'}), so Stash finds what’s downloaded.`,
      );
    }
    return wanted;
  }

  // ---------- sending ----------

  /**
   * Finished downloads is on, but the download client turned on failed its
   * last test: that client's name, so sends say so (rather than go some
   * other way). Null otherwise.
   */
  async failingClient(): Promise<string | null> {
    try {
      const settings = await this.getSettings();
      if (
        !settings.enabled ||
        !settings.destination ||
        (await this.sabConfig())
      ) {
        return null;
      }
      const untested = await readDownloadClientConfig(this.prisma, {
        tested: false,
      });
      return untested ? downloadClientName(untested) : null;
    } catch {
      return null;
    }
  }

  /** True when "Find downloads" should send usenet releases to SABnzbd. */
  async isActive(): Promise<boolean> {
    try {
      const settings = await this.getSettings();
      return (
        settings.enabled &&
        !!settings.destination &&
        (await this.sabConfig()) !== null
      );
    } catch (error) {
      this.logger.debug(
        `Couldn't tell whether Finished downloads is on: ${messageOf(error)}`,
      );
      return false;
    }
  }

  /**
   * A job id the client handed out again. `ours` when the download kept
   * under it is this one (an earlier try was saved, its answer lost);
   * `retired` when it was one from before (NZBGet counts from 1 again after
   * a reinstall), now kept under another id so this one can be; null when
   * there's none.
   */
  private async reusedJobId(
    nzoId: string,
    client: string,
    id: string,
  ): Promise<'ours' | 'retired' | null> {
    const old = await this.prisma.downloadHandoff.findUnique({
      where: { nzoId },
      select: { id: true },
    });
    if (!old) {
      return null;
    }
    if (old.id === id) {
      return 'ours';
    }
    const kept = `${nzoId}~before-${old.id}`;
    await this.prisma.downloadHandoff.update({
      where: { id: old.id },
      data: { nzoId: kept },
    });
    this.logger.warn(
      `${client} gave job id ${nzoId} to a new download; the one remembered under it from before is kept as ${kept}.`,
    );
    return 'retired';
  }

  /**
   * Hands an NZB to SABnzbd under Stashboard's category and remembers it, so
   * it's moved into the library once it finishes.
   */
  async send(input: {
    nzb: { content: Uint8Array; fileName: string | null };
    releaseTitle: string;
    scene: { id: string; provider: CatalogProviderKey; title: string | null };
    /** Smaller copies: the Stash scene whose file this download replaces. */
    replacesStashSceneId?: string;
    /** A replacement Find missing's upgrade mode asked for: the resolution to reach. */
    upgradeTo?: string;
    /** What asked for it, kept with it (Find missing counts its own). */
    requestedBy?: string;
    /** The release's size in bytes, as the search listed it. */
    releaseSize?: number | null;
  }): Promise<DownloadHandoffDto> {
    const [settings, config] = await Promise.all([
      this.getSettings(),
      this.sabConfig(),
    ]);
    if (!config) {
      // One turned on whose test failed: said so, rather than "set one up"
      // (the other client isn't used instead).
      const untested = await readDownloadClientConfig(this.prisma, {
        tested: false,
      }).catch(() => null);
      const name = untested ? downloadClientName(untested) : null;
      this.logger.warn(
        name
          ? `${name} is turned on but its last test failed, so the download was not sent.`
          : 'No download client is set up, so the download was not sent.',
      );
      throw new ConflictException(
        name
          ? failedTestMessage(name)
          : 'Set up SABnzbd or NZBGet in Settings → Integrations to send downloads to it.',
      );
    }
    const releaseTitle = input.releaseTitle.trim() || 'Download';
    // This send's own client, kept with the download and named in its
    // messages (a check meanwhile may read the other one).
    const client = downloadClientName(config);
    const nzoId = await this.sabnzbd.addNzb(config, {
      content: input.nzb.content,
      fileName: nzbFileName(input.nzb.fileName, releaseTitle),
      category: settings.category,
      name: releaseTitle,
    });
    // SABnzbd has it now: it must be remembered, or it would later be taken
    // for one added by hand (losing its scene, and what it replaces). A
    // database blip is waited out a few times before giving up.
    // Chosen here, so a retry can tell its own saved row from another's.
    const id = randomUUID();
    const data = {
      id,
      nzoId,
      client: config.client ?? 'SABNZBD',
      sceneId: input.scene.id,
      provider: input.scene.provider,
      releaseTitle,
      status: 'sent',
      replacesStashSceneId: input.replacesStashSceneId ?? null,
      upgradeTo: input.replacesStashSceneId ? (input.upgradeTo ?? null) : null,
      requestedBy: input.requestedBy ?? null,
      releaseSize: input.releaseSize ?? null,
    };
    let row: DownloadHandoff | undefined;
    for (let attempt = 1; !row; attempt += 1) {
      try {
        row = await this.prisma.downloadHandoff.create({ data });
      } catch (error) {
        // The client just gave this job its id, so a download already
        // remembered under it is from before (NZBGet counts from 1 again
        // after a reinstall): that one is set aside, and this one kept.
        if (codeOf(error) === 'P2002') {
          const reused = await this.reusedJobId(nzoId, client, id);
          if (reused === 'ours') {
            // An earlier try was saved after all; its answer was lost.
            row =
              (await this.prisma.downloadHandoff.findUnique({
                where: { nzoId },
              })) ?? undefined;
            if (row) {
              break;
            }
          }
          if (reused === 'retired') {
            continue;
          }
        }
        if (attempt >= SAVE_TRIES) {
          this.logger.error(
            `${client} took “${releaseTitle}” (job ${nzoId}), but Stashboard couldn’t remember it: ${messageOf(error)}. Remove it from ${client}, or it may be brought in as one added there by hand.`,
          );
          noteClientHasIt(error);
          throw error;
        }
        await this.sleep(SAVE_RETRY_MS * attempt);
      }
    }
    const label = getCatalogProviderLabel(input.scene.provider);
    this.logger.log(
      `Sent “${releaseTitle}” to ${client} (job ${nzoId}, category “${settings.category}”) for ${label} scene ${input.scene.id}.`,
    );
    await this.activity?.record({
      kind: 'download',
      title: input.scene.title
        ? `Sent “${input.scene.title}” to ${client}`
        : `Sent a release to ${client}`,
      detail: [
        releaseTitle,
        `For ${label} scene ${input.scene.id}, in ${client}’s “${settings.category}” category.`,
        `Once it’s done it goes to ${settings.destination ?? 'your library'}.`,
      ].join('\n'),
    });
    return toDto(row);
  }

  // ---------- what's happening ----------

  /** The latest downloads sent to SABnzbd, newest first. */
  /**
   * Releases SABnzbd failed to download before (broken RARs, missing
   * articles), by their title as {@link releaseKeyOf} writes it, with why. A
   * release that failed there fails again: it's the same files on usenet. A
   * download that failed later, while being brought in (no destination,
   * Stash never found it), says nothing about the release, so isn't one.
   */
  async failedReleases(
    titles: string[],
    /** The catalog scene they're for: releases that turned out to be another scene count too. */
    forSceneId?: string,
    /**
     * For grabbing by itself: a failed read of the wrong-scene list fails
     * the call, rather than let a release known to be wrong through.
     */
    strict = false,
  ): Promise<Map<string, string>> {
    const keys = new Set(titles.map(releaseKeyOf).filter(Boolean));
    if (keys.size === 0) {
      return new Map();
    }
    // Compared in full here, not in the query: the same release can be
    // spaced differently from one indexer to the next. Every one is read
    // (two short columns): a failure left unread would let it be sent again.
    const rows = await this.prisma.downloadHandoff.findMany({
      where: {
        status: 'failed',
        OR: [
          { error: { startsWith: SAB_DOWNLOAD_FAILED } },
          { error: { startsWith: NZBGET_DOWNLOAD_FAILED } },
        ],
      },
      select: { releaseTitle: true, error: true },
      orderBy: { updatedAt: 'desc' },
    });
    const failed = new Map<string, string>();
    for (const row of rows) {
      const key = releaseKeyOf(row.releaseTitle);
      if (keys.has(key) && !failed.has(key)) {
        const error = row.error ?? '';
        const prefix = [SAB_DOWNLOAD_FAILED, NZBGET_DOWNLOAD_FAILED].find(
          (start) => error.startsWith(start),
        );
        if (prefix === undefined) {
          continue;
        }
        const why = error.slice(prefix.length).trim();
        failed.set(key, why || 'It failed to download.');
      }
    }
    if (forSceneId) {
      // A failed read here keeps the download failures found above.
      const wrong = await this.prisma.downloadHandoff
        .findMany({
          where: { sceneId: forSceneId, verdict: 'different' },
          select: { releaseTitle: true, actualTitle: true },
        })
        .catch((error: unknown) => {
          if (strict) {
            throw error;
          }
          this.logger.warn(
            `Couldn't read which downloads were the wrong scene: ${messageOf(error)}`,
          );
          return [];
        });
      for (const row of wrong) {
        const key = releaseKeyOf(row.releaseTitle);
        if (keys.has(key) && !failed.has(key)) {
          failed.set(
            key,
            `Last time it turned out to be ${row.actualTitle ? `“${row.actualTitle}”` : 'another scene'}, not this one.`,
          );
        }
      }
    }
    return failed;
  }

  async recent(limit = RECENT_LIMIT): Promise<DownloadHandoffDto[]> {
    const rows = await this.prisma.downloadHandoff.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toDto);
  }

  /** Downloads sent for these catalog scenes, newest first. */
  async forScenes(
    sceneIds: string[],
    limit = 5,
  ): Promise<DownloadHandoffDto[]> {
    if (sceneIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.downloadHandoff.findMany({
      where: { sceneId: { in: sceneIds } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(toDto);
  }

  /** Stops watching one download. Nothing in SABnzbd or on disk changes. */
  async ignore(id: string): Promise<DownloadHandoffDto> {
    const row = await this.prisma.downloadHandoff.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('That download isn’t listed any more.');
    }
    if (!OPEN_HANDOFF_STATUSES.includes(row.status as HandoffStatus)) {
      return toDto(row);
    }
    this.logger.log(`Stopped watching download “${row.releaseTitle}”.`);
    return toDto(
      await this.prisma.downloadHandoff.update({
        where: { id },
        data: {
          status: 'ignored',
          error: 'You stopped watching it.',
          finishedAt: new Date(),
        },
      }),
    );
  }

  /**
   * Your answer on a download that may not be the scene it was grabbed for.
   * `right`: it is that scene; it's linked to it (instead of the scene the
   * catalog named, or after being held). `wrong`: it isn't; the link to the
   * scene you wanted comes off, so it shows as still wanted, and the
   * release is marked when searching for it again. `wrong-delete`: the
   * same, and the file is deleted from Stash and the disk.
   */
  async review(
    id: string,
    answer: DownloadReviewAnswer,
  ): Promise<DownloadHandoffDto> {
    const row = await this.prisma.downloadHandoff.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('That download isn’t listed any more.');
    }
    if (
      row.status !== 'imported' ||
      !row.stashSceneId ||
      !row.sceneId ||
      row.source === MANUAL_HANDOFF_SOURCE
    ) {
      throw new ConflictException(
        'Only a download brought in for a scene can be checked.',
      );
    }
    if (!awaitsReview(row)) {
      throw new ConflictException('This download has already been checked.');
    }
    if (this.answering.has(id)) {
      throw new ConflictException(
        'This download was just checked, or is being checked.',
      );
    }
    if (row.reviewAnswer === 'wrong-delete' && answer !== 'wrong-delete') {
      throw new ConflictException(
        'Deleting it was started and didn’t finish. Tap “Wrong scene, delete it” again to finish.',
      );
    }
    if (
      row.replacesStashSceneId &&
      row.stashSceneId === row.replacesStashSceneId
    ) {
      throw new ConflictException(
        'It already took the old copy’s place in Better copies; look at it there.',
      );
    }
    // Held here until it's done, however long Stash takes, and taken before
    // anything is awaited: the claim in the database can lapse, but neither
    // another answer nor Better copies can take over while this one may
    // still be changing Stash. (The database claim covers a restart.)
    this.answering.add(id);
    try {
      return await this.claimAndApply(row, answer);
    } finally {
      this.answering.delete(id);
    }
  }

  private async claimAndApply(
    row: DownloadHandoff,
    answer: DownloadReviewAnswer,
  ): Promise<DownloadHandoffDto> {
    const id = row.id;
    // Claimed before anything in Stash changes, so two answers at once
    // (two tabs) can't both run; given back if the change fails.
    // A claim is held apart from the answer itself, and lapses: should
    // giving it back fail too, it can still be answered a few minutes on.
    const now = new Date();
    const claimed = await this.prisma.downloadHandoff.updateMany({
      where: {
        id,
        reviewedAt: null,
        verdict: row.verdict,
        // Still as read: a delete started meanwhile means this answer was
        // decided on an out-of-date row.
        reviewAnswer: row.reviewAnswer,
        ...claimFree(now),
      },
      data: { reviewClaimedAt: now },
    });
    if (claimed.count === 0) {
      throw new ConflictException(
        'This download was just checked, or is being checked.',
      );
    }
    try {
      return await this.applyReview(row, answer, now);
    } catch (error) {
      await this.prisma.downloadHandoff
        .updateMany({
          where: { id, reviewClaimedAt: now },
          data: { reviewClaimedAt: null },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  private async applyReview(
    given: DownloadHandoff,
    answer: DownloadReviewAnswer,
    now: Date,
  ): Promise<DownloadHandoffDto> {
    let row = given;
    // Its link is only changed on the Stash scene that holds it now:
    // followed there when Stash moved it to another scene since. A delete
    // only ever takes the file where it was saved (see deleteDownloadedFile),
    // never one found elsewhere.
    if (answer !== 'wrong-delete') {
      const found = await this.followToItsScene(row, now);
      if ('gone' in found) {
        return this.finishGone(row, answer, now, found.gone);
      }
      row = found;
    }
    const stashSceneId = row.stashSceneId!;
    const wantedId = row.sceneId!;
    const provider = providerOf(row.provider);
    const label = getCatalogProviderLabel(provider);
    if (answer === 'right') {
      await this.ownClaim(row.id, now, { reviewClaimedAt: now });
      if (row.verdict === 'different' && row.actualSceneId) {
        await this.organizer.unlinkDownloadedScene(stashSceneId, {
          provider,
          sceneId: row.actualSceneId,
        });
        // Still this answer's, before the next change.
        await this.ownClaim(row.id, now, { reviewClaimedAt: now });
      }
      // Linked whatever the verdict says: an earlier answer that failed
      // halfway may have taken the link off.
      await this.organizer.linkDownloadedScene(stashSceneId, {
        provider,
        sceneId: wantedId,
      });
      const updated = await this.finishReview(row, now, {
        verdict: 'confirmed',
        verdictDetail: 'You said it’s the scene it was grabbed for.',
        actualSceneId: null,
        actualTitle: null,
      });
      this.logger.log(
        `You said “${row.releaseTitle}” is ${label} scene ${wantedId}; it's linked to it.`,
      );
      return toDto(updated);
    }

    const deleting = answer === 'wrong-delete';
    // Checked again right before Stash is changed, so an answer whose claim
    // lapsed (and was taken over) stops here.
    await this.ownClaim(row.id, now, { reviewClaimedAt: now });
    const deleted = deleting ? await this.deleteDownloadedFile(row, now) : null;
    const gone = deleted === 'scene';
    // Whatever the verdict says, the wanted scene's link comes off a file
    // you keep (nothing happens when it isn't there): an earlier answer that
    // failed halfway may have linked it. When only the download was taken
    // off a scene with other files, the link stays with the files left.
    if (!deleting) {
      await this.organizer.unlinkDownloadedScene(stashSceneId, {
        provider,
        sceneId: wantedId,
      });
    }
    const updated = await this.finishReview(row, now, {
      // Marked so the same release isn't grabbed for this scene again.
      verdict: 'different',
      verdictDetail: deleting
        ? 'You said it’s not the scene it was grabbed for, and it was deleted.'
        : 'You said it’s not the scene it was grabbed for.',
      ...(gone ? { clearedAt: now, stashSceneId: null } : {}),
    });
    this.logger.log(
      `You said “${row.releaseTitle}” isn't ${label} scene ${wantedId}${deleting ? '; deleted it' : ''}. The scene is wanted again.`,
    );
    await this.activity?.record({
      kind: 'download',
      title: deleting
        ? `Deleted “${row.releaseTitle}”: the wrong scene`
        : `“${row.releaseTitle}” isn’t the scene it was grabbed for`,
      detail: [
        row.finalPath ?? row.releaseTitle,
        `It was grabbed for ${label} scene ${wantedId}, which is wanted again.`,
      ].join('\n'),
    });
    return toDto(updated);
  }

  /** Refuses unless Stash says this file no longer exists anywhere. */
  private async confirmDeleted(
    config: StashAdapterBaseConfig,
    fileId: string,
  ): Promise<void> {
    let where: string | null;
    try {
      where = await this.stash.fileInStash(config, fileId);
    } catch (error) {
      throw new ConflictException(
        `Stash couldn’t say whether the download is still there (${messageOf(error)}), so it isn’t counted as deleted yet. Try again.`,
      );
    }
    if (where) {
      throw new ConflictException(
        `The download is still in Stash, at ${where}, so it isn’t counted as deleted. Delete it in Stash.`,
      );
    }
  }

  /**
   * Writes to a download under review only while this answer still holds
   * its claim: one that took so long its claim lapsed, and another answer
   * took over, doesn't write over that one.
   */
  private async ownClaim(
    id: string,
    claimedAt: Date,
    data: Prisma.DownloadHandoffUpdateManyMutationInput,
  ): Promise<void> {
    const owned = await this.prisma.downloadHandoff.updateMany({
      where: { id, reviewedAt: null, reviewClaimedAt: claimedAt },
      data,
    });
    if (owned.count === 0) {
      throw new ConflictException(
        'This took too long and another answer took over. Refresh to see where it stands.',
      );
    }
  }

  /**
   * The download as it is in Stash now. Still on its saved scene: as it is.
   * Moved since (Stash made it a new scene after it was moved or renamed,
   * say): followed to the one scene that holds it, by its Stash file id,
   * else by its path, and saved. Deleted from Stash: `gone`, with its saved
   * scene when that's still there (holding other files). Refuses when
   * it can't be told where it is, or when the scene it's on now also holds
   * other files (merged into another scene), since changing that scene's
   * links would change them for those files too.
   */
  private async followToItsScene(
    row: DownloadHandoff,
    claimedAt: Date,
  ): Promise<DownloadHandoff | { gone: string | null }> {
    const config = await this.stashConfig();
    if (!config) {
      throw new ConflictException(
        'Stash isn’t set up, so its link can’t be changed.',
      );
    }
    const holds = (scene: { files: Array<{ id: string; path: string }> }) =>
      row.stashFileId
        ? scene.files.some((candidate) => candidate.id === row.stashFileId)
        : !row.finalPath ||
          scene.files.some((candidate) =>
            exactSamePath(candidate.path, row.finalPath!),
          );
    const saved = await this.stash.getOrganizerScene(config, row.stashSceneId!);
    if (saved && holds(saved)) {
      return row;
    }
    // Where the file is now: by its Stash id, which survives a move.
    let path = row.finalPath;
    if (row.stashFileId) {
      try {
        path = await this.stash.fileInStash(config, row.stashFileId);
      } catch (error) {
        throw new ConflictException(
          `Stash couldn’t say where the download is now (${messageOf(error)}), so nothing was changed. Try again.`,
        );
      }
      if (!path) {
        return { gone: saved?.id ?? null };
      }
    }
    let candidates: string[] = [];
    if (path) {
      try {
        // Strict: Stash not answering mustn't read as the file being gone.
        candidates = await this.stash.sceneIdsForPaths(config, [path], true);
      } catch (error) {
        throw new ConflictException(
          `Stash couldn’t say where the download is now (${messageOf(error)}), so nothing was changed. Try again.`,
        );
      }
    }
    const scenes = (
      await Promise.all(
        candidates.map((id) => this.stash.getOrganizerScene(config, id)),
      )
    ).filter(
      (scene): scene is NonNullable<typeof scene> => !!scene && holds(scene),
    );
    if (scenes.length !== 1) {
      if (!row.stashFileId && !saved) {
        // No file id to ask Stash by, its scene is gone and nothing holds
        // its path: deleted along with its scene.
        if (scenes.length === 0) {
          return { gone: null };
        }
      }
      throw new ConflictException(
        'The download isn’t on its Stash scene any more and it can’t be told which scene has it now, so nothing was changed. Sort it out in Stash.',
      );
    }
    const current = scenes[0];
    if (current.files.length > 1) {
      throw new ConflictException(
        `The download was merged into Stash scene ${current.id}, which has other files too, so its links weren’t changed. Sort it out in Stash.`,
      );
    }
    if (row.replacesStashSceneId && current.id === row.replacesStashSceneId) {
      throw new ConflictException(
        'It already took the old copy’s place in Better copies; look at it there.',
      );
    }
    const moved = {
      stashSceneId: current.id,
      finalPath: current.files[0]?.path ?? path,
    };
    await this.ownClaim(row.id, claimedAt, moved);
    this.logger.log(
      `“${row.releaseTitle}” moved in Stash from scene ${row.stashSceneId} to ${current.id}; your answer is applied there.`,
    );
    return { ...row, ...moved };
  }

  /**
   * Your answer on a download that's no longer in Stash (deleted there):
   * noted, and it's taken off the list. Said right, the Stash scene it was
   * on (if that's still there with other files) keeps its link: you said
   * that scene is the one it was grabbed for, so its other files count as
   * having it; with no such scene, it's wanted again. Said wrong, the link
   * comes off that scene, as it would have with the download on it, so the
   * scene it was grabbed for stays wanted.
   */
  private async finishGone(
    row: DownloadHandoff,
    answer: DownloadReviewAnswer,
    now: Date,
    savedSceneId: string | null,
  ): Promise<DownloadHandoffDto> {
    const right = answer === 'right';
    if (!right && savedSceneId) {
      await this.ownClaim(row.id, now, { reviewClaimedAt: now });
      await this.organizer.unlinkDownloadedScene(savedSceneId, {
        provider: providerOf(row.provider),
        sceneId: row.sceneId!,
      });
    }
    const updated = await this.finishReview(row, now, {
      // Wrong: marked so the same release isn't grabbed for it again.
      verdict: right ? 'confirmed' : 'different',
      verdictDetail: right
        ? 'You said it’s the scene it was grabbed for, but it was no longer in Stash.'
        : 'You said it’s not the scene it was grabbed for. It was no longer in Stash.',
      ...(right ? { actualSceneId: null, actualTitle: null } : {}),
      clearedAt: now,
      stashSceneId: null,
    });
    this.logger.log(
      right && savedSceneId
        ? `“${row.releaseTitle}” is no longer in Stash, so your answer was noted and it's off the list; Stash scene ${savedSceneId} keeps its link.`
        : `“${row.releaseTitle}” is no longer in Stash, so your answer was noted and it's off the list; the scene it was grabbed for is still wanted.`,
    );
    return toDto(updated);
  }

  /** Marks a review done, under its claim (see ownClaim). */
  private async finishReview(
    row: DownloadHandoff,
    claimedAt: Date,
    data: Prisma.DownloadHandoffUpdateManyMutationInput,
  ): Promise<DownloadHandoff> {
    await this.ownClaim(row.id, claimedAt, {
      ...data,
      reviewedAt: claimedAt,
      reviewClaimedAt: null,
    });
    return (await this.prisma.downloadHandoff.findUnique({
      where: { id: row.id },
    }))!;
  }

  /**
   * Deletes a wrong download from disk. Its scene goes with it when the
   * download is all it holds ('scene'); when the scene has other files,
   * only the download's own file is removed ('file'), and when it can't be
   * told apart, nothing is.
   */
  private async deleteDownloadedFile(
    row: DownloadHandoff,
    claimedAt: Date,
  ): Promise<'scene' | 'file'> {
    // The file an earlier try picked and set out to delete.
    const noted = row.reviewAnswer === 'wrong-delete' ? row.reviewFileId : null;
    const config = await this.stashConfig();
    if (!config) {
      throw new ConflictException(
        'Stash isn’t set up, so the file can’t be deleted.',
      );
    }
    const scene = await this.stash.getOrganizerScene(config, row.stashSceneId!);
    if (!scene) {
      // Gone after an earlier try set out to delete it: done, once Stash
      // says the file itself is gone too (not merged into another scene).
      // Gone otherwise: it can't be told what became of the file, so
      // nothing is deleted.
      if (noted) {
        await this.confirmDeleted(config, noted);
        return 'scene';
      }
      throw new ConflictException(
        'Its Stash scene isn’t there any more, so nothing was deleted. Delete it in Stash.',
      );
    }
    let file: (typeof scene.files)[number] | undefined;
    if (noted) {
      // The same file, by its Stash id: still there (renamed or moved
      // since, say), it's deleted now; gone, the earlier try deleted it.
      file = scene.files.find((candidate) => candidate.id === noted);
      if (!file) {
        // Off its scene: deleted, once Stash says the file is gone (it may
        // have been moved to another scene instead).
        await this.confirmDeleted(config, noted);
        return 'file';
      }
    } else {
      // Only a file that is surely the download is deleted: its own file
      // by the id saved when it came in; with none saved, the one at its
      // path, and only one. Anything else (moved since, renamed): nothing.
      const matches = row.stashFileId
        ? scene.files.filter((candidate) => candidate.id === row.stashFileId)
        : row.finalPath
          ? scene.files.filter((candidate) =>
              exactSamePath(candidate.path, row.finalPath!),
            )
          : [];
      if (matches.length !== 1) {
        throw new ConflictException(
          'The download couldn’t be found on its Stash scene by its path, so nothing was deleted. Delete it in Stash.',
        );
      }
      file = matches[0];
      // Noted, with which file, before anything is deleted: should this
      // stop partway, a retry finishes deleting that same file instead of
      // taking another answer.
      await this.ownClaim(row.id, claimedAt, {
        reviewAnswer: 'wrong-delete',
        reviewFileId: file.id,
        // Back on the list if it was just cleared, so it can be finished.
        clearedAt: null,
      });
    }
    if (scene.files.length === 1) {
      await this.stash.deleteScene(config, row.stashSceneId!, true);
      return 'scene';
    }
    const keep = scene.files.find((candidate) => candidate.id !== file.id)!;
    await this.stash.removeExtraFile(
      config,
      row.stashSceneId!,
      keep.id,
      file.id,
    );
    return 'file';
  }

  /**
   * Tries a failed download again: one already moved goes back to waiting
   * for Stash; one that wasn't is looked for in SABnzbd's history again on
   * the next check, which runs straight away.
   */
  async retry(id: string): Promise<DownloadHandoffDto> {
    const row = await this.prisma.downloadHandoff.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('That download isn’t listed any more.');
    }
    if (row.status !== 'failed') {
      return toDto(row);
    }
    const status: HandoffStatus = row.finalPath ? 'completed' : 'sent';
    // The download client couldn't download it (a failed repair, an
    // unwanted extension): it keeps the failed job in its history, so
    // watching again only fails the same way. Another release is needed.
    const failedInClient = [SAB_DOWNLOAD_FAILED, NZBGET_DOWNLOAD_FAILED].some(
      (prefix) => row.error?.startsWith(prefix),
    );
    if (!row.finalPath && failedInClient) {
      throw new DownloadGone(
        `${handoffClientName(row)} couldn’t download this release (${(row.error ?? '').replace(/^.*?couldn’t download it:\s*/, '').replace(/\.$/, '')}), so trying it again would fail the same way. Find a download for the scene again to grab another release.`,
        row.sceneId,
        row.releaseTitle,
        row.provider,
        row.replacesStashSceneId,
      );
    }
    if (!row.finalPath && !(await this.sabnzbdStillHas(row))) {
      // Failed in SABnzbd, so removed there: watching again finds nothing.
      throw new DownloadGone(
        `${handoffClientName(row)} doesn’t have this download any more (a failed download is removed there). Find a download for the scene again to grab another release.`,
        row.sceneId,
        row.releaseTitle,
        row.provider,
        row.replacesStashSceneId,
      );
    }
    this.logger.log(`Trying download “${row.releaseTitle}” again.`);
    const updated = await this.prisma.downloadHandoff.update({
      where: { id },
      // A fresh start: an earlier wait on a busy Stash doesn't count.
      data: {
        status,
        attempts: 0,
        error: null,
        finishedAt: null,
        stashWaitSince: null,
      },
    });
    // In the background: the answer doesn't wait for SABnzbd or Stash.
    void this.watch();
    return toDto(updated);
  }

  /**
   * Downloads asked for by `requestedBy` that failed in the download client
   * (not after), still on the list: Find missing looks for another release
   * for each.
   */
  async failedInClient(
    /** Only those asked for by it; every one when left out. */
    requestedBy?: string,
  ): Promise<
    Array<{
      id: string;
      sceneId: string | null;
      error: string | null;
      createdAt: Date;
    }>
  > {
    return this.prisma.downloadHandoff.findMany({
      where: {
        requestedBy,
        status: 'failed',
        clearedAt: null,
        OR: [
          { error: { startsWith: SAB_DOWNLOAD_FAILED } },
          { error: { startsWith: NZBGET_DOWNLOAD_FAILED } },
        ],
      },
      select: { id: true, sceneId: true, error: true, createdAt: true },
      // Newest first, ties by id: the order Find missing reads them in.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * Takes downloads for a scene that failed in the download client off the
   * list, once another release for it is on its way (`exceptId`).
   */
  async clearFailedInClientFor(
    sceneId: string,
    exceptId: string,
  ): Promise<number> {
    const { count } = await this.prisma.downloadHandoff.updateMany({
      where: {
        sceneId,
        id: { not: exceptId },
        status: 'failed',
        clearedAt: null,
        OR: [
          { error: { startsWith: SAB_DOWNLOAD_FAILED } },
          { error: { startsWith: NZBGET_DOWNLOAD_FAILED } },
        ],
      },
      data: { clearedAt: new Date() },
    });
    return count;
  }

  /**
   * Whether SABnzbd still lists a download, in its queue or history; true
   * when it can't be asked, so a retry is never refused on a guess.
   */
  private async sabnzbdStillHas(row: DownloadHandoff): Promise<boolean> {
    const config = await this.sabConfig();
    // Only the client that has it can say it's gone.
    if (!config || !ownedBy(row, config)) {
      return true;
    }
    try {
      // Asked by its id, not found in the latest page: an old failed job
      // still listed further back isn't taken for gone.
      const { history, queue } = await this.sabnzbd.jobs(config, [row.nzoId]);
      return [...history, ...queue].some((item) => item.nzoId === row.nzoId);
    } catch {
      return true;
    }
  }

  // ---------- watching ----------

  /**
   * Looks at SABnzbd for the downloads Stashboard sent, when there are any.
   * Never throws: a problem is logged and tried again next time.
   */
  @Interval(WATCH_INTERVAL_MS)
  async watch(): Promise<void> {
    if (this.watching) {
      return;
    }
    this.watching = true;
    try {
      await this.checkOpen();
      jobHeartbeats.record('download-watch', 'ok');
    } catch (error) {
      jobHeartbeats.record('download-watch', 'failed', messageOf(error));
      this.logger.warn(
        `Checking finished downloads failed: ${messageOf(error)}`,
      );
    } finally {
      this.watching = false;
    }
  }

  /** One pass over the open downloads; exposed for tests. */
  async checkOpen(): Promise<void> {
    const settings = await this.getSettings();
    if (settings.enabled && settings.sabManualJobs && settings.destination) {
      // Picked up first, so they're moved in on this same check.
      await this.adoptManualJobs(settings).catch((error: unknown) =>
        this.logger.warn(
          `Looking for downloads added in ${this.clientName} failed: ${messageOf(error)}`,
        ),
      );
    }
    // The client set up now: only its downloads are read as waiting, so
    // ones sent to another client can't fill the page and hide them.
    const config = await this.sabConfig();
    const [waiting, moved] = await Promise.all([
      this.prisma.downloadHandoff.findMany({
        where: {
          status: {
            in: OPEN_HANDOFF_STATUSES.filter(
              (status) => status !== 'completed',
            ),
          },
          ...(config ? { client: config.client ?? 'SABNZBD' } : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: MAX_WAITING,
      }),
      // Each one updated when looked at, so the least recently looked at
      // come first and ones stuck waiting on Stash can't hold up the rest.
      this.prisma.downloadHandoff.findMany({
        where: { status: 'completed' },
        orderBy: { updatedAt: 'asc' },
        take: MAX_OPEN,
      }),
    ]);
    const open = [...waiting, ...moved];
    if (open.length === 0) {
      return;
    }
    // Turned off: nothing is moved until it's turned back on.
    if (!settings.enabled) {
      this.logger.debug(
        `${open.length} download(s) waiting, but Finished downloads is off.`,
      );
      return;
    }
    this.logger.debug(`Checking ${open.length} open download(s).`);

    // Moved on an earlier check (moved): Stash still has to find it, and it
    // has to be linked. (Ones moved now are tried straight away.)
    if (waiting.length > 0) {
      if (config) {
        // Each is checked only with the client it was sent to: one switched
        // away from waits, untouched, for that client to be set up again.
        const mine = waiting.filter((row) => ownedBy(row, config));
        if (mine.length > 0) {
          await this.checkWithSabnzbd(config, settings, mine);
        }
      } else {
        this.logger.warn(
          `${waiting.length} download(s) waiting, but no download client is set up.`,
        );
      }
    }

    for (const row of moved) {
      await this.linkMoved(row).catch((error: unknown) =>
        this.logger.warn(
          `Linking download ${row.nzoId} failed: ${messageOf(error)}`,
        ),
      );
    }
  }

  /**
   * Picks up downloads added to Stashboard's category in SABnzbd by hand
   * (not sent by Stashboard), once SABnzbd has finished them: they're
   * followed from then on like the ones Stashboard sent (moved in, found by
   * Stash, identified against the catalog, given previews, put in their
   * pattern folder, SABnzbd's folder tidied away). Which ones: see
   * manualSkipReason. Only when the category has a folder of its own with a
   * folder per download, so nothing else SABnzbd finishes can be taken.
   * Returns how many were picked up.
   */
  async adoptManualJobs(
    settings: DownloadHandoffSettings,
    now = Date.now(),
  ): Promise<number> {
    const config = await this.sabConfig();
    if (!config) {
      return 0;
    }
    let cutoff = settings.sabManualSince;
    if (!cutoff) {
      // First run (just upgraded): the last day only, not the whole history.
      cutoff = manualCutoff(settings, now);
      await this.prisma.downloadHandoffSettings.update({
        where: { key: HANDOFF_SETTINGS_KEY },
        data: { sabManualSince: cutoff },
      });
      this.logger.log(
        `Bringing in downloads added to ${this.clientName}’s “${settings.category}” category by hand, finished since ${cutoff.toISOString()}.`,
      );
    }
    const history = await this.historySince(config, settings.category, cutoff);
    const completed = history.filter(
      (entry) => entry.status.toLowerCase() === 'completed',
    );
    if (completed.length === 0) {
      return 0;
    }
    const tracked = new Set(
      (
        await this.prisma.downloadHandoff.findMany({
          where: { nzoId: { in: completed.map((entry) => entry.nzoId) } },
          select: { nzoId: true },
        })
      ).map((row) => row.nzoId),
    );
    const options = { category: settings.category, cutoff, tracked };
    const fresh = completed.filter(
      (entry) => manualSkipReason(entry, options) === null,
    );
    if (fresh.length === 0) {
      return 0;
    }
    const layout = manualLayoutProblem(
      await this.sabFolders(config, settings),
      settings.category,
      this.clientName,
    );
    if (layout) {
      if (this.manualProblem !== layout) {
        this.manualProblem = layout;
        this.logger.warn(
          `Not bringing in ${fresh.length} download(s) added in ${this.clientName}: ${layout}`,
        );
        await this.activity?.record({
          kind: 'download',
          title: `Can’t bring in downloads added in ${this.clientName}`,
          detail: layout,
          status: 'failed',
        });
      }
      return 0;
    }
    this.manualProblem = null;

    let adopted = 0;
    for (const entry of fresh) {
      const releaseTitle = entry.name?.trim() || entry.nzoId;
      try {
        await this.prisma.downloadHandoff.create({
          data: {
            nzoId: entry.nzoId,
            client: config.client ?? 'SABNZBD',
            source: MANUAL_HANDOFF_SOURCE,
            sceneId: null,
            provider: null,
            releaseTitle,
            status: 'sent',
          },
        });
      } catch (error) {
        // Picked up meanwhile (its id is remembered): nothing to do.
        if (codeOf(error) === 'P2002') {
          continue;
        }
        throw error;
      }
      adopted += 1;
      this.logger.log(
        `Picked up “${releaseTitle}” (job ${entry.nzoId}), added to ${this.clientName}’s “${settings.category}” category by hand; bringing it into the library.`,
      );
      await this.activity?.record({
        kind: 'download',
        title: `Picked up “${releaseTitle}” from ${this.clientName}`,
        detail: [
          `Added in ${this.clientName} under “${settings.category}”, not sent by Stashboard.`,
          `It goes to ${settings.destination ?? 'your library'} and is identified against the catalog.`,
        ].join('\n'),
      });
    }
    return adopted;
  }

  private async checkWithSabnzbd(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
    rows: DownloadHandoff[],
  ): Promise<void> {
    // Only SABnzbd's ids Stashboard follows; everything else is ignored.
    // Read a page at a time until each is found (or the history ends), so
    // one pushed past the first page isn't taken for one SABnzbd dropped.
    const wanted = new Set(rows.map((row) => row.nzoId));
    const ours = new Map<string, SabnzbdHistoryEntry>();
    let read = 0;
    // Read to the end (or until all were found): only then is one missing
    // from it really gone from SABnzbd's history.
    let complete = false;
    for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
      let slots: SabnzbdHistoryEntry[];
      try {
        slots = await this.sabnzbd.history(config, settings.category, read);
      } catch (error) {
        // What was read still counts; the rest waits for the next check.
        this.logger.warn(
          `Couldn't read ${this.clientName}'s history past ${read} entries: ${messageOf(error)}`,
        );
        break;
      }
      read += slots.length;
      for (const entry of slots) {
        if (wanted.has(entry.nzoId)) {
          ours.set(entry.nzoId, entry);
        }
      }
      if (slots.length < SABNZBD_LIST_LIMIT || ours.size === wanted.size) {
        complete = true;
        break;
      }
    }
    // Read once, when needed; null when SABnzbd's queue couldn't be read.
    let queued: Set<string> | null | undefined;
    for (const row of rows) {
      const entry = ours.get(row.nzoId);
      try {
        if (entry) {
          await this.handleHistoryEntry(config, row, entry, settings);
          continue;
        }
        if (queued === undefined) {
          const queue = await this.sabnzbd
            .queue(config, settings.category)
            .catch((error: unknown) => {
              this.logger.warn(
                `Couldn't read ${this.clientName}'s queue: ${messageOf(error)}`,
              );
              return null;
            });
          queued = queue ? new Set(queue.map((item) => item.nzoId)) : null;
        }
        if (!queued) {
          // Can't tell whether SABnzbd still has it; ask again next time.
          continue;
        }
        if (queued.has(row.nzoId)) {
          if (row.status !== 'downloading') {
            this.logger.log(
              `${this.clientName} is downloading “${row.releaseTitle}”.`,
            );
            await this.setStatus(row, 'downloading');
          }
        } else if (
          complete &&
          Date.now() - row.createdAt.getTime() > FORGOTTEN_AFTER_MS
        ) {
          this.logger.warn(
            `${this.clientName} no longer lists “${row.releaseTitle}” (job ${row.nzoId}); stopped watching it.`,
          );
          await this.setStatus(row, 'ignored', {
            error: `${this.clientName} doesn’t list it any more (removed from its queue or history), so Stashboard stopped watching it.`,
            finishedAt: new Date(),
          });
        }
      } catch (error) {
        this.logger.warn(
          `Checking download ${row.nzoId} failed: ${messageOf(error)}`,
        );
      }
    }
  }

  private async handleHistoryEntry(
    config: SabnzbdAdapterBaseConfig,
    row: DownloadHandoff,
    entry: SabnzbdHistoryEntry,
    settings: DownloadHandoffSettings,
  ): Promise<void> {
    // Moved to another category in SABnzbd: someone else's now.
    if (
      entry.category &&
      entry.category.toLowerCase() !== settings.category.toLowerCase()
    ) {
      await this.fail(
        row,
        `${this.clientName} has it in the “${entry.category}” category now, so Stashboard left it alone.`,
      );
      return;
    }
    const status = entry.status.toLowerCase();
    if (status === 'failed') {
      await this.fail(
        row,
        `${downloadFailedPrefix(this.clientName)} ${entry.failMessage ?? 'it gave no reason'}.`,
      );
      // What it downloaded before failing stays behind otherwise, and
      // nothing ever picks it up.
      await this.clearFailedDownload(config, row, entry, settings);
      return;
    }
    if (status !== 'completed') {
      // Still verifying, repairing or unpacking.
      if (row.status !== 'downloading') {
        await this.setStatus(row, 'downloading');
      }
      return;
    }
    this.logger.log(
      `${this.clientName} finished downloading “${row.releaseTitle}”.`,
    );
    const moved = await this.moveFinished(config, row, entry, settings);
    if (moved) {
      await this.linkMoved(moved);
    }
  }

  /** Moves the finished video into the destination folder; null when it couldn't. */
  /**
   * Has SABnzbd forget a failed download and its incomplete folder, and
   * removes the _FAILED_ folder it may have left in the category folder.
   * What can't be removed is listed in Activity, with where it is. Never
   * throws.
   */
  private async clearFailedDownload(
    config: SabnzbdAdapterBaseConfig,
    row: DownloadHandoff,
    entry: SabnzbdHistoryEntry,
    settings: DownloadHandoffSettings,
  ): Promise<void> {
    const problems: string[] = [];
    await this.sabnzbd
      .deleteFailed(config, entry.nzoId)
      .catch((error: unknown) => {
        problems.push(`${this.clientName}: ${messageOf(error)}`);
      });
    if (entry.storage && SAB_WORK_FOLDER.test(path.basename(entry.storage))) {
      const folder = mapPath(
        entry.storage,
        settings.sabPathFrom,
        settings.sabPathTo,
      );
      try {
        const folders = await this.sabFolders(config, settings);
        const result = folders.category
          ? await removeFailedFolder({
              folder,
              categoryFolder: folders.category,
              completedFolder: folders.completed,
              client: this.clientName,
            })
          : {
              result: 'kept' as const,
              reason: `${this.clientName} didn’t say where its “${settings.category}” downloads go.`,
            };
        if (result.result === 'removed') {
          this.logger.debug(`Removed ${this.clientName}'s folder ${folder}.`);
        } else if (result.result === 'kept') {
          problems.push(result.reason);
        }
      } catch (error) {
        problems.push(`${folder}: ${messageOf(error)}`);
      }
    }
    if (problems.length === 0) {
      this.logger.log(
        `Removed the failed download “${row.releaseTitle}” and its leftover files.`,
      );
      return;
    }
    this.logger.warn(
      `Couldn't remove all of the failed download “${row.releaseTitle}”: ${problems.join(' ')}`,
    );
    await this.activity
      ?.record({
        kind: 'download',
        title: `Couldn’t clear away the failed download “${row.releaseTitle}”`,
        detail: [
          ...problems,
          `Delete it from ${this.clientName}’s history, with its files, by hand.`,
        ].join('\n'),
        status: 'failed',
      })
      .catch(() => undefined);
  }

  private async moveFinished(
    config: SabnzbdAdapterBaseConfig,
    row: DownloadHandoff,
    entry: SabnzbdHistoryEntry,
    settings: DownloadHandoffSettings,
  ): Promise<DownloadHandoff | null> {
    if (!entry.storage) {
      await this.fail(
        row,
        `${this.clientName} didn’t say where it put the download.`,
      );
      return null;
    }
    if (!settings.destination) {
      await this.fail(row, 'No destination folder is set.');
      return null;
    }
    // The destination is checked again: Stash's library folders can change.
    const stash = await this.stashConfig();
    const roots = stash
      ? await this.stash.getLibraryRoots(stash).catch((error: unknown) => {
          this.logger.warn(
            `Couldn't read Stash's library folders: ${messageOf(error)}`,
          );
          return null;
        })
      : null;
    if (!roots) {
      // Stash can't be asked right now; try again next time.
      this.logger.warn(
        `Waiting to move “${row.releaseTitle}”: Stash ${stash ? 'could not be reached' : 'is not set up'}. Trying again next check.`,
      );
      return null;
    }
    if (!insideLibrary(settings.destination, roots)) {
      await this.fail(
        row,
        `The destination ${settings.destination} isn’t inside one of Stash’s library folders any more; left the download in ${this.clientName}’s folder.`,
      );
      return null;
    }
    const storage = mapPath(
      entry.storage,
      settings.sabPathFrom,
      settings.sabPathTo,
    );
    try {
      // SABnzbd sometimes names the video inside a download's folder rather
      // than the folder; one added by hand is then taken by that folder,
      // which must pass the same checks.
      const folder =
        row.source === MANUAL_HANDOFF_SOURCE
          ? await jobFolderOf(storage)
          : storage;
      if (row.source === MANUAL_HANDOFF_SOURCE) {
        const problem = await this.manualFolderProblem(
          config,
          settings,
          folder,
        );
        if (problem) {
          throw new HandoffFileError(problem);
        }
      }
      const video = await findMainVideo(folder);
      if (!video) {
        throw new HandoffFileError(
          `No video file in ${folder}. If Stashboard can’t see that folder, check the folder mapping.`,
        );
      }
      const finalPath = await placeVideo({
        source: video,
        destination: settings.destination,
        mode: importModeOf(settings.importMode),
        tag: row.id,
        within: settings.sabPathTo || folder,
        client: this.clientName,
      });
      const updated = await this.prisma.downloadHandoff.update({
        where: { id: row.id },
        data: {
          status: 'completed',
          sabPath: entry.storage,
          finalPath,
          error: null,
          attempts: 0,
        },
      });
      this.logger.log(
        `${importModeOf(settings.importMode) === 'copy' ? 'Copied' : 'Moved'} “${row.releaseTitle}” to ${finalPath}.`,
      );
      // Moved, not copied: SABnzbd's folder for it is only leftovers now,
      // or other videos, which are brought in next like drop-ins.
      if (importModeOf(settings.importMode) === 'move' && video !== folder) {
        await this.cleanUpJobFolder(
          config,
          settings,
          folder,
          row.releaseTitle,
          {
            quietAboutVideos: true,
          },
        );
      }
      return updated;
    } catch (error) {
      await this.fail(row, messageOf(error), { sabPath: entry.storage });
      return null;
    }
  }

  /**
   * Why a download added in SABnzbd by hand can't be taken from this folder;
   * null when it can: a real folder of its own strictly inside the
   * category's folder (never that folder itself, never SABnzbd's completed
   * folder or anything holding it), and not one SABnzbd is still working in.
   */
  private async manualFolderProblem(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
    folder: string,
  ): Promise<string | null> {
    const folders = await this.sabFolders(config, settings);
    const layout = manualLayoutProblem(
      folders,
      settings.category,
      this.clientName,
    );
    if (layout || !folders.category) {
      return layout ?? `${this.clientName} didn’t say where its downloads go.`;
    }
    const stat = await fs.lstat(folder).catch(() => null);
    if (!stat) {
      return `Stashboard can’t see ${folder}. If it sees ${this.clientName}’s folders at a different path, check the folder mapping.`;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return `${folder} isn’t a download’s own folder; left it alone.`;
    }
    const [real, category, completed] = await Promise.all([
      fs.realpath(folder).catch(() => null),
      fs.realpath(folders.category).catch(() => null),
      folders.completed
        ? fs.realpath(folders.completed).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!real || !category) {
      return `Stashboard can’t see ${this.clientName}’s “${settings.category}” folder (${folders.category}). Check the folder mapping.`;
    }
    if (
      real === category ||
      !isInside(real, category) ||
      (completed && isInside(completed, real))
    ) {
      return `${folder} isn’t a download’s own folder inside ${this.clientName}’s “${settings.category}” folder (${folders.category}); left it alone.`;
    }
    if (isClientWorkFolder(path.basename(real), config.client === 'NZBGET')) {
      return `${this.clientName} is still working in ${folder}; left it alone.`;
    }
    return null;
  }

  /**
   * Removes a download's own folder in SABnzbd's category folder once its
   * video is out, with the leftovers (see removeJobFolder). When it has to
   * stay, Activity says why. Never throws.
   */
  async cleanUpJobFolder(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
    folder: string,
    name: string,
    options: { quietAboutVideos?: boolean } = {},
  ): Promise<JobFolderCleanup | null> {
    try {
      const folders = await this.sabFolders(config, settings);
      const result: JobFolderCleanup = folders.category
        ? await removeJobFolder({
            folder,
            categoryFolder: folders.category,
            completedFolder: folders.completed,
            client: this.clientName,
          })
        : {
            result: 'kept',
            folder,
            reason: `${this.clientName} didn’t say where its “${settings.category}” downloads go.`,
            videos: [],
          };
      if (result.result === 'removed') {
        this.logger.debug(`Removed ${this.clientName}'s folder ${folder}.`);
      } else if (result.result === 'kept') {
        this.logger.log(
          `Left ${this.clientName}'s folder ${folder} for “${name}”: ${result.reason}`,
        );
      }
      if (
        result.result === 'kept' &&
        !(options.quietAboutVideos && result.videos.length > 0)
      ) {
        await this.activity?.record({
          kind: 'download',
          title: `Left ${this.clientName}’s folder for “${name}”`,
          detail: result.reason,
          status: 'partial',
        });
      }
      return result;
    } catch (error) {
      this.logger.warn(
        `Cleaning up ${this.clientName}'s folder ${folder} failed: ${messageOf(error)}`,
      );
      return null;
    }
  }

  /**
   * SABnzbd's completed folder and the category's folder, as Stashboard sees
   * them (through the folder mapping); null where SABnzbd doesn't say.
   */
  async sabFolders(
    config: SabnzbdAdapterBaseConfig,
    settings: DownloadHandoffSettings,
  ): Promise<SabFolders> {
    const folders = await this.sabnzbd.categoryFolders(
      config,
      settings.category,
    );
    const map = (value: string | null) =>
      value ? mapPath(value, settings.sabPathFrom, settings.sabPathTo) : null;
    return {
      completed: map(folders.completed),
      category: map(folders.category),
      sabCompleted: folders.completed,
      sabCategory: folders.category,
      found: folders.found ?? true,
      ownFolder: folders.ownFolder ?? folders.category !== folders.completed,
      jobFolders: folders.jobFolders ?? true,
    };
  }

  /**
   * Has Stash scan the folder the file went to, finds the new scene by its
   * exact path, and links it to the catalog scene it was downloaded for.
   */
  private async linkMoved(row: DownloadHandoff): Promise<void> {
    if (!row.finalPath) {
      await this.fail(row, 'Stashboard lost track of where the file went.');
      return;
    }
    const config = await this.stashConfig();
    if (!config) {
      this.logger.warn(
        `Can't link “${row.releaseTitle}” yet: Stash is not set up.`,
      );
      return;
    }
    let finalPath = row.finalPath;
    let sceneId: string | undefined;
    // Moved by an earlier pass that stopped before saving: found again
    // through the Stash scene that pass saved. That scene is the download
    // itself, so it comes first: another scene for the catalog entry may be
    // some other file.
    const resumed = row.stashSceneId
      ? await this.resumeFromScene(
          config,
          row.stashSceneId,
          finalPath,
          row.stashFileId,
        )
      : null;
    // Gone from where it was put: moved since (renamed into its own folder,
    // say). If Stash already has the catalog scene, that's it: looking for
    // the old path would only scan the folder again and again.
    const moved =
      !resumed && row.sceneId
        ? await this.movedInStash(
            config,
            row.sceneId,
            finalPath,
            row.replacesStashSceneId,
            row.createdAt,
            row.stashFileId,
          )
        : null;
    // Found without a file path: where it is can't be saved for a retry.
    const knownPath = !moved || !!moved.path;
    if (resumed) {
      sceneId = row.stashSceneId!;
      finalPath = resumed;
    } else if (moved) {
      sceneId = moved.sceneId;
      finalPath = moved.path ?? finalPath;
    }
    try {
      sceneId ??= await this.findInStash(config, finalPath);
    } catch (error) {
      if (error instanceof StashBusyError) {
        await this.waitForStash(row, error.message);
        return;
      }
      await this.stopWaitingForStash(row);
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but Stash couldn’t scan it: ${messageOf(error)}`,
      );
      return;
    }
    await this.stopWaitingForStash(row);
    if (!sceneId) {
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but Stash hasn’t picked it up.`,
      );
      return;
    }
    // Its own file saved before, and not found by it: what's at its old
    // path now is only taken if it's that same file.
    if (row.stashFileId && !resumed && !moved) {
      const same = await this.stash
        .getOrganizerScene(config, sceneId)
        .then(
          (scene) =>
            scene?.files.some(
              (candidate) =>
                candidate.id === row.stashFileId &&
                candidate.path === finalPath,
            ) ?? false,
        )
        .catch(() => false);
      if (!same) {
        await this.retryLater(
          row,
          `Stash no longer has the download's own file where it was saved; what's at ${finalPath} isn't it, so it was left alone.`,
          sceneId,
        );
        return;
      }
    }

    const catalogSceneId = row.sceneId;
    if (row.source === MANUAL_HANDOFF_SOURCE || !catalogSceneId) {
      await this.importManual(config, row, sceneId, finalPath);
      return;
    }
    const provider = providerOf(row.provider);
    // A release's name can say one scene and hold another: checked against
    // the catalog before it's linked, so a wrong grab isn't filed as the
    // scene you wanted (which then looks like it's in your library).
    const check = await this.organizer.checkDownloadedScene(
      sceneId,
      { provider, sceneId: catalogSceneId },
      finalPath,
    );
    const verdictData = {
      verdict: check.verdict,
      verdictDetail: check.detail.slice(0, 500),
      actualSceneId: check.actual?.sceneId ?? null,
      actualTitle: check.actual?.title ?? null,
    };
    // A Better copies download Stash put on the old copy's own scene, that
    // may not be the scene: that scene's links are left as they are (it's
    // the old copy's), it's not offered on Downloads, and the old file stays.
    if (
      row.replacesStashSceneId &&
      sceneId === row.replacesStashSceneId &&
      (check.verdict === 'held' || check.verdict === 'different')
    ) {
      await this.prisma.downloadHandoff.update({
        where: { id: row.id },
        data: {
          status: 'imported',
          stashSceneId: sceneId,
          finalPath,
          error: null,
          finishedAt: new Date(),
          reviewedAt: new Date(),
          ...verdictData,
        },
      });
      await this.keepBothWrongScene(row, check.detail);
      this.logger.warn(
        `“${row.releaseTitle}” landed on the old copy's Stash scene ${sceneId} and may not be the scene: left as it is. ${check.detail}`,
      );
      return;
    }
    if (check.verdict === 'held') {
      await this.holdForCheck(
        config,
        row,
        sceneId,
        finalPath,
        check.detail,
        verdictData,
        knownPath,
      );
      return;
    }
    const linkTo =
      check.verdict === 'different' && check.actual
        ? check.actual.sceneId
        : catalogSceneId;
    // Its Stash scene saved before its link changes or the file moves:
    // should anything after fail, the next look finds the file through it
    // (relinked to another scene, the wanted one no longer finds it).
    await this.saveWhereItIs(config, row, sceneId, finalPath);
    let linked: { title: string | null };
    try {
      linked = await this.organizer.linkDownloadedScene(sceneId, {
        provider,
        sceneId: linkTo,
      });
    } catch (error) {
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but linking it failed: ${messageOf(error)}`,
        sceneId,
      );
      return;
    }
    const placed = await this.placeInFolder(sceneId, finalPath);
    await this.generatePreviews(config, sceneId);

    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: {
        status: 'imported',
        stashSceneId: sceneId,
        finalPath: placed.to,
        error: null,
        finishedAt: new Date(),
        ...verdictData,
      },
    });
    if (row.replacesStashSceneId) {
      if (check.verdict === 'different') {
        // Another scene altogether: it mustn't take the old one's place.
        await this.keepBothWrongScene(row, check.detail);
      } else {
        await this.replaceOldCopy(config, row, sceneId, placed.to);
      }
    }
    const label = getCatalogProviderLabel(provider);
    if (check.verdict === 'different') {
      this.logger.warn(
        `“${row.releaseTitle}” was grabbed for ${label} scene ${catalogSceneId}, but it's “${linked.title ?? linkTo}” (${label} scene ${linkTo}): linked as that instead, and the scene you wanted is still wanted.`,
      );
    }
    this.logger.log(
      `Imported “${linked.title ?? row.releaseTitle}” into the library as Stash scene ${sceneId}, linked to ${label} scene ${linkTo}${placed.to !== finalPath ? `, placed in ${placed.to}` : ''}. ${check.detail}`,
    );
    if (placed.reason) {
      this.logger.warn(placed.reason);
    }
    await this.activity?.record({
      kind: 'download',
      title: linked.title
        ? `Downloaded “${linked.title}” into your library`
        : 'Downloaded a scene into your library',
      detail: [
        `${row.sabPath ?? row.releaseTitle} → ${finalPath}`,
        ...placedLines(finalPath, placed),
        `Linked to ${label} scene ${linkTo}.`,
        check.detail,
      ].join('\n'),
      ...(placed.reason || check.verdict === 'different'
        ? { status: 'partial' as const }
        : {}),
    });
  }

  /**
   * A download that doesn't look like the scene it was grabbed for, and
   * that the catalog doesn't know: left in Stash as it is, linked to
   * nothing, until you look at it on Downloads.
   */
  /**
   * Saves the download's Stash scene, path and own file id (status left as
   * it is), before its links change or it moves: should anything after
   * fail, the next look finds this same file through them.
   */
  private async saveWhereItIs(
    config: StashAdapterBaseConfig,
    row: DownloadHandoff,
    sceneId: string,
    finalPath: string,
  ): Promise<void> {
    const files = await this.stash
      .getOrganizerScene(config, sceneId)
      .then((scene) => scene?.files ?? [])
      .catch(() => []);
    // A file id saved before, still on this scene, stays: whatever is at
    // the path now may be another file. Otherwise, the file at the path.
    const kept =
      row.stashFileId &&
      files.some((candidate) => candidate.id === row.stashFileId);
    const atPath = files.find((candidate) => candidate.path === finalPath);
    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: {
        stashSceneId: sceneId,
        finalPath,
        stashFileId: kept
          ? row.stashFileId
          : (atPath?.id ?? row.stashFileId ?? null),
      },
    });
  }

  private async holdForCheck(
    config: StashAdapterBaseConfig,
    row: DownloadHandoff,
    sceneId: string,
    finalPath: string,
    why: string,
    verdictData: Record<string, string | null>,
    /** Where the file is, so a retry finds it once the link is off. */
    knownPath = true,
  ): Promise<void> {
    // Found by a link to the wanted scene it already had (renamed and
    // matched before it came in): that link comes off, so a download that
    // may be wrong doesn't leave the scene looking like it's in. Where it
    // is gets saved first (scene, path and file id), so a retry finds it
    // without the link; when that isn't known, the link stays (and the
    // card still asks).
    if (row.sceneId && knownPath) {
      try {
        await this.saveWhereItIs(config, row, sceneId, finalPath);
        await this.organizer.unlinkDownloadedScene(sceneId, {
          provider: providerOf(row.provider),
          sceneId: row.sceneId,
        });
      } catch (error) {
        await this.retryLater(
          row,
          `Moved to ${finalPath}, but it may be the wrong scene and its link couldn’t be taken off: ${messageOf(error)}`,
          sceneId,
        );
        return;
      }
    }
    await this.generatePreviews(config, sceneId);
    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: {
        status: 'imported',
        stashSceneId: sceneId,
        finalPath,
        error: null,
        finishedAt: new Date(),
        ...verdictData,
      },
    });
    if (row.replacesStashSceneId) {
      await this.keepBothWrongScene(row, why);
    }
    this.logger.warn(
      `“${row.releaseTitle}” may not be the scene it was grabbed for, so it wasn't linked: ${why} It's Stash scene ${sceneId}; check it on Downloads.`,
    );
    await this.activity?.record({
      kind: 'download',
      title: `Downloaded “${row.releaseTitle}”, but it may be the wrong scene`,
      detail: [
        `${row.sabPath ?? row.releaseTitle} → ${finalPath}`,
        why,
        row.sceneId && !knownPath
          ? 'Its link to the wanted scene was kept, since where the file is couldn’t be saved: check it on Downloads.'
          : 'Not linked to the scene it was grabbed for: check it on Downloads.',
      ].join('\n'),
      status: 'partial',
    });
  }

  /** Better copies: a download that isn't the scene leaves the old copy alone. */
  private async keepBothWrongScene(
    row: DownloadHandoff,
    why: string,
  ): Promise<void> {
    const detail = `Not replaced. ${why}`.slice(0, 300);
    // Together or not at all: Smaller copies settles a try left 'grabbed'
    // along with its attempt, but not an attempt whose try was settled.
    await this.prisma
      .$transaction([
        // Not over a copy you removed meanwhile.
        this.prisma.smallerCopyAttempt.updateMany({
          where: { handoffId: row.id, outcome: { not: 'removed' } },
          data: { outcome: 'kept-both', detail },
        }),
        this.prisma.smallerCopyTry.updateMany({
          where: { handoffId: row.id, outcome: { not: 'removed' } },
          data: { outcome: 'kept-both', detail },
        }),
      ])
      .catch((error: unknown) =>
        this.logger.warn(
          `Couldn't note that “${row.releaseTitle}” kept both copies: ${messageOf(error)}`,
        ),
      );
  }

  /**
   * Adds to Smaller copies' running total: what was deleted minus the copy
   * that replaced it (less than nothing when a copy was upgraded). A failure
   * here only leaves the total short.
   */
  private async countSaved(removedBytes: number, newBytes: number) {
    if (removedBytes <= 0) {
      return;
    }
    await this.prisma.smallerCopySettings
      .upsert({
        where: { key: 'GLOBAL' },
        create: {
          key: 'GLOBAL',
          savedBytes: removedBytes - newBytes,
          replacedCount: 1,
        },
        update: {
          savedBytes: { increment: removedBytes - newBytes },
          replacedCount: { increment: 1 },
        },
      })
      .catch((error: unknown) =>
        this.logger.warn(
          `Couldn't add to Smaller copies' space saved: ${messageOf(error)}`,
        ),
      );
  }

  /**
   * Better copies: the new download joins the scene it replaces (plays,
   * chapters and details stay with it), then that scene's other files are
   * deleted. Only when the new file passes checkNewCopy (the same video by
   * its picture fingerprint, the resolution and saving promised, within the
   * rules); otherwise both are kept and the attempt says why.
   */
  private async replaceOldCopy(
    config: StashAdapterBaseConfig,
    row: DownloadHandoff,
    newSceneId: string,
    newPath: string,
  ): Promise<void> {
    const oldSceneId = row.replacesStashSceneId!;
    const record = (
      outcome: 'replaced' | 'kept-both',
      detail: string,
      newSize?: number | null,
    ) =>
      Promise.all([
        this.prisma.smallerCopyAttempt
          .updateMany({
            where: { handoffId: row.id },
            data: { outcome, detail, ...(newSize ? { newSize } : {}) },
          })
          .catch(() => undefined),
        this.prisma.smallerCopyTry
          .updateMany({
            where: { handoffId: row.id },
            data: { outcome, detail, ...(newSize ? { newSize } : {}) },
          })
          .catch(() => undefined),
      ]);
    if (oldSceneId === newSceneId) {
      // On the old copy's scene: answering on Downloads would change that
      // scene, so it's marked checked and left to Better copies.
      await this.prisma.downloadHandoff
        .updateMany({
          where: { id: row.id, reviewedAt: null },
          data: { reviewedAt: new Date() },
        })
        .catch(() => undefined);
      await record(
        'kept-both',
        'Stash put the new file on the same scene; nothing to replace.',
      );
      return;
    }
    // Set once the download is claimed; given back if the merge never ran.
    let claimedAt: Date | null = null;
    let didMerge = false;
    let holding = false;
    try {
      const [fresh, old] = await Promise.all([
        this.stash.getOrganizerScene(config, newSceneId),
        this.stash.getOrganizerScene(config, oldSceneId),
      ]);
      if (!old) {
        await record(
          'kept-both',
          'The old scene is gone from Stash, so the new one stays as it is.',
        );
        return;
      }
      const newFile =
        fresh?.files.find((file) => samePath(file.path, newPath)) ??
        fresh?.files[0] ??
        null;
      const settings = await this.prisma.smallerCopySettings
        .findUnique({ where: { key: 'GLOBAL' } })
        .catch(() => null);
      const own = settings ? rulesOf(settings) : DEFAULT_RULES;
      // An upgrade Find missing asked for has its own target.
      const upgradeTo = upgradeTargetOf(row.upgradeTo);
      const rules = upgradeTo ? upgradeRulesOf(own, upgradeTo) : own;
      // The old scene's main file: its biggest, the one the rules looked at.
      const oldFile =
        [...old.files].sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0] ?? null;
      if (!newFile) {
        await record(
          'kept-both',
          'Stash hasn’t got the new file on a scene yet, so the old one was kept.',
        );
        return;
      }
      // An upgrade must reach its target: better than the old file alone
      // isn't enough.
      const reachedTo = fileResolution(newFile.width, newFile.height);
      const problem =
        upgradeTo && reachedTo && RANK[reachedTo] < RANK[upgradeTo]
          ? `The new file is ${reachedTo}, not the ${upgradeTo} the upgrade was for.`
          : checkNewCopy(
              copyFileOf(oldFile),
              copyFileOf(newFile),
              oldFile ? reasonFor(oldFile, rules.target) : 'too-big',
              rules,
            );
      if (problem) {
        await record(
          'kept-both',
          `${problem} Both were kept to check by hand.`,
          newFile.size,
        );
        return;
      }
      // An answer on Downloads being applied right now: left be (it may
      // still be changing Stash, whatever its claim says).
      if (this.answering.has(row.id)) {
        await record(
          'kept-both',
          'You were answering for it on Downloads, so the old copy was kept.',
          newFile.size,
        );
        return;
      }
      // Held until the swap is done, like an answer on Downloads.
      this.answering.add(row.id);
      holding = true;
      // Claimed like an answer on Downloads, so you can't say it's the wrong
      // scene while it takes the old copy's place; already answered: left be.
      claimedAt = new Date();
      const claimed = await this.prisma.downloadHandoff.updateMany({
        where: {
          id: row.id,
          reviewedAt: null,
          // A delete you started is finished on Downloads, not merged away.
          reviewAnswer: null,
          ...claimFree(claimedAt),
        },
        data: { reviewedAt: claimedAt },
      });
      if (claimed.count === 0) {
        claimedAt = null;
        await record(
          'kept-both',
          'You answered for it on Downloads first, so the old copy was kept.',
          newFile.size,
        );
        return;
      }
      await this.stash.mergeScenes(config, [newSceneId], oldSceneId);
      didMerge = true;
      const merged = await this.stash.getOrganizerScene(config, oldSceneId);
      const keep = merged?.files.find((file) =>
        samePath(file.path, newFile.path),
      );
      if (!merged || !keep) {
        await record(
          'kept-both',
          'Stash merged the scenes but the new file couldn’t be found on it.',
        );
        return;
      }
      if (settings?.oldCopy !== 'delete') {
        await this.prisma.downloadHandoff.update({
          where: { id: row.id },
          data: { stashSceneId: oldSceneId },
        });
        await record(
          'kept-both',
          'Both files are on the scene now, as the rules ask; remove the old one when you like.',
          newFile.size,
        );
        return;
      }
      const removed: string[] = [];
      const left: string[] = [];
      let removedBytes = 0;
      for (const file of merged.files) {
        if (file.id === keep.id) {
          continue;
        }
        // One by one, so what did go is said (and counted) even when the
        // next one can't be deleted.
        try {
          await this.stash.removeExtraFile(
            config,
            oldSceneId,
            keep.id,
            file.id,
          );
          removed.push(file.path);
          removedBytes += file.size ?? 0;
        } catch (error) {
          left.push(`${file.path} (${messageOf(error)})`);
        }
      }
      await this.countSaved(removedBytes, keep.size ?? newFile.size ?? 0);
      // The previews asked for earlier were for the new scene, which the merge
      // removed before Stash got to them: ask again for the scene that stays,
      // whose file is now the new one.
      await this.generatePreviews(config, oldSceneId);
      await this.prisma.downloadHandoff.update({
        where: { id: row.id },
        data: { stashSceneId: oldSceneId },
      });
      // Whisparr takes the new file now, rather than showing the scene
      // missing until "In Stash, not in Whisparr" runs.
      const whisparr = await this.organizer
        .syncReplacedScene(oldSceneId)
        .catch((error: unknown) => ({
          status: 'failed' as const,
          reason: messageOf(error),
        }));
      const whisparrNote =
        whisparr.status === 'sent'
          ? ' Whisparr has the new file.'
          : whisparr.status === 'failed'
            ? ` Whisparr didn’t take it yet (${whisparr.reason}); asking again over the next few minutes, else Organizer → “In Stash, not in Whisparr” sends it.`
            : '';
      if (whisparr.status === 'failed') {
        this.logger.warn(
          `Whisparr didn't take the new file for Stash scene ${oldSceneId} yet: ${whisparr.reason} Trying again in a minute.`,
        );
        this.retryWhisparrLater(oldSceneId);
      }
      const leftNote =
        left.length > 0
          ? ` Couldn’t delete ${left.join(', ')}; it’s still on the scene with the new file.`
          : '';
      await record(
        // None of the old files could go: both are still there.
        removed.length > 0 || left.length === 0 ? 'replaced' : 'kept-both',
        // What's left first, so it's still said when the paths run long.
        `${leftNote.trim()} ${removed.length > 0 ? `Deleted ${removed.join(', ')}.` : left.length > 0 ? '' : 'Deleted the old file.'}${whisparrNote}`
          .trim()
          .slice(0, 300),
        newFile.size,
      );
      this.logger.log(
        `Replaced Stash scene ${oldSceneId}'s file with ${keep.path}; deleted ${removed.join(', ') || 'nothing'}${left.length > 0 ? `; couldn't delete ${left.join(', ')}` : ''}.`,
      );
      await this.activity?.record({
        kind: 'download',
        title: 'Replaced a scene with a smaller copy',
        detail: [
          `Kept ${keep.path}`,
          // What's left first: Activity cuts long details short.
          ...left.map((path) => `Couldn’t delete ${path}`),
          ...removed.map((path) => `Deleted ${path}`),
        ].join('\n'),
        ...(left.length > 0 ? { status: 'partial' as const } : {}),
      });
    } catch (error) {
      if (claimedAt && !didMerge) {
        // Still its own scene: it can be answered on Downloads again.
        await this.prisma.downloadHandoff
          .updateMany({
            where: { id: row.id, reviewedAt: claimedAt },
            data: { reviewedAt: null },
          })
          .catch(() => undefined);
      }
      this.logger.warn(
        `Couldn't replace Stash scene ${oldSceneId}'s file: ${messageOf(error)}. Both copies are kept.`,
      );
      await record(
        'kept-both',
        `Couldn’t replace the old file: ${messageOf(error)}. Both are kept.`,
      );
    } finally {
      if (holding) {
        this.answering.delete(row.id);
      }
    }
  }

  /**
   * Whisparr can take longer than the first wait to notice a replaced file is
   * gone, and until it takes the new one it shows the scene as missing (and
   * may download it again). Ask again a few times over the next quarter of
   * an hour, rather than leaving it to Organizer's daily run.
   */
  private retryWhisparrLater(sceneId: string, attempt = 0): void {
    const delay = WHISPARR_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      this.logger.warn(
        `Whisparr still hasn't taken the new file for Stash scene ${sceneId}; Organizer's daily “In Stash, not in Whisparr” sends it.`,
      );
      return;
    }
    this.later(() => {
      void this.organizer
        .syncReplacedScene(sceneId)
        .catch((error: unknown) => ({
          status: 'failed' as const,
          reason: messageOf(error),
        }))
        .then((result) => {
          if (result.status === 'sent') {
            this.logger.log(
              `Whisparr took the new file for Stash scene ${sceneId}.`,
            );
          } else if (result.status === 'failed') {
            this.logger.debug(
              `Whisparr didn't take the new file for Stash scene ${sceneId} on try ${attempt + 2}: ${result.reason}`,
            );
            this.retryWhisparrLater(sceneId, attempt + 1);
          } else {
            this.logger.log(
              `Stopped asking Whisparr about Stash scene ${sceneId}: ${result.reason}`,
            );
          }
        });
    }, delay);
  }

  /**
   * SABnzbd's history for a category, newest first, read a page at a time
   * until it reaches jobs finished before the cutoff, so a long gap between
   * checks doesn't push eligible jobs past the first page.
   */
  private async historySince(
    config: SabnzbdAdapterBaseConfig,
    category: string,
    cutoff: Date,
  ): Promise<SabnzbdHistoryEntry[]> {
    const entries: SabnzbdHistoryEntry[] = [];
    for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
      const slots = await this.sabnzbd.history(
        config,
        category,
        entries.length,
      );
      entries.push(...slots);
      const oldest = slots.at(-1)?.completedAt;
      if (
        slots.length < SABNZBD_LIST_LIMIT ||
        (oldest && oldest.getTime() < cutoff.getTime())
      ) {
        break;
      }
    }
    return entries;
  }

  /**
   * A download added in SABnzbd by hand, now in Stash: there's no catalog
   * scene it was sent for, so it's identified the way new files and
   * drop-ins are (a fingerprint match is saved, a likely one waits in
   * "Check these matches"); matched, it goes into its pattern folder.
   */
  private async importManual(
    config: StashAdapterBaseConfig,
    row: DownloadHandoff,
    sceneId: string,
    finalPath: string,
  ): Promise<void> {
    const result = await this.identifyScene(sceneId);
    if (result.error) {
      // Tried again on the next checks, like a failed link.
      await this.retryLater(
        row,
        `Moved to ${finalPath}, but identifying it failed: ${result.error}`,
        sceneId,
      );
      return;
    }
    const placed = result.identified
      ? await this.placeInFolder(sceneId, finalPath)
      : { to: finalPath, reason: null };
    await this.generatePreviews(config, sceneId);

    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: {
        status: 'imported',
        stashSceneId: sceneId,
        finalPath: placed.to,
        matchedBy: result.matchedBy,
        error: null,
        finishedAt: new Date(),
      },
    });
    this.logger.log(
      `Imported “${row.releaseTitle}” (added in ${handoffClientName(row)}) into the library as Stash scene ${sceneId}${placed.to !== finalPath ? `, placed in ${placed.to}` : ''}: ${result.outcome}`,
    );
    if (placed.reason) {
      this.logger.warn(placed.reason);
    }
    await this.activity?.record({
      kind: 'download',
      title: `Downloaded “${row.releaseTitle}” into your library`,
      detail: [
        `${row.sabPath ?? row.releaseTitle} → ${finalPath}`,
        ...placedLines(finalPath, placed),
        result.outcome,
        `Added in ${handoffClientName(row)}, not sent by Stashboard.`,
      ].join('\n'),
      ...(placed.reason ? { status: 'partial' as const } : {}),
    });
  }

  /**
   * Identifies one new Stash scene against the catalog, the way new files
   * are. Never throws: what happened comes back in plain words.
   */
  async identifyScene(sceneId: string): Promise<{
    identified: boolean;
    outcome: string;
    /** How it was matched, shown on Downloads (see MatchedBy). */
    matchedBy: MatchedBy | null;
    error: string | null;
  }> {
    try {
      // Files you brought in yourself: their names usually say which scene
      // they are, so a sure name match is saved too (see trustNames).
      const result = await this.organizer.identifyNewScenes([sceneId], {
        trustNames: true,
      });
      const identified = !result.left.includes(sceneId);
      const matchedBy: MatchedBy = result.linked.includes(sceneId)
        ? 'whisparr'
        : result.byName.includes(sceneId)
          ? 'name'
          : result.matched.includes(sceneId)
            ? 'fingerprint'
            : identified
              ? 'stash'
              : result.proposed.includes(sceneId)
                ? 'proposed'
                : 'none';
      return {
        identified,
        matchedBy,
        outcome: identified
          ? result.matched.includes(sceneId) && result.byName.includes(sceneId)
            ? 'Matched to its catalog scene by its name, date and length.'
            : 'Identified and linked to its catalog scene.'
          : result.proposed.includes(sceneId)
            ? 'Found a likely match: check it in Library Tools → Check these matches.'
            : 'No match found yet; it’s with the unmatched scenes in Library Tools.',
        error: null,
      };
    } catch (error) {
      return {
        identified: false,
        outcome: `Couldn’t identify it: ${messageOf(error)}`,
        matchedBy: null,
        error: messageOf(error),
      };
    }
  }

  /**
   * Finds a moved file's scene in Stash, having Stash scan its folder when
   * it doesn't know the file yet. The scan is queued once per file: while it
   * waits behind Stash's other jobs, StashBusyError says so and the next
   * check looks again rather than queuing another. Throws when Stash
   * couldn't scan.
   */
  async findInStash(
    config: StashAdapterBaseConfig,
    file: string,
  ): Promise<string | undefined> {
    const known = await this.sceneFor(config, file);
    if (known) {
      this.scans.delete(file);
      return known;
    }
    const folder = path.dirname(file);
    const earlier = this.scans.get(file);
    if (earlier) {
      // Stash can't say how its scan stands: it may still be running, so
      // wait rather than count a miss.
      const queue = await this.stash.getJobQueue(config).catch(() => null);
      if (!queue) {
        throw new StashBusyError(folder);
      }
      const job = queue.find((entry) => entry.id === earlier);
      if (job && !['FINISHED', 'FAILED', 'CANCELLED'].includes(job.status)) {
        throw new StashBusyError(folder);
      }
      // That scan has run without finding it: scan again.
      this.scans.delete(file);
    }
    // One scan for every folder asked meanwhile, started once nothing is
    // waiting in Stash's queue: until then, say Stash is busy.
    const job = await this.stash.requestFolderScan(config, folder);
    if (job === 'waiting') {
      this.logger.debug(`Scan of ${folder} waits its turn in Stash.`);
      throw new StashBusyError(folder);
    }
    // The same scan another file is already waiting on: while it still runs
    // there's no need to wait on it twice. Once it has finished it's used up
    // for every file that waited on it, and this one looks for itself.
    if ([...this.scans.values()].includes(job)) {
      // Stash can't say how it stands: it may still be running, so wait on
      // it rather than count a miss.
      const queue = await this.stash.getJobQueue(config).catch(() => null);
      const entry = queue?.find((candidate) => candidate.id === job);
      if (
        !queue ||
        (entry && !['FINISHED', 'FAILED', 'CANCELLED'].includes(entry.status))
      ) {
        this.scans.set(file, job);
        throw new StashBusyError(folder);
      }
      for (const [other, otherJob] of [...this.scans]) {
        if (otherJob === job) {
          this.scans.delete(other);
        }
      }
      this.stash.forgetFolderScan(config, folder);
      return this.sceneFor(config, file);
    }
    if (job) {
      const result = await this.stash.waitForJob(config, job, {
        sleep: this.sleep,
        timeoutMs: SCAN_WAIT_MS,
      });
      if (result === 'TIMEOUT' || result === 'STUCK') {
        // Still running, or Stash's queue is stuck behind a job at 100%
        // (stashapp/stash#7450): waited on again on the next look.
        this.scans.set(file, job);
        throw new StashBusyError(folder);
      }
      // That scan has run: this look uses it up (a try, if the file isn't
      // found), and the next look asks for a new one.
      this.stash.forgetFolderScan(config, folder);
    }
    return this.sceneFor(config, file);
  }

  /**
   * The scene Stash links to this catalog scene, when the downloaded file
   * is no longer where it was put. Null while the file is still there, or
   * Stash has no such scene.
   */
  /**
   * Where a download is now, when it's gone from where it was put and an
   * earlier pass saved its Stash scene: that scene's file by the same name,
   * or its only file. Null when it's still in place or can't be told.
   */
  private async resumeFromScene(
    config: StashAdapterBaseConfig,
    stashSceneId: string,
    file: string,
    /** The file's own id in Stash, when it was saved. */
    fileId: string | null,
  ): Promise<string | null> {
    // A saved file id decides it, whether or not something is at the old
    // path now (another file may have taken it).
    const stillThere =
      !fileId &&
      (await fs
        .stat(file)
        .then(() => true)
        .catch(() => false));
    if (stillThere) {
      return null;
    }
    const scene = await this.stash
      .getOrganizerScene(config, stashSceneId)
      .catch(() => null);
    const files = scene?.files ?? [];
    // By its saved id, wherever it was moved and whatever it's called now;
    // else by its name. Never just the scene's only file: another file may
    // be all that's left on it.
    const named = files.filter(
      (candidate) => path.basename(candidate.path) === path.basename(file),
    );
    const found = fileId
      ? (files.find((candidate) => candidate.id === fileId) ?? null)
      : named.length === 1
        ? named[0]
        : null;
    if (found) {
      this.logger.log(
        `${file} was moved by an earlier pass; Stash has it at ${found.path}.`,
      );
    }
    return found?.path ?? null;
  }

  private async movedInStash(
    config: StashAdapterBaseConfig,
    catalogSceneId: string,
    file: string,
    replacing: string | null = null,
    /** When the download was sent: a scene Stash had before is an older copy. */
    sentAt: Date | null = null,
    /**
     * The download's own Stash file id, when it was saved: then only the
     * scene holding that file is it, never one found by name or alone.
     */
    fileId: string | null = null,
  ): Promise<{ sceneId: string; path: string | null } | null> {
    const stillThere =
      !fileId &&
      (await fs
        .stat(file)
        .then(() => true)
        .catch(() => false));
    if (stillThere) {
      return null;
    }
    const matches = await this.stash
      .findScenesByStashId(catalogSceneId, config)
      .catch(() => []);
    if (matches.length === 0) {
      return null;
    }
    // Which scene is this download: one of the scene's files has its name,
    // or, renamed into its own folder (by Match & rename, say), it's the
    // only scene for that catalog entry. Not for a Better copies download:
    // its catalog scene already has the older copy, which must never be
    // taken for it, so only the name counts there. Either way the scene must
    // be new to Stash since the download was sent: one Stash had before is
    // an older copy, whatever its file is called. Unclear (two by name, or
    // none): look by path instead, and retry until it is.
    const candidates = matches.filter((match) => match.id !== replacing);
    const name = path.basename(file);
    const byName: Array<{ sceneId: string; path: string }> = [];
    let lone: { sceneId: string; path: string | null } | null = null;
    for (const match of candidates) {
      const scene = await this.stash
        .getOrganizerScene(config, match.id)
        .catch(() => null);
      if (fileId) {
        const own = scene?.files.find((candidate) => candidate.id === fileId);
        if (own) {
          this.logger.log(
            `${file} was moved since it came in; Stash has it on scene ${match.id}.`,
          );
          return { sceneId: match.id, path: own.path };
        }
        continue;
      }
      if (!this.newSince(scene?.createdAt, sentAt)) {
        continue;
      }
      for (const candidate of scene?.files ?? []) {
        if (path.basename(candidate.path) === name) {
          byName.push({ sceneId: match.id, path: candidate.path });
        }
      }
      if (matches.length === 1 && !replacing) {
        lone = { sceneId: match.id, path: scene?.files[0]?.path ?? null };
      }
    }
    const found =
      byName.length === 1 ? byName[0] : byName.length === 0 ? lone : null;
    if (!found) {
      return null;
    }
    this.logger.log(
      `${file} was moved since it came in; Stash has its scene as ${found.sceneId}.`,
    );
    return found;
  }

  /**
   * Whether Stash first scanned a scene in after the download was sent
   * (give or take clocks a little apart). Unknown counts as no.
   */
  private newSince(
    createdAt: string | null | undefined,
    sentAt: Date | null,
  ): boolean {
    if (!sentAt) {
      return true;
    }
    const created = createdAt ? Date.parse(createdAt) : Number.NaN;
    return (
      Number.isFinite(created) && created >= sentAt.getTime() - CLOCK_SLACK_MS
    );
  }

  private async sceneFor(
    config: StashAdapterBaseConfig,
    file: string,
  ): Promise<string | undefined> {
    const [sceneId] = await this.stash.sceneIdsForPaths(config, [file]);
    this.logger.debug(
      sceneId
        ? `Stash matched ${file} to scene ${sceneId}.`
        : `Stash has no scene for ${file} yet.`,
    );
    return sceneId;
  }

  /**
   * Puts a linked scene's file into its own folder inside the destination,
   * named by the rename pattern. Never throws: when it can't, the file stays
   * and the reason comes back.
   */
  async placeInFolder(
    sceneId: string,
    file: string,
  ): Promise<{ to: string; reason: string | null }> {
    const { destination } = await this.getSettings();
    if (!destination) {
      return { to: file, reason: null };
    }
    return this.organizer
      .placeInSceneFolder(sceneId, file, destination)
      .catch((error: unknown) => ({
        to: file,
        reason: `Couldn’t put it in its own folder: ${messageOf(error)}`,
      }));
  }

  /** Previews for the new scene, if Automation makes them for new scenes. */
  async generatePreviews(
    config: StashAdapterBaseConfig,
    sceneId: string,
  ): Promise<void> {
    const automation = await this.prisma.libraryAutomationSettings
      .findUnique({ where: { key: 'GLOBAL' } })
      .catch((error: unknown) => {
        this.logger.debug(
          `Couldn't read automation settings: ${messageOf(error)}`,
        );
        return null;
      });
    // Automation's own default is on.
    if (automation && !automation.generateNew) {
      this.logger.debug(
        `Skipping previews for scene ${sceneId}: automation doesn't generate for new scenes.`,
      );
      return;
    }
    // Not awaited: Generate waits its turn behind Stash's other jobs, and the
    // download is done meanwhile.
    void this.stash
      .startLibraryTask(config, 'generate', [sceneId])
      .then(() =>
        this.logger.debug(`Started generating previews for scene ${sceneId}.`),
      )
      .catch((error: unknown) =>
        this.logger.warn(
          `Couldn't start previews for scene ${sceneId}: ${messageOf(error)}`,
        ),
      );
  }

  /** Stash hasn't scanned it yet: noted on the download, not counted as a try. */
  private async waitForStash(
    row: DownloadHandoff,
    reason: string,
  ): Promise<void> {
    // A wait that ended (Stash answered) whose reset couldn't be saved yet
    // doesn't count: this is a new wait.
    const ended = this.stashWaitEnded.has(row.id);
    const since = (ended ? null : row.stashWaitSince) ?? new Date();
    if (Date.now() - since.getTime() > STASH_WAIT_MAX_MS) {
      // Stash has been busy for days: said, rather than waited on forever.
      await this.fail(
        row,
        `Moved to ${row.finalPath ?? 'the library'}, but Stash has been too busy to scan it for a week (${reason}). Scan it in Stash and link it in Library Tools.`,
        { attempts: row.attempts },
      );
      return;
    }
    this.logger.debug(`“${row.releaseTitle}”: ${reason}`);
    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      // Counted from the first time Stash was too busy, not from sending.
      data: { error: reason, stashWaitSince: since },
    });
    // The new start is saved: the old one is gone for good.
    this.stashWaitEnded.delete(row.id);
  }

  /**
   * Stash has scanned (or answered) at last: a later wait starts afresh.
   * Saved before anything else is done with the download: if the save
   * fails, this pass stops here (nothing counted) and the next one tries
   * again; until then the end is remembered, so an old wait can't count
   * against a later one.
   */
  private async stopWaitingForStash(row: DownloadHandoff): Promise<void> {
    if (!row.stashWaitSince) {
      return;
    }
    try {
      await this.prisma.downloadHandoff.update({
        where: { id: row.id },
        data: { stashWaitSince: null },
      });
    } catch (error) {
      // Remembered here until it's saved, so a busy Stash on the next
      // check starts a new wait rather than continuing the old one.
      this.stashWaitEnded.add(row.id);
      throw error;
    }
    this.stashWaitEnded.delete(row.id);
    row.stashWaitSince = null;
  }

  /** Waits for the next check; after a few misses, gives up with the reason. */
  private async retryLater(
    row: DownloadHandoff,
    reason: string,
    stashSceneId?: string,
  ): Promise<void> {
    const attempts = row.attempts + 1;
    if (attempts < MAX_LINK_ATTEMPTS) {
      this.logger.warn(
        `“${row.releaseTitle}”: ${reason} Trying again (attempt ${attempts} of ${MAX_LINK_ATTEMPTS}).`,
      );
    }
    if (attempts >= MAX_LINK_ATTEMPTS) {
      await this.fail(row, `${reason} Link it in Library Tools.`, {
        attempts,
        ...(stashSceneId ? { stashSceneId } : {}),
      });
      return;
    }
    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: {
        attempts,
        error: `${reason} Trying again shortly.`,
        // Not waiting on a busy Stash (any more): a later wait starts afresh.
        stashWaitSince: null,
        ...(stashSceneId ? { stashSceneId } : {}),
      },
    });
  }

  private async fail(
    row: DownloadHandoff,
    reason: string,
    extra: Partial<
      Pick<DownloadHandoff, 'sabPath' | 'attempts' | 'stashSceneId'>
    > = {},
  ): Promise<void> {
    this.logger.error(
      `Couldn't bring “${row.releaseTitle}” into the library: ${reason}`,
    );
    if (row.replacesStashSceneId) {
      // Before the status changes, so Smaller copies can't search this scene
      // in between and lose track of the release.
      await this.freeSmallerCopyRelease(row, reason);
    }
    await this.setStatus(row, 'failed', {
      ...extra,
      error: reason,
      finishedAt: new Date(),
      // Given up on: a Retry later starts any wait afresh.
      stashWaitSince: null,
      // A Better copies download that failed is kept in Better copies'
      // history instead, so it doesn't wait on the Downloads list to be
      // cleared by hand. A file already in the library stays listed: that
      // one needs looking at.
      ...(row.replacesStashSceneId && !row.finalPath
        ? { clearedAt: new Date() }
        : {}),
    });
    await this.activity?.record({
      kind: 'download',
      title: `Couldn’t bring “${row.releaseTitle}” into your library`,
      detail: reason,
      status: 'failed',
    });
  }

  /**
   * A smaller copy that failed after SABnzbd took it: Smaller copies may
   * try that release again (it only skips releases that got through).
   */
  private async freeSmallerCopyRelease(
    row: DownloadHandoff,
    reason: string,
  ): Promise<void> {
    const failed = /[.!?]$/.test(reason.trim())
      ? reason.trim()
      : `${reason.trim()}.`;
    if (row.finalPath) {
      // The file is in the library already (only Stash's part failed):
      // grabbing the same release again would only make another copy, so
      // the scene isn't made due. Both lists say what happened, rather than
      // the scene's row still saying it was sent.
      const cameIn =
        `The file came in but couldn’t be put on the scene: ${failed} It’s still on the Downloads list to look at.`.slice(
          0,
          300,
        );
      await Promise.all([
        this.prisma.smallerCopyTry
          .updateMany({
            where: { handoffId: row.id },
            data: { outcome: 'failed', detail: cameIn },
          })
          .catch(() => undefined),
        this.prisma.smallerCopyAttempt
          .updateMany({
            where: { handoffId: row.id, outcome: 'grabbed' },
            data: { outcome: 'failed', detail: cameIn },
          })
          .catch(() => undefined),
      ]);
      return;
    }
    // The release stays on the scene's grabbed list: one that failed once
    // isn't grabbed again. Another release is looked for on the next search.
    const detail =
      `The download failed: ${failed} This release won’t be grabbed again; another is looked for next.`.slice(
        0,
        300,
      );
    await this.prisma.smallerCopyTry
      .updateMany({
        where: { handoffId: row.id },
        data: { outcome: 'failed', detail },
      })
      .catch(() => undefined);
    const attempt = await this.prisma.smallerCopyAttempt
      .findFirst({ where: { handoffId: row.id } })
      .catch(() => null);
    if (!attempt) {
      return;
    }
    await this.prisma.smallerCopyAttempt
      .update({
        where: { stashSceneId: attempt.stashSceneId },
        data: {
          outcome: 'failed',
          detail,
          // Due straight away: the next search picks another release.
          retryAfter: new Date(),
        },
      })
      .catch(() => undefined);
  }

  private async setStatus(
    row: DownloadHandoff,
    status: HandoffStatus,
    data: Partial<DownloadHandoff> = {},
  ): Promise<void> {
    await this.prisma.downloadHandoff.update({
      where: { id: row.id },
      data: { ...data, status },
    });
  }

  // ---------- connections ----------

  /**
   * The download client's connection (SABnzbd, or NZBGet), when one is
   * turned on and passed its test.
   */
  async sabConfig(): Promise<SabnzbdAdapterBaseConfig | null> {
    const config = await readDownloadClientConfig(this.prisma);
    if (config) {
      this.clientName = downloadClientName(config);
    }
    return config;
  }

  /**
   * The download client's name, for messages: the one sabConfig() last
   * found ("SABnzbd" or "NZBGet"), SABnzbd until then.
   */
  clientName = 'SABnzbd';

  async stashConfig(): Promise<StashAdapterBaseConfig | null> {
    const integration = await this.prisma.integrationConfig
      .findUnique({ where: { type: 'STASH' } })
      .catch(() => null);
    const baseUrl = integration?.baseUrl?.trim();
    if (
      !integration ||
      !integration.enabled ||
      integration.status !== IntegrationStatus.CONFIGURED ||
      !baseUrl
    ) {
      return null;
    }
    return { baseUrl, apiKey: integration.apiKey };
  }

  private async toSettingsDto(
    settings: DownloadHandoffSettings,
  ): Promise<DownloadHandoffSettingsDto> {
    const [sab, stash] = await Promise.all([
      this.sabConfig(),
      this.stashConfig(),
    ]);
    const libraryRoots = stash
      ? await this.stash.getLibraryRoots(stash).catch(() => [] as string[])
      : [];
    const folders = sab
      ? await this.sabFolders(sab, settings).catch(() => null)
      : null;
    return {
      enabled: settings.enabled,
      category: settings.category || DEFAULT_HANDOFF_CATEGORY,
      destination: settings.destination,
      sabPathFrom: settings.sabPathFrom,
      sabPathTo: settings.sabPathTo,
      importMode: importModeOf(settings.importMode),
      dropIns: settings.dropIns,
      sabManualJobs: settings.sabManualJobs,
      sabManualSince: settings.sabManualSince?.toISOString() ?? null,
      dropInFolder: folders?.category ?? null,
      sabnzbdReady: sab !== null,
      downloadClient: this.clientName,
      libraryRoots,
    };
  }
}

/** SABnzbd's folders for Stashboard's category (see sabFolders). */
export interface SabFolders {
  /** The Completed Download Folder, as Stashboard sees it. */
  completed: string | null;
  /** The category's folder, as Stashboard sees it. */
  category: string | null;
  /** The same two, as SABnzbd sees them. */
  sabCompleted: string | null;
  sabCategory: string | null;
  /** SABnzbd has a category by that name. */
  found: boolean;
  /** The category has a folder of its own. */
  ownFolder: boolean;
  /** Each download gets a folder of its own. */
  jobFolders: boolean;
}

/**
 * Why SABnzbd's folders for the category don't allow picking up downloads
 * added there by hand; null when they do. Each download needs a folder of
 * its own inside a folder of the category's own, so nothing else SABnzbd
 * finishes (other categories, the shared completed folder) can be taken.
 */
/**
 * The folder a download is in when SABnzbd names a file in it (never
 * following a link); otherwise what it named.
 */
async function jobFolderOf(storage: string): Promise<string> {
  const stat = await fs.lstat(storage).catch(() => null);
  return stat?.isFile() ? path.dirname(storage) : storage;
}

export function manualLayoutProblem(
  folders: Pick<SabFolders, 'found' | 'category' | 'ownFolder' | 'jobFolders'>,
  category: string,
  client = 'SABnzbd',
): string | null {
  if (!folders.found) {
    return `${client} has no “${category}” category.`;
  }
  if (!folders.category) {
    return `${client} didn’t say where its “${category}” downloads go.`;
  }
  if (!folders.ownFolder) {
    return `${client}’s “${category}” category has no folder of its own, so its downloads land in the shared Completed Download Folder with everything else. Give it a folder in ${client} (Settings → Categories).`;
  }
  if (!folders.jobFolders) {
    return `${client}’s “${category}” folder ends in “*”, so its downloads don’t get folders of their own. Remove the “*” in ${client} (Settings → Categories).`;
  }
  return null;
}

/** True when folder is one of Stash's library folders or inside one. */
export function insideLibrary(folder: string, roots: string[]): boolean {
  const clean = trimTrailingSeparators(folder);
  return (
    roots.some((root) => trimTrailingSeparators(root) === clean) ||
    findRoot(clean, roots) !== null
  );
}

/** Activity lines for where a file went after "placeInFolder". */
export function placedLines(
  from: string,
  placed: { to: string; reason: string | null },
): string[] {
  return [
    ...(placed.to !== from ? [`Put in its folder: ${placed.to}`] : []),
    ...(placed.reason ? [placed.reason] : []),
  ];
}

/**
 * How a download the download client itself failed starts its error, by
 * client: kept as they are, since failed downloads are found by them.
 */
export const SAB_DOWNLOAD_FAILED = 'SABnzbd couldn’t download it:';
export const NZBGET_DOWNLOAD_FAILED = 'NZBGet couldn’t download it:';

/** The start of a failed download's error, for the client that failed it. */
export function downloadFailedPrefix(client: string): string {
  return client === 'NZBGet' ? NZBGET_DOWNLOAD_FAILED : SAB_DOWNLOAD_FAILED;
}

/**
 * A release title as it's compared: case and spacing don't make a different
 * release.
 */
/** How long an answer's claim holds before another answer may take over. */
const REVIEW_CLAIM_MS = 5 * 60_000;

/** No answer being applied, or one whose claim has lapsed. */
function claimFree(now: Date) {
  return {
    OR: [
      { reviewClaimedAt: null },
      { reviewClaimedAt: { lt: new Date(now.getTime() - REVIEW_CLAIM_MS) } },
    ],
  };
}

/** A download that may be the wrong scene and that you haven't answered for yet. */
export function awaitsReview(
  row: Pick<DownloadHandoff, 'verdict' | 'reviewedAt'>,
): boolean {
  return (
    !row.reviewedAt &&
    (row.verdict === 'different' ||
      row.verdict === 'held' ||
      row.verdict === 'unconfirmed')
  );
}

export function releaseKeyOf(title: string | null | undefined): string {
  return (title ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Whether a download was sent to (or picked up from) this client. */
export function ownedBy(
  row: Pick<DownloadHandoff, 'client'>,
  config: Pick<SabnzbdAdapterBaseConfig, 'client'>,
): boolean {
  return (row.client || 'SABNZBD') === (config.client ?? 'SABNZBD');
}

/** The name of the client a download went to: "SABnzbd" or "NZBGet". */
export function handoffClientName(row: { client?: string | null }): string {
  return downloadClientName({
    client: row.client === 'NZBGET' ? 'NZBGET' : 'SABNZBD',
  });
}

export function toDto(row: DownloadHandoff): DownloadHandoffDto {
  return {
    id: row.id,
    source: sourceOf(row.source),
    sceneId: row.sceneId,
    provider: row.provider ? providerOf(row.provider) : null,
    releaseTitle: row.releaseTitle,
    client: handoffClientName(row),
    status: row.status as HandoffStatus,
    error: row.error,
    finalPath: row.finalPath,
    stashSceneId: row.stashSceneId,
    matchedBy: matchedByOf(row.matchedBy),
    verdict: verdictOf(row.verdict),
    verdictDetail: row.verdictDetail,
    actualSceneId: row.actualSceneId,
    actualTitle: row.actualTitle,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    requestedBy: row.requestedBy,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const VERDICTS: readonly DownloadVerdict[] = [
  'confirmed',
  'different',
  'unconfirmed',
  'held',
];

function verdictOf(value: string | null): DownloadVerdict | null {
  return value && (VERDICTS as readonly string[]).includes(value)
    ? (value as DownloadVerdict)
    : null;
}

function sourceOf(value: string): HandoffSource {
  return value === MANUAL_HANDOFF_SOURCE ? MANUAL_HANDOFF_SOURCE : 'stashboard';
}

function providerOf(value: string | null): CatalogProviderKey {
  return value && (CATALOG_PROVIDER_KEYS as readonly string[]).includes(value)
    ? (value as CatalogProviderKey)
    : 'STASHDB';
}

function importModeOf(value: string): HandoffImportMode {
  return value === 'copy' ? 'copy' : 'move';
}

function cleanFolder(value: string): string | null {
  return trimTrailingSeparators(value.trim()) || null;
}

/** A name SABnzbd accepts for the uploaded file; it has to end in .nzb. */
function nzbFileName(given: string | null, title: string): string {
  const base = (given?.trim() || title)
    .replace(/\.nzb$/i, '')
    .replace(/[\\/:*?"<>|\0]+/g, ' ')
    .trim()
    .slice(0, 200);
  return `${base || 'download'}.nzb`;
}

/** Why nothing was sent while the download client turned on fails its test. */
export function failedTestMessage(client: string): string {
  return `${client}’s last test in Settings → Integrations failed, so nothing was sent. Test it again (or turn it off to use the other client).`;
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

/** The same file, whatever the case or a trailing separator. */
/**
 * The same file, letter case included (only the slashes may differ): for
 * deleting, where a file differing only in case is another file.
 */
function exactSamePath(a: string, b: string): boolean {
  const flat = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
  return flat(a) === flat(b);
}

function samePath(a: string, b: string): boolean {
  const flat = (path: string) => path.replace(/[\\/]+$/, '').toLowerCase();
  return flat(a) === flat(b);
}

/** A Stash file as the Better copies check reads it. */
function copyFileOf(
  file: {
    size: number | null;
    duration: number | null;
    width: number | null;
    height: number | null;
    fingerprints: Array<{ type: string; value: string }>;
  } | null,
): CopyFile {
  return {
    size: file?.size ?? null,
    duration: file?.duration ?? null,
    width: file?.width ?? null,
    height: file?.height ?? null,
    phash:
      file?.fingerprints.find((print) => print.type.toLowerCase() === 'phash')
        ?.value ?? null,
  };
}
