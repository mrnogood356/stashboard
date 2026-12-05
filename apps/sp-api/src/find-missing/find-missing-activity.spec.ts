import {
  grabNeedsCheck,
  grabStateOf,
  inGrabFilter,
} from './find-missing-activity';

const row = (overrides: Record<string, unknown> = {}) => ({
  status: 'imported',
  verdict: 'confirmed',
  reviewAnswer: null,
  reviewedAt: null,
  ...overrides,
});

describe('grabStateOf', () => {
  it.each([
    [{ status: 'sent', verdict: null }, 'on-the-way'],
    [{ status: 'completed', verdict: null }, 'on-the-way'],
    [{ status: 'failed', verdict: null }, 'failed'],
    [{ status: 'ignored', verdict: null }, 'ignored'],
    [{}, 'linked'],
    [{ verdict: 'different' }, 'wrong-scene'],
    [{ verdict: 'held' }, 'held'],
    [{ verdict: 'unconfirmed' }, 'unconfirmed'],
    // Your answer wins over the check's.
    [
      { verdict: 'different', reviewAnswer: 'right', reviewedAt: new Date() },
      'linked',
    ],
    [
      { verdict: 'unconfirmed', reviewAnswer: 'wrong', reviewedAt: new Date() },
      'wrong-scene',
    ],
    // A delete still being finished already counts as wrong.
    [{ verdict: 'held', reviewAnswer: 'wrong-delete' }, 'wrong-scene'],
  ])('%j is %s', (overrides, state) => {
    expect(grabStateOf(row(overrides) as never)).toBe(state);
  });
});

describe('grabNeedsCheck', () => {
  it('is true only for an unanswered doubtful download that came in', () => {
    expect(grabNeedsCheck(row({ verdict: 'held' }) as never)).toBe(true);
    expect(
      grabNeedsCheck(row({ verdict: 'held', reviewedAt: new Date() }) as never),
    ).toBe(false);
    expect(grabNeedsCheck(row() as never)).toBe(false);
    expect(
      grabNeedsCheck(row({ status: 'sent', verdict: 'held' }) as never),
    ).toBe(false);
  });
});

describe('inGrabFilter', () => {
  it('sorts downloads as the page does', () => {
    const held = row({ verdict: 'held' }) as never;
    expect(inGrabFilter(held, 'look')).toBe(true);
    expect(inGrabFilter(held, 'linked')).toBe(false);
    expect(inGrabFilter(held, 'all')).toBe(true);
    const wrong = row({ verdict: 'different' }) as never;
    // Another scene, not yet answered: wrong, and still to look at.
    expect(inGrabFilter(wrong, 'wrong-scene')).toBe(true);
    expect(inGrabFilter(wrong, 'look')).toBe(true);
    expect(inGrabFilter(row({ status: 'ignored' }) as never, 'failed')).toBe(
      true,
    );
    expect(inGrabFilter(row() as never, 'linked')).toBe(true);
  });

  it('leaves an answered wrong scene out of Wrong scene, under All', () => {
    for (const answer of ['wrong', 'wrong-delete']) {
      const answered = row({
        verdict: 'different',
        reviewAnswer: answer,
        reviewedAt: new Date(),
      }) as never;
      expect(inGrabFilter(answered, 'wrong-scene')).toBe(false);
      expect(inGrabFilter(answered, 'all')).toBe(true);
    }
  });
});
