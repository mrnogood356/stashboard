import {
  Component,
  ElementRef,
  EventEmitter,
  Injector,
  Input,
  booleanAttribute,
  OnInit,
  Output,
  inject,
} from '@angular/core';
import { Params, RouterLink } from '@angular/router';
import { SceneRequestContext, SceneStatus } from '../../core/api/discover.types';
import {
  SceneCardMediaFooterDirective,
  SceneCardShellComponent,
  SceneCardShellItem,
  SceneCardShellLink,
  SceneCardTopRightDirective,
} from './scene-card-shell.component';
import { SceneStatusBadgeComponent } from '../scene-status-badge/scene-status-badge.component';
import { StatusPillComponent, StatusTone } from '../status-pill/status-pill.component';
import {
  sceneStatusBadgeLabel,
  sceneStatusBadgeModifier,
} from '../scene-status-badge/scene-status-badge.model';
import type { ListView } from '../view-switch/view-switch';
import { ReleaseSearchService } from '../../core/releases/release-search.service';
import { CatalogBrowseService } from '../../core/catalog/catalog-browse.service';
import { PlaybackSettingsService } from '../../core/playback/playback-settings.service';
import { CatalogWantsStore } from '../../core/api/catalog-wants.store';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

export interface SceneCardItem extends SceneCardShellItem {
  id: string;
  releaseDate: string | null;
  /** Seconds; shown when a Home row asks for it. */
  duration?: number | null;
  status?: SceneStatus | null;
}

export type SceneCardVariant = 'default' | 'rail';
export type SceneCardTone = 'media' | 'surface';
/** 'local' opens the scene page for a scene in your Stash library. */
export type SceneCardPrimaryLinkMode = 'scene' | 'external' | 'watch' | 'local';
/** 'studio' opens the studio's own page; 'scenes' / 'library' filter those pages by studio. */
export type SceneCardStudioBadgeRoute = 'none' | 'scenes' | 'library' | 'studio';

export interface SceneCardMenuAction {
  id: string;
  label: string;
  icon: string;
}

export interface SceneCardBadge {
  label: string;
}

@Component({
  selector: 'app-scene-card',
  imports: [
    RouterLink,
    SceneCardShellComponent,
    SceneCardTopRightDirective,
    SceneCardMediaFooterDirective,
    SceneStatusBadgeComponent,
    StatusPillComponent,
  ],
  templateUrl: './scene-card.component.html',
  styleUrl: './scene-card.component.scss',
  host: {
    '[class.scene-card-variant-rail]': "variant === 'rail'",
    '[class.scene-card-variant-default]': "variant !== 'rail'",
    '[class.scene-card-tone-media]': "tone !== 'surface'",
    '[class.scene-card-tone-surface]': "tone === 'surface'",
    '[class.scene-card-layout-list]': "layout === 'list'",
    '[class.scene-card-layout-compact]': "layout === 'compact'",
    '(document:click)': 'closeMenuOnOutsideClick($event)',
    '(document:keydown.escape)': 'closeMenuOnEscape()',
  },
})
export class SceneCardComponent implements OnInit {
  @Input({ required: true }) item!: SceneCardItem;
  @Input() requestable = false;
  @Input() variant: SceneCardVariant = 'default';
  @Input() tone: SceneCardTone = 'media';
  @Input() primaryLinkMode: SceneCardPrimaryLinkMode = 'scene';
  @Input() sceneRouteId: string | null = null;
  @Input() sceneQueryParams: Params | null = null;
  @Input() externalHref: string | null = null;
  @Input() studioBadgeRoute: SceneCardStudioBadgeRoute = 'none';
  /** Query params for the 'studio' link, e.g. a returnTo for its back link. */
  @Input() studioQueryParams: Params | null = null;
  @Input() topBadges: readonly SceneCardBadge[] = [];
  @Input() footerLink: SceneCardShellLink | null = null;
  @Input() footerLinkLabel: string | null = null;
  @Input() footerBadgeLabel: string | null = null;
  /** Stash scene id; shows a Play button that opens the built-in player. */
  @Input() playSceneId: string | null = null;
  /** Hover previews; off for posters, where a clip would play over the cover. */
  @Input() previews = true;
  @Input() playQueryParams: Params | null = null;
  @Input() progress: number | null = null;
  /** Which details the card shows under its title (Home rows can turn them off). */
  @Input() showStudio = true;
  @Input() showDate = true;
  /** Request, Find and status on the card. */
  @Input() showActions = true;
  /** Extra actions in a ⋯ menu on the picture (e.g. Continue Watching). */
  @Input() menuActions: readonly SceneCardMenuAction[] = [];
  /**
   * Grid, List or Compact, on a page that offers the choice (Browse,
   * Library). With it, the status is a pill in words on the picture, as on
   * Wanted and Downloads; Compact, with no room on the picture, says it in
   * the footer.
   */
  @Input() layout: ListView | null = null;
  /** On Library everything is in the library: saying so on every card is noise. */
  @Input({ transform: booleanAttribute }) hideAvailable = false;
  @Output() menuAction = new EventEmitter<string>();

