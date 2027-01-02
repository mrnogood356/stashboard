import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { LocalSceneDetails } from './playback.service';
import { type CatalogProviderType } from './integrations.types';

/** A scene from your Stash library, shaped for scene cards. */
export interface LocalSceneCard {
  id: string;
  title: string;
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
  playCount: number;
  progress: number | null;
  /** When it was last played (history only). */
  lastPlayedAt?: string | null;
  type: 'SCENE';
  source: 'STASH';
}

/** What the swipe feed is narrowed to. */
export interface FeedFilter {
  unwatched?: boolean;
  /** Only scenes rated at least this many stars (1–5). */
  minStars?: number;
  performerId?: string;
  studioId?: string;
  tagId?: string;
}

export type MergeKind = 'performers' | 'studios';

export interface MergeCandidate {
  id: string;
  name: string;
  aliases: string[];
  sceneCount: number;
  /** A performer's disambiguation, or a studio's parent. */
  note: string | null;
  deathDate: string | null;
}

/** Why Merge suggests two as one, strongest first. */
export type MergeReason = 'catalog' | 'name' | 'alias';

export interface MergeCandidates {
  /** Each item says why it's in the set, and with whom. */
  groups: Array<{
    keepId: string;
    items: Array<
      MergeCandidate & {
        /** sure: tied to the one kept by catalog entry or name, not only an alias. */
        match?: { reason: MergeReason; with: string; sure?: boolean };
      }
    >;
  }>;
  matches: MergeCandidate[];
}

/** A chapter (Stash scene marker) from anywhere in the library. */
export interface Chapter {
  id: string;
  title: string;
  seconds: number;
  endSeconds: number;
  tagName: string | null;
  sceneId: string;
  sceneTitle: string;
  imageUrl: string;
  previewUrl: string;
}

export interface LocalScenePage {
  total: number;
  page: number;
  hasMore: boolean;
  items: LocalSceneCard[];
}

export type LocalSceneSort = 'DATE' | 'PRODUCED' | 'ADDED' | 'PLAYS' | 'TITLE' | 'RANDOM';

export interface LocalPerformer {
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
  imageUrl: string | null;
  sceneCount: number;
  /** Their StashDB/FansDB ids. Older APIs: missing. */
  catalogIds?: string[];
  /** Every catalog they're linked to in Stash. Older APIs: missing. */
  catalogLinks?: CatalogLink[];
  /** Other names they go by. Older APIs: missing. */
  aliases?: string[];
  /** Their links. Older APIs: missing. */
  urls?: string[];
  /** An older Stash that keeps a single link. */
  oneLinkOnly?: boolean;
  /** Their page in Stash. Older APIs: missing. */
  viewUrl?: string;
}

/** One of a library performer's or studio's catalog links. */
export interface CatalogLink {
  id: string;
  /** The catalog's name: StashDB, FansDB, JAVStash, ThePornDB, or its address. */
  source: string;
  /** The catalog Stashboard can browse it in, or null when it can't. */
  provider: CatalogProviderType | null;
}

/** The library performer or studio linked to a catalog id. */
export interface LocalMatch {
  id: string;
  name: string;
  sceneCount: number;
}

/** Performers and studios with scenes that aren't linked to any catalog. */
export interface UnlinkedCounts {
  performers: number;
  studios: number;
}

export interface LocalStudio {
  id: string;
  name: string;
  favorite: boolean;
  imageUrl: string | null;
  sceneCount: number;
  parent: { id: string; name: string } | null;
  children: Array<{ id: string; name: string }>;
  /** Its StashDB/FansDB ids. Older APIs: missing. */
  catalogIds?: string[];
  /** Every catalog it's linked to in Stash. Older APIs: missing. */
  catalogLinks?: CatalogLink[];
  /** Other names it goes by. Older APIs: missing. */
  aliases?: string[];
  /** About the studio. Older APIs: missing. */
  details?: string | null;
  /** Its links. Older APIs: missing. */
  urls?: string[];
  /** An older Stash that keeps a single link. */
  oneLinkOnly?: boolean;
  /** Its page in Stash. Older APIs: missing. */
  viewUrl?: string;
}

