import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import { IntegrationConnectionsService } from './integration-connections.service';

describe('IntegrationConnectionsService activation policy', () => {
  function setup(input: {
    status: IntegrationConnectionStatus;
    entitlementEnabled?: boolean;
    limit?: number | null;
    otherConnections?: number;
  }) {
    const updatedAt = new Date('2026-07-14T12:00:00.000Z');
    const connection = {
      id: 'connection-1',
      publicId: 'public-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'fixture-br-pos',
      adapterVersion: 1,
      mode: IntegrationMode.SHADOW_READ_ONLY,
      secretRef: null,
      config: {},
      status: input.status,
      updatedAt,
    };
    const findFirst = jest
      .fn<(input?: unknown) => Promise<unknown>>()
      .mockResolvedValue(connection);
    const captured: {
      transactionalUpdate: unknown;
      outsideUpdate: unknown;
      transactionalCount: number;
    } = {
      transactionalUpdate: undefined,
      outsideUpdate: undefined,
      transactionalCount: 1,
    };
    const transactionalUpdateMany = jest.fn((updateInput: unknown) => {
      captured.transactionalUpdate = updateInput;
      return Promise.resolve({ count: captured.transactionalCount });
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      integrationConnection: {
        findFirst,
        count: jest.fn().mockResolvedValue(input.otherConnections ?? 0),
        updateMany: transactionalUpdateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue(connection),
      },
    };
    const outsideUpdateMany = jest.fn((updateInput: unknown) => {
      captured.outsideUpdate = updateInput;
      return Promise.resolve({ count: 0 });
    });
    const prisma = {
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(connection),
        updateMany: outsideUpdateMany,
      },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const adapter = {
      contractVersion: 1,
      mode: 'SHADOW_READ_ONLY' as const,
      testConnection: jest.fn(
        (context: unknown): Promise<{ ok: boolean; code: string }> => {
          void context;
          return Promise.reject(new Error('testConnection mock not primed'));
        },
      ),
    };
    const registry = { get: jest.fn().mockReturnValue(adapter) };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({
        enabled: input.entitlementEnabled ?? true,
        limit: input.limit ?? 1,
      }),
    };
    const secrets = { isScopedFor: jest.fn().mockReturnValue(true) };
    return {
      service: new IntegrationConnectionsService(
        prisma as never,
        registry as never,
        entitlements as never,
        secrets as never,
      ),
      adapter,
      prisma,
      tx,
      captured,
    };
  }

  it('never lets connection test reactivate a disconnected connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('never lets connection test reactivate a paused connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.PAUSED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('rechecks quota before test can activate an old connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      limit: 1,
      otherConnections: 1,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('fails closed when the current subscription no longer enables integrations', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      entitlementEnabled: false,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'COMMERCIAL_CAPABILITY_DISABLED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('preserves a pause applied while the external health request is running', async () => {
    const { service, adapter, tx, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockImplementation(() => {
      tx.integrationConnection.findFirst.mockResolvedValue({
        status: IntegrationConnectionStatus.PAUSED,
        updatedAt: new Date('2026-07-14T12:00:01.000Z'),
      });
      return Promise.resolve({ ok: true, code: 'HEALTHY' });
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
    const fallbackUpdate = requireRecord(
      captured.outsideUpdate,
      'fallback connection update',
    );
    const fallbackWhere = requireRecord(fallbackUpdate.where, 'fallback where');
    expect(fallbackWhere.status).toEqual({
      in: [
        IntegrationConnectionStatus.DRAFT,
        IntegrationConnectionStatus.ACTIVE,
        IntegrationConnectionStatus.DEGRADED,
      ],
    });
  });

  it('uses compare-and-swap before applying a successful health result', async () => {
    const { service, adapter, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockResolvedValue({ ok: true, code: 'HEALTHY' });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const healthUpdate = requireRecord(
      captured.transactionalUpdate,
      'health connection update',
    );
    const healthWhere = requireRecord(healthUpdate.where, 'health where');
    expect(healthWhere.status).toBe(IntegrationConnectionStatus.DEGRADED);
    expect(healthWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
  });

  it('treats DISCONNECTED as terminal for PATCH state transitions', async () => {
    const { service, tx } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_TERMINAL',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
  });

  it('uses compare-and-swap for concurrent PATCH state changes', async () => {
    const { service, captured } = setup({
      status: IntegrationConnectionStatus.ACTIVE,
    });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const patchUpdate = requireRecord(
      captured.transactionalUpdate,
      'patch connection update',
    );
    const patchWhere = requireRecord(patchUpdate.where, 'patch where');
    expect(patchWhere.status).toBe(IntegrationConnectionStatus.ACTIVE);
    expect(patchWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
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

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Expected ${label} to be an object`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
