import { SceneStatus } from '../../core/api/discover.types';

type SceneStatusLike = Pick<SceneStatus, 'state'>;

export function sceneStatusBadgeLabel(status: SceneStatusLike): string {
  switch (status.state) {
    case 'REQUESTED':
      return 'Wanted';
    case 'UNMONITORED':
      return 'Unmonitored';
    case 'DOWNLOADING':
      return 'Downloading';
    case 'IMPORT_PENDING':
      return 'Waiting for Stash';
    case 'AVAILABLE':
      return 'In library';
    case 'FAILED':
      return 'Failed';
    case 'NOT_REQUESTED':
    default:
      return 'Not added';
  }
}

/**
 * The same, short enough for a card's footer next to its date: a long one
 * pushes itself onto a line of its own and the card grows taller.
 */
export function sceneStatusShortLabel(status: SceneStatusLike): string {
  return status.state === 'IMPORT_PENDING' ? 'Importing' : sceneStatusBadgeLabel(status);
}

export function sceneStatusBadgeModifier(status: SceneStatusLike): string {
  switch (status.state) {
    case 'REQUESTED':
      return 'requested';
    case 'UNMONITORED':
      return 'unmonitored';
    case 'DOWNLOADING':
      return 'downloading';
    case 'IMPORT_PENDING':
      return 'import-pending';
    case 'AVAILABLE':
      return 'available';
    case 'FAILED':
      return 'failed';
    case 'NOT_REQUESTED':
    default:
      return 'not-requested';
  }
}

export function sceneStatusIconClass(status: SceneStatusLike): string {
  switch (status.state) {
    case 'REQUESTED':
      return 'pi pi-bookmark';
    case 'UNMONITORED':
      return 'pi pi-eye-slash';
    case 'DOWNLOADING':
      return 'pi pi-spinner pi-spin';
    case 'IMPORT_PENDING':
      return 'pi pi-upload';
    case 'AVAILABLE':
      return 'pi pi-check-circle';
    case 'FAILED':
      return 'pi pi-exclamation-circle';
    case 'NOT_REQUESTED':
    default:
      return 'pi pi-circle';
  }
}

export function sceneStatusIconVisible(status: SceneStatusLike): boolean {
  return status.state !== 'NOT_REQUESTED';
}
