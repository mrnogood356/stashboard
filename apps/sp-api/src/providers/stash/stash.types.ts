import { type CatalogProviderKey } from '../catalog/catalog-provider.util';

export interface StashAdapterBaseConfig {
  baseUrl: string;
  apiKey?: string | null;
}

export interface StashSceneMatch {
  id: string;
  width: number | null;
  height: number | null;
  viewUrl: string;
  label: string;
}

/** A library scene that looks like a catalog scene you're about to request. */
export interface StashSceneCopy {
  id: string;
  title: string | null;
  date: string | null;
  studioName: string | null;
  /** Its first file. */
  path: string | null;
  /** That file's length in seconds, when Stash knows it. */
  duration?: number | null;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
}

export const STASH_SCENE_FEED_SORT_VALUES = [
  'CREATED_AT',
  'UPDATED_AT',
  'TITLE',
] as const;
export type StashSceneFeedSort = (typeof STASH_SCENE_FEED_SORT_VALUES)[number];

export const STASH_SCENE_FEED_DIRECTION_VALUES = ['ASC', 'DESC'] as const;
export type StashSceneFeedDirection =
  (typeof STASH_SCENE_FEED_DIRECTION_VALUES)[number];
export const STASH_SCENE_FEED_TAG_MODE_VALUES = ['OR', 'AND'] as const;
export type StashSceneFeedTagMode =
  (typeof STASH_SCENE_FEED_TAG_MODE_VALUES)[number];

export interface StashLocalSceneFeedConfig {
  page: number;
  perPage: number;
  sort: StashSceneFeedSort;
  direction: StashSceneFeedDirection;
  titleQuery?: string | null;
  tagIds?: string[];
  tagMode?: StashSceneFeedTagMode | null;
  studioIds?: string[];
  favoritePerformersOnly?: boolean;
  favoriteStudiosOnly?: boolean;
  favoriteTagsOnly?: boolean;
}

export interface StashLocalLibraryScenePageConfig {
  page: number;
  perPage: number;
}

export interface StashLinkedSceneStashId {
  endpoint: string;
  stashId: string;
}

export interface StashLocalLibrarySceneItem {
  id: string;
  activeCatalogSceneId: string | null;
  /**
   * Stash lists at least one file for it. A scene can be linked to StashDB
   * with no file (made by hand or by a plugin), which isn't in the library.
   */
  hasFile: boolean;
  linkedCatalogRefs: string[];
  /** Its files' fingerprints, as "OSHASH|…", "MD5|…" and "PHASH|…". */
  fingerprints: string[];
  title: string;
  description: string | null;
  imageUrl: string | null;
  studioId: string | null;
  studio: string | null;
  studioImageUrl: string | null;
  performerIds: string[];
  performerNames: string[];
  tagIds: string[];
  tagNames: string[];
  releaseDate: string | null;
  /**
   * When it was filmed (Stash 0.32 and later): null when not set, undefined
   * when Stash wasn't asked (older, or its version unknown).
   */
  productionDate?: string | null;
  duration: number | null;
  /** The main file's picture size, for its quality (4K, 1080p…). */
  width: number | null;
  height: number | null;
  /** The main file, as Stash sees it. */
  filePath?: string | null;
  /**
   * The group (movie) whose front cover is its poster, and that cover: null
   * when it has none, undefined when Stash wasn't asked (before groups).
   */
  posterGroupId?: string | null;
  posterUrl?: string | null;
  viewUrl: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  hasFavoritePerformer: boolean;
  favoriteStudio: boolean;
  hasFavoriteTag: boolean;
}

export interface StashLocalLibraryScenePage {
  total: number;
  page: number;
  perPage: number;
  hasMore: boolean;
  items: StashLocalLibrarySceneItem[];
}

export interface StashSceneMatchOverlayConfig {
  providerKey?: CatalogProviderKey | null;
  favoritePerformersOnly?: boolean;
  favoriteStudiosOnly?: boolean;
  favoriteTagsOnly?: boolean;
}

export interface StashSceneMarker {
  id: string;
  title: string;
  seconds: number;
}

/** A Stash scene as shown on a card (library grids, related scenes). */
export interface StashLocalSceneCard {
  id: string;
  title: string;
  date: string | null;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
  studio: { id: string; name: string; imageVersion: string | null } | null;
  duration: number | null;
  /** The main file's picture size, for its quality (4K, 1080p…). */
  width?: number | null;
  height?: number | null;
  playCount: number;
  resumeTime: number;
  /** When it was last played, when Stash says. */
  lastPlayedAt?: string | null;
}

