/** Every catalog Stashboard can use; any of them can be the main one. */
export const CATALOG_PROVIDER_TYPES = ['STASHDB', 'FANSDB', 'JAVSTASH', 'THEPORNDB'] as const;

/** ThePornDB's API: its only address, filled in for you. */
export const THEPORNDB_API_URL = 'https://api.theporndb.net';
export type CatalogProviderType = (typeof CATALOG_PROVIDER_TYPES)[number];
export type IntegrationType = 'STASH' | 'WHISPARR' | 'PROWLARR' | 'SABNZBD' | CatalogProviderType;
export type IntegrationStatus = 'NOT_CONFIGURED' | 'CONFIGURED' | 'ERROR';
export type IntegrationTestStatus = 'CONFIGURED' | 'ERROR';
export type ReadinessState = 'NOT_SAVED' | 'SAVED' | 'TEST_FAILED' | 'READY';

export function isCatalogProviderType(
  type: string | null | undefined,
): type is CatalogProviderType {
  return (CATALOG_PROVIDER_TYPES as readonly string[]).includes(type ?? '');
}

export function integrationLabel(type: IntegrationType): string {
  switch (type) {
    case 'FANSDB':
      return 'FansDB';
    case 'JAVSTASH':
      return 'JAVStash';
    case 'THEPORNDB':
      return 'ThePornDB';
    case 'STASHDB':
      return 'StashDB';
    case 'STASH':
      return 'Stash';
    case 'WHISPARR':
      return 'Whisparr';
    case 'PROWLARR':
      return 'Prowlarr';
    case 'SABNZBD':
      return 'SABnzbd';
  }
}

export interface IntegrationResponse {
  type: IntegrationType;
  enabled: boolean;
  status: IntegrationStatus;
  name: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  lastHealthyAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
}

export interface IntegrationTestResponse extends Omit<IntegrationResponse, 'status'> {
  status: IntegrationTestStatus;
}

export interface UpdateIntegrationPayload {
  enabled?: boolean;
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  /** Removes the saved API key; a new apiKey wins over it. */
  clearApiKey?: boolean;
}

export function hasSavedIntegrationConfig(
  integration:
    Pick<IntegrationResponse, 'type' | 'name' | 'baseUrl' | 'hasApiKey'> | null | undefined,
): boolean {
  if (!integration) {
    return false;
  }

  if (isCatalogProviderType(integration.type)) {
    return !!integration.baseUrl?.trim();
  }

  return !!integration.baseUrl?.trim() || integration.hasApiKey || !!integration.name?.trim();
}

export function isIntegrationReady(
  integration:
    | Pick<IntegrationResponse, 'enabled' | 'status' | 'baseUrl' | 'lastHealthyAt'>
    | null
    | undefined,
): boolean {
  return (
    integration?.enabled === true &&
    integration.status === 'CONFIGURED' &&
    !!integration.baseUrl?.trim() &&
    !!integration.lastHealthyAt
  );
}

export function integrationReadinessState(
  integration:
    | Pick<
        IntegrationResponse,
        'type' | 'name' | 'baseUrl' | 'hasApiKey' | 'enabled' | 'status' | 'lastHealthyAt'
      >
    | null
    | undefined,
): ReadinessState {
  if (!integration || !hasSavedIntegrationConfig(integration)) {
    return 'NOT_SAVED';
  }

  if (integration.status === 'ERROR') {
    return 'TEST_FAILED';
  }

  return isIntegrationReady(integration) ? 'READY' : 'SAVED';
}

export function integrationReadinessLabel(state: ReadinessState): string {
  switch (state) {
    case 'NOT_SAVED':
      return 'Not saved';
    case 'SAVED':
      return 'Saved';
    case 'TEST_FAILED':
      return 'Test failed';
    case 'READY':
      return 'Ready';
  }
}

export function resolveConfiguredCatalogProviderType(
  integrations: ReadonlyArray<
    Pick<IntegrationResponse, 'type' | 'enabled' | 'status' | 'baseUrl' | 'lastHealthyAt'>
  >,
): CatalogProviderType | null {
  const configuredProviders = integrations.filter(
    (
      integration,
    ): integration is Pick<
      IntegrationResponse,
      'type' | 'enabled' | 'status' | 'baseUrl' | 'lastHealthyAt'
    > & { type: CatalogProviderType } =>
      isCatalogProviderType(integration.type) && isIntegrationReady(integration),
  );

  if (configuredProviders.length === 0) {
    return null;
  }

  const enabledConfiguredProviders = configuredProviders.filter(
    (integration) => integration.enabled,
  );
  if (enabledConfiguredProviders.length === 1) {
    return enabledConfiguredProviders[0].type;
  }

  return configuredProviders[0].type;
}
