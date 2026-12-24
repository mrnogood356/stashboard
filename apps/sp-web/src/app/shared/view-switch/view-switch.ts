/** How a list is shown: picture cards, wide rows, or a dense table. */
export type ListView = 'grid' | 'list' | 'compact';

export const LIST_VIEWS: ReadonlyArray<{ id: ListView; label: string; icon: string }> = [
  { id: 'grid', label: 'Grid', icon: 'pi pi-th-large' },
  { id: 'list', label: 'List', icon: 'pi pi-bars' },
  { id: 'compact', label: 'Compact', icon: 'pi pi-align-justify' },
];

const STORAGE_PREFIX = 'stashboard.listView.';

function isListView(value: unknown): value is ListView {
  return value === 'grid' || value === 'list' || value === 'compact';
}

/** The view last picked on this page, or `fallback`. */
export function readListView(page: string, fallback: ListView = 'grid'): ListView {
  try {
    const stored = localStorage.getItem(STORAGE_PREFIX + page);
    return isListView(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

/** Remembers the view for next time; a browser that won't store it just forgets. */
export function saveListView(page: string, view: ListView): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + page, view);
  } catch {
    // Private mode or storage full: the pick holds for this visit only.
  }
}
