import { ConfigService } from '@nestjs/config';
import { IfoodAdapter } from './adapters/ifood.adapter';
import type {
  AdapterContext,
  HttpRequest,
  HttpResponse,
} from './contracts/integration-adapter';
import {
  assertIfoodOrdersRequest,
  ifoodCredentialFingerprint,
  ifoodModuleCredentialFingerprint,
  readIfoodCredentials,
  ifoodRequestModule,
  ifoodProductionModule,
} from './ifood-production-policy';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { ChannelAvailabilityService } from './channel-availability.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsPlatformController } from './integrations-platform.controller';
import {
  ReleaseCapabilityGuard,
  REQUIRED_RELEASE_CAPABILITY,
} from '../config/release-capability.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { handlerOf } from '../testing/controller-metadata';
import {
  dispatchProviderCommand,
  dueProviderCommandsWhere,
} from './provider-command-dispatch';

const origin = 'https://merchant-api.ifood.com.br';
const credentials = {
  clientId: 'sealed-app',
  clientSecret: 'test-only-secret',
};
const key = Buffer.alloc(32, 7).toString('base64');
const context: AdapterContext = {
  tenantId: 'tenant',
  branchId: 'branch',
  connectionId: 'connection',
  executionRevision: 3,
  ifoodProductionExecution: true,
  adapterVersion: 1,
  secretRef: 'sealed-reference',
  config: { merchantId: 'merchant', clientId: 'mutable-app' },
};
const poll: HttpRequest = {
  method: 'GET',
  url: `${origin}/events/v1.0/events:polling`,
  headers: { 'x-polling-merchants': 'merchant' },
};

function mockArgument(
  mock: { mock: { calls: unknown[][] } },
  index = 0,
): unknown {
  return mock.mock.calls.at(-1)?.[index];
}