export interface StashJob {
  id: string;
  status: string;
  description: string;
  progress: number | null;
  subTasks: string[];
  addTime: string | null;
  startTime: string | null;
  /** Stashboard started it (since it last started); otherwise Stash, a plugin or another app. */
  byStashboard?: boolean;
  /** Running at 100% for minutes: done, but Stash never ended it (stashapp/stash#7450). */
  stuck?: boolean;
}

export interface StashDuplicateScene {
  id: string;
  title: string;
  date: string | null;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
  studio: string | null;
  playCount: number;
  organized: boolean;
  /** How many files the scene has; deleting the scene from disk deletes all of them. */
  fileCount: number;
  /**
   * Whether `file` is surely the one that made it a copy: its only file, or,
   * of several, the one whose fingerprint is nearest another copy's.
   */
  fileMatched: boolean;
  /**
   * On a scene of several files, each file and the copies it's near by
   * fingerprint: a file near the kept copy is a copy of it.
   */
  filesNear: Array<{ path: string | null; scenes: string[] }>;
  file: {
    path: string | null;
    basename: string | null;
    size: number | null;
    width: number | null;
    height: number | null;
    duration: number | null;
    videoCodec: string | null;
    bitRate: number | null;
    frameRate: number | null;
  } | null;
}

export type StashLibraryTask =
  'scan' | 'generate' | 'identify' | 'auto-tag' | 'clean';

export interface StashLocalScenePage {
  total: number;
  items: StashLocalSceneCard[];
}

export interface StashLocalPerformer {
  id: string;
  name: string;
  disambiguation: string | null;
  gender: string | null;
  birthdate: string | null;
  /** When they died, when Stash has it. */
  deathDate?: string | null;
  country: string | null;
  details: string | null;
  favorite: boolean;
  imageVersion: string | null;
  sceneCount: number;
  /** Their StashDB/FansDB ids, for their catalog page. */
  catalogIds: string[];
  /** Every stash-box they're linked to (StashDB, FansDB, ThePornDB…). */
  catalogLinks: StashCatalogLink[];
  /** Other names they go by. Older Stash: empty. */
  aliases: string[];
  /** Their links (sites, socials). */
  urls: string[];
  /** An older Stash that keeps a single link. */
  oneLinkOnly: boolean;
  /** Their page in Stash's own web app. */
  viewUrl: string;
}

/** One stash_ids entry: the stash-box's address and the id there. */
export interface StashCatalogLink {
  endpoint: string;
  id: string;
}

export interface StashLocalStudio {
  id: string;
  name: string;
  favorite: boolean;
  imageVersion: string | null;
  sceneCount: number;
  parent: { id: string; name: string } | null;
  children: Array<{ id: string; name: string }>;
  /** Its StashDB/FansDB ids (stash_ids). */
  catalogIds: string[];
  /** Every stash-box it's linked to (StashDB, FansDB, ThePornDB…). */
  catalogLinks: StashCatalogLink[];
  /** Other names it goes by. Older Stash: empty. */
  aliases: string[];
  /** About the studio. Older Stash: null. */
  details: string | null;
  /** Its links. */
  urls: string[];
  /** An older Stash that keeps a single link. */
  oneLinkOnly: boolean;
  /** Its page in Stash's own web app. */
  viewUrl: string;
}

/** What to change on a library performer; anything left out stays. */
export interface StashLocalPerformerUpdate {
  name?: string;
  disambiguation?: string | null;
  aliases?: string[];
  gender?: string | null;
  birthdate?: string | null;
  deathDate?: string | null;
  country?: string | null;
  details?: string | null;
  urls?: string[];
  /** A picture's address, for Stash to download. */
  imageUrl?: string;
}

/** What to change on a library studio; anything left out stays. */
export interface StashLocalStudioUpdate {
  name?: string;
  aliases?: string[];
  details?: string | null;
  urls?: string[];
  /** Null makes it a top-level studio. */
  parentId?: string | null;
  /** A logo's address, for Stash to download. */
  imageUrl?: string;
}

/** A library performer or studio found by its catalog id. */
export interface StashLocalMatch {
  id: string;
  name: string;
  sceneCount: number;
}

/** Library performers and studios with scenes but no stash-box link. */
export interface StashUnlinkedCounts {
  performers: number;
  studios: number;
}

export interface StashLocalSceneUpdate {
  rating100?: number | null;
  organized?: boolean;
  tagIds?: string[];
  title?: string;
  code?: string | null;
  details?: string | null;
  director?: string | null;
  /** YYYY-MM-DD, or null to clear it. */
  date?: string | null;
  /** When it was filmed, YYYY-MM-DD (Stash 0.32 and later); null clears it. */
  productionDate?: string | null;
  urls?: string[];
  /** Null takes the studio off. */
  studioId?: string | null;
  performerIds?: string[];
}

