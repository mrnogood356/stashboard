import type { SortChoice } from '../../shared/filter-bar/filter-values';

/**
 * The scene orders ThePornDB can list by. It has no Trending, Popularity or
 * Title order: asked for one, the server lists newest first instead.
 */
const THEPORNDB_SCENE_SORTS: ReadonlySet<string> = new Set([
  'DATE',
  'CREATED_AT',
  'UPDATED_AT',
  'DURATION',
]);

/** The stash-box catalogs' (StashDB, FansDB, JAVStash) extra scene orders. */
export const MORE_SCENE_SORT_CHOICES = [
  { label: 'Most popular', sort: 'POPULARITY', direction: 'DESC' },
  { label: 'Longest', sort: 'DURATION', direction: 'DESC' },
  { label: 'Shortest', sort: 'DURATION', direction: 'ASC' },
] as const satisfies ReadonlyArray<SortChoice<string>>;

/** A page's scene orders, as this catalog can list them. */
export function sceneSortChoicesFor<S extends string>(
  choices: readonly SortChoice<S>[],
  catalog: string | null,
): SortChoice<S>[] {
  return catalog === 'THEPORNDB'
    ? choices.filter((choice) => THEPORNDB_SCENE_SORTS.has(choice.sort))
    : [...choices];
}

/**
 * The order a list is really in: on ThePornDB, one it can't do (Trending,
 * say, the default) is newest first, as the server lists it.
 */
export function shownSceneSort<S extends string>(
  catalog: string | null,
  sort: S,
  direction: 'ASC' | 'DESC',
): { sort: S | 'DATE'; direction: 'ASC' | 'DESC' } {
  return catalog === 'THEPORNDB' && !THEPORNDB_SCENE_SORTS.has(sort)
    ? { sort: 'DATE', direction: 'DESC' }
    : { sort, direction };
}

/** The performer orders ThePornDB can list by. */
const THEPORNDB_PERFORMER_SORTS: ReadonlySet<string> = new Set([
  'NAME',
  'BIRTHDATE',
  'CREATED_AT',
  'UPDATED_AT',
]);

/** The performer orders, as this catalog can list them. */
export function performerSortChoicesFor<S extends string>(
  choices: readonly SortChoice<S>[],
  catalog: string | null,
): SortChoice<S>[] {
  return catalog === 'THEPORNDB'
    ? choices.filter((choice) => THEPORNDB_PERFORMER_SORTS.has(choice.sort))
    : [...choices];
}

/**
 * The performer order a list is really in: on ThePornDB, one it can't do
 * (Most popular, from a link made on another catalog) is by name.
 */
export function shownPerformerSort<S extends string>(
  catalog: string | null,
  sort: S,
  direction: 'ASC' | 'DESC',
): { sort: S | 'NAME'; direction: 'ASC' | 'DESC' } {
  return catalog === 'THEPORNDB' && !THEPORNDB_PERFORMER_SORTS.has(sort)
    ? { sort: 'NAME', direction: 'ASC' }
    : { sort, direction };
}