/** What to change on a library performer; anything left out stays. */
export interface LocalPerformerUpdate {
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
export interface LocalStudioUpdate {
  name?: string;
  aliases?: string[];
  details?: string | null;
  urls?: string[];
  /** Null makes it a top-level studio. */
  parentId?: string | null;
  /** A logo's address, for Stash to download. */
  imageUrl?: string;
}

/** A library tag, for its Edit sheet. */
export interface LocalTag {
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

/** What to change on a tag; anything left out stays. */
export interface LocalTagUpdate {
  name?: string;
  aliases?: string[];
  description?: string | null;
  parentIds?: string[];
}

export interface LocalSceneUpdate {
  rating100?: number | null;
  organized?: boolean;
  tagIds?: string[];
  title?: string;
  code?: string | null;
  details?: string | null;
  director?: string | null;
  /** YYYY-MM-DD; null clears it. */
  date?: string | null;
  /** When it was filmed; needs Stash 0.32 or later. */
  productionDate?: string | null;
  urls?: string[];
  /** Null takes the studio off. */
  studioId?: string | null;
  performerIds?: string[];
}

/** Stash's performers and studios by name, to put on a scene. */
export interface PeopleResults {
  performers: Array<{ id: string; name: string }>;
  studios: Array<{ id: string; name: string }>;
}

export interface LocalSearchResults {
  performers: Array<{
    id: string;
    name: string;
    imageUrl: string | null;
    sceneCount: number;
    favorite: boolean;
    /** Their StashDB/FansDB ids. Older APIs: missing. */
    catalogIds?: string[];
  }>;
  studios: Array<{
    id: string;
    name: string;
    imageUrl: string | null;
    sceneCount: number;
    catalogIds?: string[];
  }>;
}

export interface LibraryStatsBucket {
  key: string;
  label: string;
  files: number;
  bytes: number;
}

export interface LibraryStatsFile {
  sceneId: string;
  title: string;
  studioName: string | null;
  bytes: number;
  resolution: string | null;
  codec: string | null;
  duration: number | null;
  saving?: number;
}

export interface LibraryStats {
  computedAt: string;
  scenes: number;
  files: number;
  bytes: number;
  duration: number;
  byResolution: LibraryStatsBucket[];
  byCodec: LibraryStatsBucket[];
  topStudios: Array<LibraryStatsBucket & { studioId: string }>;
  biggest: LibraryStatsFile[];
  reencode: { saving: number; files: number; top: LibraryStatsFile[] };
}

export type FixKind = 'unmatched' | 'untagged' | 'unorganized';
export type FixCounts = Record<FixKind, number>;
export type LibraryTask = 'scan' | 'generate' | 'identify' | 'auto-tag' | 'clean';

export interface StashJob {
  id: string;
  status: string;
  description: string;
  progress: number | null;
  subTasks: string[];
  addTime: string | null;
  startTime: string | null;
  /** Started by Stashboard; otherwise by Stash, a plugin or another app. */
  byStashboard?: boolean;
  /** Running at 100% for minutes: done, but Stash never ended it (stashapp/stash#7450). */
  stuck?: boolean;
}

export interface SampleScene extends DuplicateScene {
  /** Why it looks like a sample: its name says so, or it's very short. */
  reason: 'name' | 'short';
}

export interface DuplicateScene {
  id: string;
  title: string;
  date: string | null;
  studio: string | null;
  playCount: number;
  organized: boolean;
  imageUrl: string | null;
  /** Deleting the scene from disk deletes all of its files. */
  fileCount?: number;
  /** Whether `file` is surely the one that made it a copy (of several, by fingerprint). */
  fileMatched?: boolean;
  /** On a scene of several files: each file and the copies it's near by fingerprint. */
  filesNear?: Array<{ path: string | null; scenes: string[] }>;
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

export interface DuplicateGroup {
  scenes: DuplicateScene[];
  suggestedKeepId: string;
  /** Why that one, in plain words. */
  keepReason?: string;
}

/** Organizing and browsing your own Stash library (saved straight to Stash). */
@Injectable({ providedIn: 'root' })
export class LocalLibraryService {
  private readonly http = inject(HttpClient);