  protected menuOpen = false;
  private readonly releaseSearch = inject(ReleaseSearchService);
  private readonly catalogBrowse = inject(CatalogBrowseService);
  private readonly playbackSettings = inject(PlaybackSettingsService);
  private readonly injector = inject(Injector);
  /**
   * Only cards that offer Find (other catalogs) use these: asked for then, so
   * every other card doesn't need them.
   */
  private wantsStore: CatalogWantsStore | null = null;
  private get catalogWants(): CatalogWantsStore {
    this.wantsStore ??= this.injector.get(CatalogWantsStore);
    return this.wantsStore;
  }
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected toggleMenu(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.menuOpen = !this.menuOpen;
  }

  protected closeMenuOnOutsideClick(event: Event): void {
    if (this.menuOpen && !this.host.nativeElement.contains(event.target as Node | null)) {
      this.menuOpen = false;
    }
  }

  protected closeMenuOnEscape(): void {
    if (!this.menuOpen) {
      return;
    }
    this.menuOpen = false;
    // Back to the ⋯ button, so keyboard users keep their place.
    this.host.nativeElement.querySelector<HTMLElement>('.card-menu-trigger')?.focus();
  }

  protected chooseAction(actionId: string, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.menuOpen = false;
    this.menuAction.emit(actionId);
  }

  /**
   * Library scenes get Stash's preview clip on hover (in view on touch), unless
   * Settings → Playback has card previews off.
   */
  protected previewUrl(): string | null {
    return this.previews && this.playSceneId && this.playbackSettings.previewsEnabled()
      ? `/api/playback/scenes/${encodeURIComponent(this.playSceneId)}/preview`
      : null;
  }

  /** The Play button, unless Settings → Playback has playback off. */
  protected playCommands(): readonly unknown[] | null {
    return this.playSceneId && this.playbackSettings.playbackEnabled()
      ? ['/watch', this.playSceneId]
      : null;
  }

  @Output() request = new EventEmitter<SceneRequestContext>();

  /** "Aug 14, 2025" for full dates; anything else is shown as given. */
  protected shownStudio(): string | null {
    return this.showStudio ? (this.item.studio ?? null) : null;
  }

  /** The date, when it's turned on and known. The length is on the picture. */
  protected metaParts(): Array<{ text: string; date?: string }> {
    const parts: Array<{ text: string; date?: string }> = [];
    if (this.showDate && this.item.releaseDate) {
      parts.push({ text: this.formatDate(this.item.releaseDate), date: this.item.releaseDate });
    }
    return parts;
  }

  protected formatDate(value: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
      return value;
    }
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  protected shellVariant(): 'default' | 'rail' {
    return this.variant === 'rail' ? 'rail' : 'default';
  }

  /** The status pill on the picture (Grid and List), in words. */
  protected statusPill(): { tone: StatusTone; label: string } | null {
    return this.layout === 'compact' ? null : this.layoutStatus();
  }

  /** Compact has no room on the picture: the pill goes in the row instead. */
  protected compactStatusPill(): { tone: StatusTone; label: string } | null {
    return this.layout === 'compact' ? this.layoutStatus() : null;
  }

