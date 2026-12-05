import { Injectable, Logger } from '@nestjs/common';
import { SceneLifecycle } from '@prisma/client';
import { OrganizerService } from '../organizer/organizer.service';
import { LocalLibraryService } from '../playback/local-library.service';
import { PrismaService } from '../prisma/prisma.service';
import { needsReview } from '../download-handoff/download-processing.service';
import { HomeAttentionDto, TodoCountsDto } from './dto/home-attention.dto';

/** Wanted scenes Find missing searches for; a match for any other is stale. */
const WANTED: SceneLifecycle[] = [
  SceneLifecycle.REQUESTED,
  SceneLifecycle.FAILED,
];

/** Cheap counts of what needs the user, for the "Needs you" card on Home. */
@Injectable()
export class HomeAttentionService {
  private readonly logger = new Logger(HomeAttentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly organizer: OrganizerService,
    private readonly library: LocalLibraryService,
  ) {}

  async getAttention(): Promise<HomeAttentionDto> {
    const [wrongScene, grabOrSkip, matchesToCheck, lifecycle, unmatched] =
      await Promise.all([
        this.soft('downloads to check', () => this.wrongScenes()),
        this.soft('matches to grab', () => this.matchesToGrab()),
        this.soft('matches to check', () => this.matchesToCheck()),
        this.soft('downloads', () => this.lifecycleCounts()),
        this.soft('unmatched scenes', () =>
          this.library.fixCounts().then((counts) => counts.unmatched),
        ),
      ]);
    return {
      wrongScene,
      grabOrSkip,
      matchesToCheck,
      failed: lifecycle?.failed ?? null,
      waitingForImport: lifecycle?.waitingForImport ?? null,
      unmatched,
    };
  }

  /**
   * What To do lists, counted cheaply for its badge: each kind is the same
   * list the page shows, and null when its source can't be read.
   */
  async getTodoCounts(): Promise<TodoCountsDto> {
    const [wrongScene, grabOrSkip, checkMatch, lifecycle] = await Promise.all([
      this.soft('downloads to check', () => this.wrongScenes()),
      this.soft('matches to grab', () => this.matchesToGrab()),
      this.soft('matches to check', () => this.matchesToCheck()),
      this.soft('downloads', () => this.lifecycleCounts()),
    ]);
    return {
      wrongScene,
      grabOrSkip,
      checkMatch,
      stuck: lifecycle?.failed ?? null,
    };
  }

  /** Downloads that may be the wrong scene, not looked at yet. */
  private async wrongScenes(): Promise<number> {
    const rows = await this.prisma.downloadHandoff.findMany({
      where: {
        status: 'imported',
        clearedAt: null,
        reviewedAt: null,
        verdict: { in: ['different', 'held', 'unconfirmed'] },
        sceneId: { not: null },
        stashSceneId: { not: null },
      },
    });
    return rows.filter(needsReview).length;
  }

  /** Sure matches Find missing found, for scenes still wanted. */
  private async matchesToGrab(): Promise<number> {
    const found = await this.prisma.findMissingAttempt.findMany({
      where: { outcome: 'found' },
      select: { sceneId: true },
    });
    if (found.length === 0) {
      return 0;
    }
    return this.prisma.sceneIndex.count({
      where: {
        stashId: { in: found.map((row) => row.sceneId) },
        computedLifecycle: { in: WANTED },
      },
    });
  }

  private matchesToCheck(): Promise<number> {
    return this.organizer.proposalCount();
  }

  private async lifecycleCounts(): Promise<{
    failed: number;
    waitingForImport: number;
  }> {
    const groups = await this.prisma.sceneIndex.groupBy({
      by: ['computedLifecycle'],
      where: {
        computedLifecycle: {
          in: [SceneLifecycle.FAILED, SceneLifecycle.IMPORT_PENDING],
        },
      },
      _count: { _all: true },
    });
    const count = (lifecycle: SceneLifecycle): number =>
      groups.find((group) => group.computedLifecycle === lifecycle)?._count
        ._all ?? 0;
    return {
      failed: count(SceneLifecycle.FAILED),
      waitingForImport: count(SceneLifecycle.IMPORT_PENDING),
    };
  }

  private async soft<T>(
    label: string,
    load: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      this.logger.warn(
        `Could not count ${label}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
