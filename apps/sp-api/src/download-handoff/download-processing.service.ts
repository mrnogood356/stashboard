import { isCatalogProviderIntegrationType } from '../providers/catalog/catalog-provider.util';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { DownloadDropIn, DownloadHandoff } from '@prisma/client';
import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { stashMediaUrl } from '../media/media-url.util';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import { StashAdapter } from '../providers/stash/stash.adapter';
import { StashdbAdapter } from '../providers/stashdb/stashdb.adapter';
import { withStashImageSize } from '../providers/stashdb/stashdb-image-url.util';
import {
  SabnzbdAdapter,
  type SabnzbdAdapterBaseConfig,
  SabnzbdHistoryEntry,
  SabnzbdQueueEntry,
} from '../providers/sabnzbd/sabnzbd.adapter';
import { DownloadDropInService, toDropInDto } from './download-drop-in.service';
import {
  DownloadHandoffService,
  NZBGET_DOWNLOAD_FAILED,
  SAB_DOWNLOAD_FAILED,
  awaitsReview,
  toDto,
} from './download-handoff.service';
import { samePath } from '../organizer/organizer-plan.util';
import type {
  StashOrganizerFile,
  StashOrganizerScene,
} from '../providers/stash/stash.types';
import { oshash } from './oshash.util';
import { frameTime, videoFrame } from './video-frame.util';
import {
  DEFAULT_HANDOFF_CATEGORY,
  MANUAL_HANDOFF_SOURCE,
  OPEN_HANDOFF_STATUSES,
  type HandoffReviewDto,
  type HandoffSceneDto,
  type ReviewSceneDto,
  type HandoffStatus,
  type ProcessingDropInDto,
  type ProcessingDto,
  type ProcessingHandoffDto,
} from './download-handoff.model';

/** SABnzbd's queue and history are asked at most this often (the page polls). */
const LIVE_TTL_MS = 4_000;
const OPEN_LIMIT = 50;
const RECENT_LIMIT = 10;
const PROBLEM_WINDOW_MS = 24 * 3600_000;
/** Scenes looked up in the catalog for Downloads are remembered this long. */
const CATALOG_SCENE_TTL_MS = 6 * 3600_000;
/** A scene the catalog couldn't give is asked for again after this. */
const CATALOG_MISS_TTL_MS = 10 * 60_000;
/** At most this many catalog lookups per page load; the rest come next time. */
const CATALOG_LOOKUPS_PER_LOAD = 8;
/** Frames of downloads to check kept in memory (the cards on the page). */
const FRAME_LIMIT = 30;

interface LiveSab {
  at: number;
  category: string;
  /** The client and address it was read from. */
  source: string;
  queue: Map<string, SabnzbdQueueEntry>;
  history: Map<string, SabnzbdHistoryEntry>;
}

/**
 * The Processing page: everything moving through the download pipeline in
 * one place. Downloads sent to SABnzbd, or added there by hand and picked
 * up (with SABnzbd's progress while it has them), then moving, waiting for Stash and linking; and drop-ins, with
 * what the folder watcher is doing.
 */
@Injectable()
export class DownloadProcessingService {
  private readonly logger = new Logger(DownloadProcessingService.name);
  private live: LiveSab | null = null;
  private readonly catalogScenes = new Map<
    string,
    { scene: HandoffSceneDto | null; until: number }
  >();
  private readonly pendingLookups = new Map<string, Promise<void>>();
  /** Frames taken from downloads waiting for your answer, newest last. */
  private readonly frames = new Map<string, { key: string; frame: Buffer }>();
  /** Frames being taken now, so two requests for one share the work. */
  private readonly takingFrames = new Map<string, Promise<Buffer | null>>();
  /** Scenes for review cards, with their date, performers and length. */
  private readonly reviewScenes = new Map<
    string,
    { scene: ReviewSceneDto | null; until: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly handoff: DownloadHandoffService,
    private readonly dropIns: DownloadDropInService,
    private readonly sabnzbd: SabnzbdAdapter,
    @Optional() private readonly catalog?: CatalogProviderService,
    @Optional() private readonly stashdb?: StashdbAdapter,
    @Optional() private readonly stash?: StashAdapter,
  ) {}