  private layoutStatus(): { tone: StatusTone; label: string } | null {
    const status = this.item.status;
    if (
      !this.layout ||
      !status ||
      status.state === 'NOT_REQUESTED' ||
      (this.hideAvailable && status.state === 'AVAILABLE')
    ) {
      return null;
    }
    return {
      tone: sceneStatusBadgeModifier(status) as StatusTone,
      label: sceneStatusBadgeLabel(status),
    };
  }

  /** The status in the footer: not when a pill already says it. */
  protected footerStatusShown(): SceneStatus | null {
    return this.layout ? null : this.footerStatus();
  }

  protected statusIcon(): SceneStatus | null {
    if (this.layout) {
      return null;
    }
    const status = this.item.status;
    // Said once: not as an icon when the footer already says it in words.
    return status && status.state !== 'NOT_REQUESTED' && !this.showsFooterStatus() ? status : null;
  }

  /** The footer shows the status badge only when no Find or Search button takes its place. */
  protected showsFooterStatus(): boolean {
    return !!this.footerStatus() && !this.canFindDownloads() && !this.canSearchReleases();
  }

  protected primaryLink(): SceneCardShellLink {
    if (this.primaryLinkMode === 'external') {
      return {
        kind: 'external',
        href: this.externalHref ?? '',
        ariaLabel: this.item.title,
      };
    }

    // With playback off, a card that would play opens the library scene instead.
    const watchFallsBack =
      this.primaryLinkMode === 'watch' &&
      !!this.playSceneId &&
      !this.playbackSettings.playbackEnabled();

    if (this.primaryLinkMode === 'local' || watchFallsBack) {
      return {
        kind: 'router',
        commands: ['/library/scene', this.playSceneId ?? this.item.id],
        queryParams: this.sceneQueryParams ?? this.playQueryParams,
        ariaLabel: this.item.title,
      };
    }

    if (this.primaryLinkMode === 'watch' && this.playSceneId) {
      return {
        kind: 'router',
        commands: ['/watch', this.playSceneId],
        queryParams: this.playQueryParams,
        ariaLabel: `Play ${this.item.title}`,
      };
    }

    return {
      kind: 'router',
      commands: ['/scene', this.sceneRouteIdValue()],
      queryParams: this.sceneQueryParams,
      ariaLabel: this.item.title,
    };
  }

  protected studioBadgeLink(): SceneCardShellLink | null {
    if (this.studioBadgeRoute === 'none' || !this.item.studioId || !this.item.studio) {
      return null;
    }

    if (this.studioBadgeRoute === 'studio') {
      return {
        kind: 'router',
        commands: ['/studio', this.item.studioId],
        queryParams: this.studioQueryParams,
        ariaLabel: `View scenes from ${this.item.studio}`,
      };
    }

    if (this.studioBadgeRoute === 'library') {
      // Everything from the studio, the catalog's and yours, not just your library.
      return {
        kind: 'router',
        commands: ['/library/studio', this.item.studioId, 'all'],
        ariaLabel: `View scenes from ${this.item.studio}`,
      };
    }

    return {
      kind: 'router',
      commands: ['/scenes'],
      queryParams: {
        studios: this.item.studioId,
        studioNames: this.item.studio,
      },
      ariaLabel: `Filter ${this.studioBadgeRoute} by studio ${this.item.studio}`,
    };
  }

  protected footerLinkText(): string | null {
    if (!this.footerLink) {
      return null;
    }

    const label = this.footerLinkLabel?.trim() ?? '';
    return label.length > 0 ? label : null;
  }

  protected footerBadgeText(): string | null {
    const label = this.footerBadgeLabel?.trim() ?? '';
    return label.length > 0 ? label : null;
  }

  protected footerLinkIsExternal(): boolean {
    return this.footerLink?.kind === 'external';
  }

  protected footerLinkRouterCommands(): string | readonly unknown[] | null {
    return this.footerLink?.kind === 'router' ? this.footerLink.commands : null;
  }

