/**
 * Counts for the "Needs you" card on Home. Each is null when its source
 * could not be reached, so Home hides that row instead of failing.
 */
export interface HomeAttentionDto {
  /** Downloads that may be the wrong scene, waiting for an answer. */
  wrongScene: number | null;
  /** Sure matches Find missing found, waiting for Grab or Skip. */
  grabOrSkip: number | null;
  /** Found matches waiting for the user to accept or skip. */
  matchesToCheck: number | null;
  /** Downloads that failed. */
  failed: number | null;
  /** Downloads finished but not yet imported. */
  waitingForImport: number | null;
  /** Library scenes with no StashDB/FansDB link. */
  unmatched: number | null;
}

/**
 * How many of each kind To do lists, for its badge. Each is null when its
 * source could not be read.
 */
export interface TodoCountsDto {
  /** Downloads that may be the wrong scene, waiting for your answer. */
  wrongScene: number | null;
  /** Sure matches Find missing found, waiting for Grab or Skip. */
  grabOrSkip: number | null;
  /** Library files matched to a scene, but not surely. */
  checkMatch: number | null;
  /** Requests whose download failed. */
  stuck: number | null;
}
