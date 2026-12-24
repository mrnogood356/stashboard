import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { SceneExplorerItem } from './discover.types';

export type FollowKind = 'PERFORMER' | 'STUDIO';
export type FollowedSceneState = 'NEW' | 'REQUESTED' | 'DISMISSED' | 'FAILED';

export interface FollowTag {
  id: string;
  name: string;
}

export interface Follow {
  id: string;
  kind: FollowKind;
  provider: string;
  entityId: string;
  name: string;
  imageUrl: string | null;
  /** Only scenes released on or after this day (YYYY-MM-DD). */
  since: string;
  autoRequest: boolean;
  /** Only scenes with at least one of these tags; empty is every scene. */
  tags: FollowTag[];
  lastCheckedAt: string | null;
  lastError: string | null;
  /** Its scenes waiting for review. */
  newCount: number;
  createdAt: string;
}

export interface FollowList {
  follows: Follow[];
  checking: boolean;
  provider: string | null;
}

export interface FollowLookup {
  follow: Follow | null;
  /** False on a secondary catalog's page: only the main one can be followed. */
  followable: boolean;
}

export interface FollowedRelease extends SceneExplorerItem {
  followed: {
    state: FollowedSceneState;
    detail: string | null;
    foundAt: string;
    follows: Array<{ id: string; kind: FollowKind; entityId: string; name: string }>;
  };
}

export interface FollowedReleases {
  items: FollowedRelease[];
  reviewCount: number;
}

export interface NewFollow {
  kind: FollowKind;
  entityId: string;
  name: string;
  imageUrl?: string | null;
  since?: string;
  autoRequest?: boolean;
  tags?: FollowTag[];
}

export interface FollowChanges {
  since?: string;
  autoRequest?: boolean;
  tags?: FollowTag[];
}

/** Following performers and studios, and the new scenes found for them. */
@Injectable({ providedIn: 'root' })
export class FollowsApiService {
  private readonly http = inject(HttpClient);

  list(): Observable<FollowList> {
    return this.http.get<FollowList>('/api/follows');
  }

  lookup(kind: FollowKind, entityId: string): Observable<FollowLookup> {
    return this.http.get<FollowLookup>('/api/follows/lookup', { params: { kind, entityId } });
  }

  follow(input: NewFollow): Observable<Follow> {
    return this.http.post<Follow>('/api/follows', input);
  }

  /** Tags to narrow a follow to, from the main catalog. */
  searchTags(query: string): Observable<FollowTag[]> {
    return this.http.get<FollowTag[]>('/api/follows/tags', { params: { query } });
  }

  update(id: string, changes: FollowChanges): Observable<Follow> {
    return this.http.patch<Follow>(`/api/follows/${encodeURIComponent(id)}`, changes);
  }

  unfollow(id: string): Observable<void> {
    return this.http.delete<void>(`/api/follows/${encodeURIComponent(id)}`);
  }

  releases(view: 'review' | 'all', limit = 60): Observable<FollowedReleases> {
    return this.http.get<FollowedReleases>('/api/follows/releases', {
      params: { view, limit },
    });
  }

  dismiss(sceneId: string): Observable<void> {
    return this.http.post<void>(`/api/follows/releases/${encodeURIComponent(sceneId)}/dismiss`, {});
  }

  checkNow(): Observable<{ started: boolean }> {
    return this.http.post<{ started: boolean }>('/api/follows/check', {});
  }
}

/** Where a follow starts from, as the choices the follow sheet offers. */
export const SINCE_OPTIONS = [
  { days: 0, label: 'Today (new scenes only)' },
  { days: 30, label: '30 days ago' },
  { days: 90, label: '90 days ago' },
  { days: 365, label: 'A year ago' },
] as const;

/**
 * Today as YYYY-MM-DD where you are. The catalog's dates are plain days, so
 * "today" is your day: by UTC, an evening in the Americas is already tomorrow,
 * and a follow started then would skip the scenes out today.
 */
export function localDay(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** YYYY-MM-DD, `days` before your today. */
export function sinceDaysAgo(days: number, now = new Date()): string {
  const day = new Date(Date.parse(`${localDay(now)}T00:00:00Z`) - days * 86_400_000);
  return day.toISOString().slice(0, 10);
}

/**
 * The choice that matches a saved start, counted back from today (the choices
 * are "the last N days" as of now), or null when none does: chosen a while
 * ago, it's a fixed day by now, and is shown as one.
 */
export function sinceOptionFor(since: string, now = new Date()): number | null {
  const back = Math.round((Date.parse(localDay(now)) - Date.parse(since)) / 86_400_000);
  const match = SINCE_OPTIONS.find((option) => Math.abs(back - option.days) <= 1);
  return match ? match.days : null;
}

/** "2 Oct 2026", for a start none of the choices matches. */
export function sinceDayLabel(since: string): string {
  const day = new Date(`${since}T00:00:00Z`);
  return Number.isNaN(day.getTime())
    ? since
    : day.toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

/**
 * One line about a follow, for lists: "3 new · Anal, Outdoor · Requests
 * automatically". Empty parts are left out; with none, "Every new scene".
 */
export function describeFollow(follow: Follow): string {
  const parts = [
    follow.newCount > 0 ? `${follow.newCount} new` : null,
    follow.tags.length > 0 ? follow.tags.map((tag) => tag.name).join(', ') : null,
    follow.autoRequest ? 'Wants new scenes' : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : 'Every new scene';
}
