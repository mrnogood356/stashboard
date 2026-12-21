import { IntegrationStatus } from '@prisma/client';
import {
  buildCatalogProviderSelectionConfig,
  getCatalogProviderLabel,
  instanceCatalogProviderTypeFromIntegrations,
  isCatalogProviderIntegrationType,
  normalizeCatalogSceneRefs,
  parseCatalogSceneRef,
  resolveCatalogProviderKey,
} from './catalog-provider.util';

describe('catalog provider util', () => {
  it('recognises JAVStash addresses', () => {
    expect(resolveCatalogProviderKey('https://javstash.org/graphql')).toBe(
      'JAVSTASH',
    );
    expect(getCatalogProviderLabel('JAVSTASH')).toBe('JAVStash');
    expect(isCatalogProviderIntegrationType('JAVSTASH')).toBe(true);
  });

  it('keeps a JAVStash link in Stash as a JAVStash scene', () => {
    const refs = normalizeCatalogSceneRefs([
      { endpoint: 'https://javstash.org/graphql', externalId: 'jav-1' },
      { endpoint: 'https://stashdb.org/graphql', externalId: 'stash-1' },
    ]);
    expect(refs).toEqual(['JAVSTASH|jav-1', 'STASHDB|stash-1']);
    expect(parseCatalogSceneRef('JAVSTASH|jav-1')).toEqual({
      providerKey: 'JAVSTASH',
      externalId: 'jav-1',
    });
  });

  it('can make JAVStash the main catalog, like FansDB', () => {
    const javstash = {
      type: 'JAVSTASH',
      enabled: true,
      status: IntegrationStatus.CONFIGURED,
      baseUrl: 'https://javstash.org/graphql',
      config: buildCatalogProviderSelectionConfig(),
    };
    expect(instanceCatalogProviderTypeFromIntegrations([javstash])).toBe(
      'JAVSTASH',
    );
  });
});