  async snapshot(now = Date.now()): Promise<ProcessingDto> {
    const [settings, sab, open, recentDone, pending, placed, recentDropIns] =
      await Promise.all([
        this.handoff.getSettings(),
        this.handoff.sabConfig(),
        this.prisma.downloadHandoff.findMany({
          where: { status: { in: OPEN_HANDOFF_STATUSES } },
          orderBy: { createdAt: 'desc' },
          take: OPEN_LIMIT,
        }),
        this.prisma.downloadHandoff.findMany({
          where: { status: { notIn: OPEN_HANDOFF_STATUSES }, clearedAt: null },
          orderBy: FINISHED_FIRST,
          take: RECENT_LIMIT,
        }),
        // Read on their own: a download waiting for you to check it stays
        // on the page however many have finished since.
        this.prisma.downloadHandoff.findMany({
          where: {
            status: 'imported',
            clearedAt: null,
            reviewedAt: null,
            verdict: { in: ['different', 'held', 'unconfirmed'] },
            sceneId: { not: null },
            stashSceneId: { not: null },
          },
          // Different and held first (they sort before unconfirmed), so
          // the limit never leaves them waiting behind ones it couldn't check.
          orderBy: [{ verdict: 'asc' }, ...FINISHED_FIRST],
          take: REVIEW_LIMIT,
        }),
        this.prisma.downloadDropIn.findMany({
          where: { status: 'placed' },
          orderBy: { createdAt: 'desc' },
          take: OPEN_LIMIT,
        }),
        this.prisma.downloadDropIn.findMany({
          where: { status: { in: ['imported', 'failed'] }, clearedAt: null },
          orderBy: FINISHED_FIRST,
          take: RECENT_LIMIT,
        }),
      ]);
    const shown = new Set(recentDone.map((row) => row.id));
    const done = [
      ...recentDone,
      ...pending.filter((row) => !shown.has(row.id)),
    ];
    const category = settings.category || DEFAULT_HANDOFF_CATEGORY;
    const waiting = open.some((row) => row.status !== 'completed');
    const live =
      sab && waiting ? await this.liveSab(sab, category, now) : undefined;
    const watch = this.dropIns.status();

    const scenes = await this.scenesFor([...open, ...done]);
    const withScene = (item: ProcessingHandoffDto): ProcessingHandoffDto => ({
      ...item,
      scene:
        (item.sceneId && scenes.get(item.sceneId)) ||
        libraryScene(item.stashSceneId, item.releaseTitle),
    });
    const handoffs = open.map((row) =>
      withScene(handoffItem(row, live ?? null)),
    );
    // From the pending list, in its order: different and held before
    // unconfirmed, however recent the unconfirmed ones are.
    const reviews = await this.reviewsFor(pending);
    const recentHandoffs = done.map((row) => {
      const item = withScene(handoffItem(row, null));
      // Not on one answered between the two reads.
      const review = row.reviewedAt ? undefined : reviews.get(row.id);
      return review ? { ...item, review } : item;
    });
    const recent = recentDropIns.map(dropInItem);
    // Every one Search again for all failed covers, listed here or not.
    const clientFailed = await Promise.resolve()
      .then(() =>
        this.prisma.downloadHandoff.count({
          where: {
            status: 'failed',
            clearedAt: null,
            sceneId: { not: null },
            OR: [
              { error: { startsWith: SAB_DOWNLOAD_FAILED } },
              { error: { startsWith: NZBGET_DOWNLOAD_FAILED } },
            ],
          },
        }),
      )
      .catch((error: unknown) => {
        this.logger.debug(
          `Couldn’t count downloads the client couldn’t download: ${error instanceof Error ? error.message : String(error)}`,
        );
        // Not known: the page still offers the button for failures it lists.
        return null;
      });
    const since = now - PROBLEM_WINDOW_MS;
    const recentFailures =
      recentHandoffs.filter(
        (row) => row.status === 'failed' && Date.parse(row.updatedAt) >= since,
      ).length +
      recent.filter(
        (row) => row.status === 'failed' && Date.parse(row.updatedAt) >= since,
      ).length;
    return {
      handoff: {
        enabled: settings.enabled,
        sabnzbdReady: sab !== null,
        downloadClient: this.handoff.clientName,
        category,
        sabnzbdUnreachable: live === null,
      },
      handoffs,
      recentHandoffs,
      clientFailed,
      dropIns: {
        watch,
        active: placed.map(dropInItem),
        recent,
      },
      activeCount: handoffs.length + watch.settling.length + placed.length,
      problemCount: recentFailures + (watch.state === 'problem' ? 1 : 0),
    };
  }

