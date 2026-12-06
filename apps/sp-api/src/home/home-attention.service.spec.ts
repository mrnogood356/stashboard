import { Logger } from '@nestjs/common';
import { SceneLifecycle } from '@prisma/client';
import { OrganizerService } from '../organizer/organizer.service';
import { LocalLibraryService } from '../playback/local-library.service';
import { PrismaService } from '../prisma/prisma.service';
import { HomeAttentionService } from './home-attention.service';

describe('HomeAttentionService', () => {
  let groupBy: jest.Mock;
  let proposalCount: jest.Mock;
  let fixCounts: jest.Mock;
  let handoffs: jest.Mock;
  let attempts: jest.Mock;
  let sceneCount: jest.Mock;
  let service: HomeAttentionService;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    groupBy = jest.fn().mockResolvedValue([
      { computedLifecycle: SceneLifecycle.FAILED, _count: { _all: 3 } },
      { computedLifecycle: SceneLifecycle.IMPORT_PENDING, _count: { _all: 2 } },
    ]);
    proposalCount = jest.fn().mockResolvedValue(2);
    fixCounts = jest
      .fn()
      .mockResolvedValue({ unmatched: 7, untagged: 1, unorganized: 4 });
    handoffs = jest.fn().mockResolvedValue([]);
    attempts = jest.fn().mockResolvedValue([]);
    sceneCount = jest.fn().mockResolvedValue(0);
    service = new HomeAttentionService(
      {
        sceneIndex: { groupBy, count: sceneCount },
        downloadHandoff: { findMany: handoffs },
        findMissingAttempt: { findMany: attempts },
      } as unknown as PrismaService,
      { proposalCount } as unknown as OrganizerService,
      { fixCounts } as unknown as LocalLibraryService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns every count', async () => {
    await expect(service.getAttention()).resolves.toEqual({
      wrongScene: 0,
      grabOrSkip: 0,
      matchesToCheck: 2,
      failed: 3,
      waitingForImport: 2,
      unmatched: 7,
    });
    expect(groupBy).toHaveBeenCalledWith({
      by: ['computedLifecycle'],
      where: {
        computedLifecycle: {
          in: [SceneLifecycle.FAILED, SceneLifecycle.IMPORT_PENDING],
        },
      },
      _count: { _all: true },
    });
  });

  it('counts zero for a lifecycle with no scenes', async () => {
    groupBy.mockResolvedValue([]);

    await expect(service.getAttention()).resolves.toMatchObject({
      failed: 0,
      waitingForImport: 0,
    });
  });

  it('gives null for each source that is down, keeping the others', async () => {
    groupBy.mockRejectedValue(new Error('db down'));
    proposalCount.mockRejectedValue(new Error('organizer broke'));

    await expect(service.getAttention()).resolves.toEqual({
      wrongScene: 0,
      grabOrSkip: 0,
      matchesToCheck: null,
      failed: null,
      waitingForImport: null,
      unmatched: 7,
    });
  });

  it('gives null unmatched when Stash cannot be reached', async () => {
    fixCounts.mockRejectedValue(new Error('stash down'));

    await expect(service.getAttention()).resolves.toEqual({
      wrongScene: 0,
      grabOrSkip: 0,
      matchesToCheck: 2,
      failed: 3,
      waitingForImport: 2,
      unmatched: null,
    });
  });

  describe('To do counts', () => {
    const handoff = (overrides: Record<string, unknown> = {}) => ({
      id: 'h1',
      status: 'imported',
      source: 'stashboard',
      sceneId: 's1',
      stashSceneId: '41',
      verdict: 'different',
      reviewedAt: null,
      replacesStashSceneId: null,
      ...overrides,
    });

    it('counts each kind the page lists', async () => {
      handoffs.mockResolvedValue([
        handoff(),
        handoff({ id: 'h2', verdict: 'held' }),
        // Added in SABnzbd by hand: not checked against a scene.
        handoff({ id: 'h3', source: 'sabnzbd-manual' }),
        // A better copy that took the old copy's place: looked at there.
        handoff({ id: 'h4', replacesStashSceneId: '41' }),
      ]);
      attempts.mockResolvedValue([{ sceneId: 's7' }, { sceneId: 's8' }]);
      sceneCount.mockResolvedValue(1);

      await expect(service.getTodoCounts()).resolves.toEqual({
        wrongScene: 2,
        grabOrSkip: 1,
        checkMatch: 2,
        stuck: 3,
      });
      expect(attempts).toHaveBeenCalledWith({
        where: { outcome: 'found' },
        select: { sceneId: true },
      });
      // A match only counts while its scene is still wanted.
      expect(sceneCount).toHaveBeenCalledWith({
        where: {
          stashId: { in: ['s7', 's8'] },
          computedLifecycle: {
            in: [SceneLifecycle.REQUESTED, SceneLifecycle.FAILED],
          },
        },
      });
    });

    it('counts no matches to grab without asking about scenes', async () => {
      await expect(service.getTodoCounts()).resolves.toMatchObject({
        grabOrSkip: 0,
      });
      expect(sceneCount).not.toHaveBeenCalled();
    });

    it('gives null for a kind whose source is down, keeping the others', async () => {
      handoffs.mockRejectedValue(new Error('db down'));

      await expect(service.getTodoCounts()).resolves.toEqual({
        wrongScene: null,
        grabOrSkip: 0,
        checkMatch: 2,
        stuck: 3,
      });
    });
  });
});
