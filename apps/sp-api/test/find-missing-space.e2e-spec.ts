import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import {
  NOT_WRONG_SCENE,
  WRONG_SCENE,
} from '../src/find-missing/find-missing.service';

/**
 * Find missing's wrong-scene filters, run in a real Postgres: SQL's nulls
 * are what they're about (an unanswered grab must count as not wrong).
 * Only touches rows of its own, so it can share the database.
 */
describe('Find missing: wrong-scene filters (Postgres)', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg(
      new Pool({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const ours = { nzoId: { startsWith: 'e2e-find-missing-' } };
  const verdicts = [null, 'confirmed', 'different', 'held', 'unconfirmed'];
  const answers = [null, 'right', 'wrong', 'wrong-delete'];

  beforeAll(async () => {
    await prisma.downloadHandoff.deleteMany({ where: ours });
    let n = 0;
    for (const verdict of verdicts) {
      for (const reviewAnswer of answers) {
        await prisma.downloadHandoff.create({
          data: {
            nzoId: `e2e-find-missing-${(n += 1)}`,
            releaseTitle: `${verdict}/${reviewAnswer}`,
            status: 'imported',
            verdict,
            reviewAnswer,
            releaseSize: 1,
          },
        });
      }
    }
  });

  afterAll(async () => {
    await prisma.downloadHandoff.deleteMany({ where: ours });
    await prisma.$disconnect();
  });

  const titles = async (where: object) =>
    (
      await prisma.downloadHandoff.findMany({
        where: { AND: [ours, where] },
        select: { releaseTitle: true },
      })
    )
      .map((row) => row.releaseTitle)
      .sort();

  it('counts a confirmed grab nobody answered as not wrong', async () => {
    const added = await prisma.downloadHandoff.aggregate({
      where: {
        AND: [
          ours,
          { verdict: 'confirmed', reviewAnswer: null },
          NOT_WRONG_SCENE,
        ],
      },
      _sum: { releaseSize: true },
    });
    expect(added._sum.releaseSize).toBe(1);
  });

  it('splits every grab into wrong or not wrong, never both or neither', async () => {
    const wrong = await titles(WRONG_SCENE);
    const notWrong = await titles(NOT_WRONG_SCENE);
    expect(wrong.filter((title) => notWrong.includes(title))).toEqual([]);
    expect(wrong.length + notWrong.length).toBe(
      verdicts.length * answers.length,
    );
    expect(notWrong).toEqual(
      [
        'confirmed/null',
        'confirmed/right',
        'different/right',
        'held/null',
        'held/right',
        'null/null',
        'null/right',
        'unconfirmed/null',
        'unconfirmed/right',
      ].sort(),
    );
  });
});
