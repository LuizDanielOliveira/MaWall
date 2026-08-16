import { BadRequestException, ConflictException } from '@nestjs/common';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  WebhookDeliveryService,
  webhookSecretScope,
} from './webhook-delivery.service';

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

function fixture(configOverrides: Record<string, unknown> = {}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([
      {
        id: 'application-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
    ]),
    webhookEndpoint: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      findFirst: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    webhookSubscription: {
      createMany: jest.fn(),
    },
    webhookDelivery: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    partnerApplication: { findFirst: jest.fn() },
    webhookEndpoint: { findFirst: jest.fn(), count: jest.fn() },
    webhookDelivery: { findMany: jest.fn() },
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const secrets = {
    sealScoped: jest.fn().mockReturnValue('scoped:v1:owner:ciphertext'),
    resolve: jest.fn().mockResolvedValue('signing-secret'),
  };
  const http = { post: jest.fn().mockResolvedValue(204) };
  const audit = {
    createWithin: jest.fn().mockResolvedValue({ id: 'audit-1' }),
    create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  const entitlements = {
    assertEnabledWithin: jest.fn().mockResolvedValue({
      enabled: true,
      limit: null as number | null,
    }),
  };
  const service = new WebhookDeliveryService(
    prisma as never,
    {
      get: jest.fn((key: string, fallback: unknown) => {
        const values: Record<string, unknown> = {
          NODE_ENV: 'test',
          WEBHOOKS_ENABLED: 'true',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
          ...configOverrides,
        };
        return values[key] ?? fallback;
      }),
    } as never,
    secrets as never,
    http as never,
    audit as never,
    {} as never,
    entitlements as never,
  );
  return { service, prisma, tx, secrets, http, audit, entitlements };
}

describe('WebhookDeliveryService lifecycle', () => {
  /**
   * INT-01 liberado por DECISAO DO DONO em 16/08/2026, SEM certificacao
   * (docs/releases/int01-owner-release-2026-08-16.md): em producao a env
   * decide. O que este teste guarda e a metade que NAO mudou — capacidade
   * desligada recusa a mutacao ANTES de consultar o provider, sem transformar
   * uma rota fechada em sonda de existencia de aplicacao parceira.
   */
  it.each([
    ['INTEGRATION_WRITES_ENABLED', { INTEGRATION_WRITES_ENABLED: 'false' }],
    ['INTEGRATION_SYNC_ENABLED', { INTEGRATION_SYNC_ENABLED: 'false' }],
    ['WEBHOOKS_ENABLED', { WEBHOOKS_ENABLED: 'false' }],
  ])(
    'recusa mutacao outbound antes de consultar provider sem %s',
    async (_nome, overrides) => {
      const f = fixture({
        NODE_ENV: 'production',
        WEBHOOKS_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
        ...overrides,
      });

      await expect(
        f.service.create(user as never, {
          applicationId: 'application-1',
          url: 'https://hooks.example.test/events',
          eventTypes: ['order.created'],
        }),
      ).rejects.toThrow('Webhooks não habilitados');
      expect(f.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('em producao com as envs ligadas a mutacao chega a abrir a transacao', async () => {
    const f = fixture({
      NODE_ENV: 'production',
      WEBHOOKS_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    });

    await f.service
      .create(user as never, {
        applicationId: 'application-1',
        url: 'https://hooks.example.test/events',
        eventTypes: ['order.created'],
      })
      .catch(() => undefined);

    // Quem decide agora e o DADO (aplicacao travada, cota, entitlement), e nao
    // mais uma parede de release que devolvia antes da primeira consulta.
    expect(f.prisma.$transaction).toHaveBeenCalled();
    expect(f.tx.$queryRaw).toHaveBeenCalled();
  });

  it('bloqueia criacao no limite transacional de endpoints do tenant', async () => {
    const f = fixture();
    f.prisma.partnerApplication.findFirst.mockResolvedValue({
      id: 'application-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    f.tx.webhookEndpoint.count.mockResolvedValue(3);
    f.entitlements.assertEnabledWithin.mockResolvedValue({
      enabled: true,
      limit: 3,
    });

    await expect(
      f.service.create(user as never, {
        applicationId: 'application-1',
        url: 'https://hooks.example.test/events',
        eventTypes: ['order.created'],
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'WEBHOOK_ENDPOINT_QUOTA_EXCEEDED',
        limit: 3,
        consumed: 3,
      },
    });
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(f.tx.webhookEndpoint.create).not.toHaveBeenCalled();
  });

  it('sela o segredo novo com tenant, filial e id do endpoint', async () => {
    const f = fixture();
    f.prisma.partnerApplication.findFirst.mockResolvedValue({
      id: 'application-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    f.tx.webhookEndpoint.create.mockImplementation((input: unknown) => {
      const { data } = input as { data: { id: string } };
      return Promise.resolve({ id: data.id });
    });
    f.tx.webhookEndpoint.findUniqueOrThrow.mockImplementation(
      (input: unknown) => {
        const { where } = input as { where: { id: string } };
        return Promise.resolve({
          id: where.id,
          applicationId: 'application-1',
          branchId: 'branch-1',
          url: 'https://hooks.example.test/events',
          status: 'ACTIVE',
          signingKeyId: 'signing-key-1',
          createdAt: new Date(),
          subscriptions: [{ eventType: 'order.created', eventVersion: 1 }],
        });
      },
    );

    const result = await f.service.create(user as never, {
      applicationId: 'application-1',
      url: 'https://hooks.example.test/events',
      eventTypes: ['order.created'],
    });

    expect(f.secrets.sealScoped).toHaveBeenCalledWith(result.secret, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: `partner-webhook:${result.id}`,
    });
    expect(f.tx.webhookSubscription.createMany).toHaveBeenCalledWith({
      data: [
        {
          tenantId: 'tenant-1',
          endpointId: result.id,
          eventType: 'order.created',
        },
      ],
    });
  });

  it('revalida e trava a aplicacao ativa na mesma transacao do endpoint', async () => {
    const f = fixture();
    f.tx.$queryRaw.mockReset().mockResolvedValueOnce([]);

    await expect(
      f.service.create(user as never, {
        applicationId: 'application-1',
        url: 'https://hooks.example.test/events',
        eventTypes: ['order.created'],
      }),
    ).rejects.toThrow('Aplicacao invalida');
    expect(f.tx.webhookEndpoint.create).not.toHaveBeenCalled();
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rejeita ciphertext de webhook reaproveitado em outro tenant', async () => {
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (key === 'SECRETS_MASTER_KEY') return 'ab'.repeat(32);
        if (key === 'SECRETS_MASTER_KEY_VERSION') return 1;
        return fallback;
      }),
    };
    const vault = new SecretResolverService(config as never);
    const owner = webhookSecretScope({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
    });
    const foreignOwner = webhookSecretScope({
      tenantId: 'tenant-2',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
    });
    const ref = vault.sealScoped('webhook-secret', owner);

    await expect(vault.resolve(ref, owner)).resolves.toBe('webhook-secret');
    await expect(vault.resolve(ref, foreignOwner)).rejects.toBeInstanceOf(
      Error,
    );
  });

  it('lista metadados de entrega sem payload nem segredo', async () => {
    const f = fixture({
      NODE_ENV: 'production',
      WEBHOOKS_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    });
    f.prisma.webhookEndpoint.findFirst.mockResolvedValue({ id: 'endpoint-1' });
    f.prisma.webhookDelivery.findMany.mockResolvedValue([{ id: 'delivery-1' }]);

    await expect(
      f.service.listDeliveries(user as never, 'endpoint-1', {
        limit: 25,
        status: 'FAILED',
      }),
    ).resolves.toEqual([{ id: 'delivery-1' }]);

    const [query] = f.prisma.webhookDelivery.findMany.mock
      .calls[0] as unknown as [
      {
        where: Record<string, unknown>;
        select: Record<string, unknown>;
      },
    ];
    expect(query.where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
      status: 'FAILED',
    });
    expect(query.select.payload).toBeUndefined();
    expect(query.select.secretRef).toBeUndefined();
  });

  it('pagina entregas por createdAt/id dentro do endpoint e tenant', async () => {
    const f = fixture();
    f.prisma.webhookEndpoint.findFirst.mockResolvedValue({ id: 'endpoint-1' });
    f.prisma.webhookDelivery.findMany.mockResolvedValue([]);
    const asOf = new Date('2026-08-09T12:00:00.000Z');
    const after = new Date('2026-08-09T11:00:00.000Z');

    await f.service.listDeliveriesPage(
      user as never,
      'endpoint-1',
      { pagination: 'cursor', limit: 25, status: 'FAILED' },
      {
        limit: 25,
        asOf,
        after: { createdAt: after, id: 'delivery-after' },
        scope: 'a'.repeat(64),
        expiresAt: asOf.getTime() + 60_000,
      },
    );

    expect(f.prisma.webhookDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 26,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          endpointId: 'endpoint-1',
          status: 'FAILED',
          AND: [
            { createdAt: { lte: asOf } },
            {
              OR: [
                { createdAt: { lt: after } },
                { createdAt: after, id: { lt: 'delivery-after' } },
              ],
            },
          ],
        },
      }),
    );
  });

  it('rejeita patch vazio antes de tocar no banco', async () => {
    const f = fixture();
    await expect(
      f.service.update(user as never, 'endpoint-1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('escopa o patch por tenant/filial e falha fechado em corrida', async () => {
    const f = fixture();
    f.tx.webhookEndpoint.findFirst.mockResolvedValue({
      id: 'endpoint-1',
      status: 'ACTIVE',
      description: null,
      disabledAt: null,
      updatedAt: new Date('2026-07-14T12:00:00.000Z'),
    });
    f.tx.webhookEndpoint.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      f.service.update(user as never, 'endpoint-1', { status: 'PAUSED' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.webhookEndpoint.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'endpoint-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
        },
      }),
    );
    expect(f.audit.createWithin).not.toHaveBeenCalled();
  });

  it('rotaciona segredo e auditoria na mesma transacao e o exibe uma vez', async () => {
    const f = fixture();
    f.tx.$queryRaw.mockResolvedValue([
      {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        secretRef: 'sealed:v1:old',
        signingKeyId: 'old-key',
        nextSecretRef: null,
        nextSigningKeyId: null,
        nextActivatesAt: null,
      },
    ]);

    const result = await f.service.rotateSigningSecret(
      user as never,
      'endpoint-1',
    );

    expect(result).toMatchObject({
      id: 'endpoint-1',
      displayedOnce: true,
    });
    expect(result.signingKeyId).not.toBe('old-key');
    expect(result.previousSigningKeyId).toBe('old-key');
    expect(result).not.toHaveProperty('secretRef');
    expect(result).not.toHaveProperty('nextSecretRef');
    const [lockQuery] = f.tx.$queryRaw.mock.calls[0] as unknown as [
      { strings: readonly string[] },
    ];
    expect(lockQuery.strings.join(' ')).toContain('FOR UPDATE');
    expect(f.secrets.sealScoped).toHaveBeenCalledWith(result.secret, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'partner-webhook:endpoint-1',
    });
    expect(f.tx.webhookEndpoint.update).toHaveBeenCalledWith({
      where: { id: 'endpoint-1' },
      data: {
        nextSecretRef: 'scoped:v1:owner:ciphertext',
        nextSigningKeyId: result.signingKeyId,
        nextActivatesAt: result.previousKeyValidUntil,
      },
    });
    const [scheduledUpdate] = f.tx.webhookEndpoint.update.mock
      .calls[0] as unknown as [{ data: Record<string, unknown> }];
    expect(scheduledUpdate.data).not.toHaveProperty('secretRef');
    expect(f.audit.createWithin).toHaveBeenCalledWith(
      f.tx,
      expect.objectContaining({
        action: 'webhook_endpoint.signing_secret_rotated',
        entityId: 'endpoint-1',
      }),
    );
  });

  it('rejeita rotacao concorrente sem sobrescrever o segredo pendente', async () => {
    const f = fixture();
    const activatesAt = new Date(Date.now() + 60_000);
    f.tx.$queryRaw.mockResolvedValue([
      {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        secretRef: 'sealed:v1:old',
        signingKeyId: 'old-key',
        nextSecretRef: 'sealed:v1:pending',
        nextSigningKeyId: 'pending-key',
        nextActivatesAt: activatesAt,
      },
    ]);

    await expect(
      f.service.rotateSigningSecret(user as never, 'endpoint-1'),
    ).rejects.toMatchObject({
      response: {
        code: 'WEBHOOK_SECRET_ROTATION_PENDING',
        signingKeyId: 'pending-key',
        activatesAt,
      },
    });
    expect(f.tx.webhookEndpoint.update).not.toHaveBeenCalled();
    expect(f.secrets.sealScoped).not.toHaveBeenCalled();
    expect(f.audit.createWithin).not.toHaveBeenCalled();
  });

  it('nao permite replay enquanto outro worker processa a entrega', async () => {
    const f = fixture();
    f.tx.webhookDelivery.findFirst.mockResolvedValue({
      id: 'delivery-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
      status: 'PROCESSING',
      endpoint: { status: 'ACTIVE', application: { status: 'ACTIVE' } },
    });

    await expect(
      f.service.replay(user as never, 'delivery-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.webhookDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('confirma replay e auditoria na mesma transacao somente apos o CAS', async () => {
    const f = fixture();
    f.tx.webhookDelivery.findFirst.mockResolvedValue({
      id: 'delivery-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
      status: 'FAILED',
      endpoint: { status: 'ACTIVE', application: { status: 'ACTIVE' } },
    });
    f.tx.webhookDelivery.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      f.service.replay(user as never, 'delivery-1'),
    ).resolves.toEqual({ id: 'delivery-1', status: 'PENDING' });
    expect(f.audit.createWithin).toHaveBeenCalledWith(
      f.tx,
      expect.objectContaining({
        action: 'webhook_delivery.replayed',
        entityId: 'delivery-1',
      }),
    );
  });

  it('nao agenda replay para endpoint ou aplicacao inativos', async () => {
    const f = fixture();
    f.tx.webhookDelivery.findFirst.mockResolvedValue({
      id: 'delivery-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
      status: 'FAILED',
      endpoint: { status: 'ACTIVE', application: { status: 'SUSPENDED' } },
    });

    await expect(
      f.service.replay(user as never, 'delivery-1'),
    ).rejects.toMatchObject({
      response: { code: 'WEBHOOK_ENDPOINT_NOT_ACTIVE' },
    });
    expect(f.tx.webhookDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('envia o key id correspondente ao segredo carregado pelo worker', async () => {
    const f = fixture();
    f.prisma.webhookEndpoint.count.mockResolvedValue(1);
    f.tx.webhookDelivery.updateMany.mockResolvedValue({ count: 1 });
    f.tx.webhookEndpoint.update.mockResolvedValue({ consecutiveFailures: 0 });
    const delivery = {
      id: 'delivery-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      endpointId: 'endpoint-1',
      subscriptionId: 'subscription-1',
      eventId: 'event-1',
      eventType: 'order.created',
      eventVersion: 1,
      payload: { id: 'order-1' },
      status: 'PROCESSING',
      attempts: 1,
      availableAt: new Date(),
      lockedAt: new Date(),
      lockedBy: 'worker-1',
      responseStatus: null,
      lastErrorCode: null,
      deliveredAt: null,
      createdAt: new Date('2026-07-14T12:00:00.000Z'),
      updatedAt: new Date(),
      endpoint: {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        applicationId: 'application-1',
        url: 'https://hooks.example.com/events',
        description: null,
        status: 'ACTIVE',
        secretRef: 'sealed:v1:old',
        signingKeyId: 'key-snapshot-1',
        nextSecretRef: null,
        nextSigningKeyId: null,
        nextActivatesAt: null,
        consecutiveFailures: 0,
        disabledAt: null,
        createdBy: 'user-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };

    const internal = f.service as unknown as {
      deliver(workerId: string, value: typeof delivery): Promise<boolean>;
    };
    f.tx.$queryRaw.mockResolvedValue([
      {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        secretRef: 'sealed:v1:current',
        signingKeyId: 'key-current-1',
        nextSecretRef: 'sealed:v1:next',
        nextSigningKeyId: 'key-next-1',
        nextActivatesAt: new Date(Date.now() + 60_000),
      },
    ]);
    await expect(internal.deliver('worker-1', delivery)).resolves.toBe(true);
    expect(f.prisma.webhookEndpoint.count).toHaveBeenCalledWith({
      where: {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        status: 'ACTIVE',
        application: { status: 'ACTIVE' },
      },
    });
    expect(f.secrets.resolve).toHaveBeenCalledWith('sealed:v1:current', {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'partner-webhook:endpoint-1',
    });
    const [request] = f.http.post.mock.calls[0] as unknown as [
      { headers: Record<string, string> },
    ];
    expect(request.headers['x-restaurant-os-key-id']).toBe('key-current-1');
    expect(f.audit.createWithin).not.toHaveBeenCalled();
  });

  it('promove a chave pendente atomicamente antes da primeira assinatura vencida', async () => {
    const f = fixture();
    f.prisma.webhookEndpoint.count.mockResolvedValue(1);
    f.tx.webhookDelivery.updateMany.mockResolvedValue({ count: 1 });
    f.tx.webhookEndpoint.update.mockResolvedValue({ consecutiveFailures: 0 });
    const nextActivatesAt = new Date(Date.now() - 1_000);
    f.tx.$queryRaw.mockResolvedValue([
      {
        id: 'endpoint-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        secretRef: 'sealed:v1:old',
        signingKeyId: 'old-key',
        nextSecretRef: 'sealed:v1:new',
        nextSigningKeyId: 'new-key',
        nextActivatesAt,
      },
    ]);
    const delivery = webhookDeliveryFixture();

    const internal = f.service as unknown as {
      deliver(workerId: string, value: typeof delivery): Promise<boolean>;
    };
    await expect(internal.deliver('worker-1', delivery)).resolves.toBe(true);

    expect(f.tx.webhookEndpoint.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'endpoint-1' },
      data: {
        secretRef: 'sealed:v1:new',
        signingKeyId: 'new-key',
        nextSecretRef: null,
        nextSigningKeyId: null,
        nextActivatesAt: null,
      },
    });
    expect(f.secrets.resolve).toHaveBeenCalledWith(
      'sealed:v1:new',
      expect.objectContaining({ provider: 'partner-webhook:endpoint-1' }),
    );
    const [request] = f.http.post.mock.calls[0] as unknown as [
      { headers: Record<string, string> },
    ];
    expect(request.headers['x-restaurant-os-key-id']).toBe('new-key');
    const auditCalls = f.audit.createWithin.mock.calls as unknown as Array<
      [
        unknown,
        {
          action?: string;
          before: { signingKeyId: string };
          after: { signingKeyId: string };
        },
      ]
    >;
    const activationAudit = auditCalls.find(
      ([, input]) =>
        input.action === 'webhook_endpoint.signing_secret_activated',
    );
    expect(activationAudit?.[1]).toMatchObject({
      before: { signingKeyId: 'old-key' },
      after: { signingKeyId: 'new-key' },
    });
  });
});

function webhookDeliveryFixture() {
  return {
    id: 'delivery-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    endpointId: 'endpoint-1',
    subscriptionId: 'subscription-1',
    eventId: 'event-1',
    eventType: 'order.created',
    eventVersion: 1,
    payload: { id: 'order-1' },
    status: 'PROCESSING',
    attempts: 1,
    availableAt: new Date(),
    lockedAt: new Date(),
    lockedBy: 'worker-1',
    responseStatus: null,
    lastErrorCode: null,
    deliveredAt: null,
    createdAt: new Date('2026-07-14T12:00:00.000Z'),
    updatedAt: new Date(),
    endpoint: {
      id: 'endpoint-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      applicationId: 'application-1',
      url: 'https://hooks.example.com/events',
      description: null,
      status: 'ACTIVE',
      secretRef: 'sealed:v1:old',
      signingKeyId: 'old-key',
      nextSecretRef: null,
      nextSigningKeyId: null,
      nextActivatesAt: null,
      consecutiveFailures: 0,
      disabledAt: null,
      createdBy: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  };
}