  protected footerLinkQueryParams(): Params | null {
    return this.footerLink?.kind === 'router' ? (this.footerLink.queryParams ?? null) : null;
  }

  protected footerExternalHref(): string | null {
    if (this.footerLink?.kind !== 'external') {
      return null;
    }

    const href = this.footerLink.href.trim();
    return href.length > 0 ? href : null;
  }

  protected footerStatus(): SceneStatus | null {
    if (this.requestable || this.footerLinkText() || this.footerBadgeText()) {
      return null;
    }

    return this.item.status ?? null;
  }

  /**
   * A catalog scene Whisparr has but hasn't got a file for yet: its releases
   * can be picked right from the list.
   */
  protected canSearchReleases(): boolean {
    const state = this.item.status?.state;
    return (
      this.primaryLinkMode === 'scene' &&
      (state === 'REQUESTED' || state === 'DOWNLOADING' || state === 'FAILED')
    );
  }

  ngOnInit(): void {
    // Once for the whole app: whether lists can offer Find downloads.
    if (!this.requestable && this.catalogBrowse.providerForRequest()) {
      this.releaseSearch.checkProwlarr();
      // Once a minute at most, for every card: which of these are on Wanted.
      this.catalogWants.ensureLoaded();
    }
  }

  /**
   * A scene from a catalog Whisparr can't request from (FansDB browsing):
   * with Prowlarr set up, it can be found and downloaded right from the list.
   */
  protected canFindDownloads(): boolean {
    const state = this.item.status?.state;
    if (
      this.requestable ||
      this.primaryLinkMode !== 'scene' ||
      (state && state !== 'NOT_REQUESTED') ||
      !this.catalogBrowse.providerForRequest()
    ) {
      return false;
    }
    return this.releaseSearch.prowlarrReady() === true;
  }

  protected findDownloads(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.releaseSearch.open({
      stashId: this.sceneRouteIdValue(),
      title: this.item.title,
      source: 'prowlarr',
      provider: this.catalogBrowse.providerForRequest(),
    });
  }

  /** The bookmark on the picture: on the cards whose footer offers Find. */
  protected showCatalogWant(): boolean {
    return (
      this.showActions &&
      !this.requestable &&
      !this.footerLinkText() &&
      !this.footerBadgeText() &&
      this.canFindDownloads()
    );
  }

  /** On Stashboard's own Wanted, which Find missing searches Prowlarr for. */
  protected isCatalogWanted(): boolean {
    const provider = this.catalogBrowse.providerForRequest();
    return !!provider && this.catalogWants.isWanted(provider, this.sceneRouteIdValue());
  }

  protected catalogWantBusy(): boolean {
    const provider = this.catalogBrowse.providerForRequest();
    return !!provider && this.catalogWants.isBusy(provider, this.sceneRouteIdValue());
  }

  /** Adds a scene Whisparr can't request to Stashboard's own Wanted, or takes it off. */
  protected toggleCatalogWant(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const provider = this.catalogBrowse.providerForRequest();
    if (!provider) {
      return;
    }
    this.catalogWants.toggle(provider, this.sceneRouteIdValue()).then(
      (done) =>
        done === 'added'
          ? this.injector
              .get(AppNotificationsService)
              .success(
                'Added to Wanted',
                'Find missing searches Prowlarr for it on its next turns.',
              )
          : this.injector
              .get(AppNotificationsService)
              .success('Off Wanted', 'It won’t be searched for any more.'),
      (error: Error) =>
        this.injector.get(AppNotificationsService).error('Couldn’t change Wanted', error.message),
    );
  }

  protected searchReleases(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.releaseSearch.open({
      stashId: this.sceneRouteIdValue(),
      title: this.item.title,
      source: 'whisparr',
    });
  }

  protected requestScene(event: MouseEvent): void {
    event.stopPropagation();
    this.request.emit({
      id: this.item.id,
      title: this.item.title,
      imageUrl: this.item.imageUrl,
    });
  }

  private sceneRouteIdValue(): string {
    const sceneRouteId = this.sceneRouteId?.trim() ?? '';
    return sceneRouteId.length > 0 ? sceneRouteId : this.item.id;
  }
}
