import { Inject, Injectable } from '@nestjs/common';
import {
  IntegrationAdapterError,
  type IntegrationAdapter,
} from './contracts/integration-adapter';
import { CANONICAL_ENTITY_TYPES } from './contracts/canonical-contract';
import {
  assertProviderManifest,
  providerManifestFor,
} from './contracts/integration-provider-manifest';

export const INTEGRATION_ADAPTERS = Symbol('INTEGRATION_ADAPTERS');

@Injectable()
export class AdapterRegistryService {
  private readonly adapters: Map<string, Map<number, IntegrationAdapter>>;

  constructor(
    @Inject(INTEGRATION_ADAPTERS)
    adapters: readonly IntegrationAdapter[],
  ) {
    this.adapters = new Map();
    for (const adapter of adapters) {
      assertAdapterManifest(adapter);
      // O manifesto de APRESENTACAO entra na mesma porta que o de streams: um
      // provider so passa a existir aqui depois de declarar capabilities do
      // vocabulario fechado e um setupSchema coerente. Validar so na leitura
      // deixaria o processo subir e quebrar na tela de quem configura.
      assertProviderManifest(adapter.provider, providerManifestFor(adapter));
      const versions =
        this.adapters.get(adapter.provider) ??
        new Map<number, IntegrationAdapter>();
      if (versions.has(adapter.contractVersion)) {
        throw new IntegrationAdapterError(
          'INTEGRATION_ADAPTER_VERSION_DUPLICATE',
          `Adapter duplicado para ${adapter.provider} v${adapter.contractVersion}.`,
        );
      }
      versions.set(adapter.contractVersion, adapter);
      this.adapters.set(adapter.provider, versions);
    }
  }

  get(provider: string, contractVersion?: number) {
    const versions = this.adapters.get(provider);
    if (!versions) {
      throw new IntegrationAdapterError(
        'INTEGRATION_PROVIDER_UNSUPPORTED',
        `Provider nao suportado: ${provider}.`,
      );
    }
    const version = contractVersion ?? Math.max(...versions.keys());
    const adapter = versions.get(version);
    if (!adapter) {
      throw new IntegrationAdapterError(
        'INTEGRATION_ADAPTER_VERSION_UNAVAILABLE',
        `Adapter indisponivel para ${provider} v${version}.`,
      );
    }
    return adapter;
  }

  supportedVersions(provider: string) {
    const versions = this.adapters.get(provider);
    if (!versions) return [];
    return [...versions.keys()].sort((left, right) => left - right);
  }

  list() {
    return [...this.adapters.keys()].sort().map((provider) => {
      const adapter = this.get(provider);
      const manifest = providerManifestFor(adapter);
      return {
        provider: adapter.provider,
        displayName: manifest.displayName,
        contractVersion: adapter.contractVersion,
        supportedVersions: this.supportedVersions(provider),
        streams: [...adapter.streams],
        baselineStreams: [...adapter.baselineStreams],
        mode: adapter.mode,
        capabilities: [...manifest.capabilities],
        setupSchema: {
          version: manifest.setupSchema.version,
          fields: manifest.setupSchema.fields.map((field) => ({
            ...field,
            ...(field.options
              ? { options: field.options.map((option) => ({ ...option })) }
              : {}),
          })),
        },
      };
    });
  }
}

function assertAdapterManifest(adapter: IntegrationAdapter) {
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(adapter.provider)) {
    throw new IntegrationAdapterError(
      'INTEGRATION_ADAPTER_MANIFEST_INVALID',
      'Provider do adapter invalido.',
    );
  }
  if (
    !Number.isSafeInteger(adapter.contractVersion) ||
    adapter.contractVersion < 1
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_ADAPTER_MANIFEST_INVALID',
      `Versao invalida para ${adapter.provider}.`,
    );
  }
  const streams = [...adapter.streams];
  const baselines = [...adapter.baselineStreams];
  const contracts = [...adapter.streamContracts];
  const contractStreams = contracts.map(({ stream }) => stream);
  const baselineEntityTypes = contracts
    .filter(({ stream }) => baselines.includes(stream))
    .flatMap(({ entityTypes }) => [...entityTypes]);
  const allEntityTypes = contracts.flatMap(({ entityTypes }) => [
    ...entityTypes,
  ]);
  // Um provider pode legitimamente NAO ter baseline: uma fila de eventos que
  // se esvazia conforme e confirmada nunca entrega o conjunto completo, e
  // exigir baseline forcava esses adapters a se declararem SNAPSHOT. A
  // consequencia era grave — um ciclo sem eventos novos virava "a fonte
  // esvaziou" e disparava tombstone em tudo que ja havia sido espelhado.
  //
  // Quando HA baseline, as garantias antigas continuam valendo integralmente:
  // ele precisa ser SNAPSHOT e cobrir todo tipo de entidade que o adapter
  // produz, senao uma entidade ficaria sem fonte de verdade para reconciliar.
  const hasBaseline = baselines.length > 0;
  if (
    streams.length === 0 ||
    new Set(streams).size !== streams.length ||
    streams.some((stream) => !/^[a-z][a-z0-9-]{0,63}$/.test(stream)) ||
    new Set(baselines).size !== baselines.length ||
    baselines.some((stream) => !streams.includes(stream)) ||
    contracts.length !== streams.length ||
    new Set(contractStreams).size !== contractStreams.length ||
    new Set(baselineEntityTypes).size !== baselineEntityTypes.length ||
    (hasBaseline &&
      allEntityTypes.some(
        (entityType) => !baselineEntityTypes.includes(entityType),
      )) ||
    streams.some((stream) => !contractStreams.includes(stream)) ||
    contracts.some(
      (contract) =>
        contract.entityTypes.length === 0 ||
        new Set(contract.entityTypes).size !== contract.entityTypes.length ||
        contract.entityTypes.some(
          (entityType) => !CANONICAL_ENTITY_TYPES.includes(entityType),
        ) ||
        (baselines.includes(contract.stream) && contract.mode !== 'SNAPSHOT'),
    )
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_ADAPTER_MANIFEST_INVALID',
      `Streams invalidos para ${adapter.provider} v${adapter.contractVersion}.`,
    );
  }
}