  searchPeople(query: string): Observable<PeopleResults> {
    return this.http.get<PeopleResults>('/api/local/people', { params: { query } });
  }

  /** A performer or studio by name: Stash's own, or a new one made there. */
  createPerson(
    kind: 'performer' | 'studio',
    name: string,
  ): Observable<{ id: string; name: string; created: boolean }> {
    return this.http.post<{ id: string; name: string; created: boolean }>('/api/local/people', {
      kind,
      name,
    });
  }

  updateScene(sceneId: string, update: LocalSceneUpdate): Observable<LocalSceneDetails> {
    return this.http.patch<LocalSceneDetails>(`/api/local/scenes/${enc(sceneId)}`, update);
  }

  setWatched(sceneId: string, watched: boolean): Observable<LocalSceneDetails> {
    return this.http.post<LocalSceneDetails>(`/api/local/scenes/${enc(sceneId)}/watched`, {
      watched,
    });
  }

  /** Chapters across the library, by tag, performer or words. */
  chapters(filter: { tag?: string; performer?: string; q?: string }): Observable<Chapter[]> {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(filter)) {
      if (value) {
        params[key] = value;
      }
    }
    return this.http.get<Chapter[]>('/api/local/chapters', { params });
  }

  chapterTags(): Observable<Array<{ id: string; name: string; count: number }>> {
    return this.http.get<Array<{ id: string; name: string; count: number }>>(
      '/api/local/chapters/tags',
    );
  }

  /** What you've played, latest first. */
  history(page = 1): Observable<LocalScenePage> {
    return this.http.get<LocalScenePage>('/api/local/history', { params: { page } });
  }

  related(sceneId: string): Observable<LocalSceneCard[]> {
    return this.http.get<LocalSceneCard[]>(`/api/local/scenes/${enc(sceneId)}/related`);
  }

  performer(id: string): Observable<LocalPerformer> {
    return this.http.get<LocalPerformer>(`/api/local/performers/${enc(id)}`);
  }

  performerScenes(
    id: string,
    page: number,
    sort: LocalSceneSort,
    seed = 0,
    narrow: CollectionNarrowing = {},
  ): Observable<LocalScenePage> {
    return this.http.get<LocalScenePage>(`/api/local/performers/${enc(id)}/scenes`, {
      params: narrowParams(pageParams(page, sort, seed), narrow),
    });
  }

  setPerformerFavorite(id: string, favorite: boolean): Observable<LocalPerformer> {
    return this.http.put<LocalPerformer>(`/api/local/performers/${enc(id)}/favorite`, { favorite });
  }

  updatePerformer(id: string, update: LocalPerformerUpdate): Observable<LocalPerformer> {
    return this.http.patch<LocalPerformer>(`/api/local/performers/${enc(id)}`, update);
  }

  updateStudio(id: string, update: LocalStudioUpdate): Observable<LocalStudio> {
    return this.http.patch<LocalStudio>(`/api/local/studios/${enc(id)}`, update);
  }

  studio(id: string): Observable<LocalStudio> {
    return this.http.get<LocalStudio>(`/api/local/studios/${enc(id)}`);
  }

  studioScenes(
    id: string,
    page: number,
    sort: LocalSceneSort,
    seed = 0,
    narrow: CollectionNarrowing = {},
  ): Observable<LocalScenePage> {
    return this.http.get<LocalScenePage>(`/api/local/studios/${enc(id)}/scenes`, {
      params: narrowParams(pageParams(page, sort, seed), narrow),
    });
  }

