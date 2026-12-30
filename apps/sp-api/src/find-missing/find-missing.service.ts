import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import {
  type DownloadHandoff,
  type FindMissingAttempt,
  type FindMissingSettings,
  SceneLifecycle,
} from '@prisma/client';
import {
  MANUAL_HANDOFF_SOURCE,
  OPEN_HANDOFF_STATUSES,
} from '../download-handoff/download-handoff.model';
import {
  clientMayHaveIt,
  DownloadHandoffService,
  releaseKeyOf,
} from '../download-handoff/download-handoff.service';
import { CatalogWantsService } from './catalog-wants.service';
import type { CatalogProviderKey } from '../providers/catalog/catalog-provider.util';
import {
  DownloadsService,
  type MatchedProwlarrRelease,
} from '../downloads/downloads.service';
import { libraryScreenshot } from '../download-handoff/download-processing.service';
import { PrismaService } from '../prisma/prisma.service';
import { withStashImageSize } from '../providers/stashdb/stashdb-image-url.util';
import { CatalogProviderService } from '../providers/catalog/catalog-provider.service';
import {
  hourIn,
  inActiveHours,
  releaseResolution,
  validTimeZone,
} from '../smaller-copies/smaller-copies.util';
import {
  type FindMissingGrabDto,
  type FindMissingGrabFilter,
  type FindMissingPictureDto,
  type FindMissingQueueDto,
  type FindMissingQueueState,
  grabNeedsCheck,
  grabStateOf,
  inGrabFilter,
  queueOrder,
} from './find-missing-activity';
import {
  gbOf,
  type MissingReleaseRules,
  type MissingSizeLimits,
  isPack,
  pickMissingRelease,
  QUALITY_MODES,
  type QualityMode,
  type QualityRule,
  upgradeTargetFor,
  waitAfterMisses,
  withinSize,
} from './find-missing.util';
import { QualityProfileService } from './quality-profile.service';

const KEY = 'GLOBAL';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** A search that failed (Prowlarr down): tried again tomorrow. */
const FAILED_WAIT = DAY;
/** A match waiting for you, or one sent: not searched again for a month. */
const LONG_WAIT = 30 * DAY;
/** You skipped the match: searched again in a week, without it. */
const SKIPPED_WAIT = 7 * DAY;
/** Wanted scenes searched for: the ones still waiting, not ones on their way. */
const WANTED: SceneLifecycle[] = [
  SceneLifecycle.REQUESTED,
  SceneLifecycle.FAILED,
];
/** Searches shown on the page. */
const RECENT_SHOWN = 300;
/** Wanted scenes listed under Up next. */
const QUEUE_SHOWN = 200;
/** Its downloads listed under Grabbed, and in each Show more page. */
const GRABS_SHOWN = 100;
/** Downloads read at a time for a Show more page. */
const GRAB_BATCH = 200;
/** Read at most this many for one Show more page before handing back. */
const GRAB_SCAN_LIMIT = 5000;

/** The scene isn't wanted any more, so nothing was sent. */
class NoLongerWanted extends ConflictException {
  constructor() {
    super(
      'It isn’t wanted any more (it may be in your library now), so nothing was sent.',
    );
  }
}

/** Another search, Grab or Skip is working on this scene right now. */
class SceneBusy extends ConflictException {}

/** A grab that was sent, but whose record couldn't be written. */
class GrabbedButNotNoted extends Error {
  constructor(
    message: string,
    readonly handoffId: string | null,
  ) {
    super(message);
  }
}

/** What one search did, for the one that asked: its own result, not a row read later. */
interface SearchReport {
  outcome?: 'none-found' | 'found' | 'grabbed' | 'failed';
  releaseTitle?: string;
  /** The download it sent, when it sent one. */
  handoffId?: string | null;
  /** Why it failed, when it did. */
  detail?: string;
}

/** One search's extras: a release to leave out besides failed and skipped ones, and where to say what it did. */
interface SearchOptions {
  exclude?: string;
  report?: SearchReport;
}

/** Kept on the downloads Find missing grabs. */
const FIND_MISSING = 'find-missing';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface FindMissingSettingsInput {
  enabled: boolean;
  /** Grab a sure match by itself; off lists it for you to grab. */
  autoGrab: boolean;
  scenesPerHour: number;
  maxOnTheWay: number;
  activeFromHour: number | null;
  activeToHour: number | null;
  /** Size limits for the release, in GB; null: any. */
  minGb?: number | null;
  maxGb?: number | null;
  /** The time zone the hours are in (your browser's); null: the server's. */
  timeZone?: string | null;
  /**
   * Which releases it takes by the scene's Whisparr quality profile: any,
   * only the profile's qualities, or any now and upgraded to its cutoff by
   * Better copies. Left out: kept as it is.
   */
  quality?: QualityMode;
}

export interface FindMissingSceneDto {
  sceneId: string;
  /** The catalog it's from, when not the instance's (wanted from FansDB, say). */
  provider?: CatalogProviderKey;
  title: string;
  imageUrl: string | null;
  studio: string | null;
  /** found | grabbed | none-found | failed | skipped */
  outcome: string;
  detail: string | null;
  releaseTitle: string | null;
  releaseSize: number | null;
  searchedAt: string;
  /** When it's searched again; null once it's no longer wanted. */
  nextSearchAt: string | null;
}

export interface FindMissingDto {
  settings: FindMissingSettingsInput;
  /** Why nothing is searched for right now; null when it's running. */
  blocked: string | null;
  /** After Search now: why nothing was searched, if nothing was. */
  notice?: string | null;
  /** Wanted scenes it looks for, and how many are due a search. */
  wanted: number;
  due: number;
  /** Downloads it sent that are still on their way. */
  onTheWay: number;
  lastSearchAt: string | null;
  /** Matches waiting for you to grab or skip. */
  found: FindMissingSceneDto[];
  /** The latest searches, newest first. */
  recent: FindMissingSceneDto[];
  /** The scene being searched for right now; null between searches. */
  searching: FindMissingPictureDto | null;
  /** Scenes searched at least once. */
  searched: number;
  /** Wanted scenes, next to be searched first (up to 200 of `wanted`). */
  queue: FindMissingQueueDto[];
  /** Downloads it grabbed, newest first, and what each turned out to be. */
  grabs: FindMissingGrabDto[];
  /** All its downloads, and how many were another scene. */
  grabbed: number;
  wrongScene: number;
  /**
   * Bytes its grabs added to the library: those brought in and not another
   * scene, by the size the search listed (ones of unknown size count 0).
   */
  spaceAdded: number;
  /**
   * Older ones exist: Show more under Grabbed reads from after this
   * download. Null when every one of them was sent.
   */
  grabsAfter: string | null;
}

/** A wanted scene and where it is in the search. */
interface PlannedScene {
  sceneId: string;
  /** The catalog it's from, when not the instance's: a scene added to Wanted from FansDB, say. */
  provider?: CatalogProviderKey;
  title: string;
  imageUrl: string | null;
  studio: string | null;
  releaseDate: string | null;
  /** A download for it is on its way. */
  busy: boolean;
  /** When it may be searched again; 0 when never searched. */
  retryAt: number;
  /**
   * A download it sent for it failed in the download client and it hasn't
   * been searched since: searched before the others due.
   */
  retryFirst: boolean;
}

/**
 * Find missing: looks, a wanted scene at a time and no faster than the
 * hourly limit (and only in the hours allowed), for a release Whisparr
 * hasn't found. Only a strong match on usenet is taken, so Finished
 * downloads checks the file is the scene before linking it. It's listed for
 * you to grab, or grabbed by itself if you allow it. Scenes with nothing
 * found are searched again after a day, three days, a week, then monthly.
 * Off until switched on.
 */
@Injectable()
export class FindMissingService {
  private readonly logger = new Logger(FindMissingService.name);
  private running = false;
  /** The scene being searched for right now. */
  private current: FindMissingPictureDto | null = null;
  private lastSearchAt: number | null = null;
  /**
   * When a failed download's scene last went ahead of the pace. One may go
   * between two of the pace's searches, never more: "Search again for all
   * failed" with forty failures mustn't make forty searches in a row.
   */
  private lastRetryJumpAt: number | null = null;
  /**
   * Scenes being searched, grabbed or skipped right now. One at a time per
   * scene: a Skip can't land in the middle of a search (and be overwritten,
   * or its release sent by Grab by itself), nor a Grab in a Skip.
   */
  private readonly busy = new Set<string>();
  /** Swapped in tests. */
  now: () => number = Date.now;

