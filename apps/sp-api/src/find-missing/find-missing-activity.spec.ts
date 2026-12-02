import { grabNeedsCheck, grabStateOf } from './find-missing-activity';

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
