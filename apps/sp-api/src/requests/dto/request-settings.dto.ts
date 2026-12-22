import { IsInt, Min, ValidateIf } from 'class-validator';

/** Settings → Integrations → Whisparr: what a request starts from. */
export class UpdateRequestSettingsDto {
  /** A Whisparr quality profile's id, or null for Whisparr's first one. */
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  defaultQualityProfileId!: number | null;
}

export interface RequestSettingsResponse {
  defaultQualityProfileId: number | null;
  /** Null until saved. */
  updatedAt: string | null;
}

export interface RequestSettingsWithProfilesResponse extends RequestSettingsResponse {
  /** Whisparr's quality profiles to choose from; empty when it can't be asked. */
  qualityProfiles: Array<{ id: number; name: string }>;
  /** Why Whisparr's profiles couldn't be listed, if they couldn't. */
  qualityProfilesError: string | null;
}