  constructor(
    private readonly prisma: PrismaService,
    private readonly downloads: DownloadsService,
    private readonly handoff: DownloadHandoffService,
    private readonly catalog: CatalogProviderService,
    private readonly wants: CatalogWantsService,
    @Optional() private readonly profiles?: QualityProfileService,
  ) {
    // It asks whether Find missing is on before taking a scene.
    this.wants.findMissing = this;
  }

  async getSettings(): Promise<FindMissingSettings> {
    return this.prisma.findMissingSettings.upsert({
      where: { key: KEY },
      create: { key: KEY },
      update: {},
    });
  }

  async saveSettings(input: FindMissingSettingsInput): Promise<FindMissingDto> {
    const positive = (value: number | null | undefined) =>
      value !== null && value !== undefined && value > 0 ? value : null;
    const min = positive(input.minGb);
    const max = positive(input.maxGb);
    if (min !== null && max !== null && min > max) {
      throw new BadRequestException(
        'The smallest size is bigger than the largest. Swap them, or clear one.',
      );
    }
    const hour = (value: number | null | undefined) =>
      value === null || value === undefined
        ? null
        : Math.min(23, Math.max(0, Math.round(value)));
    const data = {
      enabled: input.enabled,
      autoGrab: input.autoGrab,
      scenesPerHour: Math.min(30, Math.max(1, Math.round(input.scenesPerHour))),
      maxOnTheWay: Math.min(10, Math.max(1, Math.round(input.maxOnTheWay))),
      activeFromHour: hour(input.activeFromHour),
      activeToHour: hour(input.activeToHour),
      minGb: min,
      maxGb: max,
      ...(input.timeZone !== undefined
        ? { timeZone: validTimeZone(input.timeZone) }
        : {}),
      ...(input.quality !== undefined
        ? { quality: qualityModeOf(input.quality) }
        : {}),
    };
    await this.prisma.findMissingSettings.upsert({
      where: { key: KEY },
      create: { key: KEY, ...data },
      update: data,
    });
    await this.dropMatchesOutsideLimits(data);
    this.logger.log(
      `Find missing settings saved: ${data.enabled ? 'on' : 'off'}, ${data.autoGrab ? 'grabs by itself' : 'lists matches for you'}, ${data.scenesPerHour} an hour, ${data.maxOnTheWay} on the way at most, ${sizeRule(data)}.`,
    );
    return this.status();
  }

  async status(notice?: string | null): Promise<FindMissingDto> {
    const settings = await this.getSettings();
    const [plan, attempts, onTheWay, blocked, searched, grabs] =
      await Promise.all([
        this.plan(),
        this.prisma.findMissingAttempt.findMany({
          orderBy: { searchedAt: 'desc' },
          take: RECENT_SHOWN,
        }),
        this.onTheWay(),
        this.blockedBy(settings),
        this.prisma.findMissingAttempt.count(),
        this.grabs(),
      ]);
    const wantedIds = plan.map((scene) => scene.sceneId);
    const wanted = new Set(wantedIds);
    // Read on their own: a match waiting for you, and each wanted scene's
    // last search, whatever else was searched since.
    const lastSearch =
      wantedIds.length > 0
        ? await this.prisma.findMissingAttempt.findMany({
            where: { sceneId: { in: wantedIds } },
          })
        : [];
    const lastOf = new Map(lastSearch.map((row) => [row.sceneId, row]));
    const waiting = lastSearch
      .filter((row) => row.outcome === 'found')
      .sort((a, b) => b.searchedAt.getTime() - a.searchedAt.getTime());
    const now = this.now();
    const due = plan.filter((scene) => isDue(scene, now)).length;
    const picture = new Map(plan.map((scene) => [scene.sceneId, scene]));
    const toDto = (row: FindMissingAttempt): FindMissingSceneDto => ({
      sceneId: row.sceneId,
      // Kept with the search; else the wanted scene's (searched before that).
      ...((row.provider ?? picture.get(row.sceneId)?.provider)
        ? {
            provider: (row.provider ??
              picture.get(row.sceneId)?.provider) as CatalogProviderKey,
          }
        : {}),
      title: row.title,
      imageUrl: picture.get(row.sceneId)?.imageUrl ?? null,
      studio: picture.get(row.sceneId)?.studio ?? null,
      outcome: row.outcome,
      detail: row.detail,
      releaseTitle: row.releaseTitle,
      releaseSize: row.releaseSize,
      searchedAt: row.searchedAt.toISOString(),
      nextSearchAt: wanted.has(row.sceneId)
        ? row.retryAfter.toISOString()
        : null,
    });
    const queue = plan
      .map((scene, order) => {
        const last = lastOf.get(scene.sceneId);
        const state: FindMissingQueueState = scene.busy
          ? 'on-the-way'
          : isDue(scene, now)
            ? 'due'
            : last?.outcome === 'found'
              ? 'found'
              : 'later';
        return {
          state,
          // By when each is searched next (due: the search's own order);
          // ones on their way in the order they were asked for.
          order: state === 'on-the-way' ? order : dueRank(scene),
          scene,
          last,
        };
      })
      .sort(queueOrder)
      .slice(0, QUEUE_SHOWN)
      .map(({ state, scene, last }): FindMissingQueueDto => ({
        ...pictureOf(scene),
        state,
        lastOutcome: last?.outcome ?? null,
        lastSearchedAt: last?.searchedAt.toISOString() ?? null,
        lastDetail: last?.detail ?? null,
        nextSearchAt:
          state === 'later' || state === 'found'
            ? new Date(scene.retryAt).toISOString()
            : null,
      }));
    return {
      settings: {
        enabled: settings.enabled,
        autoGrab: settings.autoGrab,
        scenesPerHour: settings.scenesPerHour,
        maxOnTheWay: settings.maxOnTheWay,
        activeFromHour: settings.activeFromHour,
        activeToHour: settings.activeToHour,
        minGb: settings.minGb,
        maxGb: settings.maxGb,
        timeZone: settings.timeZone,
        quality: qualityModeOf(settings.quality),
      },
      blocked,
      ...(notice !== undefined ? { notice } : {}),
      wanted: wanted.size,
      due,
      onTheWay,
      lastSearchAt: attempts[0]?.searchedAt.toISOString() ?? null,
      // A match for a scene that's since come in some other way is dropped.
      found: waiting.map(toDto),
      recent: attempts.map(toDto),
      searching: this.current,
      searched,
      queue,
      grabs: grabs.rows,
      grabbed: grabs.total,
      wrongScene: grabs.wrong,
      spaceAdded: grabs.added,
      grabsAfter: grabs.after,
    };
  }

  /** Searches the next scene due now, whatever the hour and pace (not the cap on downloads). */
  async searchNow(): Promise<FindMissingDto> {
    const notice = await this.tick(true);
    return this.status(notice);
  }

  /**
   * Searches one wanted scene now, from Wanted's Search button: the same
   * search as the schedule's (the same matches, limits and Grab by itself),
   * just not waiting for its turn. It doesn't change when the schedule
   * searches the others.
   */
  async searchScene(sceneId: string): Promise<FindMissingDto> {
    if (this.running) {
      return this.status('Already searching; give it a moment.');
    }
    this.running = true;
    let notice: string | null;
    try {
      notice = await this.cantSearchNow();
      if (!notice) {
        const scene = (await this.plan()).find(
          (planned) => planned.sceneId === sceneId,
        );
        if (!scene) {
          throw new NotFoundException('That scene isn’t on Wanted.');
        }
        if (scene.busy) {
          notice = 'A download for it is already on its way.';
        } else {
          // Only what this search did: nothing is noted for a scene
          // taken off Wanted meanwhile, so an older result isn't read.
          notice = (await this.searchPlanned(scene))
            ? await this.howItWent(sceneId)
            : 'It isn’t wanted any more, so nothing was searched.';
        }
      }
    } finally {
      this.running = false;
    }
    return this.status(notice);
  }