  setStudioFavorite(id: string, favorite: boolean): Observable<LocalStudio> {
    return this.http.put<LocalStudio>(`/api/local/studios/${enc(id)}/favorite`, { favorite });
  }

  search(query: string): Observable<LocalSearchResults> {
    return this.http.get<LocalSearchResults>('/api/local/search', {
      params: new HttpParams().set('query', clampQuery(query)),
    });
  }

  addMarker(
    sceneId: string,
    marker: { title: string; seconds: number; primaryTagId: string },
  ): Observable<LocalSceneDetails> {
    return this.http.post<LocalSceneDetails>(`/api/local/scenes/${enc(sceneId)}/markers`, marker);
  }

  deleteMarker(sceneId: string, markerId: string): Observable<LocalSceneDetails> {
    return this.http.delete<LocalSceneDetails>(
      `/api/local/scenes/${enc(sceneId)}/markers/${enc(markerId)}`,
    );
  }

  clearResume(sceneId: string): Observable<void> {
    return this.http.post<void>(`/api/local/scenes/${enc(sceneId)}/clear-resume`, {});
  }

  feed(page: number, seed: number, filter: FeedFilter = {}): Observable<LocalScenePage> {
    let params = new HttpParams().set('page', page).set('seed', seed);
    if (filter.unwatched) {
      params = params.set('unwatched', 'true');
    }
    if (filter.minStars) {
      params = params.set('minStars', filter.minStars);
    }
    for (const key of ['performerId', 'studioId', 'tagId'] as const) {
      const id = filter[key];
      if (id) {
        params = params.set(key, id);
      }
    }
    return this.http.get<LocalScenePage>('/api/local/feed', { params });
  }

  /** The library performer or studio linked to this catalog id, or null. */
  byCatalogId(kind: 'performer' | 'studio', catalogId: string): Observable<LocalMatch | null> {
    return this.http
      .get<{
        match: LocalMatch | null;
      }>(`/api/local/${kind === 'studio' ? 'studios' : 'performers'}/by-catalog/${enc(catalogId)}`)
      .pipe(map((result) => result?.match ?? null));
  }

  unlinkedCounts(): Observable<UnlinkedCounts> {
    return this.http.get<UnlinkedCounts>('/api/local/unlinked');
  }

  fixCounts(): Observable<FixCounts> {
    return this.http.get<FixCounts>('/api/local/fix/counts');
  }

  /** With offset, the list carries on right after the scenes already shown. */
  fixScenes(kind: FixKind, page: number, offset?: number): Observable<LocalScenePage> {
    let params = new HttpParams().set('page', page);
    if (offset !== undefined) {
      params = params.set('offset', offset);
    }
    return this.http.get<LocalScenePage>(`/api/local/fix/${kind}`, { params });
  }

  /** organize: mark organized; remove: off Stash, files stay; delete: files too. */
  /** A studio, performers or tags on many scenes at once. */
  bulkEditScenes(edit: {
    sceneIds: string[];
    studioId?: string;
    addPerformerIds?: string[];
    removePerformerIds?: string[];
    addTagIds?: string[];
    removeTagIds?: string[];
  }): Observable<{ edited: number }> {
    return this.http.post<{ edited: number }>('/api/local/scenes/bulk-edit', edit);
  }

  bulkScenes(
    action: 'organize' | 'remove' | 'delete',
    sceneIds: string[],
  ): Observable<{ action: string; done: string[]; failed: Array<{ id: string; reason: string }> }> {
    return this.http.post<{
      action: string;
      done: string[];
      failed: Array<{ id: string; reason: string }>;
    }>('/api/local/scenes/bulk', { action, sceneIds });
  }

