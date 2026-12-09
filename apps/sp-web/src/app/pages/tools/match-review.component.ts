import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  MatchCandidate,
  MatchConfidence,
  MatchProposal,
  OrganizerApiService,
  OrganizerRun,
} from '../../core/api/organizer.service';
import { AppNotificationsService } from '../../core/notifications/app-notifications.service';

const CONFIDENCE: Record<MatchConfidence, string> = {
  exact: 'Same video',
  strong: 'Very likely',
  likely: 'Possible',
  weak: 'Unlikely',
};

/** Tags shown before "+N more". */
const TAGS_SHOWN = 8;

/**
 * The matches "Match all" found, waiting for you: nothing is saved until you
 * tick it here, so a wrong guess never reaches Stash.
 */
@Component({
  selector: 'app-match-review',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './match-review.component.html',
  styleUrls: ['./tools-shared.scss', './match-review.component.scss'],
})
export class MatchReviewComponent implements OnChanges {
  private readonly api = inject(OrganizerApiService);
  private readonly notifications = inject(AppNotificationsService);

  /** Changes whenever a run finishes, so the list is read again. */
  @Input() reloadKey = 0;
  /** Another organizer run is going: saving waits for it. */
  @Input() busy = false;
  /** Saving started a run on the server; the page follows it. */
  @Output() readonly started = new EventEmitter<OrganizerRun>();
  /** How many are waiting, whenever that changes. */
  @Output() readonly counted = new EventEmitter<number>();

