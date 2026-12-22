import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/**
 * Settings → Integrations → Whisparr: what a request starts from. Either
 * can be saved alone; one left out stays as it is.
 */
export class UpdateRequestSettingsDto {
  /** A Whisparr quality profile's id, or null for Whisparr's first one. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  defaultQualityProfileId?: number | null;

  /**
   * The Whisparr root folder a full movie starts from (issue #193), or null
   * for Whisparr's first one it can reach.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(4096)
  movieRootFolderPath?: string | null;
}

export interface RequestSettingsResponse {
  defaultQualityProfileId: number | null;
  movieRootFolderPath: string | null;
  /** Null until saved. */
  updatedAt: string | null;
}

export interface RequestSettingsWithProfilesResponse extends RequestSettingsResponse {
  /** Whisparr's quality profiles to choose from; empty when it can't be asked. */
  qualityProfiles: Array<{ id: number; name: string }>;
  /** Whisparr's root folders to choose from; empty when it can't be asked. */
  rootFolders: Array<{ path: string; accessible: boolean }>;
  /** Why Whisparr's profiles couldn't be listed, if they couldn't. */
  qualityProfilesError: string | null;
  /** Why Whisparr's root folders couldn't be listed, if only they couldn't. */
  rootFoldersError?: string | null;
}
