import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import {
  IntegrationConnectionsService,
  integrationSourceConfig,
  normalizeProviderConfig,
} from './integration-connections.service';
import { IntegrationsController } from './integrations.controller';

describe('integration provider policy at API boundaries', () => {
  function subject(connectionConfig: unknown = { environment: 'sandbox' }) {
    const connection = {
      id: 'connection-1',
      publicId: 'public-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'nuvem-fiscal',
      adapterVersion: 1,
      displayName: 'Nuvem Fiscal',
      mode: IntegrationMode.SHADOW_READ_ONLY,
      status: IntegrationConnectionStatus.DRAFT,
      externalAccountRef: null,
      secretRef: null,
      config: connectionConfig,
      updatedAt: new Date('2026-07-14T12:00:00.000Z'),
    };
    const tx = {
      $queryRaw: jest.fn(),
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(connection),
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(connection),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    const adapter = {
      provider: 'nuvem-fiscal',
      contractVersion: 1,
      mode: 'SHADOW_READ_ONLY' as const,
      testConnection: jest.fn(),
    };
    const registry = { get: jest.fn().mockReturnValue(adapter) };
    const service = new IntegrationConnectionsService(
      prisma as never,
      registry as never,
      {} as never,
      { isScopedFor: jest.fn().mockReturnValue(true) } as never,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return { service, prisma, adapter };
  }

  it('rejects READ_ONLY for an adapter fixed to SHADOW_READ_ONLY', async () => {
    const { service, prisma } = subject();
    await expectResponseCode(
      service.create({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        provider: 'nuvem-fiscal',
        displayName: 'Nuvem Fiscal',
        mode: IntegrationMode.READ_ONLY,
        config: { environment: 'sandbox' },
      }),
      'INTEGRATION_MODE_NOT_ALLOWED',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ environment: 'production' }, 'NUVEM_FISCAL_PRODUCTION_DISABLED'],
    [
      { environment: 'sandbox', clientId: 'x'.repeat(192) },
      'INTEGRATION_PROVIDER_CONFIG_INVALID',
    ],
    [
      { environment: 'sandbox', documentIds: ['x'.repeat(192)] },
      'INTEGRATION_PROVIDER_CONFIG_INVALID',
    ],
    [
      {
        environment: 'sandbox',
        documentIds: Array.from(
          { length: 1_001 },
          (_, index) => `nfce-${index}`,
        ),
      },
      'INTEGRATION_PROVIDER_CONFIG_INVALID',
    ],
  ])(
    'rejects unsafe Nuvem Fiscal config before persistence',
    async (config, code) => {
      const { service, prisma } = subject();
      await expectResponseCode(
        service.create({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          provider: 'nuvem-fiscal',
          displayName: 'Nuvem Fiscal',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          config,
        }),
        code,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('accepts exactly one thousand unique Nuvem Fiscal document ids', () => {
    const documentIds = Array.from(
      { length: 1_000 },
      (_, index) => `nfce-${index}`,
    );
    expect(
      normalizeProviderConfig('nuvem-fiscal', {
        environment: 'sandbox',
        documentIds,
      }),
    ).toMatchObject({ documentIds });
  });

  it('keeps operational tuning outside the source identity fingerprint', () => {
    expect(
      integrationSourceConfig({
        documentIds: ['nfce-1'],
        syncPageSize: 100,
        syncMaxPages: 10,
        syncMaxItems: 1_000,
        syncMaxWallClockMs: 600_000,
        syncPullTimeoutMs: 30_000,
        syncLeaseMs: 90_000,
        // Comissao e parametro FINANCEIRO (congelado por pedido), nao
        // identidade da fonte: entrar no fingerprint faria "salvar comissao"
        // derrubar a conexao para DRAFT e apagar espelhos nao commitados.
        commissionBps: 1250,
      }),
    ).toEqual({ documentIds: ['nfce-1'] });
  });

  it('blocks update and test when an unsafe production config was persisted', async () => {
    const { service, prisma, adapter } = subject({ environment: 'production' });
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        displayName: 'Ainda insegura',
      }),
      'NUVEM_FISCAL_PRODUCTION_DISABLED',
    );
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'NUVEM_FISCAL_PRODUCTION_DISABLED',
    );
    expect(prisma.integrationConnection.update).not.toHaveBeenCalled();
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('rejects an unknown runtime mode at the controller boundary', () => {
    const connections = { create: jest.fn() };
    const controller = new IntegrationsController(
      connections as never,
      {} as never,
      {} as never,
    );
    expect(() =>
      controller.create(
        { tenantId: 'tenant-1', branchId: 'branch-1', sub: 'user-1' } as never,
        {
          provider: 'nuvem-fiscal',
          displayName: 'Nuvem Fiscal',
          mode: 'WRITE',
        } as never,
      ),
    ).toThrow('Modo da integracao invalido.');
    expect(connections.create).not.toHaveBeenCalled();
  });

  it('rejects an unknown runtime status at the controller boundary', () => {
    const connections = { update: jest.fn() };
    const controller = new IntegrationsController(
      connections as never,
      {} as never,
      {} as never,
    );
    expect(() =>
      controller.update(
        { tenantId: 'tenant-1', branchId: 'branch-1', sub: 'user-1' } as never,
        'public-1',
        { status: 'ACTIVE' } as never,
      ),
    ).toThrow('Status da integracao invalido.');
    expect(connections.update).not.toHaveBeenCalled();
  });
});

async function expectResponseCode(
  operation: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await operation;
  } catch (error: unknown) {
    if (!hasResponseCode(error)) throw error;
    expect(error.response.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to reject with ${expectedCode}`);
}

function hasResponseCode(
  value: unknown,
): value is { response: { code: unknown } } {
  if (!isRecord(value) || !isRecord(value.response)) return false;
  return 'code' in value.response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