  /**
   * Takes finished, failed or ignored downloads off the list: one, or every
   * one when no id is given. They stay recorded, so a finished SABnzbd job
   * or a dropped-in file is never brought in twice. Downloads still on
   * their way are left alone.
   */
  async clearHandoffs(id?: string): Promise<number> {
    const { count } = await this.prisma.downloadHandoff.updateMany({
      where: {
        ...(id ? { id } : {}),
        status: { notIn: OPEN_HANDOFF_STATUSES },
        clearedAt: null,
        // A Wrong-and-delete that didn't finish stays, so it can be.
        // (Spelled out: a NOT over two columns would also skip rows where
        // both are null, in SQL.)
        OR: [
          { reviewAnswer: null },
          { reviewAnswer: { not: 'wrong-delete' } },
          { reviewedAt: { not: null } },
        ],
      },
      data: { clearedAt: new Date() },
    });
    return count;
  }

  /** The same for files brought in from the drop-in folder. */
  async clearDropIns(id?: string): Promise<number> {
    const { count } = await this.prisma.downloadDropIn.updateMany({
      where: {
        ...(id ? { id } : {}),
        status: { in: ['imported', 'failed'] },
        clearedAt: null,
      },
      data: { clearedAt: new Date() },
    });
    return count;
  }

  /** Clears the whole history: finished and failed downloads and drop-ins. */
  async clearHistory(): Promise<void> {
    const [handoffs, dropIns] = await Promise.all([
      this.clearHandoffs(),
      this.clearDropIns(),
    ]);
    this.logger.log(
      `Cleared ${handoffs + dropIns} finished download${handoffs + dropIns === 1 ? '' : 's'} from the list.`,
    );
  }

