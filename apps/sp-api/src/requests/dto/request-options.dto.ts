export class RequestOptionsSceneDto {
  stashId!: string;
  title!: string;
  studio!: string | null;
}

export class RequestOptionsDefaultsDto {
  monitored!: boolean;
  searchForMovie!: boolean;
  /** The quality profile to preselect: the chosen default, or Whisparr's first. */
  qualityProfileId!: number | null;
  /**
   * The root folder to preselect: for a movie, the movie folder chosen in
   * Settings while Whisparr has it; null for Whisparr's first it can reach.
   */
  rootFolderPath!: string | null;
}

export class RequestOptionsRootFolderDto {
  id!: number;
  path!: string;
  accessible!: boolean;
}

export class RequestOptionsQualityProfileDto {
  id!: number;
  name!: string;
}

export class RequestOptionsTagDto {
  id!: number;
  label!: string;
}

export class RequestOptionsDto {
  scene!: RequestOptionsSceneDto;
  defaults!: RequestOptionsDefaultsDto;
  rootFolders!: RequestOptionsRootFolderDto[];
  qualityProfiles!: RequestOptionsQualityProfileDto[];
  tags!: RequestOptionsTagDto[];
}