  identify(sceneIds: string[]): Observable<{ jobId: string | null }> {
    return this.http.post<{ jobId: string | null }>('/api/local/identify', { sceneIds });
  }

  jobs(): Observable<StashJob[]> {
    return this.http.get<StashJob[]>('/api/local/jobs');
  }

  /** Work Stashboard still has to hand to Stash: Generate's preview rescans. */
  pendingJobs(): Observable<{ previewRescans: number }> {
    return this.http.get<{ previewRescans: number }>('/api/local/jobs/pending');
  }

  startJob(task: LibraryTask): Observable<{ jobId: string | null }> {
    return this.http.post<{ jobId: string | null }>(`/api/local/jobs/${task}`, {});
  }

  /** Generate (previews, sprites, covers, fingerprints) for just these scenes. */
  /** `warning`: started, but something was left out, said why. */
  generateFor(sceneIds: string[]): Observable<{ jobId: string | null; warning?: string }> {
    return this.http.post<{ jobId: string | null }>('/api/local/generate', { sceneIds });
  }

  similarTags(): Observable<SimilarTagGroup[]> {
    return this.http.get<SimilarTagGroup[]>('/api/local/tags/similar');
  }

  mergeTags(destinationId: string, sourceIds: string[]): Observable<void> {
    return this.http.post<void>('/api/local/tags/merge', { destinationId, sourceIds });
  }

  /** `refresh`: check every marker's preview again instead of the last check. */
  /** Leaves a scene off one Broken files list, until skips are cleared. */
  skipProblem(kind: ProblemKind, sceneId: string): Observable<void> {
    return this.http.post<void>('/api/local/problems/skip', { kind, sceneId });
  }

  /** Shows every skipped scene again. */
  clearProblemSkips(): Observable<void> {
    return this.http.delete<void>('/api/local/problems/skip');
  }

  problems(refresh = false): Observable<ProblemList[]> {
    return this.http.get<ProblemList[]>('/api/local/problems', {
      params: refresh ? new HttpParams().set('refresh', '1') : new HttpParams(),
    });
  }

  stopJob(jobId: string): Observable<void> {
    return this.http.delete<void>(`/api/local/jobs/${enc(jobId)}`);
  }

  /** What the library is made of; refresh asks Stash again instead of the last 30 minutes' answer. */
  stats(refresh = false): Observable<LibraryStats> {
    return this.http.get<LibraryStats>('/api/local/stats', {
      params: refresh ? { refresh: '1' } : {},
    });
  }

  duplicates(accuracy: 'exact' | 'high' | 'medium'): Observable<DuplicateGroup[]> {
    return this.http.get<DuplicateGroup[]>('/api/local/duplicates', {
      params: new HttpParams().set('accuracy', accuracy),
    });
  }

  /** Sample clips: "sample" in the name, and when given, anything shorter than that many minutes. */
  samples(shorterThanMinutes: 0 | 1 | 2 | 5): Observable<SampleScene[]> {
    return this.http.get<SampleScene[]>('/api/local/samples', {
      params: new HttpParams().set('shorterThan', String(shorterThanMinutes)),
    });
  }

  /** `onlyFile`: refuse a scene with more than one file, whose others would go too. */
  deleteScene(
    sceneId: string,
    deleteFile: boolean,
    onlyFile = false,
    /** Duplicates: first carry plays, tags, chapters and more to this scene. */
    carryTo?: string,
    /** Duplicates: on a scene with more files, delete only this one. */
    filePath?: string,
    /** Duplicates: the files it was checked to have; refused if they differ now. */
    files?: string[],
  ): Observable<void> {
    let params = new HttpParams().set('deleteFile', String(deleteFile));
    if (onlyFile) {
      params = params.set('onlyFile', 'true');
    }
    if (carryTo) {
      params = params.set('carryTo', carryTo);
    }
    if (filePath) {
      params = params.set('filePath', filePath);
    }
    for (const file of files ?? []) {
      params = params.append('files', file);
    }
    return this.http.delete<void>(`/api/local/scenes/${enc(sceneId)}`, { params });
  }