export interface StashLocalSceneDetails {
  id: string;
  /** How many stash-boxes it's linked to (StashDB, FansDB…). */
  stashBoxLinks?: number;
  title: string;
  code: string | null;
  details: string | null;
  director?: string | null;
  urls?: string[];
  date: string | null;
  /** When it was filmed (Stash 0.32 and later). */
  productionDate?: string | null;
  rating100: number | null;
  oCounter: number;
  playCount: number;
  resumeTime: number;
  organized: boolean;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
  studio: { id: string; name: string; imageVersion: string | null } | null;
  performers: Array<{
    id: string;
    name: string;
    gender: string | null;
    favorite: boolean;
    imageVersion: string | null;
  }>;
  tags: Array<{ id: string; name: string }>;
  markers: StashSceneMarker[];
  files: Array<{
    basename: string | null;
    size: number | null;
    duration: number | null;
    width: number | null;
    height: number | null;
    videoCodec: string | null;
    audioCodec: string | null;
    container: string | null;
    frameRate: number | null;
    bitRate: number | null;
  }>;
  viewUrl: string;
}

export interface StashScenePlayback {
  id: string;
  title: string;
  studio: string | null;
  resumeTime: number;
  playCount: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  vttPath: string | null;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
  streams: Array<{ url?: unknown; mime_type?: unknown; label?: unknown }>;
  markers: StashSceneMarker[];
  /** Subtitle files next to the video; older Stash may leave this out. */
  captions?: StashSceneCaption[];
  viewUrl: string;
}

/** One subtitle file Stash found for a scene, e.g. English SRT. */
export interface StashSceneCaption {
  /** As Stash names it: "en", "de", or "00" when the file says no language. */
  language: string;
  /** The file type, e.g. "srt" or "vtt"; Stash serves either as WebVTT. */
  type: string;
}

export interface StashScenePlaybackRecord {
  id?: unknown;
  title?: unknown;
  resume_time?: unknown;
  play_count?: unknown;
  paths?: { screenshot?: unknown; vtt?: unknown } | null;
  studio?: { name?: unknown } | null;
  scene_markers?: unknown;
  captions?: unknown;
  files?: Array<{
    duration?: unknown;
    width?: unknown;
    height?: unknown;
    video_codec?: unknown;
    audio_codec?: unknown;
    format?: unknown;
  }> | null;
}

export interface StashLocalSceneFeedItem {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  cardImageUrl: string | null;
  studioId: string | null;
  studio: string | null;
  studioImageUrl: string | null;
  releaseDate: string | null;
  duration: number | null;
  /** The main file's picture size, for its quality (4K, 1080p…). */
  width?: number | null;
  height?: number | null;
  viewUrl: string;
}

export interface StashLocalSceneFeed {
  total: number;
  items: StashLocalSceneFeedItem[];
}

export interface StashLocalTagOption {
  id: string;
  name: string;
}

export interface StashLocalStudioOption {
  id: string;
  name: string;
  childStudios: Array<{
    id: string;
    name: string;
  }>;
}

export interface StashProtectedAssetResponse {
  body: Buffer;
  contentType: string | null;
  contentLength: string | null;
  cacheControl: string | null;
}

export interface StashLocalSceneRecord {
  id?: unknown;
  title?: unknown;
  details?: unknown;
  date?: unknown;
  /** Stash 0.32 and later: when the scene was filmed. */
  production_date?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  stash_ids?: Array<{
    endpoint?: unknown;
    stash_id?: unknown;
  }> | null;
  paths?: {
    screenshot?: unknown;
  } | null;
  groups?: Array<{
    group?: { id?: unknown; front_image_path?: unknown } | null;
  } | null> | null;
  studio?: {
    id?: unknown;
    name?: unknown;
    image_path?: unknown;
    favorite?: unknown;
  } | null;
  performers?: Array<{
    id?: unknown;
    name?: unknown;
    favorite?: unknown;
  }> | null;
  tags?: Array<{
    id?: unknown;
    name?: unknown;
    favorite?: unknown;
  }> | null;
  files?: Array<{
    path?: unknown;
    width?: unknown;
    height?: unknown;
    duration?: unknown;
    fingerprints?: Array<{ type?: unknown; value?: unknown }> | null;
  }>;
}

export interface StashSceneAssetRecord {
  id?: unknown;
  paths?: {
    screenshot?: unknown;
  } | null;
}

export interface StashStudioAssetRecord {
  id?: unknown;
  image_path?: unknown;
}

export interface StashTagRecord {
  id?: unknown;
  name?: unknown;
}

