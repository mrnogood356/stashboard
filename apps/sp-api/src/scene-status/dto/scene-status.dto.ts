export const SCENE_STATUS_VALUES = [
  'NOT_REQUESTED',
  'REQUESTED',
  // In Whisparr without a file, but not monitored: ignored until you request it.
  'UNMONITORED',
  'DOWNLOADING',
  'IMPORT_PENDING',
  'AVAILABLE',
  'FAILED',
] as const;

export type SceneStatus = (typeof SCENE_STATUS_VALUES)[number];

export const SCENE_REQUESTABLE_STATUS_VALUES = [
  'NOT_REQUESTED',
  'UNMONITORED',
] as const;

export function isSceneStatusRequestable(status: {
  state: SceneStatus;
}): boolean {
  return (SCENE_REQUESTABLE_STATUS_VALUES as readonly string[]).includes(
    status.state,
  );
}

export class SceneStatusDto {
  state!: SceneStatus;
  /** Whisparr's queue state for a failed scene, where known: the step it stopped at. */
  queueState?: string | null;
}