  /** A duplicate set you checked: hidden until its scenes change. */
  ignoreDuplicates(sceneIds: string[]): Observable<void> {
    return this.http.post<void>('/api/local/duplicates/ignore', { sceneIds });
  }

  ignoredDuplicates(): Observable<{ count: number }> {
    return this.http.get<{ count: number }>('/api/local/duplicates/ignored');
  }

  clearIgnoredDuplicates(): Observable<void> {
    return this.http.delete<void>('/api/local/duplicates/ignored');
  }

  /** Performers or studios entered more than once, and names matching `q`. */
  mergeCandidates(kind: MergeKind, q = ''): Observable<MergeCandidates> {
    return this.http.get<MergeCandidates>(`/api/local/merge/${kind}`, {
      params: q.trim() ? { q: q.trim() } : {},
    });
  }

  merge(kind: MergeKind, keepId: string, mergeIds: string[]): Observable<void> {
    return this.http.post<void>(`/api/local/merge/${kind}`, { keepId, mergeIds });
  }

  tag(id: string): Observable<LocalTag> {
    return this.http.get<LocalTag>(`/api/local/tags/${enc(id)}`);
  }

  updateTag(id: string, update: LocalTagUpdate): Observable<LocalTag> {
    return this.http.patch<LocalTag>(`/api/local/tags/${enc(id)}`, update);
  }

  searchTags(query: string): Observable<Array<{ id: string; name: string }>> {
    return this.http.get<Array<{ id: string; name: string }>>('/api/local/tags', {
      params: new HttpParams().set('query', clampQuery(query)),
    });
  }
}

/** The API refuses longer searches (400), which would read as "no results". */
const MAX_QUERY_LENGTH = 100;

function clampQuery(query: string): string {
  return query.trim().slice(0, MAX_QUERY_LENGTH);
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

/** Categories (every one) and studios (any of them) to narrow a collection's scenes to. */
export interface CollectionNarrowing {
  tagIds?: string[];
  studioIds?: string[];
}

function narrowParams(params: HttpParams, narrow: CollectionNarrowing): HttpParams {
  let next = params;
  if (narrow.tagIds?.length) {
    next = next.set('tagIds', narrow.tagIds.join(','));
  }
  if (narrow.studioIds?.length) {
    next = next.set('studioIds', narrow.studioIds.join(','));
  }
  return next;
}

function pageParams(page: number, sort: LocalSceneSort, seed: number): HttpParams {
  let params = new HttpParams().set('page', page).set('sort', sort);
  if (sort === 'RANDOM') {
    params = params.set('seed', seed);
  }
  return params;
}

export interface TagSummary {
  id: string;
  name: string;
  aliases: string[];
  sceneCount: number;
}

/** The same tag written more than one way; keepId is the one most scenes use. */
export interface SimilarTagGroup {
  keepId: string;
  tags: TagSummary[];
}

export type ProblemKind = 'no-file' | 'no-length' | 'unreadable' | 'file-check' | 'generate';

export interface ProblemList {
  kind: ProblemKind;
  /** Null when Stash couldn't say. */
  count: number | null;
  scenes: ProblemScene[];
  /** Still being checked (the file-by-file checks run in the background). */
  checking?: boolean;
  /** Files Stash didn't answer for. */
  unanswered?: number;
  /** Why, mostly: timed out, an HTTP status, an error. */
  unansweredWhy?: string;
  /** Why the count is unknown, in plain words. */
  note?: string;
  /** Scenes you skipped on this list, left out of it and its count. */
  skipped?: number;
}

export interface ProblemScene {
  id: string;
  title: string;
  path: string | null;
  /** Deleting the scene from disk deletes all of its files. */
  fileCount?: number;
  /** What's wrong with it, in plain words, one line each. */
  problems?: string[];
}
