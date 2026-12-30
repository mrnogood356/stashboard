import { describe, expect, it } from 'vitest';
import { FeedMemory } from './feed-memory';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('FeedMemory', () => {
  it('remembers scenes seen for a week, and forgets older ones', () => {
    const day = 24 * 3600_000;
    let now = 10 * day;
    const storage = memoryStorage();
    const memory = new FeedMemory(storage, () => now);
    memory.markSeen('a');
    now += 8 * day;
    memory.markSeen('b');

    const later = new FeedMemory(storage, () => now);
    expect(later.isSeen('a')).toBe(false);
    expect(later.isSeen('b')).toBe(true);
  });

  it('hides scenes until shown again, one or all', () => {
    const storage = memoryStorage();
    const memory = new FeedMemory(storage);
    memory.hide('a');
    memory.hide('b');
    expect(new FeedMemory(storage).hiddenCount).toBe(2);

    memory.unhide('a');
    expect(new FeedMemory(storage).isHidden('a')).toBe(false);
    expect(new FeedMemory(storage).isHidden('b')).toBe(true);
    memory.unhideAll();
    expect(new FeedMemory(storage).hiddenCount).toBe(0);
  });

  it('forgets what it cannot read, and carries on when storage is full', () => {
    const storage = memoryStorage({ 'stashboard.feedSeen': '{oops', 'stashboard.feedHidden': '7' });
    const memory = new FeedMemory(storage);
    expect(memory.hiddenCount).toBe(0);

    const full = new FeedMemory({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    full.hide('a');
    expect(full.isHidden('a')).toBe(true);
  });
});