function setup() {
  const values: Record<string, unknown> = {
    NODE_ENV: 'production',
    IFOOD_ORDERS_ENABLED: 'true',
    IFOOD_MANAGEMENT_ENABLED: 'false',
    INTEGRATION_SYNC_ENABLED: 'true',
    IFOOD_PRODUCTION_GRANT_KEY: key,
  };
  const config = new ConfigService(values);
  // Nest's ConfigService.set also writes process.env. Keep this fixture local
  // so one module-switch test cannot enable production management in the next.
  jest.spyOn(config, 'set').mockImplementation((name, value) => {
    values[String(name)] = value;
  });
  const connection = {
    id: context.connectionId,
    tenantId: context.tenantId,
    branchId: context.branchId,
    provider: 'ifood',
    adapterVersion: 1,
    executionRevision: 3,
    secretRef: context.secretRef,
    config: context.config,
    status: 'ACTIVE',
  };
  const grant = { id: 'grant-1', grantedAt: new Date('2026-09-23T12:00:00Z') };
  const prisma = {
    integrationConnection: {
      findFirst: jest.fn().mockResolvedValue(connection),
    },
    integrationProductionGrant: {
      findFirst: jest.fn().mockResolvedValue(grant),
    },
    integrationExternalRecord: {
      findFirst: jest.fn().mockResolvedValue({ id: 'record' }),
    },
    providerCommandJournal: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const secrets = {
    resolve: jest.fn().mockResolvedValue(JSON.stringify(credentials)),
  };
  const create = () =>
    new IfoodProductionGrantsService(
      prisma as never,
      config,
      secrets as never,
      {} as never,
    );
  return { service: create(), create, prisma, connection, grant, config };
}

describe('iFood production Orders/Events boundary', () => {
  it('keeps the historical Orders HMAC and isolates every management module from old workers', () => {
    const original = ifoodCredentialFingerprint(credentials, key);
    expect(ifoodModuleCredentialFingerprint(original, key, 'ORDERS')).toBe(
      original,
    );
    const management = ['MERCHANT', 'REVIEW', 'CATALOG'].map((module) =>
      ifoodModuleCredentialFingerprint(
        original,
        key,
        ifoodProductionModule(module),
      ),
    );
    expect(new Set([original, ...management]).size).toBe(4);
    expect(
      management.every((fingerprint) => /^[a-f0-9]{64}$/.test(fingerprint)),
    ).toBe(true);
  });
  it.each([
    ['MERCHANT', 'GET', '/merchant/v1.0/merchants?page=1&size=50'],
    ['MERCHANT', 'GET', '/merchant/v1.0/merchants/merchant/status'],
    ['MERCHANT', 'PUT', '/merchant/v1.0/merchants/merchant/opening-hours'],
    ['MERCHANT', 'POST', '/merchant/v1.0/merchants/merchant/interruptions'],
    [
      'MERCHANT',
      'DELETE',
      '/merchant/v1.0/merchants/merchant/interruptions/pause',
    ],
    [
      'REVIEW',
      'GET',
      '/review/v2.0/merchants/merchant/reviews?page=1&pageSize=100&addCount=true&dateFrom=2026-10-01&dateTo=2026-10-21',
    ],
    ['REVIEW', 'GET', '/review/v2.0/merchants/merchant/reviews/review'],
    ['REVIEW', 'GET', '/review/v2.0/merchants/merchant/summary'],
    [
      'REVIEW',
      'POST',
      '/review/v2.0/merchants/merchant/reviews/review/answers',
    ],
    ['CATALOG', 'GET', '/catalog/v2.0/merchants/merchant/catalogs'],
    [
      'CATALOG',
      'GET',
      '/catalog/v2.0/merchants/merchant/catalogs/catalog/categories?includeItems=true',
    ],
    ['CATALOG', 'GET', '/catalog/v2.0/merchants/merchant/items/item'],
    ['CATALOG', 'GET', '/catalog/v2.0/merchants/merchant/batch/batch'],
    [
      'CATALOG',
      'POST',
      '/catalog/v2.0/merchants/merchant/catalogs/catalog/categories',
    ],
    ['CATALOG', 'POST', '/catalog/v2.0/merchants/merchant/image/upload'],
    ['CATALOG', 'PUT', '/catalog/v2.0/merchants/merchant/items'],
    ...['items', 'options'].flatMap((target) =>
      ['price', 'status'].map((field) => [
        'CATALOG',
        'PATCH',
        `/catalog/v2.0/merchants/merchant/${target}/${field}`,
      ]),
    ),
  ])('classifies exact %s transport %s %s', (module, method, path) => {
    expect(
      ifoodRequestModule(
        { method, url: origin + path } as HttpRequest,
        'merchant',
      ),
    ).toBe(module);
  });

  it.each([
    ['GET', '/review/v2.0/merchants/foreign/reviews'],
    ['GET', '/catalog/v2.0/merchants/merchant/catalogs?unknown=1'],
    ['PATCH', '/catalog/v2.0/merchants/merchant/items/price/extra'],
    ['DELETE', '/catalog/v2.0/merchants/merchant/items'],
    ['GET', '/merchant/v1.0/merchants?page=1&page=2'],
    [
      'POST',
      '/review/v2.0/merchants/merchant/reviews/id/answers?redirect=https://example.com',
    ],
    ['GET', '/financial/v3.0/merchants/merchant/settlements'],
    ['POST', '/shipping/v1.0/merchants/merchant/orders'],
  ])('denies paths outside exact module allowlists: %s %s', (method, path) => {
    expect(() =>
      ifoodRequestModule(
        { method, url: origin + path } as HttpRequest,
        'merchant',
      ),
    ).toThrow();
  });

  it('defaults old grants to Orders and rejects unknown or multi-module scope', () => {
    expect(ifoodProductionModule(undefined)).toBe('ORDERS');
    expect(() => ifoodProductionModule('ALL')).toThrow();
    expect(() => ifoodProductionModule(['ORDERS', 'CATALOG'])).toThrow();
  });

  it.each([
    ['MERCHANT', '/merchant/v1.0/merchants/merchant/status'],
    ['REVIEW', '/review/v2.0/merchants/merchant/reviews'],
    ['CATALOG', '/catalog/v2.0/merchants/merchant/catalogs'],
  ] as const)(
    'requires explicit %s grant and fresh scope at every request',
    async (module, path) => {
      const { service, prisma, config } = setup();
      const request: HttpRequest = { method: 'GET', url: origin + path };
      await expect(
        service.assertRequest(context, credentials, request),
      ).rejects.toThrow('IFOOD_PRODUCTION_DISABLED');
      expect(
        prisma.integrationProductionGrant.findFirst,
      ).not.toHaveBeenCalled();
      config.set('IFOOD_MANAGEMENT_ENABLED', 'true');
      config.set('IFOOD_ORDERS_ENABLED', 'false');
      prisma.integrationProductionGrant.findFirst.mockResolvedValue(null);
      await expect(
        service.assertRequest(context, credentials, request),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
      expect(
        mockArgument(prisma.integrationProductionGrant.findFirst),
      ).toMatchObject({
        where: {
          module,
          tenantId: 'tenant',
          branchId: 'branch',
          connectionId: 'connection',
          adapterVersion: 1,
          executionRevision: 3,
          merchantId: 'merchant',
          clientId: credentials.clientId,
          credentialFingerprint: ifoodModuleCredentialFingerprint(
            ifoodCredentialFingerprint(credentials, key),
            key,
            module,
          ),
          revokedAt: null,
          expiresAt: { gt: expect.any(Date) as unknown },
        },
      });
      prisma.integrationProductionGrant.findFirst.mockResolvedValue({
        id: 'module-grant',
        grantedAt: new Date(),
      });
      await service.assertRequest(context, credentials, request);
      // An enabled management grant never enables polling or acknowledgments.
      await expect(
        service.assertRequest(context, credentials, poll),
      ).rejects.toThrow('IFOOD_PRODUCTION_DISABLED');
      prisma.integrationProductionGrant.findFirst.mockResolvedValue(null);
      await expect(
        service.assertRequest(context, credentials, request),
      ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
    },
  );

  it('can obtain a token for approved management without granting Orders', async () => {
    const { service, config, prisma } = setup();
    config.set('IFOOD_ORDERS_ENABLED', 'false');
    config.set('IFOOD_MANAGEMENT_ENABLED', 'true');
    await service.assertRequest(context, credentials, {
      method: 'POST',
      url: `${origin}/authentication/v1.0/oauth/token`,
    });
    expect(
      mockArgument(prisma.integrationProductionGrant.findFirst),
    ).toMatchObject({
      where: { module: { in: ['MERCHANT', 'REVIEW', 'CATALOG'] } },
    });
  });

  it('keeps local configuration under RBAC/step-up and reserves grant issuance for platform operations', () => {
    expect(
      Reflect.getMetadata('__guards__', IntegrationsController) as unknown,
    ).toContain(PermissionGuard);
    expect(
      Reflect.getMetadata('__guards__', IntegrationsController) as unknown,
    ).not.toContain(ReleaseCapabilityGuard);
    expect(
      Reflect.getMetadata(
        REQUIRED_RELEASE_CAPABILITY,
        IntegrationsController,
      ) as unknown,
    ).toBeUndefined();
    for (const method of [
      'create',
      'update',
      'registerSecret',
      'test',
    ] as const) {
      expect(
        Reflect.getMetadata(
          '__guards__',
          handlerOf(IntegrationsController.prototype, method),
        ) as unknown,
      ).toContain(StepUpGuard);
    }
    expect(
      Reflect.getMetadata(
        '__guards__',
        IntegrationsPlatformController,
      ) as unknown,
    ).toContain(SuperAdminGuard);
    expect(
      Reflect.getMetadata(
        '__guards__',
        handlerOf(IntegrationsPlatformController.prototype, 'grantIfoodOrders'),
      ) as unknown,
    ).toContain(StepUpGuard);
    expect(
      Reflect.getMetadata(
        REQUIRED_RELEASE_CAPABILITY,
        handlerOf(IntegrationsController.prototype, 'synchronize'),
      ) as unknown,
    ).toMatchObject({ capability: 'IFOOD_ORDERS_ENABLED' });
    expect(
      Reflect.getMetadata(
        REQUIRED_RELEASE_CAPABILITY,
        handlerOf(IntegrationsController.prototype, 'replay'),
      ) as unknown,
    ).toMatchObject({ capability: 'INTEGRATION_WRITES_ENABLED' });
  });

  it('preserves grant identity during an explicit renewal of the same valid source', async () => {
    const { connection, config } = setup();
    const previous = {
      id: 'stable-grant',
      executionRevision: 3,
      grantedAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([connection]),
      integrationProductionGrant: {
        findFirst: jest.fn().mockResolvedValue(previous),
        updateMany: jest.fn(),
        update: jest.fn().mockResolvedValue(previous),
        create: jest.fn(),
      },
      integrationConnection: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const audit = { createWithin: jest.fn().mockResolvedValue(undefined) };
    const service = new IfoodProductionGrantsService(
      prisma as never,
      config,
      { resolve: () => Promise.resolve(JSON.stringify(credentials)) } as never,
      audit as never,
    );
    await expect(
      service.issue({
        tenantId: 'tenant',
        branchId: 'branch',
        publicId: 'public',
        actorId: 'ops',
        expectedExecutionRevision: 3,
        clientId: credentials.clientId,
        merchantId: 'merchant',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        applicationApprovalEvidence: 'official-application-evidence',
        merchantAuthorizationEvidence: 'official-merchant-evidence',
        reason: 'Renew exact live source',
      }),
    ).resolves.toMatchObject({ id: 'stable-grant', renewed: true });
    expect(tx.integrationProductionGrant.create).not.toHaveBeenCalled();
    expect(tx.integrationProductionGrant.updateMany).not.toHaveBeenCalled();
    const call = mockArgument(tx.integrationProductionGrant.update) as {
      data: Record<string, unknown>;
    };
    expect(call.data).not.toHaveProperty('grantedAt');
    expect(call.data).not.toHaveProperty('credentialFingerprint');
    expect(mockArgument(audit.createWithin, 1)).toMatchObject({
      action: 'ifood.production.renewed',
      entityId: 'stable-grant',
    });
  });

  it.each(['MERCHANT', 'REVIEW', 'CATALOG'] as const)(
    'issues %s separately without revoking or broadening an Orders grant',
    async (module) => {
      const { connection, config } = setup();
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([connection]),
        integrationProductionGrant: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn(),
          create: jest
            .fn()
            .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
              Promise.resolve({ id: 'new-module-grant', ...data }),
            ),
        },
        integrationConnection: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        integrationSyncRun: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const audit = { createWithin: jest.fn() };
      const service = new IfoodProductionGrantsService(
        {
          $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx),
        } as never,
        config,
        {
          resolve: () => Promise.resolve(JSON.stringify(credentials)),
        } as never,
        audit as never,
      );
      const input = {
        module,
        tenantId: 'tenant',
        branchId: 'branch',
        publicId: 'public',
        actorId: 'ops',
        expectedExecutionRevision: 3,
        clientId: credentials.clientId,
        merchantId: 'merchant',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        applicationApprovalEvidence: 'official-module-approval',
        merchantAuthorizationEvidence: 'official-merchant-authorization',
        reason: 'Approve one specific module',
      };
      await expect(service.issue(input)).resolves.toMatchObject({
        module,
        modules: [module],
      });
      expect(
        mockArgument(tx.integrationProductionGrant.findFirst),
      ).toMatchObject({ where: { module, executionRevision: 3 } });
      expect(
        mockArgument(tx.integrationProductionGrant.updateMany),
      ).toMatchObject({
        where: {
          module,
          tenantId: 'tenant',
          branchId: 'branch',
          connectionId: 'connection',
        },
      });
      expect(mockArgument(tx.integrationProductionGrant.create)).toMatchObject({
        data: { module, adapterVersion: 1, executionRevision: 3 },
      });
      await expect(
        service.issue({
          ...input,
          merchantProbeWaiver: {
            reason: 'Orders exception cannot authorize management',
          },
        }),
      ).rejects.toThrow();
    },
  );

  it('does not enqueue any catalog propagation in the Orders production pilot', async () => {
    const { config } = setup();
    const availability = new ChannelAvailabilityService(
      {} as never,
      undefined,
      config,
    );
    const db = {} as never;
    const scope = { tenantId: 'tenant', branchId: 'branch' };
    const reason = { reason: 'local-edit', requestedBy: 'test' };
    await expect(
      availability.propagate(db, scope, ['product'], false, reason),
    ).resolves.toMatchObject({ enqueued: 0 });
    await expect(
      availability.propagatePrice(db, scope, 'product', 100, reason),
    ).resolves.toMatchObject({ enqueued: 0 });
    await expect(
      availability.propagateOption(
        db,
        scope,
        { optionId: 'option', modifierGroupId: 'group' },
        false,
        reason,
      ),
    ).resolves.toMatchObject({ enqueued: 0 });
    await expect(
      availability.propagateOptionPrice(
        db,
        scope,
        { optionId: 'option', modifierGroupId: 'group' },
        100,
        reason,
      ),
    ).resolves.toMatchObject({ enqueued: 0 });
  });

  it('preserves sandbox command execution for a legacy NULL row even with a current context revision', async () => {
    const sendCommand = jest.fn().mockResolvedValue({ kind: 'SUCCESS' });
    const store = {
      claim: jest.fn().mockResolvedValue(true),
      writeOutcome: jest.fn().mockResolvedValue(true),
    };
    const result = await dispatchProviderCommand({
      adapter: {
        provider: 'ifood',
        supportedCommands: ['START_PREPARATION'],
        sendCommand,
      } as never,
      context: { ...context, ifoodProductionExecution: false },
      command: {
        id: 'sandbox',
        executionRevision: null,
        merchantRef: 'merchant',
        type: 'START_PREPARATION',
        externalId: 'order',
        idempotencyKey: 'key',
        status: 'PENDING',
        attempts: 0,
        maxAttempts: 5,
        providerRef: null,
      },
      store,
      now: new Date(),
    });
    expect(result.kind).toBe('DISPATCHED');
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });
  it('uses the effective sealed client and a keyed fingerprint, independent of config or rewrap', () => {
    expect(
      readIfoodCredentials(JSON.stringify(credentials), context.config),
    ).toEqual(credentials);
    expect(ifoodCredentialFingerprint(credentials, key)).toHaveLength(64);
    expect(
      ifoodCredentialFingerprint(
        { ...credentials, clientSecret: 'rotated' },
        key,
      ),
    ).not.toBe(ifoodCredentialFingerprint(credentials, key));
    expect(() => ifoodCredentialFingerprint(credentials, '')).toThrow(
      'IFOOD_PRODUCTION_KEY_MISSING',
    );
  });

  it.each([
    '/catalog/v2.0/merchants/merchant/catalogs',
    '/financial/v3.0/merchants/merchant/settlements',
    '/review/v1.0/merchants/merchant/reviews',
    '/shipping/v1.0/merchants/merchant/orders',
    '/logistics/v1.0/orders/order/assignDriver',
    '/merchant/v1.0/merchants/merchant/interruptions',
  ])('denies unapproved module %s at the transport boundary', (path) => {
    expect(() =>
      assertIfoodOrdersRequest(
        { method: 'POST', url: origin + path },
        'merchant',
      ),
    ).toThrow('IFOOD_PRODUCTION_ENDPOINT_DENIED');
  });

  it('rejects a second polling merchant, a foreign origin and polling from diagnostic mode', () => {
    expect(() =>
      assertIfoodOrdersRequest(
        { ...poll, headers: { 'x-polling-merchants': 'merchant,other' } },
        'merchant',
      ),
    ).toThrow();
    expect(() =>
      assertIfoodOrdersRequest(
        { ...poll, url: 'https://example.com/events/v1.0/events:polling' },
        'merchant',
      ),
    ).toThrow();
    expect(() => assertIfoodOrdersRequest(poll, 'merchant', true)).toThrow(
      'IFOOD_PRODUCTION_DIAGNOSTIC_ONLY',
    );
  });

  it('binds authorization to tenant, branch, connection, actual client, merchant, adapter and execution revision', async () => {
    const { service, prisma } = setup();
    await service.assertRequest(context, credentials, poll);
    expect(
      mockArgument(prisma.integrationProductionGrant.findFirst),
    ).toMatchObject({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        connectionId: 'connection',
        provider: 'ifood',
        clientId: 'sealed-app',
        merchantId: 'merchant',
        adapterVersion: 1,
        executionRevision: 3,
        credentialFingerprint: ifoodCredentialFingerprint(credentials, key),
        revokedAt: null,
      },
    });
  });

  it.each(['DRAFT', 'PAUSED', 'DISCONNECTED'])(
    'does not use a grant when status is %s',
    async (status) => {
      const { service, connection } = setup();
      connection.status = status;
      await expect(
        service.assertRequest(context, credentials, poll),
      ).rejects.toThrow();
    },
  );

  it('denies revoked or expired grants even with a cached token and ACTIVE status', async () => {
    const { service, prisma } = setup();
    prisma.integrationProductionGrant.findFirst.mockResolvedValue(null);
    await expect(
      service.assertRequest(context, credentials, poll),
    ).rejects.toThrow('IFOOD_PRODUCTION_GRANT_REQUIRED');
  });

  it('rejects credential/source races before transport', async () => {
    const { service, connection } = setup();
    await expect(
      service.assertRequest(
        context,
        { ...credentials, clientSecret: 'old' },
        poll,
      ),
    ).rejects.toThrow('IFOOD_PRODUCTION_CREDENTIAL_CHANGED');
    connection.executionRevision = 4;
    await expect(
      service.assertRequest(context, credentials, poll),
    ).rejects.toThrow('IFOOD_PRODUCTION_SOURCE_CHANGED');
  });

  it('permits only diagnostic token and merchant listing without grant/key/production activation', async () => {
    const { service, config, prisma } = setup();
    config.set('IFOOD_ORDERS_ENABLED', 'false');
    config.set('IFOOD_PRODUCTION_GRANT_KEY', '');
    prisma.integrationProductionGrant.findFirst.mockResolvedValue(null);
    const diagnostic = { ...context, ifoodConnectionTest: true };
    await service.assertRequest(diagnostic, credentials, {
      method: 'POST',
      url: `${origin}/authentication/v1.0/oauth/token`,
    });
    await service.assertRequest(diagnostic, credentials, {
      method: 'GET',
      url: `${origin}/merchant/v1.0/merchants`,
    });
    await expect(
      service.assertRequest(diagnostic, credentials, poll),
    ).rejects.toThrow('IFOOD_PRODUCTION_DIAGNOSTIC_ONLY');
    expect(prisma.integrationProductionGrant.findFirst).not.toHaveBeenCalled();
  });

  it('rejects arbitrary ACK IDs and accepts the same durable receipt after a service restart', async () => {
    const { service, create, prisma } = setup();
    const ack: HttpRequest = {
      method: 'POST',
      url: `${origin}/events/v1.0/events/acknowledgment`,
      body: JSON.stringify([{ id: 'event-1' }]),
    };
    await expect(
      service.assertRequest(context, credentials, ack),
    ).rejects.toThrow('IFOOD_PRODUCTION_ACK_UNPROVEN');
    prisma.providerCommandJournal.findMany.mockResolvedValue([
      { payload: { eventIds: ['event-1'], productionGrantId: 'grant-1' } },
    ]);
    await service.assertRequest(context, credentials, ack);
    await create().assertRequest(context, credentials, ack);
    expect(mockArgument(prisma.providerCommandJournal.findMany)).toMatchObject({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        connectionId: 'connection',
        merchantRef: 'merchant',
        executionRevision: 3,
        type: 'ACKNOWLEDGE_EVENTS',
        payload: { path: ['productionGrantId'], equals: 'grant-1' },
      },
    });
    await expect(
      create().assertRequest(context, credentials, {
        ...ack,
        body: JSON.stringify([{ id: 'foreign-event' }]),
      }),
    ).rejects.toThrow('IFOOD_PRODUCTION_ACK_UNPROVEN');
  });

  it('requires an order record ingested under the current grant before an order write', async () => {
    const { service, prisma, grant } = setup();
    prisma.integrationExternalRecord.findFirst.mockResolvedValue(null);
    await expect(
      service.assertRequest(context, credentials, {
        method: 'POST',
        url: `${origin}/order/v1.0/orders/order-1/confirm`,
      }),
    ).rejects.toThrow('IFOOD_PRODUCTION_ORDER_SOURCE_UNVERIFIED');
    expect(
      mockArgument(prisma.integrationExternalRecord.findFirst),
    ).toMatchObject({
      where: {
        executionRevision: 3,
        externalId: 'order-1',
        ingestedAt: { gte: grant.grantedAt },
      },
    });
  });

  it('filters legacy commands without claiming them or rewriting their status', async () => {
    expect(
      dueProviderCommandsWhere(
        {
          tenantId: 'tenant',
          connectionId: 'connection',
          executionRevision: 3,
          merchantRef: 'merchant',
        },
        ['ACCEPT_ORDER'],
        new Date(),
      ),
    ).toMatchObject({ executionRevision: 3, merchantRef: 'merchant' });
    const sendCommand = jest.fn();
    const store = { claim: jest.fn(), writeOutcome: jest.fn() };
    const result = await dispatchProviderCommand({
      adapter: {
        provider: 'ifood',
        supportedCommands: ['ACCEPT_ORDER'],
        sendCommand,
      } as never,
      context,
      command: {
        id: 'legacy',
        executionRevision: null,
        merchantRef: 'merchant',
        type: 'ACCEPT_ORDER',
        externalId: 'order',
        idempotencyKey: 'key',
        status: 'PENDING',
        attempts: 0,
        maxAttempts: 5,
        providerRef: null,
      },
      store,
      now: new Date(),
    });
    expect(result.kind).toBe('NOT_CLAIMED');
    expect(store.claim).not.toHaveBeenCalled();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('adapter diagnostics perform exactly token and merchant reads; operational transport denies before dispatch', async () => {
    const { service, config, prisma } = setup();
    prisma.integrationProductionGrant.findFirst.mockResolvedValue(null);
    const request = jest.fn((input: HttpRequest): Promise<HttpResponse> =>
      Promise.resolve(
        input.url.includes('/oauth/token')
          ? {
              status: 200,
              body: { accessToken: 'test-token', expiresIn: 3600 },
            }
          : {
              status: 200,
              body: [{ id: 'merchant', name: 'Test merchant' }],
            },
      ),
    );
    const adapter = new IfoodAdapter(
      { resolve: () => Promise.resolve(JSON.stringify(credentials)) },
      { request },
      undefined,
      config,
      undefined,
      service,
    );
    await expect(adapter.testConnection(context)).resolves.toMatchObject({
      ok: true,
    });
    expect(
      request.mock.calls.map(([input]) => new URL(input.url).pathname),
    ).toEqual(['/authentication/v1.0/oauth/token', '/merchant/v1.0/merchants']);
    request.mockClear();
    await expect(adapter.pollEvents(context)).rejects.toThrow(
      'IFOOD_PRODUCTION_GRANT_REQUIRED',
    );
    expect(request).not.toHaveBeenCalled();
  });
});
