import { AdapterRegistryService } from './adapter-registry.service';
import {
  IntegrationAdapterError,
  type IntegrationAdapter,
} from './contracts/integration-adapter';

function adapter(
  provider: string,
  contractVersion: number,
  streams: readonly string[] = ['catalog'],
  baselineStreams: readonly string[] = streams,
): IntegrationAdapter {
  return {
    provider,
    contractVersion,
    mode: 'SHADOW_READ_ONLY',
    streams,
    baselineStreams,
    streamContracts: streams.map((stream) => ({
      stream,
      mode: 'SNAPSHOT' as const,
      entityTypes: ['PRODUCT'] as const,
    })),
    testConnection: jest.fn().mockResolvedValue({ ok: true, code: 'OK' }),
    pull: jest.fn().mockResolvedValue({
      records: [],
      nextCursor: null,
      watermark: null,
    }),
  };
}

function expectAdapterError(
  operation: () => unknown,
  expectedCode: string,
): void {
  let caught: unknown;
  try {
    operation();
  } catch (error: unknown) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(IntegrationAdapterError);
  if (!(caught instanceof IntegrationAdapterError)) return;
  expect(caught.code).toBe(expectedCode);
}

describe('AdapterRegistryService', () => {
  it('keeps old and new contracts addressable and exposes the latest by default', () => {
    const v1 = adapter('same-provider', 1);
    const v2 = adapter('same-provider', 2);
    const registry = new AdapterRegistryService([v2, v1]);

    expect(registry.get('same-provider')).toBe(v2);
    expect(registry.get('same-provider', 1)).toBe(v1);
    expect(registry.supportedVersions('same-provider')).toEqual([1, 2]);
    expect(registry.list()).toEqual([
      expect.objectContaining({
        provider: 'same-provider',
        displayName: 'Same Provider',
        contractVersion: 2,
        supportedVersions: [1, 2],
        capabilities: ['activity', 'health', 'settings'],
        setupSchema: { version: 1, fields: [] },
      }),
    ]);
  });

  it('publishes the typed iFood setup and tab capabilities', () => {
    const registry = new AdapterRegistryService([adapter('ifood', 1)]);

    expect(registry.list()).toEqual([
      expect.objectContaining({
        provider: 'ifood',
        displayName: 'iFood',
        capabilities: [
          'orders',
          'store',
          'catalog',
          'reviews',
          'activity',
          'health',
          'settings',
        ],
        setupSchema: expect.objectContaining({
          version: 1,
          fields: expect.arrayContaining([
            expect.objectContaining({
              key: 'clientSecret',
              type: 'secret',
              configTarget: 'secret',
            }),
          ]),
        }),
      }),
    ]);
  });

  it('fails closed when a stored contract is not deployed', () => {
    const registry = new AdapterRegistryService([adapter('provider-a', 2)]);

    expectAdapterError(
      () => registry.get('provider-a', 1),
      'INTEGRATION_ADAPTER_VERSION_UNAVAILABLE',
    );
  });

  it('rejects duplicate contracts and invalid baseline manifests at startup', () => {
    const v1 = adapter('provider-a', 1);
    expectAdapterError(
      () => new AdapterRegistryService([v1, v1]),
      'INTEGRATION_ADAPTER_VERSION_DUPLICATE',
    );
    expectAdapterError(
      () =>
        new AdapterRegistryService([
          adapter('provider-a', 1, ['catalog'], ['payments']),
        ]),
      'INTEGRATION_ADAPTER_MANIFEST_INVALID',
    );
  });
});
