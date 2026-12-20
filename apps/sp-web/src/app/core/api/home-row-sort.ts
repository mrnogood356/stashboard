import { SceneFeedSort, SortDirection } from './discover.types';
import { HomeRailConfig, HomeRowSort } from './home.types';

/** The order a row picked in Customize Home; null keeps the row's own. */
export function chosenRowSort(row: HomeRailConfig): HomeRowSort | null {
  const sort = row.display?.sort ?? null;
  return sort === 'OWN' ? null : sort;
}

/** The catalog feed's sort for a chosen order; null keeps the row's own. */
export function catalogSortFor(
  sort: HomeRowSort | null,
): { sort: SceneFeedSort; direction: SortDirection } | null {
  switch (sort) {
    case 'RELEASED_NEW':
      return { sort: 'DATE', direction: 'DESC' };
    case 'RELEASED_OLD':
      return { sort: 'DATE', direction: 'ASC' };
    case 'TRENDING':
      return { sort: 'TRENDING', direction: 'DESC' };
    case 'ADDED':
      return { sort: 'CREATED_AT', direction: 'DESC' };
    case 'UPDATED':
      return { sort: 'UPDATED_AT', direction: 'DESC' };
    case 'TITLE':
      return { sort: 'TITLE', direction: 'ASC' };
    default:
      return null;
  }
}

/** The Library page's sort for a chosen order; null keeps the row's own. */
export function librarySortFor(
  sort: HomeRowSort | null,
): { sort: string; direction: SortDirection } | null {
  switch (sort) {
    case 'ADDED':
      return { sort: 'CREATED_AT', direction: 'DESC' };
    case 'UPDATED':
      return { sort: 'UPDATED_AT', direction: 'DESC' };
    case 'RELEASED_NEW':
      return { sort: 'RELEASE_DATE', direction: 'DESC' };
    case 'RELEASED_OLD':
      return { sort: 'RELEASE_DATE', direction: 'ASC' };
    case 'TITLE':
      return { sort: 'TITLE', direction: 'ASC' };
    default:
      return null;
  }
}

/** The wanted list's sort for a chosen order; null keeps its own. */
export function wantedSortFor(sort: HomeRowSort | null): string | null {
  switch (sort) {
    case 'ADDED':
      return 'requested-desc';
    case 'RELEASED_NEW':
      return 'released-desc';
    case 'RELEASED_OLD':
      return 'released-asc';
    case 'TITLE':
      return 'title';
    default:
      return null;
  }
}
