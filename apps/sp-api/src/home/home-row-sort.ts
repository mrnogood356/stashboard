import { HomeRailKey, HomeRailSource } from '@prisma/client';
import type { AcquisitionSort } from '../acquisition/dto/acquisition-scenes-query.dto';
import type {
  LibrarySceneSort,
  LibrarySortDirection,
} from '../library/dto/library-scenes-query.dto';
import type {
  SceneFeedSort,
  SortDirection,
} from '../scenes/dto/scenes-query.dto';
import type { HomeRailItemDto } from './dto/home-rail-content.dto';

/**
 * How a Home row orders its scenes. OWN is the row's own order (download
 * status, most played, shuffled…); the rest mean the same on every row.
 */
export const HOME_ROW_SORT_VALUES = [
  'OWN',
  'ADDED',
  'UPDATED',
  'RELEASED_NEW',
  'RELEASED_OLD',
  'TITLE',
  'TRENDING',
] as const;
export type HomeRowSort = (typeof HOME_ROW_SORT_VALUES)[number];

export interface HomeRowSortOption {
  value: HomeRowSort;
  label: string;
}

export interface HomeRowSortChoices {
  options: HomeRowSortOption[];
  /** What the row uses until you pick something else. */
  defaultSort: HomeRowSort;
}

interface RowLike {
  key: HomeRailKey | null;
  source: string;
  config: { sort: string; direction: string };
}

const RELEASED_NEW: HomeRowSortOption = {
  value: 'RELEASED_NEW',
  label: 'Newest release',
};
const RELEASED_OLD: HomeRowSortOption = {
  value: 'RELEASED_OLD',
  label: 'Oldest release',
};
const TITLE: HomeRowSortOption = { value: 'TITLE', label: 'Title A–Z' };

/** The order a picked row's scenes come in when nothing else is chosen. */
const OWN_ORDER_LABEL: Partial<Record<HomeRailKey, string>> = {
  [HomeRailKey.UNWATCHED_LIBRARY]: 'Recently added',
  [HomeRailKey.MOST_PLAYED_LIBRARY]: 'Most played',
  [HomeRailKey.CONTINUE_WATCHING]: 'Last watched',
  [HomeRailKey.REDISCOVER]: 'Shuffled',
  [HomeRailKey.TOP_RATED]: 'Highest rated',
  [HomeRailKey.QUICK_PICKS]: 'Shuffled',
  [HomeRailKey.LIBRARY_4K]: 'Recently added',
  [HomeRailKey.COMING_SOON]: 'Soonest first',
  [HomeRailKey.YOU_MAY_ENJOY]: 'Best match',
  [HomeRailKey.FOLLOWING]: 'Newest found',
};

/** Rows whose scenes come from the library index by its sort. */
function isLibraryRow(row: RowLike): boolean {
  return (
    row.source === HomeRailSource.STASH &&
    (row.key === null || row.key === HomeRailKey.RECENTLY_ADDED_LIBRARY)
  );
}

/** Rows the web loads from the catalog's scene feed by its sort. */
function isCatalogRow(row: RowLike): boolean {
  return row.source === HomeRailSource.STASHDB;
}

/** The sorts a row can use, and the one it uses on its own. */
export function rowSortChoices(row: RowLike): HomeRowSortChoices {
  if (row.key === HomeRailKey.STILL_WAITING) {
    return {
      options: [
        { value: 'OWN', label: 'Download status' },
        { value: 'ADDED', label: 'Recently added' },
        RELEASED_NEW,
        RELEASED_OLD,
        TITLE,
      ],
      defaultSort: 'OWN',
    };
  }
  if (isLibraryRow(row)) {
    return withConfigDefault(
      [
        { value: 'ADDED', label: 'Recently added' },
        { value: 'UPDATED', label: 'Recently changed' },
        RELEASED_NEW,
        RELEASED_OLD,
        TITLE,
      ],
      librarySortOf(row.config),
    );
  }
  if (isCatalogRow(row)) {
    return withConfigDefault(
      [
        RELEASED_NEW,
        RELEASED_OLD,
        { value: 'TRENDING', label: 'Trending' },
        { value: 'ADDED', label: 'Recently added to the catalog' },
        { value: 'UPDATED', label: 'Recently changed' },
        TITLE,
      ],
      catalogSortOf(row.config),
    );
  }
  return {
    options: [
      {
        value: 'OWN',
        label: (row.key && OWN_ORDER_LABEL[row.key]) ?? 'The row’s own order',
      },
      RELEASED_NEW,
      RELEASED_OLD,
      TITLE,
    ],
    defaultSort: 'OWN',
  };
}

/** A row's options, led by its own order when no option matches it. */
function withConfigDefault(
  options: HomeRowSortOption[],
  matched: HomeRowSort | null,
): HomeRowSortChoices {
  if (matched) {
    return { options, defaultSort: matched };
  }
  return {
    options: [{ value: 'OWN', label: 'The row’s own order' }, ...options],
    defaultSort: 'OWN',
  };
}

function librarySortOf(config: RowLike['config']): HomeRowSort | null {
  const key = `${config.sort} ${config.direction}`;
  switch (key) {
    case 'CREATED_AT DESC':
      return 'ADDED';
    case 'UPDATED_AT DESC':
      return 'UPDATED';
    case 'RELEASE_DATE DESC':
      return 'RELEASED_NEW';
    case 'RELEASE_DATE ASC':
      return 'RELEASED_OLD';
    case 'TITLE ASC':
      return 'TITLE';
    default:
      return null;
  }
}

function catalogSortOf(config: RowLike['config']): HomeRowSort | null {
  const key = `${config.sort} ${config.direction}`;
  switch (key) {
    // The Trending choice is most trending first; the other way round is
    // the row's own order.
    case 'TRENDING DESC':
      return 'TRENDING';
    case 'DATE DESC':
      return 'RELEASED_NEW';
    case 'DATE ASC':
      return 'RELEASED_OLD';
    case 'CREATED_AT DESC':
      return 'ADDED';
    case 'UPDATED_AT DESC':
      return 'UPDATED';
    case 'TITLE ASC':
      return 'TITLE';
    default:
      return null;
  }
}

/** The library index sort for a chosen order; null keeps the row's own. */
export function librarySortFor(
  sort: HomeRowSort | null,
): { sort: LibrarySceneSort; direction: LibrarySortDirection } | null {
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

/** The catalog feed sort for a chosen order; null keeps the row's own. */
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

/** The wanted list's sort for a chosen order. */
export function wantedSortFor(sort: HomeRowSort | null): AcquisitionSort {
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
      return 'status';
  }
}

/**
 * A picked row's scenes put in the chosen order. The row still picks the
 * same scenes (most played, shuffled…); this only changes their order.
 */
export function reorderPicked(
  items: HomeRailItemDto[],
  sort: HomeRowSort | null,
): HomeRailItemDto[] {
  const byRelease =
    (direction: 1 | -1) => (a: HomeRailItemDto, b: HomeRailItemDto) => {
      // Scenes without a date go last either way.
      if (!a.releaseDate || !b.releaseDate) {
        return a.releaseDate ? -1 : b.releaseDate ? 1 : 0;
      }
      return a.releaseDate.localeCompare(b.releaseDate) * direction;
    };
  switch (sort) {
    case 'RELEASED_NEW':
      return [...items].sort(byRelease(-1));
    case 'RELEASED_OLD':
      return [...items].sort(byRelease(1));
    case 'TITLE':
      return [...items].sort((a, b) =>
        a.title.localeCompare(b.title, undefined, {
          sensitivity: 'base',
        }),
      );
    default:
      return items;
  }
}