  protected readonly confidenceLabel = CONFIDENCE;
  protected readonly proposals = signal<MatchProposal[]>([]);
  /** Cards answered here so far, which version each was and when: see load(). */
  private drops = 0;
  private readonly dropped = new Map<string, Map<string, number>>();
  /** Lists asked for so far, and the newest one shown: an older one is ignored. */
  private loads = 0;
  private shownLoad = 0;
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly working = signal(false);
  /** Scenes whose whole tag list is open. */
  private readonly allTags = signal<ReadonlySet<string>>(new Set());
  protected readonly pickedCount = computed(() => this.picked().size);
  protected readonly exactCount = computed(
    () => this.proposals().filter((entry) => entry.match.confidence === 'exact').length,
  );

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['reloadKey']) {
      this.load();
    }
  }

  protected isPicked(sceneId: string): boolean {
    return this.picked().has(sceneId);
  }

  protected toggle(sceneId: string): void {
    this.picked.update((current) => {
      const next = new Set(current);
      if (!next.delete(sceneId)) {
        next.add(sceneId);
      }
      return next;
    });
  }

  protected pickAll(): void {
    this.picked.set(new Set(this.proposals().map((entry) => entry.scene.id)));
  }

  protected pickExact(): void {
    this.picked.set(
      new Set(
        this.proposals()
          .filter((entry) => entry.match.confidence === 'exact')
          .map((entry) => entry.scene.id),
      ),
    );
  }

  protected pickNone(): void {
    this.picked.set(new Set());
  }

  protected save(sceneIds: string[] = [...this.picked()]): void {
    if (sceneIds.length === 0 || this.working()) {
      return;
    }
    this.working.set(true);
    const sent = this.versionsOf(sceneIds);
    this.api.saveProposals(sceneIds).subscribe({
      next: (run) => {
        this.working.set(false);
        this.drop(sceneIds, sent);
        this.started.emit(run);
      },
      error: (error: { error?: { message?: string } }) => {
        this.working.set(false);
        this.notifications.error(
          'Couldn’t save the matches',
          error?.error?.message ?? 'Try again in a moment.',
        );
      },
    });
  }

  protected dismiss(sceneIds: string[] = [...this.picked()]): void {
    if (sceneIds.length === 0 || this.working()) {
      return;
    }
    this.working.set(true);
    const answered = new Set(sceneIds);
    const sent = this.versionsOf(sceneIds);
    this.api
      .dismissProposals(this.proposals().filter((entry) => answered.has(entry.scene.id)))
      .subscribe({
        // Each batch's cards go as soon as it's done, so a later failure
        // (and a failed reload after it) doesn't leave dismissed ones showing.
        next: (done) => this.drop(done.sceneIds, sent),
        complete: () => this.working.set(false),
        error: (error: { status?: number; error?: { message?: string } }) => {
          this.working.set(false);
          // A card changed since it was shown (409), or a big selection went
          // partly through: show the cards as they are now.
          this.notifications.error(
            'Couldn’t dismiss them',
            error?.status === 409
              ? (error.error?.message ?? 'Try again.')
              : 'Try again in a moment.',
          );
          this.load();
        },
      });
  }

  /** The performers to show: with photos when the source sent them. */
  protected castOf(match: MatchCandidate): Array<{ name: string; imageUrl: string | null }> {
    return match.cast ?? match.performers.map((name) => ({ name, imageUrl: null }));
  }

  protected shownTags(proposal: MatchProposal): string[] {
    const tags = proposal.match.tags ?? [];
    return this.allTags().has(proposal.scene.id) ? tags : tags.slice(0, TAGS_SHOWN);
  }

  protected showAllTags(sceneId: string): void {
    this.allTags.update((current) => new Set([...current, sceneId]));
  }

  /** Swaps in one of the alternatives; it's saved only when you save. */
  protected choose(proposal: MatchProposal, candidateId: string): void {
    if (this.working()) {
      return;
    }
    this.working.set(true);
    this.api.chooseProposal(proposal.scene.id, candidateId).subscribe({
      next: (updated) => {
        this.working.set(false);
        this.proposals.update((list) =>
          list.map((entry) => (entry.scene.id === updated.scene.id ? updated : entry)),
        );
      },
      error: (error: { error?: { message?: string } }) => {
        this.working.set(false);
        this.notifications.error(
          'Couldn’t switch the match',
          error?.error?.message ?? 'Try again in a moment.',
        );
      },
    });
  }

  protected folderOf(proposal: MatchProposal): string {
    return proposal.scene.folder;
  }

  /** Which version of each card is being answered, as it was sent. */
  private versionsOf(sceneIds: string[]): Map<string, string> {
    const wanted = new Set(sceneIds);
    return new Map(
      this.proposals()
        .filter((entry) => wanted.has(entry.scene.id))
        .map((entry) => [entry.scene.id, entry.foundAt]),
    );
  }

  /**
   * Takes away the answered cards. Only the version that was sent goes: a
   * reload that already brought a new card for the scene keeps it.
   */
  private drop(sceneIds: string[], sent: ReadonlyMap<string, string>): void {
    this.drops += 1;
    const gone = new Set(sceneIds);
    for (const id of sceneIds) {
      const foundAt = sent.get(id);
      if (foundAt !== undefined) {
        // Each answered version is kept, so a replacement answered later
        // doesn't let an older list bring this one back.
        const versions = this.dropped.get(id) ?? new Map<string, number>();
        versions.set(foundAt, this.drops);
        this.dropped.set(id, versions);
      }
    }
    this.proposals.update((list) =>
      list.filter(
        (entry) => !gone.has(entry.scene.id) || entry.foundAt !== sent.get(entry.scene.id),
      ),
    );
    this.counted.emit(this.proposals().length);
    const showing = new Set(this.proposals().map((entry) => entry.scene.id));
    this.picked.update((current) => new Set([...current].filter((id) => showing.has(id))));
  }

  private load(): void {
    const asked = this.drops;
    const load = ++this.loads;
    this.api.proposals().subscribe({
      next: (loaded) => {
        // A newer list already showed: this older one would only undo it.
        if (load < this.shownLoad) {
          return;
        }
        this.shownLoad = load;
        // A card answered after this list was asked for (say, by a later
        // Dismiss batch) stays gone. A new card for that scene still shows,
        // and so does one found again after that.
        const list = loaded.filter((entry) => {
          const answeredAt = this.dropped.get(entry.scene.id)?.get(entry.foundAt) ?? 0;
          return answeredAt <= asked;
        });
        this.proposals.set(list);
        this.counted.emit(list.length);
        const ids = new Set(list.map((entry) => entry.scene.id));
        this.picked.update((current) => new Set([...current].filter((id) => ids.has(id))));
      },
      error: () => undefined,
    });
  }
}
