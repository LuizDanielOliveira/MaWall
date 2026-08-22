import type { IntegrationAdapter } from './integration-adapter';

export const INTEGRATION_PROVIDER_CAPABILITIES = [
  'orders',
  'store',
  'catalog',
  'reviews',
  /// Financeiro do canal lido do parceiro (Financial v3): vendas, eventos,
  /// liquidacoes, antecipacoes e conciliacao.
  'finance',
  'activity',
  'health',
  'settings',
] as const;

export type IntegrationProviderCapability =
  (typeof INTEGRATION_PROVIDER_CAPABILITIES)[number];

export type ProviderSetupField = {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'select' | 'multiline';
  required: boolean;
  configTarget: 'config' | 'secret';
  options?: readonly { value: string; label: string }[];
};

export type IntegrationProviderManifest = {
  displayName: string;
  capabilities: readonly IntegrationProviderCapability[];
  setupSchema: {
    version: 1;
    fields: readonly ProviderSetupField[];
  };
};

const COMMON_CAPABILITIES = ['activity', 'health', 'settings'] as const;

const KNOWN_PROVIDER_MANIFESTS: Readonly<
  Record<string, IntegrationProviderManifest>
> = {
  ifood: {
    displayName: 'iFood',
    capabilities: [
      'orders',
      'store',
      'catalog',
      'reviews',
      'finance',
      ...COMMON_CAPABILITIES,
    ],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'merchantId',
          label: 'Merchant ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientId',
          label: 'Client ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientSecret',
          label: 'Client secret',
          type: 'secret',
          required: true,
          configTarget: 'secret',
        },
        {
          key: 'commissionBps',
          label: 'Comissao (pontos-base)',
          type: 'text',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'nuvem-fiscal': {
    displayName: 'Nuvem Fiscal',
    capabilities: COMMON_CAPABILITIES,
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'environment',
          label: 'Ambiente',
          type: 'select',
          required: true,
          configTarget: 'config',
          options: [{ value: 'sandbox', label: 'Sandbox' }],
        },
        {
          key: 'clientId',
          label: 'Client ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientSecret',
          label: 'Client secret',
          type: 'secret',
          required: true,
          configTarget: 'secret',
        },
        {
          key: 'documentIds',
          label: 'IDs de documentos',
          type: 'multiline',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'fixture-br-pos': {
    displayName: 'Fixture BR POS',
    capabilities: ['catalog', ...COMMON_CAPABILITIES],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'fixtureRecords',
          label: 'Registros da fixture',
          type: 'multiline',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'csv-br-pos': {
    displayName: 'CSV BR POS',
    capabilities: ['catalog', ...COMMON_CAPABILITIES],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'sourceRef',
          label: 'Referencia do arquivo CSV',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
      ],
    },
  },
};

/** Safe generic presentation for future adapters unknown to the current UI. */
export function providerManifestFor(
  adapter: IntegrationAdapter,
): IntegrationProviderManifest {
  return (
    KNOWN_PROVIDER_MANIFESTS[adapter.provider] ?? {
      displayName: humanizeProvider(adapter.provider),
      capabilities: COMMON_CAPABILITIES,
      setupSchema: { version: 1, fields: [] },
    }
  );
}

function humanizeProvider(provider: string) {
  return provider
    .split('-')
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join(' ');
}
