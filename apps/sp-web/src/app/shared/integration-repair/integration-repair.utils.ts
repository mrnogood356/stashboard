import { HttpErrorResponse } from '@angular/common/http';
import { FormControl, FormGroup } from '@angular/forms';
import {
  IntegrationResponse,
  IntegrationType,
  NZBPORN_API_URL,
  PRDB_API_URL,
  THEPORNDB_API_URL,
  UpdateIntegrationPayload,
  isCatalogProviderType,
} from '../../core/api/integrations.types';

export interface IntegrationActionState {
  running: boolean;
  success: string | null;
  error: string | null;
}

export type IntegrationForm = FormGroup<{
  name: FormControl<string>;
  baseUrl: FormControl<string>;
  apiKey: FormControl<string>;
  /** NZBGet's username (its password is the apiKey). */
  username: FormControl<string>;
  /** Remove the saved key (when no new one is typed). */
  clearApiKey: FormControl<boolean>;
  enabled: FormControl<boolean>;
}>;

export function createIntegrationForm(): IntegrationForm {
  return new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    baseUrl: new FormControl('', { nonNullable: true }),
    apiKey: new FormControl('', { nonNullable: true }),
    username: new FormControl('', { nonNullable: true }),
    clearApiKey: new FormControl(false, { nonNullable: true }),
    enabled: new FormControl(true, { nonNullable: true }),
  });
}

export function createEmptyIntegrationsRecord(): Record<
  IntegrationType,
  IntegrationResponse | null
> {
  return {
    STASH: null,
    WHISPARR: null,
    PROWLARR: null,
    SABNZBD: null,
    NZBGET: null,
    NZBPORN: null,
    PRDB: null,
    STASHDB: null,
    FANSDB: null,
    JAVSTASH: null,
    THEPORNDB: null,
  };
}

export function mapIntegrationsByType(
  integrations: IntegrationResponse[],
): Record<IntegrationType, IntegrationResponse | null> {
  const byType = createEmptyIntegrationsRecord();

  for (const integration of integrations) {
    byType[integration.type] = integration;
  }

  return byType;
}

export function createActionState(): IntegrationActionState {
  return {
    running: false,
    success: null,
    error: null,
  };
}

export function createActionStateRecord(): Record<IntegrationType, IntegrationActionState> {
  return {
    STASH: createActionState(),
    WHISPARR: createActionState(),
    PROWLARR: createActionState(),
    SABNZBD: createActionState(),
    NZBGET: createActionState(),
    NZBPORN: createActionState(),
    PRDB: createActionState(),
    STASHDB: createActionState(),
    FANSDB: createActionState(),
    JAVSTASH: createActionState(),
    THEPORNDB: createActionState(),
  };
}

export function patchActionState(
  store: {
    update: (
      updater: (
        state: Record<IntegrationType, IntegrationActionState>,
      ) => Record<IntegrationType, IntegrationActionState>,
    ) => void;
  },
  type: IntegrationType,
  patch: Partial<IntegrationActionState>,
): void {
  store.update((current) => ({
    ...current,
    [type]: {
      ...current[type],
      ...patch,
    },
  }));
}

export function buildIntegrationPayload(
  type: IntegrationType,
  form: IntegrationForm,
): UpdateIntegrationPayload {
  const formValue = form.getRawValue();
  const payload: UpdateIntegrationPayload = {
    enabled: isCatalogProviderType(type) ? true : formValue.enabled,
    name: normalizeInput(formValue.name),
    baseUrl: normalizeInput(formValue.baseUrl),
  };

  // NZBGet signs in with a username; a blank one clears it.
  if (type === 'NZBGET') {
    payload.username = formValue.username.trim();
  }

  const apiKey = normalizeInput(formValue.apiKey);
  if (apiKey) {
    payload.apiKey = apiKey;
  } else if (formValue.clearApiKey) {
    payload.clearApiKey = true;
  }

  return payload;
}

/** The address to show: the saved one, or ThePornDB's (it has only one). */
export function defaultBaseUrl(
  type: IntegrationType,
  integration: IntegrationResponse | null,
): string {
  return (
    integration?.baseUrl ??
    (type === 'THEPORNDB'
      ? THEPORNDB_API_URL
      : type === 'NZBPORN'
        ? NZBPORN_API_URL
        : type === 'PRDB'
          ? PRDB_API_URL
          : '')
  );
}

/** Where a catalog's key comes from, when it's not obvious. */
export const THEPORNDB_TOKEN_HELP =
  'ThePornDB needs an API token: make one at theporndb.net (your profile → API Tokens) and paste it as the API key. Its address is filled in.';

/** Help text, with ThePornDB's token note added to its panel. */
export function withCatalogKeyHelp(type: IntegrationType, help: string | null): string | null {
  if (type !== 'THEPORNDB') {
    return help;
  }
  return help ? `${help} ${THEPORNDB_TOKEN_HELP}` : THEPORNDB_TOKEN_HELP;
}

export function defaultEnabledValue(
  type: IntegrationType,
  integration: IntegrationResponse | null,
): boolean {
  if (integration) {
    return integration.enabled;
  }

  return isCatalogProviderType(type) ? false : true;
}

export function normalizeInput(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

export function formatOptionalDateTime(value: string | null): string | null {
  return value ? formatDateTime(value) : null;
}

export function describeMutationError(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const message = error.error?.message;
    if (typeof message === 'string' && message.trim().length > 0) {
      return message;
    }

    if (Array.isArray(message) && message.length > 0) {
      return message.join(' ');
    }
  }

  return fallback;
}
