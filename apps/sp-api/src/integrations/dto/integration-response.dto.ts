export class IntegrationResponseDto {
  type!:
    | 'STASHDB'
    | 'FANSDB'
    | 'JAVSTASH'
    | 'THEPORNDB'
    | 'STASH'
    | 'WHISPARR'
    | 'PROWLARR'
    | 'SABNZBD'
    | 'NZBGET'
    | 'NZBPORN'
    | 'PRDB';
  enabled!: boolean;
  status!: 'NOT_CONFIGURED' | 'CONFIGURED' | 'ERROR';
  name!: string | null;
  baseUrl!: string | null;
  hasApiKey!: boolean;
  /** NZBGet's username; null for the others. */
  username!: string | null;
  lastHealthyAt!: string | null;
  lastErrorAt!: string | null;
  lastErrorMessage!: string | null;
}
