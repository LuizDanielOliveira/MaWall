import { ConfigService } from '@nestjs/config';
import { IntegrationConnectionsService } from './integration-connections.service';

describe('iFood managed registration', () => {
  const merchantId = 'abcdef01-1234-4567-8901-123456789abc';
  const input = {
    tenantId: 'tenant',
    branchId: 'branch',
    actorId: 'actor',
    displayName: 'Minha loja',
    merchantId,
  };

  function setup(environment = 'production', configured = true) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      branch: { findUnique: jest.fn().mockResolvedValue({ id: 'branch' }) },
      brand: { count: jest.fn().mockResolvedValue(0) },
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              publicId: 'new-draft',
              provider: data.provider,
              adapterVersion: 1,
              displayName: data.displayName,
              mode: data.mode,
              status: data.status,
            }),
          ),
      },
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const secrets = {
      sealScoped: jest.fn().mockReturnValue('sealed-private'),
      currentKeyVersion: jest.fn().mockReturnValue('v1'),
      isScopedFor: jest.fn().mockReturnValue(true),
    };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({ enabled: true, limit: 1 }),
    };
    const service = new IntegrationConnectionsService(
      prisma as never,
      {
        get: jest
          .fn()
          .mockReturnValue({ mode: 'READ_ONLY', contractVersion: 1 }),
      } as never,
      entitlements as never,
      secrets as never,
      audit as never,
      undefined,
      new ConfigService({
        NODE_ENV: environment,
        IFOOD_PLATFORM_CLIENT_ID: configured ? 'platform-client' : '',
        IFOOD_PLATFORM_CLIENT_SECRET: configured
          ? 'platform-secret-never-return'
          : '',
      }),
    );
    return { service, tx, prisma, secrets, audit, entitlements };
  }

  it.each(['development', 'test', 'staging'])(
    'never imports the production app into %s',
    async (environment) => {
      const { service, secrets } = setup(environment);
      expect(service.ifoodOnboarding()).toEqual({
        managedCredentialsAvailable: false,
        clientId: null,
      });
      const result = await service.createManagedIfoodConnection(input);
      expect(result).toMatchObject({
        status: 'DRAFT',
        hasSecret: false,
        config: { merchantId, onboardingMode: 'MAWALL' },
      });
      expect(result.config).not.toHaveProperty('clientId');
      expect(secrets.sealScoped).not.toHaveBeenCalled();
    },
  );

  it('persists a scoped draft with an audited secret without granting operation', async () => {
    const { service, tx, secrets, audit } = setup();
    const result = await service.createManagedIfoodConnection({
      ...input,
      merchantId: ` ${merchantId.toUpperCase()} `,
    });
    expect(result).toMatchObject({
      status: 'DRAFT',
      mode: 'READ_ONLY',
      hasSecret: true,
      config: {
        merchantId,
        clientId: 'platform-client',
        onboardingMode: 'MAWALL',
      },
    });
    expect(secrets.sealScoped).toHaveBeenCalledWith(
      'platform-secret-never-return',
      { tenantId: 'tenant', branchId: 'branch', provider: 'ifood' },
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'actor',
        action: 'secret.sealed',
        metadata: {
          provider: 'ifood',
          keyVersion: 'v1',
          via: 'environment-import',
        },
      }),
    );
    expect(
      (tx.integrationConnection.create.mock.calls as unknown[][])[0]?.[0],
    ).toMatchObject({
      data: {
        tenantId: 'tenant',
        branchId: 'branch',
        status: 'DRAFT',
        secretRef: 'sealed-private',
      },
    });
    const publicOutput = JSON.stringify({
      result,
      metadata: service.ifoodOnboarding(),
      audit: audit.create.mock.calls,
    });
    expect(publicOutput).not.toContain('platform-secret-never-return');
    expect(publicOutput).not.toContain('sealed-private');
  });

  it('saves pending setup without requesting a secret from the restaurant', async () => {
    const { service, secrets } = setup('production', false);
    await expect(
      service.createManagedIfoodConnection(input),
    ).resolves.toMatchObject({ status: 'DRAFT', hasSecret: false });
    expect(secrets.sealScoped).not.toHaveBeenCalled();
  });

  it('resumes an existing registration even at quota, preserving pause and source', async () => {
    const { service, tx, secrets } = setup();
    tx.integrationConnection.findFirst.mockResolvedValue({
      publicId: 'existing',
      provider: 'ifood',
      brandId: null,
      displayName: 'Nome preservado',
      adapterVersion: 1,
      status: 'PAUSED',
      mode: 'READ_ONLY',
      config: {
        merchantId,
        clientId: 'original-client',
        onboardingMode: 'MAWALL',
      },
      secretRef: 'original-secret',
    });
    tx.integrationConnection.count.mockResolvedValue(1);
    const result = await service.createManagedIfoodConnection(input);
    expect(result).toMatchObject({
      publicId: 'existing',
      status: 'PAUSED',
      displayName: 'Nome preservado',
      hasSecret: true,
      config: { clientId: 'original-client' },
    });
    expect(result).not.toHaveProperty('secretRef');
    expect(tx.integrationConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant',
          branchId: 'branch',
          provider: 'ifood',
          status: { not: 'DISCONNECTED' },
          config: { path: ['merchantId'], equals: merchantId },
        },
      }),
    );
    expect(tx.integrationConnection.count).not.toHaveBeenCalled();
    expect(tx.integrationConnection.create).not.toHaveBeenCalled();
    expect(secrets.sealScoped).not.toHaveBeenCalled();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.integrationConnection.findFirst.mock.invocationCallOrder[0],
    );
  });

  describe('a mesma loja do iFood nao muda de marca numa nova tentativa', () => {
    const existing = {
      publicId: 'existing',
      provider: 'ifood',
      displayName: 'iFood',
      adapterVersion: 1,
      mode: 'READ_ONLY',
      config: { merchantId, clientId: 'client', onboardingMode: 'MAWALL' },
      secretRef: 'secret',
    };

    it('ligada a outra marca: recusa', async () => {
      const { service, tx } = setup();
      tx.integrationConnection.findFirst.mockResolvedValue({
        ...existing,
        status: 'ACTIVE',
        brandId: 'outra',
      });
      await expect(
        service.createManagedIfoodConnection({ ...input, brandId: 'marca-1' }),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_MERCHANT_OF_OTHER_STORE' },
      });
    });

    it('viva sem marca: recusa, nao vira da marca por baixo', async () => {
      const { service, tx } = setup();
      tx.integrationConnection.findFirst.mockResolvedValue({
        ...existing,
        status: 'ACTIVE',
        brandId: null,
      });
      await expect(
        service.createManagedIfoodConnection({ ...input, brandId: 'marca-1' }),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_MERCHANT_OF_OTHER_STORE' },
      });
    });
  });

  it('rejects audit failure before persisting a connection', async () => {
    const { service, audit, tx } = setup();
    audit.create.mockRejectedValue(new Error('audit unavailable'));
    await expect(service.createManagedIfoodConnection(input)).rejects.toThrow(
      'audit unavailable',
    );
    expect(tx.integrationConnection.create).not.toHaveBeenCalled();
  });

  it('rejects a new registration at quota before reading the platform secret', async () => {
    const { service, tx, secrets } = setup();
    tx.integrationConnection.count.mockResolvedValue(1);
    await expect(
      service.createManagedIfoodConnection(input),
    ).rejects.toMatchObject({
      response: {
        code: 'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
      },
    });
    expect(secrets.sealScoped).not.toHaveBeenCalled();
  });

  it('rejects malformed IDs before accessing persistence', async () => {
    const { service, prisma } = setup();
    await expect(
      service.createManagedIfoodConnection({
        ...input,
        merchantId: 'loja errada',
      }),
    ).rejects.toMatchObject({
      response: { code: 'IFOOD_MERCHANT_ID_INVALID' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