  /**
   * Processing's Try again on a download that failed and is gone from the
   * download client: searches its scene again now, as Wanted's Search does,
   * leaving out releases that failed before and, by name, the one being
   * retried. Says what this search did, and which download it sent if it
   * sent one. Null when the scene isn't on Wanted any more.
   */
  async searchAgainAfterFailure(
    sceneId: string,
    failedTitle: string,
  ): Promise<{ notice: string; handoffId: string | null } | null> {
    // Asked first, whatever else stops a search: off Wanted, it's gone.
    const scene = (await this.plan()).find(
      (planned) => planned.sceneId === sceneId,
    );
    if (!scene) {
      return null;
    }
    const only = (notice: string) => ({ notice, handoffId: null });
    if (this.running) {
      return only('Already searching; give it a moment.');
    }
    this.running = true;
    try {
      const blocked = await this.cantSearchNow();
      if (blocked) {
        return only(blocked);
      }
      // Read again now that no other search can run: one that finished
      // while Wanted was first read may have sent it a download.
      const fresh = (await this.plan()).find(
        (planned) => planned.sceneId === sceneId,
      );
      if (!fresh) {
        return only('It isn’t wanted any more, so nothing was searched.');
      }
      if (fresh.busy) {
        return only('A download for it is already on its way.');
      }
      const report: SearchReport = {};
      try {
        if (
          !(await this.searchPlanned(fresh, { exclude: failedTitle, report }))
        ) {
          return only('It isn’t wanted any more, so nothing was searched.');
        }
      } catch (error) {
        // Sent, but not noted: still sent, so it takes the failed one's place.
        if (error instanceof GrabbedButNotNoted) {
          return { notice: error.message, handoffId: error.handoffId };
        }
        throw error;
      }
      switch (report.outcome) {
        case 'grabbed':
          return {
            notice: `Searched again and grabbed another release: ${report.releaseTitle}.`,
            handoffId: report.handoffId ?? null,
          };
        case 'found':
          return only(
            `Searched again and found another release: ${report.releaseTitle}. Grab it from Find missing.`,
          );
        case 'none-found':
          return only(
            'Searched again: no other release found yet. Find missing keeps looking.',
          );
        default:
          // The search itself failed: said as Wanted's Search says it.
          throw new BadGatewayException(
            `The search didn’t work${report.detail ? `: ${report.detail}` : ''}. Find missing tries it again later.`,
          );
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Searches every scene wanted from one catalog (FansDB, say), one after
   * another, in the background: Wanted's Search all. It stops early when
   * enough of its downloads are on their way, as the schedule does, and
   * the schedule carries on searching them afterwards.
   */
  async searchCatalog(provider: string): Promise<FindMissingDto> {
    if (this.running) {
      return this.status('Already searching; give it a moment.');
    }
    this.running = true;
    // The searches carry on after this answers: they let go when done.
    let handedOff = false;
    let notice: string | null;
    try {
      notice = await this.cantSearchNow();
      if (!notice) {
        const key = provider.trim().toUpperCase();
        const scenes = (await this.plan()).filter(
          (planned) => planned.provider === key && !planned.busy,
        );
        if (scenes.length === 0) {
          notice = 'Nothing from that catalog is waiting to be searched.';
        } else {
          handedOff = true;
          void this.searchInTurn(scenes).finally(() => {
            this.running = false;
          });
          notice =
            scenes.length === 1
              ? 'Searching it now.'
              : `Searching ${scenes.length} scenes, one after another.`;
        }
      }
    } finally {
      if (!handedOff) {
        this.running = false;
      }
    }
    return this.status(notice);
  }

  /** Why a search can't run now (setup, or downloads on their way); null when it can. */
  private async cantSearchNow(): Promise<string | null> {
    const settings = await this.getSettings();
    const blocked = await this.blockedBy(settings);
    if (blocked) {
      return blocked;
    }
    const onTheWay = await this.onTheWay();
    return onTheWay >= settings.maxOnTheWay
      ? `${onTheWay} of its downloads are still on their way; search again once they’re in.`
      : null;
  }

  /**
   * What a search from Wanted turned up: an error when the search itself
   * failed, a notice when it found nothing yet, null when it went fine.
   */
  private async howItWent(sceneId: string): Promise<string | null> {
    const row = await this.prisma.findMissingAttempt.findUnique({
      where: { sceneId },
    });
    if (row?.outcome === 'failed') {
      throw new BadGatewayException(
        `The search didn’t work${row.detail ? `: ${row.detail}` : ''}. Find missing tries it again later.`,
      );
    }
    if (row?.outcome === 'none-found') {
      return 'Nothing found for it yet. Find missing keeps looking.';
    }
    return null;
  }

  /**
   * Every download that failed in SABnzbd or NZBGet and is still listed,
   * whoever grabbed it: its scene, when still wanted, is put first in turn
   * and searched for another release (the failed ones left out), one a
   * tick. Scenes no longer wanted, or with a download on its way, are left.
   */
  async searchFailedAgain(): Promise<FindMissingDto> {
    const [failed, plan] = await Promise.all([
      this.handoff.failedInClient(),
      this.plan(),
    ]);
    const wanted = new Map(plan.map((scene) => [scene.sceneId, scene]));
    const newest = [...failed].sort(newestDownloadFirst);
    const seen = new Set<string>();
    let queued = 0;
    let notWanted = 0;
    for (const row of newest) {
      if (!row.sceneId || seen.has(row.sceneId)) {
        continue;
      }
      seen.add(row.sceneId);
      const scene = wanted.get(row.sceneId);
      if (!scene) {
        notWanted += 1;
        continue;
      }
      // Another release is already on its way, or it's being searched,
      // grabbed or skipped right now: left as it is.
      if (scene.busy || this.busy.has(scene.sceneId)) {
        continue;
      }
      // Held while it's written, as a search, Grab or Skip holds it.
      this.busy.add(scene.sceneId);
      try {
        if (await this.queueFailedScene(scene, row)) {
          queued += 1;
        }
      } finally {
        this.busy.delete(scene.sceneId);
      }
    }
    const settings = await this.getSettings();
    const blocked = await this.blockedBy(settings);
    const parts = [
      queued > 0
        ? `${queued} scene${queued === 1 ? '' : 's'} whose download failed ${queued === 1 ? 'is' : 'are'} searched again first, ahead of the others, with one extra search between each of your usual ones${blocked ? `, once Find missing can run (${blocked.replace(/\.$/, '')})` : ''}.`
        : 'No failed download’s scene is waiting to be searched again.',
      notWanted > 0
        ? `${notWanted} ${notWanted === 1 ? 'isn’t' : 'aren’t'} on Wanted, so ${notWanted === 1 ? 'it was' : 'they were'} left; use Try again to pick a release.`
        : '',
    ];
    if (queued > 0) {
      this.logger.log(
        `Find missing: ${queued} scenes whose download failed are searched again first.`,
      );
    }
    return this.status(parts.filter(Boolean).join(' '));
  }

  /**
   * Puts one failed download's scene first in turn, read again under its
   * hold: left as it is when a download for it went out meanwhile, or a
   * match is waiting for you. True when it was put first.
   */
  private async queueFailedScene(
    scene: PlannedScene,
    row: { id: string; error: string | null },
  ): Promise<boolean> {
    const [open, attempt] = await Promise.all([
      this.prisma.downloadHandoff.count({
        where: {
          sceneId: scene.sceneId,
          status: { in: OPEN_HANDOFF_STATUSES },
        },
      }),
      this.prisma.findMissingAttempt.findUnique({
        where: { sceneId: scene.sceneId },
      }),
    ]);
    if (open > 0 || attempt?.outcome === 'found') {
      return false;
    }
    // Another download for it went out after this one failed (and finished
    // some other way): this failure isn't what the scene is waiting on.
    const superseded = await this.supersededMarks([
      { sceneId: scene.sceneId, handoffId: row.id },
    ]);
    if (superseded.size > 0) {
      return false;
    }
    const why = row.error
      ?.replace(/^.*?couldn’t download it:\s*/, '')
      .trim()
      .replace(/\.$/, '');
    const data = {
      outcome: 'none-found',
      detail:
        `The download failed${why ? ` (${why})` : ''}; looking for another release.`.slice(
          0,
          300,
        ),
      // Points at the failed download until the next search: that's what
      // puts the scene first.
      handoffId: row.id,
      misses: 0,
      retryAfter: new Date(this.now()),
    };
    await this.prisma.findMissingAttempt.upsert({
      where: { sceneId: scene.sceneId },
      create: {
        sceneId: scene.sceneId,
        title: scene.title,
        ...(scene.provider ? { provider: scene.provider } : {}),
        searchedAt: new Date(this.now()),
        ...data,
      },
      update: data,
    });
    // A release sent by hand (which doesn't take the hold) between the
    // read and the write: it isn't waiting any more. Taken back only while
    // the mark is still this one.
    const sentSince = await this.prisma.downloadHandoff.count({
      where: {
        sceneId: scene.sceneId,
        status: { in: OPEN_HANDOFF_STATUSES },
      },
    });
    if (sentSince > 0) {
      await this.prisma.findMissingAttempt.updateMany({
        where: {
          sceneId: { in: [scene.sceneId] },
          handoffId: row.id,
          outcome: 'none-found',
        },
        data: {
          handoffId: null,
          detail: 'Another release for it is on its way.',
        },
      });
      return false;
    }
    return true;
  }

  /**
   * Searches scenes in turn. Before each it checks again: it stops once Find
   * missing is turned off or enough downloads are on their way, and skips a
   * scene that's on its way already or no longer wanted.
   */
  private async searchInTurn(scenes: PlannedScene[]): Promise<void> {
    for (const scene of scenes) {
      try {
        if (await this.cantSearchNow()) {
          return;
        }
        const fresh = (await this.plan()).find(
          (planned) => planned.sceneId === scene.sceneId,
        );
        if (!fresh || fresh.busy) {
          continue;
        }
        await this.searchPlanned(fresh);
      } catch (error) {
        // Being grabbed or skipped right now: passed over, not a failure.
        if (error instanceof SceneBusy) {
          continue;
        }
        this.logger.warn(
          `Find missing: searching ${scene.title} failed: ${messageOf(error)}`,
        );
      }
    }
  }

  /**
   * A search asked for from Wanted. It leaves lastSearchAt alone, so the
   * schedule's own pacing carries on as if it hadn't happened.
   */
  private async searchPlanned(
    scene: PlannedScene,
    options: SearchOptions = {},
  ): Promise<boolean> {
    this.current = pictureOf(scene);
    try {
      return await this.searchOne(scene, options);
    } finally {
      this.current = null;
    }
  }

  /** Grabs the match listed for a scene. */
  async grab(sceneId: string): Promise<FindMissingDto> {
    // Held before anything is read, by Skip and searches too: one at a time.
    this.hold(
      sceneId,
      'It’s being searched, sent or skipped right now. Try again in a moment.',
    );
    try {
      const row = await this.prisma.findMissingAttempt.findUnique({
        where: { sceneId },
      });
      if (!row || row.outcome !== 'found' || !row.releaseTitle) {
        throw new NotFoundException('There’s no match waiting for this scene.');
      }
      // Listed a while ago, maybe: one in the library since (or no longer
      // wanted) isn't sent, whichever catalog it's from.
      await this.stillWanted(sceneId);
      const provider =
        (await this.wants.providerOf(sceneId)) ??
        (await this.catalog.getInstanceCatalogProvider()).providerKey;
      // Searched again: Prowlarr only remembers a search for a while, and
      // the release must still be there under the same name.
      const found = await this.downloads.searchReleases(sceneId, provider);
      const sameName = found.releases.filter(
        (candidate) =>
          releaseKeyOf(candidate.title) === releaseKeyOf(row.releaseTitle),
      );
      // Still under the rules a search uses: a sure match, on usenet, not
      // failed, the wrong scene or skipped since it was listed.
      const failed = await this.handoff.failedReleases(
        sameName.map((candidate) => candidate.title),
        sceneId,
        true,
      );
      // Read again after the search: what's been skipped since counts.
      const current = await this.prisma.findMissingAttempt.findUnique({
        where: { sceneId },
      });
      if (!current || current.outcome !== 'found') {
        throw new ConflictException(
          'That match was skipped or changed meanwhile, so nothing was sent.',
        );
      }
      const skipped = new Set(current.skippedTitles);
      const settings = await this.getSettings();
      const quality = await this.qualityRuleFor(sceneId, settings);
      const release = pickMissingRelease(
        sameName,
        (candidate) => {
          const key = releaseKeyOf(candidate.title);
          return failed.has(key) || skipped.has(key);
        },
        { ...settings, quality },
      );
      if (!release) {
        await this.note(sceneId, {
          title: row.title,
          outcome: 'none-found',
          detail: `“${row.releaseTitle}” isn’t there any more, or no longer fits; it’ll be searched again.`,
          misses: 0,
          retryAfter: new Date(this.now() + DAY),
        });
        throw new ConflictException(
          'That release isn’t there any more, or no longer fits. The scene will be searched again.',
        );
      }
      await this.send(sceneId, row.title, release, provider, {}, quality);
      return this.status();
    } finally {
      this.busy.delete(sceneId);
    }
  }

  /** Not this release: left out from now on, and the scene searched again in a week. */
  async skip(sceneId: string): Promise<FindMissingDto> {
    // Not while it's being searched or grabbed: held from before the read
    // until the skip is written.
    this.hold(
      sceneId,
      'It’s being searched or grabbed right now. Try again in a moment.',
    );
    try {
      await this.skipNow(sceneId);
    } finally {
      this.busy.delete(sceneId);
    }
    return this.status();
  }

  /** Takes the scene for one search, Grab or Skip; throws if another has it. */
  private hold(sceneId: string, message: string): void {
    if (this.busy.has(sceneId)) {
      throw new SceneBusy(message);
    }
    this.busy.add(sceneId);
  }

  private async skipNow(sceneId: string): Promise<void> {
    const row = await this.prisma.findMissingAttempt.findUnique({
      where: { sceneId },
    });
    if (!row || row.outcome !== 'found') {
      throw new NotFoundException('There’s no match waiting for this scene.');
    }
    await this.prisma.findMissingAttempt.update({
      where: { sceneId },
      data: {
        outcome: 'skipped',
        detail: `You skipped “${row.releaseTitle}”. Searched again in a week, without it.`,
        skippedTitles: row.releaseTitle
          ? { push: releaseKeyOf(row.releaseTitle) }
          : undefined,
        retryAfter: new Date(this.now() + SKIPPED_WAIT),
      },
    });
  }

  /** Once a minute; searches only when the pace, the hours and the cap allow. */
  @Interval(60_000)
  async scheduled(): Promise<void> {
    await this.tick(false);
  }

  /**
   * Looks for the next scene due. Returns why nothing was searched, or null
   * when a search ran. `force` (Search now) skips the pace and the hours,
   * not the cap on downloads on their way.
   */
  async tick(force: boolean): Promise<string | null> {
    if (this.running) {
      return 'Already searching; give it a moment.';
    }
    this.running = true;
    try {
      const settings = await this.getSettings();
      // Even while it can't search: a stale mark would say a search is coming.
      await this.clearSupersededMarks().catch((error: unknown) =>
        this.logger.warn(
          `Find missing: couldn't tidy failed-download marks: ${messageOf(error)}`,
        ),
      );
      const blocked = await this.blockedBy(settings);
      if (blocked) {
        return blocked;
      }
      // Not worth missing this turn's search over: it's tried again next tick.
      await this.requeueFailedDownloads().catch((error: unknown) =>
        this.logger.warn(
          `Find missing: couldn't check for failed downloads: ${messageOf(error)}`,
        ),
      );
      if (
        !force &&
        !inActiveHours(
          hourIn(this.now(), settings.timeZone),
          settings.activeFromHour,
          settings.activeToHour,
        )
      ) {
        return 'Outside the hours it runs in.';
      }
      const onTheWay = await this.onTheWay();
      if (onTheWay >= settings.maxOnTheWay) {
        return `${onTheWay} of its downloads are still on their way; it searches again once they’re in.`;
      }
      const next = await this.nextDue();
      if (!next) {
        return 'Nothing is due a search right now.';
      }
      // A download it sent failed: another release for it goes now, not at
      // the next slot (the pace is for new searches, and the failed release
      // is left out, so this can't repeat on the same one).
      const spacing = HOUR / Math.max(1, settings.scenesPerHour);
      const early =
        !force &&
        this.lastSearchAt !== null &&
        this.now() - this.lastSearchAt < spacing;
      const mayJump =
        next.retryFirst &&
        (this.lastRetryJumpAt === null ||
          this.now() - this.lastRetryJumpAt >= spacing);
      if (early && !mayJump) {
        return 'Waiting for the next search slot.';
      }
      const jumpedBefore = this.lastRetryJumpAt;
      if (early) {
        this.lastRetryJumpAt = this.now();
      }
      // The slot counts only once a search takes a scene: if a Grab or Skip
      // takes it first, the schedule's pace is left as it was.
      const before = this.lastSearchAt;
      this.lastSearchAt = this.now();
      this.current = pictureOf(next);
      try {
        await this.searchOne(next);
      } catch (error) {
        if (error instanceof SceneBusy) {
          this.lastSearchAt = before;
          this.lastRetryJumpAt = jumpedBefore;
        }
        throw error;
      } finally {
        this.current = null;
      }
      return null;
    } catch (error) {
      if (error instanceof SceneBusy) {
        // Being grabbed or skipped by hand: its turn comes round again.
        return 'That scene is being grabbed or skipped right now; it’s searched later.';
      }
      this.logger.warn(`Find missing check failed: ${messageOf(error)}`);
      return `The search failed: ${messageOf(error)}`;
    } finally {
      this.running = false;
    }
  }

  /**
   * Searches one scene, holding it throughout: from reading what was
   * skipped, through the search, to noting (or sending) what it found.
   */
  private async searchOne(
    scene: {
      sceneId: string;
      title: string;
      provider?: CatalogProviderKey;
    },
    options: SearchOptions = {},
  ): Promise<boolean> {
    this.hold(
      scene.sceneId,
      'It’s being grabbed or skipped right now. Try again in a moment.',
    );
    try {
      return await this.searchHeld(scene, options);
    } finally {
      this.busy.delete(scene.sceneId);
    }
  }

  private async searchHeld(
    scene: {
      sceneId: string;
      title: string;
      provider?: CatalogProviderKey;
    },
    { exclude, report = {} }: SearchOptions = {},
  ): Promise<boolean> {
    const excluded = exclude ? releaseKeyOf(exclude) : null;
    const before = await this.prisma.findMissingAttempt.findUnique({
      where: { sceneId: scene.sceneId },
    });
    // Kept with each search of a scene from another catalog, so its link
    // opens it there even once it's no longer wanted.
    const kept = scene.provider ? { provider: scene.provider } : {};
    const misses = before?.misses ?? 0;
    try {
      // Its own catalog for one added from FansDB, say; else the instance's.
      const provider =
        scene.provider ??
        (await this.catalog.getInstanceCatalogProvider()).providerKey;
      const found = await this.downloads.searchReleases(
        scene.sceneId,
        provider,
      );
      // Read here: if it can't be, this search fails and is tried later,
      // rather than risk a release that failed or was the wrong scene.
      const failed = await this.handoff.failedReleases(
        found.releases.map((release) => release.title),
        scene.sceneId,
        true,
      );
      // No Skip can land while this runs (the scene is held), so what was
      // skipped is as read before the search.
      const skipped = new Set(before?.skippedTitles ?? []);
      const leaveOut = (candidate: MatchedProwlarrRelease) => {
        const key = releaseKeyOf(candidate.title);
        return failed.has(key) || skipped.has(key) || key === excluded;
      };
      // Read now, after the search: limits or Grab by itself changed while
      // it ran count.
      const settings = await this.getSettings();
      const rules = {
        ...settings,
        quality: await this.qualityRuleFor(scene.sceneId, settings),
      };
      const release = pickMissingRelease(found.releases, leaveOut, rules);
      // Taken off Wanted while it was searched: note nothing (caught below).
      await this.stillWanted(scene.sceneId);
      if (!release) {
        const wait = waitAfterMisses(misses + 1);
        await this.note(scene.sceneId, {
          ...kept,
          title: scene.title,
          outcome: 'none-found',
          detail:
            found.releases.length === 0
              ? 'Nothing found.'
              : noMatchDetail(found.releases, leaveOut, rules),
          misses: misses + 1,
          retryAfter: new Date(this.now() + wait),
        });
        report.outcome = 'none-found';
        return true;
      }
      if (!settings.autoGrab) {
        await this.note(scene.sceneId, {
          ...kept,
          title: scene.title,
          outcome: 'found',
          detail: 'A sure match. Grab it, or skip it if it isn’t the scene.',
          releaseTitle: release.title,
          releaseGuid: release.guid,
          indexerId: release.indexerId,
          releaseSize: release.size,
          misses: 0,
          retryAfter: new Date(this.now() + LONG_WAIT),
        });
        report.outcome = 'found';
        report.releaseTitle = release.title;
        return true;
      }
      report.handoffId = await this.send(
        scene.sceneId,
        scene.title,
        release,
        provider,
        kept,
        rules.quality,
      );
      report.outcome = 'grabbed';
      report.releaseTitle = release.title;
    } catch (error) {
      if (error instanceof GrabbedButNotNoted) {
        throw error;
      }
      // Taken off Wanted (or in the library now) while it was searched:
      // nothing sent, and it's not searched again.
      if (error instanceof NoLongerWanted) {
        this.logger.log(
          `Find missing: ${scene.title} isn’t wanted any more; nothing sent.`,
        );
        return false;
      }
      await this.note(scene.sceneId, {
        ...kept,
        title: scene.title,
        outcome: 'failed',
        detail: messageOf(error).slice(0, 300),
        misses,
        retryAfter: new Date(this.now() + FAILED_WAIT),
      });
      report.outcome = 'failed';
      report.detail = messageOf(error).slice(0, 300);
    }
    return true;
  }

  private async send(
    sceneId: string,
    title: string,
    release: MatchedProwlarrRelease,
    provider: Awaited<
      ReturnType<CatalogProviderService['getInstanceCatalogProvider']>
    >['providerKey'],
    kept: { provider?: string } = {},
    quality: QualityRule | null = null,
  ): Promise<string | null> {
    // Read again right before it's sent: it may have been taken off Wanted
    // (or come into the library) while its search ran.
    await this.stillWanted(sceneId);
    // Written before it's sent: if it can't be, nothing is sent and the
    // search is tried again, rather than a grab whose upgrade is lost. A
    // grab in another mode clears one left by an earlier try that wasn't
    // sent, so it isn't upgraded unasked.
    const upgradeTo =
      quality?.mode === 'upgrade'
        ? upgradeTargetFor(quality, release.title)
        : null;
    await this.noteUpgrade(sceneId, upgradeTo);
    let sent: Awaited<ReturnType<DownloadsService['grabRelease']>>;
    try {
      sent = await this.downloads.grabRelease(
        sceneId,
        {
          guid: release.guid,
          indexerId: release.indexerId,
          title: release.title,
          indexer: release.indexer,
        },
        provider,
        {
          expectedTitle: release.title,
          requestedBy: FIND_MISSING,
          requireHandoff: true,
        },
      );
    } catch (error) {
      // Nothing went: the upgrade written for it mustn't apply to whatever
      // comes in for the scene later (a grab by hand, say). Kept when the
      // client took the job and only writing it down failed: that download
      // is still the upgrade asked for.
      if (upgradeTo && !clientMayHaveIt(error)) {
        await this.prisma.qualityUpgrade
          .deleteMany({ where: { sceneId, target: upgradeTo } })
          .catch(() => undefined);
      }
      throw error;
    }
    // Sent: from here a failure to write it down mustn't read as a failed
    // search (that would lose the download). The open download keeps the
    // scene from being searched again and counts towards the cap.
    const record = this.note(sceneId, {
      ...kept,
      title,
      outcome: 'grabbed',
      detail:
        sent.sentTo === 'sabnzbd'
          ? `Sent to ${sent.client ?? 'the download client'}. It’s checked against the catalog before it’s linked.`
          : 'Sent to the download client.',
      releaseTitle: release.title,
      releaseGuid: release.guid,
      indexerId: release.indexerId,
      releaseSize: release.size,
      handoffId: sent.handoffId ?? null,
      misses: 0,
      retryAfter: new Date(this.now() + LONG_WAIT),
    });
    const noted = await record.then(
      () => null,
      (error: unknown) => error,
    );
    if (sent.handoffId) {
      // Another release is on its way (noted or not): it takes a failed
      // one's place on Processing. Not worth failing the grab over.
      await this.handoff
        .clearFailedInClientFor(sceneId, sent.handoffId)
        .catch((error: unknown) =>
          this.logger.warn(
            `Find missing: couldn't clear a failed download for ${title}: ${messageOf(error)}`,
          ),
        );
    }
    if (noted !== null) {
      // Another release is on its way: the scene no longer waits first in
      // turn for the failed one (best effort; the database may be down).
      await this.prisma.findMissingAttempt
        .updateMany({
          where: { sceneId: { in: [sceneId] }, outcome: 'none-found' },
          data: { handoffId: null },
        })
        .catch(() => undefined);
      // Still counted towards the cap: the download itself says Find
      // missing asked for it, whatever becomes of the scene meanwhile.
      throw new GrabbedButNotNoted(
        `Grabbed “${release.title}” for ${title}, but couldn't note it: ${messageOf(noted)}`,
        sent.handoffId ?? null,
      );
    }
    this.logger.log(`Find missing: grabbed “${release.title}” for ${title}.`);
    return sent.handoffId ?? null;
  }

  private async note(
    sceneId: string,
    data: Omit<
      FindMissingAttempt,
      | 'sceneId'
      | 'searchedAt'
      | 'skippedTitles'
      | 'detail'
      | 'releaseTitle'
      | 'releaseGuid'
      | 'indexerId'
      | 'releaseSize'
      | 'handoffId'
      | 'provider'
    > &
      Partial<
        Pick<
          FindMissingAttempt,
          | 'detail'
          | 'releaseTitle'
          | 'releaseGuid'
          | 'indexerId'
          | 'releaseSize'
          | 'handoffId'
          | 'provider'
        >
      >,
  ): Promise<void> {
    const row = {
      detail: null,
      releaseTitle: null,
      releaseGuid: null,
      indexerId: null,
      releaseSize: null,
      handoffId: null,
      ...data,
      searchedAt: new Date(this.now()),
    };
    await this.prisma.findMissingAttempt.upsert({
      where: { sceneId },
      create: { sceneId, ...row },
      update: row,
    });
  }

  /**
   * Matches waiting for you that the size limits now leave out: taken off
   * the list, and their scenes searched again as soon as they're next.
   */
  private async dropMatchesOutsideLimits(
    limits: MissingSizeLimits,
  ): Promise<void> {
    if ((limits.minGb ?? null) === null && (limits.maxGb ?? null) === null) {
      return;
    }
    const waiting = await this.prisma.findMissingAttempt.findMany({
      where: { outcome: 'found' },
      select: { sceneId: true, releaseTitle: true, releaseSize: true },
    });
    if (waiting.length === 0) {
      return;
    }
    const outside = waiting.filter(
      (row) => !withinSize({ size: row.releaseSize }, limits),
    );
    if (outside.length === 0) {
      return;
    }
    // Only while still a match: one grabbed or skipped meanwhile is left be.
    await this.prisma.findMissingAttempt.updateMany({
      where: {
        sceneId: { in: outside.map((row) => row.sceneId) },
        outcome: 'found',
      },
      data: {
        outcome: 'none-found',
        detail: `The match was outside your new size limits (${sizeRule(limits)}), so it was taken off; searched again next.`,
        retryAfter: new Date(this.now()),
      },
    });
    this.logger.log(
      `Find missing: ${outside.length} waiting match${outside.length === 1 ? '' : 'es'} outside the new size limits taken off.`,
    );
  }

  /**
   * A download it sent that failed in SABnzbd or NZBGet (which throw it
   * away) leaves the scene waiting a month for its next search. Due now
   * instead, and first in turn: that release is left out (it failed), so
   * the search finds another. One that failed after downloading (no video
   * in it, say) is left for you to look at.
   */
  private async requeueFailedDownloads(): Promise<void> {
    const failed = await this.handoff.failedInClient(FIND_MISSING);
    if (failed.length === 0) {
      return;
    }
    const sceneIds = [
      ...new Set(
        failed
          .map((row) => row.sceneId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const [attempts, wantedIds] = await Promise.all([
      this.prisma.findMissingAttempt.findMany({
        where: { sceneId: { in: sceneIds } },
        select: {
          sceneId: true,
          handoffId: true,
          outcome: true,
          searchedAt: true,
        },
      }),
      this.wantedIds(),
    ]);
    const wanted = new Set(wantedIds);
    const attemptOf = new Map(attempts.map((row) => [row.sceneId, row]));
    // Only each scene's newest failed download: two left on the list (when
    // clearing the older one failed too) would each take the scene in turn.
    const newest = [...failed].sort(newestDownloadFirst);
    const seen = new Set<string>();
    const picked: Array<(typeof failed)[number] & { sceneId: string }> = [];
    for (const row of newest) {
      if (row.sceneId && !seen.has(row.sceneId)) {
        seen.add(row.sceneId);
        picked.push({ ...row, sceneId: row.sceneId });
      }
    }
    // Scenes sent another download since the failed one (by hand, say, or
    // by Search again for all failed): that one's mark isn't taken back.
    const superseded = await this.supersededMarks(
      picked.map((row) => ({ sceneId: row.sceneId, handoffId: row.id })),
    );
    for (const row of picked) {
      const attempt = attemptOf.get(row.sceneId);
      if (!attempt) {
        continue;
      }
      // The grab noted for it; or, when noting it failed, nothing noted for
      // the scene since it was sent (a Grab or Skip since is left be).
      const where =
        attempt.handoffId === row.id && attempt.outcome === 'grabbed'
          ? { handoffId: row.id, outcome: 'grabbed' }
          : attempt.handoffId !== row.id &&
              !superseded.has(row.sceneId) &&
              attempt.outcome !== 'skipped' &&
              attempt.searchedAt.getTime() <= row.createdAt.getTime()
            ? {
                // As read: a Skip since (which keeps searchedAt) matches none.
                searchedAt: { lte: row.createdAt },
                outcome: attempt.outcome,
                handoffId: attempt.handoffId,
              }
            : null;
      if (!where) {
        continue;
      }
      const why = row.error?.replace(/^.*?couldn’t download it:\s*/, '').trim();
      const failure = `The download failed${why ? ` (${why.replace(/\.$/, '')})` : ''}`;
      const stillWanted = wanted.has(attempt.sceneId);
      const { count } = await this.prisma.findMissingAttempt.updateMany({
        where: { sceneId: { in: [attempt.sceneId] }, ...where },
        data: {
          outcome: 'none-found',
          // Points at the failed download until the next search: that's
          // what puts the scene first. Not for one no longer wanted, which
          // would jump the queue if it's asked for again some day (its
          // searchedAt moves on, so it isn't taken up again either).
          ...(stillWanted
            ? { handoffId: row.id }
            : { handoffId: null, searchedAt: new Date(this.now()) }),
          detail: (stillWanted
            ? `${failure}; looking for another release.`
            : `${failure}. It’s no longer wanted, so no other release is looked for.`
          ).slice(0, 300),
          misses: 0,
          retryAfter: new Date(this.now()),
        },
      });
      if (count > 0) {
        this.logger.log(
          stillWanted
            ? `Find missing: a download for scene ${attempt.sceneId} failed; it's searched again first.`
            : `Find missing: a download for scene ${attempt.sceneId} failed; it's no longer wanted.`,
        );
      }
    }
  }

  /**
   * Scenes marked to search first for a failed download where another
   * download went out since (by hand, by Whisparr, or by a later search):
   * the failed one is no longer the scene's newest.
   */
  private async supersededMarks(
    marked: Array<{ sceneId: string; handoffId: string | null }>,
  ): Promise<Set<string>> {
    if (marked.length === 0) {
      return new Set();
    }
    const rows = await this.prisma.downloadHandoff.findMany({
      where: { sceneId: { in: marked.map((row) => row.sceneId) } },
      select: { sceneId: true, id: true, createdAt: true },
      // The same order every time, even for two sent at the same moment.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const newest = new Map<string, string>();
    for (const row of rows) {
      if (row.sceneId && !newest.has(row.sceneId)) {
        newest.set(row.sceneId, row.id);
      }
    }
    return new Set(
      marked
        .filter((row) => {
          const latest = newest.get(row.sceneId);
          return latest !== undefined && latest !== row.handoffId;
        })
        .map((row) => row.sceneId),
    );
  }

  /** Takes back marks another download superseded, so the page doesn't say a search is coming. */
  private async clearSupersededMarks(): Promise<void> {
    const marked = (
      await this.prisma.findMissingAttempt.findMany({
        where: { outcome: 'none-found', handoffId: { not: null } },
        select: { sceneId: true, handoffId: true, outcome: true },
      })
    ).filter((row) => row.outcome === 'none-found' && row.handoffId);
    const superseded = await this.supersededMarks(marked);
    for (const row of marked) {
      if (!superseded.has(row.sceneId)) {
        continue;
      }
      // Only while still this mark: a search or Grab since is left be.
      await this.prisma.findMissingAttempt.updateMany({
        where: {
          sceneId: { in: [row.sceneId] },
          handoffId: row.handoffId,
          outcome: 'none-found',
        },
        data: {
          handoffId: null,
          detail: 'Another release for it was sent.',
        },
      });
    }
  }

  /** Why it can't search at all; null when it can. */
  private async blockedBy(
    settings: FindMissingSettings,
  ): Promise<string | null> {
    if (!settings.enabled) {
      return 'Off.';
    }
    if (!(await this.handoff.isActive())) {
      return 'Turn on Finished downloads (with SABnzbd or NZBGet) first: it checks each download is the scene before linking it.';
    }
    return null;
  }

  /** Wanted scenes not yet downloading or in the library, oldest request first. */
  /** Throws NoLongerWanted unless the scene is still wanted. */
  private async stillWanted(sceneId: string): Promise<void> {
    if (!(await this.wantedIds()).includes(sceneId)) {
      throw new NoLongerWanted();
    }
  }

  private async wantedIds(): Promise<string[]> {
    const [rows, others] = await Promise.all([
      this.prisma.sceneIndex.findMany({
        where: { computedLifecycle: { in: WANTED } },
        select: { stashId: true },
        orderBy: { requestUpdatedAt: 'asc' },
      }),
      this.wants.wanted(),
    ]);
    return [
      ...rows.map((row) => row.stashId),
      ...others.map((want) => want.sceneId),
    ];
  }

  /** The scene's quality profile rule for the mode set; null for "any". */
  private async qualityRuleFor(
    sceneId: string,
    settings: Pick<FindMissingSettings, 'quality'>,
  ): Promise<QualityRule | null> {
    const mode = qualityModeOf(settings.quality);
    if (mode === 'any' || !this.profiles) {
      return null;
    }
    return this.profiles.ruleFor(sceneId, mode);
  }

  /**
   * Upgrade mode: a grab below the profile's cutoff is left for Better
   * copies to upgrade once it's in; one at the cutoff needs nothing.
   */
  private async noteUpgrade(
    sceneId: string,
    target: string | null,
  ): Promise<void> {
    if (target) {
      await this.prisma.qualityUpgrade.upsert({
        where: { sceneId },
        create: { sceneId, target },
        update: { target },
      });
    } else {
      await this.prisma.qualityUpgrade.deleteMany({ where: { sceneId } });
    }
  }

  /** The next wanted scene due a search: never searched first, then the longest due. */
  private async nextDue(): Promise<PlannedScene | null> {
    const now = this.now();
    // One being grabbed or skipped right now waits; the next due one goes.
    const due = (await this.plan()).filter(
      (scene) => isDue(scene, now) && !this.busy.has(scene.sceneId),
    );
    due.sort((a, b) => dueRank(a) - dueRank(b));
    return due[0] ?? null;
  }

  /**
   * Every wanted scene, oldest request first: whether a download for it is
   * on its way (sent by you, Whisparr or this) and when it may be searched
   * again. The page's counts and the search read the same list.
   */
  private async plan(): Promise<PlannedScene[]> {
    const scenes = await this.prisma.sceneIndex.findMany({
      where: { computedLifecycle: { in: WANTED } },
      select: {
        stashId: true,
        title: true,
        imageUrl: true,
        studioName: true,
        releaseDate: true,
      },
      orderBy: { requestUpdatedAt: 'asc' },
    });
    // Wanted from another catalog (Whisparr can't search those): after
    // Whisparr's, oldest first.
    const others = await this.wants.wanted();
    if (scenes.length === 0 && others.length === 0) {
      return [];
    }
    const ids = [
      ...scenes.map((scene) => scene.stashId),
      ...others.map((want) => want.sceneId),
    ];
    const [attempts, sent] = await Promise.all([
      this.prisma.findMissingAttempt.findMany({
        where: { sceneId: { in: ids } },
        select: {
          sceneId: true,
          retryAfter: true,
          outcome: true,
          handoffId: true,
        },
      }),
      this.prisma.downloadHandoff.findMany({
        where: { sceneId: { in: ids }, status: { in: OPEN_HANDOFF_STATUSES } },
        select: { sceneId: true },
      }),
    ]);
    const busy = new Set(sent.map((row) => row.sceneId));
    const retryAt = new Map(
      attempts.map((row) => [row.sceneId, row.retryAfter.getTime()]),
    );
    // Put back to search by a failed download (which it still points at),
    // and not searched since: every search writes its own outcome over it.
    // Not once another download for it went out since (sent by hand, say).
    const marked = attempts.filter(
      (row) => row.outcome === 'none-found' && row.handoffId,
    );
    const superseded = await this.supersededMarks(marked);
    const retryFirst = new Set(
      marked
        .filter((row) => !superseded.has(row.sceneId))
        .map((row) => row.sceneId),
    );
    return [
      ...scenes.map((scene) => ({
        sceneId: scene.stashId,
        title: scene.title ?? `Scene ${scene.stashId}`,
        imageUrl: scene.imageUrl ?? null,
        studio: scene.studioName ?? null,
        releaseDate: scene.releaseDate ?? null,
        busy: busy.has(scene.stashId),
        retryAt: retryAt.get(scene.stashId) ?? 0,
        retryFirst: retryFirst.has(scene.stashId),
      })),
      ...others.map((want) => ({
        sceneId: want.sceneId,
        provider: want.provider as CatalogProviderKey,
        title: want.title ?? `Scene ${want.sceneId}`,
        imageUrl: want.imageUrl,
        studio: want.studioName,
        releaseDate: want.releaseDate,
        busy: busy.has(want.sceneId),
        retryAt: retryAt.get(want.sceneId) ?? 0,
        retryFirst: retryFirst.has(want.sceneId),
      })),
    ];
  }

  /**
   * Its downloads, newest first, with what each turned out to be: the
   * scene it was for, and the one it really is when it's another.
   */
  private async grabs(): Promise<{
    rows: FindMissingGrabDto[];
    total: number;
    wrong: number;
    added: number;
    after: string | null;
  }> {
    const noted = await this.prisma.findMissingAttempt.findMany({
      // Its own grabs: a failed download put first in turn points at one
      // it may not have sent (grabbed by hand, say).
      where: { handoffId: { not: null }, outcome: 'grabbed' },
      select: { handoffId: true },
    });
    const ids = noted
      .map((row) => row.handoffId)
      .filter((id): id is string => !!id);
    const mine = mineWhere(ids);
    // Wrong scenes still waiting for your answer, as the filter has them.
    const wrongScene = { AND: [mine, WRONG_SCENE, TO_CHECK] };
    const toCheck = TO_CHECK;
    const newestOf = (where: object) =>
      this.prisma.downloadHandoff.findMany({
        where,
        // The same order Show more pages through.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: GRABS_SHOWN,
      });
    const [newest, wrongOnes, toCheckOnes, total, wrong, added] =
      await Promise.all([
        newestOf(mine),
        // Read on their own, each with its own limit: a wrong scene, or one
        // still to check, stays listed however many came in since, so each
        // filter shows what its count says.
        newestOf(wrongScene),
        newestOf({ AND: [mine, toCheck] }),
        this.prisma.downloadHandoff.count({ where: mine }),
        this.prisma.downloadHandoff.count({
          where: wrongScene,
        }),
        this.prisma.downloadHandoff.aggregate({
          where: { AND: [mine, { status: 'imported' }, NOT_WRONG_SCENE] },
          _sum: { releaseSize: true },
        }),
      ]);
    const rows = [
      ...new Map(
        [...newest, ...wrongOnes, ...toCheckOnes].map((row) => [row.id, row]),
      ).values(),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      rows: await this.toGrabDtos(rows),
      total,
      wrong,
      added: added._sum.releaseSize ?? 0,
      // Every download newer than this one is among the rows: Show more
      // starts after it, whatever the filter.
      after:
        total > newest.length && newest.length > 0
          ? newest[newest.length - 1].id
          : null,
    };
  }

  /**
   * Older downloads of its own under one filter, a page at a time, for
   * Show more under Grabbed: the 100 after `after` (a download's id), newest
   * first. `next` is where the page after starts; null at the end.
   */
  async moreGrabs(
    filter: FindMissingGrabFilter,
    after: string | null,
  ): Promise<{ grabs: FindMissingGrabDto[]; next: string | null }> {
    const noted = await this.prisma.findMissingAttempt.findMany({
      // Its own grabs: a failed download put first in turn points at one
      // it may not have sent (grabbed by hand, say).
      where: { handoffId: { not: null }, outcome: 'grabbed' },
      select: { handoffId: true },
    });
    const mine = mineWhere(
      noted.map((row) => row.handoffId).filter((id): id is string => !!id),
    );
    const found: DownloadHandoff[] = [];
    let cursor = after;
    let scanned = 0;
    // Read in batches and kept by what each turned out to be, as the page
    // sorts them, so a filter's pages hold exactly what it shows.
    for (;;) {
      const batch = await this.prisma.downloadHandoff.findMany({
        where: mine,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: GRAB_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of batch) {
        cursor = row.id;
        if (inGrabFilter(row, filter)) {
          found.push(row);
          if (found.length === GRABS_SHOWN) {
            return { grabs: await this.toGrabDtos(found), next: row.id };
          }
        }
      }
      scanned += batch.length;
      if (batch.length < GRAB_BATCH) {
        return { grabs: await this.toGrabDtos(found), next: null };
      }
      if (scanned >= GRAB_SCAN_LIMIT) {
        // Stops reading for this page; Show more carries on from here.
        return { grabs: await this.toGrabDtos(found), next: cursor };
      }
    }
  }

  /** Downloads as the page shows them, with their scenes' pictures. */
  private async toGrabDtos(
    rows: DownloadHandoff[],
  ): Promise<FindMissingGrabDto[]> {
    const sceneIds = [
      ...new Set(
        rows.flatMap((row) =>
          [row.sceneId, row.actualSceneId].filter((id): id is string => !!id),
        ),
      ),
    ];
    const known =
      sceneIds.length > 0
        ? await this.prisma.sceneIndex.findMany({
            where: { stashId: { in: sceneIds } },
            select: {
              stashId: true,
              title: true,
              imageUrl: true,
              studioName: true,
              releaseDate: true,
            },
          })
        : [];
    const scenes = new Map(known.map((scene) => [scene.stashId, scene]));
    // A scene from another catalog isn't in the index: its title is the
    // one its search noted.
    const unknown = sceneIds.filter((id) => !scenes.has(id));
    const noted =
      unknown.length > 0
        ? await this.prisma.findMissingAttempt.findMany({
            where: { sceneId: { in: unknown } },
            select: { sceneId: true, title: true },
          })
        : [];
    const notedTitle = new Map(noted.map((row) => [row.sceneId, row.title]));
    // Downloads for a scene from another catalog (FansDB, say) name it,
    // so its links open it there: checked against that catalog, the scene
    // it really is is from there too.
    const instance = await this.catalog
      .getInstanceCatalogProvider()
      .then((provider) => provider.providerKey as string)
      .catch(() => null);
    const picture = (
      id: string | null,
      fallbackTitle: string | null,
      provider: string | null,
    ): FindMissingPictureDto | null => {
      if (!id) {
        return null;
      }
      const scene = scenes.get(id);
      return {
        sceneId: id,
        title:
          scene?.title ?? notedTitle.get(id) ?? fallbackTitle ?? `Scene ${id}`,
        imageUrl: scene?.imageUrl
          ? withStashImageSize(scene.imageUrl, 600)
          : null,
        studio: scene?.studioName ?? null,
        releaseDate: scene?.releaseDate ?? null,
        ...(provider && provider !== instance
          ? { provider: provider as CatalogProviderKey }
          : {}),
      };
    };
    return rows.map((row) => {
      const state = grabStateOf(row);
      return {
        id: row.id,
        wanted: picture(row.sceneId, null, row.provider),
        releaseTitle: row.releaseTitle,
        state,
        detail:
          state === 'failed' || state === 'ignored'
            ? row.error
            : row.verdictDetail,
        actual:
          state === 'wrong-scene'
            ? picture(row.actualSceneId, row.actualTitle, row.provider)
            : null,
        // The file that came in, once Stash has it (and it wasn't deleted).
        arrivedImageUrl:
          row.stashSceneId && row.reviewAnswer !== 'wrong-delete'
            ? libraryScreenshot(row.stashSceneId)
            : null,
        stashSceneId:
          row.reviewAnswer === 'wrong-delete' ? null : row.stashSceneId,
        needsCheck: grabNeedsCheck(row),
        grabbedAt: row.createdAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
      };
    });
  }

  /**
   * Downloads on their way for wanted scenes: its own, and any other
   * grabbed for a wanted scene (counted by the scene too, so one whose
   * record couldn't be written still counts).
   */
  private async onTheWay(): Promise<number> {
    const [grabbed, wantedIds] = await Promise.all([
      this.prisma.findMissingAttempt.findMany({
        where: { outcome: 'grabbed', handoffId: { not: null } },
        select: { handoffId: true },
      }),
      this.wantedIds(),
    ]);
    const ids = grabbed
      .map((row) => row.handoffId)
      .filter((id): id is string => !!id);
    return this.prisma.downloadHandoff.count({
      where: {
        status: { in: OPEN_HANDOFF_STATUSES },
        OR: [
          // Its own, kept on the download: counted whatever became of the
          // scene, and whether or not its attempt was written down.
          { requestedBy: FIND_MISSING },
          { id: { in: ids } },
          {
            sceneId: { in: wantedIds },
            replacesStashSceneId: null,
            source: { not: MANUAL_HANDOFF_SOURCE },
          },
        ],
      },
    });
  }
}

/** Its downloads: marked as its own, or noted against a search. */
function mineWhere(handoffIds: string[]) {
  return {
    OR: [{ requestedBy: FIND_MISSING }, { id: { in: handoffIds } }],
  };
}

/** Another scene, by the check (unless you said Right) or by you. */
export const WRONG_SCENE = {
  OR: [
    { verdict: 'different', reviewAnswer: { not: 'right' } },
    { verdict: 'different', reviewAnswer: null },
    { reviewAnswer: { in: ['wrong', 'wrong-delete'] } },
  ],
};

/**
 * Not another scene: the opposite of WRONG_SCENE, spelled out. (A NOT over
 * it would also leave out rows with no answer: in SQL, a null answer is
 * neither in nor out of a list.)
 */
export const NOT_WRONG_SCENE = {
  AND: [
    {
      OR: [
        { verdict: null },
        { verdict: { not: 'different' } },
        { reviewAnswer: 'right' },
      ],
    },
    {
      OR: [
        { reviewAnswer: null },
        { reviewAnswer: { notIn: ['wrong', 'wrong-delete'] } },
      ],
    },
  ],
};

/** Waiting for you to look at it on Downloads. */
const TO_CHECK = {
  status: 'imported',
  reviewedAt: null,
  verdict: { in: ['different', 'held', 'unconfirmed'] },
};

/** The size rule in words. */
function sizeRule(limits: MissingSizeLimits): string {
  const min = limits.minGb ?? null;
  const max = limits.maxGb ?? null;
  if (min === null && max === null) {
    return 'any size';
  }
  if (min !== null && max !== null) {
    return `${min}–${max} GB`;
  }
  return min !== null ? `at least ${min} GB` : `at most ${max} GB`;
}

/** Why nothing was taken, in a line. */
function noMatchDetail(
  releases: MatchedProwlarrRelease[],
  leaveOut: (release: MatchedProwlarrRelease) => boolean,
  limits: MissingReleaseRules,
): string {
  if (releases.length === 0) {
    return 'Nothing found.';
  }
  const sure = releases.filter(
    (release) =>
      release.match?.strength === 'strong' &&
      release.protocol === 'usenet' &&
      !release.failedBefore &&
      !isPack(release.title) &&
      !leaveOut(release),
  );
  const head = `No sure match on usenet (${releases.length} found`;
  if (sure.length === 0) {
    const strong = releases.filter(
      (release) => release.match?.strength === 'strong',
    ).length;
    return `${head}, ${strong} naming the scene${strong > 0 ? ', but packs, failed, skipped or not on usenet' : ''}).`;
  }
  const sized = sure.filter((release) => withinSize(release, limits));
  const rule = limits.quality;
  if (sized.length > 0 && rule?.mode === 'profile') {
    // Within the sizes, but no quality the profile allows.
    const found = [
      ...new Set(
        sized.map(
          (release) => releaseResolution(release.title) ?? 'not marked',
        ),
      ),
    ];
    const allowed = rule.allowed.map((value) => value ?? 'not marked');
    return `${head}, ${sized.length} sure, but none at a quality “${rule.name}” allows (${allowed.join(', ') || 'none'}): ${found.join(', ')}).`;
  }
  // Every sure match fell outside the size limits.
  const sizes = sure
    .map((release) => gbOf(release.size))
    .filter((value): value is number => value !== null)
    .map((value) => `${value.toFixed(1)} GB`);
  return `${head}, ${sure.length} sure, but none within ${sizeRule(limits)}${sizes.length > 0 ? `: ${[...new Set(sizes)].join(', ')}` : ', and their size isn’t known'}).`;
}

/**
 * Newest first, then by id: the same order the newest-download check reads
 * them in, so two sent at the same moment are taken the same way by both.
 */
function newestDownloadFirst(
  a: { id: string; createdAt: Date },
  b: { id: string; createdAt: Date },
): number {
  return (
    b.createdAt.getTime() - a.createdAt.getTime() ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

/** Due a search: no download on its way for it, and its wait over. */
function isDue(scene: PlannedScene, now: number): boolean {
  return !scene.busy && scene.retryAt <= now;
}

/**
 * The order due scenes are searched in, and listed in: a failed download's
 * scene first (it was waiting for that download), then never searched, then
 * the longest due.
 */
function dueRank(scene: PlannedScene): number {
  return scene.retryFirst ? scene.retryAt - RETRY_FIRST_LEAD : scene.retryAt;
}

/** Ahead of any time a scene can be due at. */
const RETRY_FIRST_LEAD = 1e15;

function pictureOf(scene: PlannedScene): FindMissingPictureDto {
  return {
    sceneId: scene.sceneId,
    title: scene.title,
    imageUrl: scene.imageUrl ? withStashImageSize(scene.imageUrl, 600) : null,
    studio: scene.studio,
    releaseDate: scene.releaseDate,
    ...(scene.provider ? { provider: scene.provider } : {}),
  };
}

/** A stored quality mode; anything else reads as "any". */
function qualityModeOf(value: string | null | undefined): QualityMode {
  return (QUALITY_MODES as readonly string[]).includes(value ?? '')
    ? (value as QualityMode)
    : 'any';
}