  /**
   * The scenes these downloads are for, by id: from Stashboard's own index,
   * else from the catalog (StashDB or FansDB) itself, remembered for a while
   * so the page refreshing every few seconds doesn't ask again.
   */
  private async scenesFor(
    rows: DownloadHandoff[],
  ): Promise<Map<string, HandoffSceneDto>> {
    const providerOf = new Map<string, string | null>();
    for (const row of rows) {
      if (row.sceneId && !providerOf.has(row.sceneId)) {
        providerOf.set(row.sceneId, row.provider);
      }
    }
    const ids = [...providerOf.keys()];
    if (ids.length === 0) {
      return new Map();
    }
    const scenes = new Map<string, HandoffSceneDto>();
    try {
      const found = await this.prisma.sceneIndex.findMany({
        where: { stashId: { in: ids }, title: { not: null } },
        select: {
          stashId: true,
          title: true,
          imageUrl: true,
          studioName: true,
        },
      });
      for (const scene of found) {
        scenes.set(scene.stashId, {
          title: scene.title ?? scene.stashId,
          imageUrl: scene.imageUrl
            ? withStashImageSize(scene.imageUrl, 600)
            : null,
          studio: scene.studioName,
        });
      }
    } catch (error) {
      // The list still works with release names alone.
      this.logger.debug(
        `Scene details for downloads left off: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const missing = ids.filter((id) => !scenes.has(id));
    const now = Date.now();
    const toAsk = missing
      .filter((id) => {
        const known = this.catalogScenes.get(id);
        return !known || known.until <= now;
      })
      .slice(0, CATALOG_LOOKUPS_PER_LOAD);
    await Promise.all(
      toAsk.map((id) => {
        // Overlapping loads (polling, a second tab) share one request.
        let pending = this.pendingLookups.get(id);
        if (!pending) {
          pending = this.lookUpCatalogScene(
            id,
            providerOf.get(id),
            now,
          ).finally(() => this.pendingLookups.delete(id));
          this.pendingLookups.set(id, pending);
        }
        return pending;
      }),
    );
    for (const id of missing) {
      const scene = this.catalogScenes.get(id)?.scene;
      if (scene) {
        scenes.set(id, scene);
      }
    }
    return scenes;
  }

  /**
   * For each download that may be the wrong scene and that you haven't
   * looked at: the scene it was grabbed for, a frame from the file, and
   * what the catalog says the file is. A part that can't be read is left
   * empty; the card still shows the rest.
   */
  private async reviewsFor(
    rows: DownloadHandoff[],
  ): Promise<Map<string, HandoffReviewDto>> {
    const due = rows.filter(needsReview).slice(0, REVIEW_LIMIT);
    const reviews = new Map<string, HandoffReviewDto>();
    if (due.length === 0) {
      return reviews;
    }
    const config = this.stash ? await this.handoff.stashConfig() : null;
    await Promise.all(
      due.map(async (row) => {
        const [wanted, actual, file] = await Promise.all([
          this.reviewScene(row.sceneId!, row.provider),
          row.actualSceneId
            ? this.reviewScene(row.actualSceneId, row.provider)
            : Promise.resolve(null),
          config && this.stash
            ? this.stash
                .getOrganizerScene(config, row.stashSceneId!)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        const main = file ? downloadedFile(row, file) : null;
        reviews.set(row.id, {
          wanted,
          actual,
          arrived: {
            // Stash's screenshot is the scene's, not one file's: shown only
            // when the download is its only file.
            // With other files there, Stash's picture may be of another
            // one: a frame is taken from the download itself instead.
            // When the download's own file can't be told apart on the scene
            // (say, the same release came in twice), the scene's picture is
            // shown, as Find missing does, rather than nothing.
            imageUrl:
              file && main && file.files.length === 1
                ? stashMediaUrl(
                    `scenes/${encodeURIComponent(file.id)}/screenshot`,
                    file.screenshotVersion,
                    640,
                  )
                : main
                  ? `/api/downloads/processing/handoffs/${encodeURIComponent(row.id)}/frame?f=${encodeURIComponent(main.id)}`
                  : file
                    ? stashMediaUrl(
                        `scenes/${encodeURIComponent(file.id)}/screenshot`,
                        file.screenshotVersion,
                        640,
                      )
                    : null,
            duration: main?.duration ?? null,
            resolution: main?.height ? `${main.height}p` : null,
            fileName: main?.basename ?? null,
          },
        });
      }),
    );
    return reviews;
  }

  /**
   * A frame of a download waiting for your answer, taken from the file
   * itself. Null when it isn't waiting, the file can't be found here, or
   * ffmpeg can't read it.
   */
  async reviewFrame(id: string): Promise<Buffer | null> {
    const row = await this.prisma.downloadHandoff.findUnique({
      where: { id },
    });
    if (!row || !needsReview(row) || !this.stash) {
      return null;
    }
    const config = await this.handoff.stashConfig();
    const scene = config
      ? await this.stash
          .getOrganizerScene(config, row.stashSceneId!)
          .catch(() => null)
      : null;
    const main = scene ? downloadedFile(row, scene) : null;
    if (!main) {
      return null;
    }
    // Where Stash has it now (renamed or not), else where it was put.
    let found: { path: string; mtimeMs: number } | null = null;
    // Where it was put, only while Stash has no other file there.
    const saved =
      row.finalPath &&
      !scene!.files.some(
        (file) => file.id !== main.id && samePath(file.path, row.finalPath!),
      )
        ? row.finalPath
        : null;
    for (const candidate of [main.path, saved]) {
      if (!candidate) {
        continue;
      }
      const info = await stat(candidate).catch(() => null);
      if (!info?.isFile()) {
        continue;
      }
      // Where it was put is only trusted while the file there is the one
      // Stash has: same size and same oshash. Anything else is another video.
      if (candidate !== main.path) {
        const want = main.fingerprints.find(
          (print) => print.type === 'oshash',
        )?.value;
        if (
          !want ||
          main.size == null ||
          info.size !== main.size ||
          (await oshash(candidate)) !== want.toLowerCase()
        ) {
          continue;
        }
      }
      found = { path: candidate, mtimeMs: info.mtimeMs };
      break;
    }
    if (!found) {
      return null;
    }
    const key = `${found.path}|${found.mtimeMs}`;
    const kept = this.frames.get(id);
    if (kept?.key === key) {
      return kept.frame;
    }
    const taking = `${id}|${key}`;
    let pending = this.takingFrames.get(taking);
    if (!pending) {
      pending = videoFrame(found.path, frameTime(main.duration)).finally(() =>
        this.takingFrames.delete(taking),
      );
      this.takingFrames.set(taking, pending);
    }
    const frame = await pending;
    if (!frame) {
      this.logger.debug(
        `Couldn't take a frame of ${found.path} for a download check.`,
      );
      return null;
    }
    if (this.frames.size >= FRAME_LIMIT) {
      this.frames.delete(this.frames.keys().next().value!);
    }
    this.frames.set(id, { key, frame });
    return frame;
  }

