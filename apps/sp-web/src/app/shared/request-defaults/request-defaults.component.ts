import { Component, Input, OnChanges, OnInit, SimpleChanges, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Message } from 'primeng/message';
import { Subscription } from 'rxjs';
import { Select } from 'primeng/select';
import { DiscoverService } from '../../core/api/discover.service';
import { SceneRequestOptionsQualityProfile } from '../../core/api/discover.types';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

interface ProfileOption {
  value: number | null;
  label: string;
}

interface FolderOption {
  value: string | null;
  label: string;
  disabled?: boolean;
}

/**
 * Whisparr's "Requests" settings, under its integration card: the quality
 * profile the Want sheet starts from, and that Following's automatic requests
 * use (issue #194). The sheet can still pick another for one request.
 */
@Component({
  selector: 'app-request-defaults',
  imports: [FormsModule, Message, Select],
  templateUrl: './request-defaults.component.html',
  styleUrl: './request-defaults.component.scss',
})
export class RequestDefaultsComponent implements OnInit, OnChanges {
  private readonly api = inject(DiscoverService);
  private readonly notifications = inject(AppNotificationsService);

  protected readonly loaded = signal(false);
  protected readonly loadError = signal(false);
  protected readonly saving = signal(false);
  protected readonly profilesError = signal<string | null>(null);
  protected readonly foldersError = signal<string | null>(null);
  protected readonly options = signal<ProfileOption[]>([]);
  protected readonly selected = signal<number | null>(null);
  protected readonly folderOptions = signal<FolderOption[]>([]);
  protected readonly selectedFolder = signal<string | null>(null);
  private loadSub: Subscription | null = null;

  /**
   * Changes when Whisparr is saved and tested (its address, its last good
   * test): the profiles are listed again, so a Whisparr that was off or
   * moved shows its own without reloading the page.
   */
  @Input() refreshKey: string | null = null;

  ngOnInit(): void {
    this.load();
  }

  ngOnChanges(changes: SimpleChanges): void {
    const change = changes['refreshKey'];
    if (change && !change.firstChange && change.previousValue !== change.currentValue) {
      this.load();
    }
  }

  protected load(): void {
    this.loadSub?.unsubscribe();
    this.loadError.set(false);
    this.loadSub = this.api.getRequestSettings().subscribe({
      next: (settings) => {
        const profiles = settings.qualityProfiles ?? [];
        this.options.set(optionsFor(profiles));
        // A default Whisparr no longer has shows as its first, which is what's used.
        this.selected.set(
          profiles.some((p) => p.id === settings.defaultQualityProfileId)
            ? settings.defaultQualityProfileId
            : null,
        );
        const folders = settings.rootFolders ?? [];
        this.folderOptions.set(folderOptionsFor(folders));
        // A folder Whisparr no longer has shows as its first, which is what's used.
        this.selectedFolder.set(
          folders.some((folder) => folder.path === settings.movieRootFolderPath)
            ? (settings.movieRootFolderPath ?? null)
            : null,
        );
        this.profilesError.set(settings.qualityProfilesError ?? null);
        this.foldersError.set(settings.rootFoldersError ?? null);
        this.loaded.set(true);
      },
      error: () => this.loadError.set(true),
    });
  }

  protected save(value: number | null): void {
    const before = this.selected();
    this.selected.set(value);
    this.saving.set(true);
    this.api.saveRequestSettings({ defaultQualityProfileId: value }).subscribe({
      next: () => {
        this.saving.set(false);
        this.notifications.success('Default quality profile saved.');
      },
      error: () => {
        this.saving.set(false);
        this.selected.set(before);
        this.notifications.error('Couldn’t save the default quality profile.');
      },
    });
  }

  protected saveFolder(value: string | null): void {
    const before = this.selectedFolder();
    this.selectedFolder.set(value);
    this.saving.set(true);
    this.api.saveRequestSettings({ movieRootFolderPath: value }).subscribe({
      next: () => {
        this.saving.set(false);
        this.notifications.success('Default folder for movies saved.');
      },
      error: () => {
        this.saving.set(false);
        this.selectedFolder.set(before);
        this.notifications.error('Couldn’t save the default folder for movies.');
      },
    });
  }
}

/** The folder full movies go to (issue #193): any of Whisparr's root folders. */
function folderOptionsFor(folders: Array<{ path: string; accessible: boolean }>): FolderOption[] {
  const first = folders.find((folder) => folder.accessible);
  return [
    { value: null, label: first ? `Whisparr’s first (${first.path})` : 'Whisparr’s first' },
    ...folders.map((folder) => ({
      value: folder.path,
      label: folder.accessible ? folder.path : `${folder.path} (unavailable)`,
      disabled: !folder.accessible,
    })),
  ];
}

function optionsFor(profiles: SceneRequestOptionsQualityProfile[]): ProfileOption[] {
  return [
    {
      value: null,
      label: profiles[0] ? `Whisparr’s first (${profiles[0].name})` : 'Whisparr’s first',
    },
    ...profiles.map((profile) => ({ value: profile.id, label: profile.name })),
  ];
}
