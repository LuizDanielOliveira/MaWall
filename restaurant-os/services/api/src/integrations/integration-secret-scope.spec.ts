import { ConfigService } from '@nestjs/config';
import { IntegrationMode } from '@prisma/client';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationSyncService } from './integration-sync.service';

describe('integration secret scope', () => {
  const owner = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    provider: 'nuvem-fiscal',
  };
  let vault: SecretResolverService;
  let foreignRef: string;

  beforeEach(() => {
    vault = new SecretResolverService(
      new ConfigService({
        SECRETS_MASTER_KEY: '11'.repeat(32),
        SECRETS_MASTER_KEY_VERSION: 1,
      }),
    );
    foreignRef = vault.sealScoped('client-secret', owner);
  });

  it('rejects a cross-tenant handle before creating a connection', async () => {
    const prisma = { $transaction: jest.fn() };
    const registry = {
      get: jest
        .fn()
        .mockReturnValue({ mode: 'SHADOW_READ_ONLY', contractVersion: 1 }),
    };
    const connections = new IntegrationConnectionsService(
      prisma as never,
      registry as never,
      {} as never,
      vault,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await expectResponseCode(
      connections.create({
        tenantId: 'tenant-b',
        branchId: 'branch-a',
        provider: owner.provider,
        displayName: 'Foreign secret',
        mode: IntegrationMode.SHADOW_READ_ONLY,
        secretRef: foreignRef,
      }),
      'INTEGRATION_SECRET_SCOPE_INVALID',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects test and pull with a cross-tenant handle before any HTTP call', async () => {
    const http = { request: jest.fn() };
    const adapter = new NuvemFiscalAdapter(vault, http);
    const context = {
      tenantId: 'tenant-b',
      branchId: owner.branchId,
      connectionId: 'connection-b',
      secretRef: foreignRef,
      config: { clientId: 'client-id', documentIds: ['nfce-1'] },
    };
    await expect(adapter.testConnection(context)).rejects.toThrow(
      'Referência de segredo',
    );
    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 1,
      }),
    ).rejects.toThrow('Referência de segredo');
    expect(http.request).not.toHaveBeenCalled();
  });

  it('rejects enqueueing sync when a persisted handle has the wrong scope', async () => {
    const connection = {
      id: 'connection-b',
      publicId: 'public-b',
      tenantId: 'tenant-b',
      branchId: owner.branchId,
      provider: owner.provider,
      adapterVersion: 1,
      secretRef: foreignRef,
      config: {},
    };
    const connections = {
      findScoped: jest.fn().mockResolvedValue(connection),
      assertConnectionSecretScope: jest.fn(() => {
        if (!vault.isScopedFor(foreignRef, connection)) {
          throw new Error('INTEGRATION_SECRET_SCOPE_INVALID');
        }
      }),
      assertConnectionExecutionPolicy: jest.fn(),
    };
    const prisma = { $transaction: jest.fn() };
    const service = new IntegrationSyncService(
      prisma as never,
      connections as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.start({
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        publicId: connection.publicId,
        stream: 'fiscal-documents',
        trigger: 'test',
      }),
    ).rejects.toThrow('INTEGRATION_SECRET_SCOPE_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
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