  /** A catalog scene for a review card, remembered like the rest. */
  private async reviewScene(
    id: string,
    provider: string | null,
  ): Promise<ReviewSceneDto | null> {
    const now = Date.now();
    const known = this.reviewScenes.get(id);
    if (known && known.until > now) {
      return known.scene;
    }
    let scene: ReviewSceneDto | null = null;
    if (this.catalog && this.stashdb) {
      try {
        const catalog = await this.catalog.getProvider(
          isCatalogProviderIntegrationType(provider) ? provider : 'STASHDB',
        );
        const details = await this.stashdb.getSceneById(id, {
          baseUrl: catalog.baseUrl,
          apiKey: catalog.apiKey,
        });
        scene = {
          id,
          title: details.title,
          imageUrl: details.imageUrl
            ? withStashImageSize(details.imageUrl, 600)
            : null,
          studio: details.studioName ?? null,
          date: details.releaseDate ?? null,
          performers: details.performers.map((performer) => performer.name),
          duration: details.duration ?? null,
        };
      } catch (error) {
        this.logger.debug(
          `Couldn't look up scene ${id} for a download check: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (this.reviewScenes.size > 200) {
      this.reviewScenes.clear();
    }
    this.reviewScenes.set(id, {
      scene,
      until: now + (scene ? CATALOG_SCENE_TTL_MS : CATALOG_MISS_TTL_MS),
    });
    return scene;
  }

  /** One scene straight from its catalog; remembers a miss for a shorter while. */
  private async lookUpCatalogScene(
    id: string,
    provider: string | null | undefined,
    now: number,
  ): Promise<void> {
    if (!this.catalog || !this.stashdb) {
      return;
    }
    let scene: HandoffSceneDto | null = null;
    try {
      const catalog = await this.catalog.getProvider(
        isCatalogProviderIntegrationType(provider) ? provider : 'STASHDB',
      );
      const details = await this.stashdb.getSceneById(id, {
        baseUrl: catalog.baseUrl,
        apiKey: catalog.apiKey,
      });
      scene = {
        title: details.title,
        imageUrl: details.imageUrl
          ? withStashImageSize(details.imageUrl, 600)
          : null,
        studio: details.studioName ?? null,
      };
    } catch (error) {
      this.logger.debug(
        `Couldn't look up scene ${id} for Downloads: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (this.catalogScenes.size > 500) {
      this.catalogScenes.clear();
    }
    this.catalogScenes.set(id, {
      scene,
      until: now + (scene ? CATALOG_SCENE_TTL_MS : CATALOG_MISS_TTL_MS),
    });
  }

  /** SABnzbd's queue and history for the category, briefly cached; null when unreachable. */
  private async liveSab(
    config: SabnzbdAdapterBaseConfig,
    category: string,
    now: number,
  ): Promise<LiveSab | null> {
    // Kept only for the same client and address: a switch reads afresh.
    const source = `${config.client ?? 'SABNZBD'} ${config.baseUrl}`;
    if (
      this.live &&
      this.live.category === category &&
      this.live.source === source &&
      now - this.live.at < LIVE_TTL_MS
    ) {
      return this.live;
    }
    try {
      const [queue, history] = await Promise.all([
        this.sabnzbd.queue(config, category),
        this.sabnzbd.history(config, category),
      ]);
      this.live = {
        at: now,
        category,
        source,
        queue: new Map(queue.map((entry) => [entry.nzoId, entry])),
        history: new Map(history.map((entry) => [entry.nzoId, entry])),
      };
      return this.live;
    } catch (error) {
      this.logger.debug(
        `Couldn't read ${this.handoff.clientName}'s queue for the Processing page: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return null;
    }
  }
}

/**
 * Latest brought in first. Not by last change: a later look (a re-match, a
 * file linked since) touches old rows, which would bring them to the top.
 */
const FINISHED_FIRST = [
  { finishedAt: { sort: 'desc' as const, nulls: 'last' as const } },
  { updatedAt: 'desc' as const },
];

/** Where one download is, with SABnzbd's progress while it has it. */
export function handoffItem(
  row: DownloadHandoff,
  live: Pick<LiveSab, 'queue' | 'history'> | null,
): ProcessingHandoffDto {
  const base = toDto(row);
  // Named for the client it went to, which may not be the one set up now.
  const client = base.client;
  const item = (
    stage: ProcessingHandoffDto['stage'],
    detail: string | null,
    progress: number | null = null,
    timeLeft: string | null = null,
  ): ProcessingHandoffDto => ({
    ...base,
    stage,
    scene: null,
    detail,
    progress,
    timeLeft,
    canRetry: row.status === 'failed',
    canIgnore: OPEN_HANDOFF_STATUSES.includes(row.status as HandoffStatus),
    canClear: !OPEN_HANDOFF_STATUSES.includes(row.status as HandoffStatus),
  });
  switch (row.status as HandoffStatus) {
    case 'imported':
      return item('done', row.finalPath ? `In ${row.finalPath}` : null);
    case 'failed':
      return item('failed', row.error);
    case 'ignored':
      return item('ignored', row.error);
    case 'completed':
      return item(
        'linking',
        row.error ??
          `Moved to ${row.finalPath ?? 'the library'}; waiting for Stash to pick it up and ${row.source === MANUAL_HANDOFF_SOURCE ? 'identify' : 'link'} it.`,
      );
    default:
      break;
  }
  const queued = live?.queue.get(row.nzoId);
  if (queued) {
    const status = queued.status.toLowerCase();
    const progress =
      typeof queued.percentage === 'number'
        ? Math.max(0, Math.min(100, Math.round(queued.percentage)))
        : null;
    return status === 'downloading'
      ? item('downloading', null, progress, queued.timeLeft ?? null)
      : item(
          'queued',
          status === 'paused'
            ? `Paused in ${client}.`
            : `${queued.status} in ${client}.`,
          progress,
          queued.timeLeft ?? null,
        );
  }
  const finished = live?.history.get(row.nzoId);
  if (finished) {
    const status = finished.status.toLowerCase();
    if (status === 'completed') {
      return item(
        'moving',
        `${client} finished it; Stashboard moves it into your library on its next check.`,
        100,
      );
    }
    if (status === 'failed') {
      return item(
        'failed',
        `${client} couldn’t download it: ${finished.failMessage ?? 'it gave no reason'}.`,
      );
    }
    return item('unpacking', `${finished.status} in ${client}.`, 100);
  }
  return row.status === 'downloading'
    ? item('downloading', row.error)
    : item('queued', row.error ?? `Sent to ${client}.`);
}

/**
 * A download already in the library (added in SABnzbd, or not in the
 * catalog): its picture is Stash's screenshot, its title the release.
 */
function libraryScene(
  stashSceneId: string | null,
  title: string,
): HandoffSceneDto | null {
  return stashSceneId
    ? {
        title,
        imageUrl: libraryScreenshot(stashSceneId),
        studio: null,
      }
    : null;
}

/** A frame of a library scene, from Stash. */
export function libraryScreenshot(stashSceneId: string): string {
  return stashMediaUrl(
    `scenes/${encodeURIComponent(stashSceneId)}/screenshot`,
    null,
    480,
  );
}

function dropInItem(row: DownloadDropIn): ProcessingDropInDto {
  return {
    ...toDropInDto(row),
    imageUrl: row.stashSceneId ? libraryScreenshot(row.stashSceneId) : null,
    name: path.basename(row.sourcePath),
    canRetry: row.status === 'failed',
    canClear: row.status === 'imported' || row.status === 'failed',
  };
}

/** Downloads checked on one load at most: each costs a Stash and catalog lookup. */
const REVIEW_LIMIT = 10;

/** In the library, maybe the wrong scene, and not looked at yet. */
/**
 * The downloaded file in its Stash scene: by the file id saved when it came
 * in, else by its path, else the scene's only file. A known path that
 * matches nothing means the file there is another, so null.
 */
export function downloadedFile(
  row: Pick<DownloadHandoff, 'stashFileId' | 'finalPath'>,
  scene: StashOrganizerScene,
): StashOrganizerFile | null {
  if (row.stashFileId) {
    return scene.files.find((file) => file.id === row.stashFileId) ?? null;
  }
  if (row.finalPath) {
    return (
      scene.files.find((file) => samePath(file.path, row.finalPath!)) ?? null
    );
  }
  return scene.files.length === 1 ? scene.files[0] : null;
}

export function needsReview(row: DownloadHandoff): boolean {
  return (
    row.status === 'imported' &&
    !!row.sceneId &&
    !!row.stashSceneId &&
    row.source !== MANUAL_HANDOFF_SOURCE &&
    // A Better copies download that took the old copy's place is looked
    // at there: answering here would change the old copy's scene.
    !(
      row.replacesStashSceneId && row.stashSceneId === row.replacesStashSceneId
    ) &&
    awaitsReview(row)
  );
}