export interface StashStudioSearchRecord {
  id?: unknown;
  name?: unknown;
  parent_studio?: {
    id?: unknown;
    name?: unknown;
  } | null;
  child_studios?: Array<{
    id?: unknown;
    name?: unknown;
  }> | null;
}

export interface StashGraphqlResponse {
  data?: {
    findScenes?: {
      count?: unknown;
      scenes?: StashLocalSceneRecord[];
    };
    findScene?: StashSceneAssetRecord | null;
    findStudio?: StashStudioAssetRecord | null;
    findTags?: {
      tags?: StashTagRecord[];
    };
    findStudios?: {
      studios?: StashStudioSearchRecord[];
    };
  };
  errors?: Array<{ message?: unknown }>;
}

export interface StashOrganizerFile {
  id: string;
  path: string;
  basename: string;
  duration: number | null;
  size: number | null;
  width: number | null;
  height: number | null;
  /** Lower-case type (phash, oshash, md5) and value. */
  fingerprints: Array<{ type: string; value: string }>;
}

export interface StashOrganizerScene {
  id: string;
  title: string | null;
  code: string | null;
  date: string | null;
  organized: boolean;
  /** Changes when the screenshot does; null when there is none. */
  screenshotVersion: string | null;
  studio: { id: string; name: string } | null;
  performers: string[];
  /** The performers with their gender, for Whisparr's gendered placeholders. */
  performerDetails?: Array<{ name: string; gender: string | null }>;
  tagIds: string[];
  stashIds: Array<{ endpoint: string; stashId: string }>;
  files: StashOrganizerFile[];
  /** When Stash first scanned the scene in (ISO); absent when not asked. */
  createdAt?: string | null;
}

/** A movie, made as a Stash group. */
export interface StashGroupInput {
  name: string;
  /** YYYY-MM-DD. */
  date: string | null;
  /** Seconds. */
  duration: number | null;
  studioId: string | null;
  synopsis: string | null;
  urls: string[];
  frontImageUrl: string | null;
  backImageUrl: string | null;
}

/** A movie's details for its scene, saved only when the scene has no title. */
export interface StashGroupSceneDetails {
  title: string;
  date: string | null;
  studioId: string | null;
  details: string | null;
  urls: string[];
  coverImageUrl: string | null;
}

export interface StashSceneMatchInput {
  title: string | null;
  code: string | null;
  details: string | null;
  director: string | null;
  date: string | null;
  urls: string[];
  studioId: string | null;
  performerIds: string[];
  tagIds: string[];
  coverImageUrl: string | null;
  stashIds: Array<{ endpoint: string; stashId: string }>;
  /** Mark the scene organized too (Stash's Identify "Set organized"). */
  organized?: boolean;
}

export interface StashTagSummary {
  id: string;
  name: string;
  aliases: string[];
  sceneCount: number;
}

/** What Library tools → Broken files lists. */
export type StashProblemKind =
  'no-file' | 'no-length' | 'unreadable' | 'generate' | 'file-check';

/** Kinds Stash can't filter for: each file is asked about, in the background. */
export type StashBackgroundProblemKind = 'generate' | 'file-check';

/** Kinds Stash answers with one query. */
export type StashQuickProblemKind = Exclude<
  StashProblemKind,
  StashBackgroundProblemKind
>;

export interface StashProblemScene {
  id: string;
  title: string;
  path: string | null;
  /** How many files the scene has (deleting it from disk deletes all of them). */
  fileCount?: number;
  /** What's wrong with it, in plain words, one line each. */
  problems?: string[];
}

/** A scene as the file-by-file checks see it. */
export interface StashCheckScene {
  id: string;
  title: string;
  files: Array<{
    id: string;
    path: string;
    size: number | null;
    /** When Stash last saw the file change (ISO). */
    modTime: string | null;
    oshash: string | null;
    md5: string | null;
    phash: string | null;
  }>;
  markerIds: string[];
}

/** A library tag, as its Edit sheet shows it. */
export interface StashLocalTag {
  id: string;
  name: string;
  aliases: string[];
  description: string | null;
  sceneCount: number;
  /** The tags it sits under. */
  parents: Array<{ id: string; name: string }>;
  /** The tags under it. */
  children: Array<{ id: string; name: string }>;
  /** Every tag below it, at any depth: none of these can be its parent. */
  descendantIds: string[];
  /** False on Stash before 0.17, which has no tag descriptions. */
  descriptionSupported: boolean;
}

/** What to change on a library tag; anything left out stays. */
export interface StashLocalTagUpdate {
  name?: string;
  aliases?: string[];
  description?: string | null;
  parentIds?: string[];
}
