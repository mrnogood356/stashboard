/** Scenes swiped past lately: shown after the rest, for a while. */
const SEEN_KEY = 'stashboard.feedSeen';
/** Scenes marked Not interested: left out of the feed. */
const HIDDEN_KEY = 'stashboard.feedHidden';
const SEEN_FOR_MS = 7 * 24 * 3600_000;
const SEEN_MAX = 500;
const HIDDEN_MAX = 2000;

/**
 * What the feed remembers on this device: scenes seen lately (put last) and
 * ones you're not interested in (left out). Unreadable storage forgets.
 */
export class FeedMemory {
  private seen = new Map<string, number>();
  private hidden = new Set<string>();

  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
    private readonly now: () => number = Date.now,
  ) {
    const cutoff = this.now() - SEEN_FOR_MS;
    for (const [id, at] of read<Array<[string, number]>>(this.storage, SEEN_KEY, [])) {
      if (typeof id === 'string' && typeof at === 'number' && at > cutoff) {
        this.seen.set(id, at);
      }
    }
    for (const id of read<string[]>(this.storage, HIDDEN_KEY, [])) {
      if (typeof id === 'string') {
        this.hidden.add(id);
      }
    }
  }

  isSeen(id: string): boolean {
    return this.seen.has(id);
  }

  isHidden(id: string): boolean {
    return this.hidden.has(id);
  }

  get hiddenCount(): number {
    return this.hidden.size;
  }

  markSeen(id: string): void {
    this.seen.delete(id);
    this.seen.set(id, this.now());
    // Oldest first: the ones past the limit go.
    while (this.seen.size > SEEN_MAX) {
      this.seen.delete(this.seen.keys().next().value as string);
    }
    write(this.storage, SEEN_KEY, [...this.seen]);
  }

  hide(id: string): void {
    this.hidden.delete(id);
    this.hidden.add(id);
    while (this.hidden.size > HIDDEN_MAX) {
      this.hidden.delete(this.hidden.values().next().value as string);
    }
    write(this.storage, HIDDEN_KEY, [...this.hidden]);
  }

  unhide(id: string): void {
    if (this.hidden.delete(id)) {
      write(this.storage, HIDDEN_KEY, [...this.hidden]);
    }
  }

  unhideAll(): void {
    this.hidden.clear();
    write(this.storage, HIDDEN_KEY, []);
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read<T>(storage: Pick<Storage, 'getItem'> | null, key: string, fallback: T): T {
  try {
    const raw = storage?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(storage: Pick<Storage, 'setItem'> | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked: remembered until the page closes only.
  }
}
