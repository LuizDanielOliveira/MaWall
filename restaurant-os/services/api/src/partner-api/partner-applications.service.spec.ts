import { BadRequestException } from '@nestjs/common';
import {
  PartnerApplicationsService,
  publicCredentialPrefix,
  resolveManagedBranch,
} from './partner-applications.service';

describe('publicCredentialPrefix', () => {
  it('remove somente o marcador interno de ambiente', () => {
    expect(publicCredentialPrefix('live:abc123')).toBe('abc123');
    expect(publicCredentialPrefix('test:def456')).toBe('def456');
    expect(publicCredentialPrefix('legacy-prefix')).toBe('legacy-prefix');
  });
});

describe('resolveManagedBranch', () => {
  it('prende um administrador de filial à própria filial', () => {
    expect(resolveManagedBranch({ branchId: 'branch-a' })).toBe('branch-a');
    expect(resolveManagedBranch({ branchId: 'branch-a' }, 'branch-a')).toBe(
      'branch-a',
    );
  });

  it('rejeita tentativa de administrar credencial de outra filial', () => {
    expect(() =>
      resolveManagedBranch({ branchId: 'branch-a' }, 'branch-b'),
    ).toThrow(BadRequestException);
  });

  it('permite ao administrador de tenant escolher filial ou escopo global', () => {
    expect(resolveManagedBranch({ branchId: undefined })).toBeNull();
    expect(resolveManagedBranch({ branchId: undefined }, 'branch-b')).toBe(
      'branch-b',
    );
  });
});

describe('PartnerApplicationsService credential revocation', () => {
  function setup(updateCount = 1) {
    const tx = {
      apiCredential: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'credential-1',
          branchId: 'branch-owned-by-credential',
        }),
        updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
      },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const audit = { createWithin: jest.fn().mockResolvedValue({}) };
    const service = new PartnerApplicationsService(
      prisma as never,
      {} as never,
      audit as never,
      {} as never,
    );
    return { service, prisma, tx, audit };
  }

  it('revokes and audits atomically using the credential branch', async () => {
    const { service, prisma, tx, audit } = setup();
    const revoked = await service.revokeCredential(
      { tenantId: 'tenant-1', sub: 'corporate-admin' } as never,
      'application-1',
      'credential-1',
    );
    expect(revoked.id).toBe('credential-1');
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.apiCredential.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'credential-1',
        applicationId: 'application-1',
        tenantId: 'tenant-1',
        branchId: 'branch-owned-by-credential',
        revokedAt: null,
      },
      data: { revokedAt: revoked.revokedAt },
    });
    expect(audit.createWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        branchId: 'branch-owned-by-credential',
        userId: 'corporate-admin',
        action: 'api_credential.revoked',
      }),
    );
  });

  it('does not audit when a concurrent revocation wins the conditional update', async () => {
    const { service, audit } = setup(0);
    await expect(
      service.revokeCredential(
        { tenantId: 'tenant-1', sub: 'admin-1' } as never,
        'application-1',
        'credential-1',
      ),
    ).rejects.toThrow('Chave não encontrada');
    expect(audit.createWithin).not.toHaveBeenCalled();
  });
});

describe('PartnerApplicationsService resource quotas', () => {
  const user = { tenantId: 'tenant-1', sub: 'admin-1' } as never;
  const baseDto = {
    name: 'App de pedidos',
    scopes: ['orders:read'],
  } as never;

  function quotaFixture(input: {
    applications?: number;
    activeCredentials?: number;
    totalCredentials?: number;
    applicationLimit?: number | null;
    credentialLimit?: number | null;
  }) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      partnerApplication: {
        count: jest.fn().mockResolvedValue(input.applications ?? 0),
        create: jest.fn().mockResolvedValue({
          id: 'application-1',
          name: 'App de pedidos',
        }),
      },
      apiCredential: {
        count: jest
          .fn()
          .mockResolvedValueOnce(input.activeCredentials ?? 0)
          .mockResolvedValueOnce(input.totalCredentials ?? 0),
        create: jest.fn().mockResolvedValue({
          id: 'credential-1',
          name: 'Chave inicial',
          prefix: 'test:prefix',
          scopes: ['orders:read'],
        }),
      },
    };
    const prisma = {
      partnerApplication: { findFirst: jest.fn() },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const entitlements = {
      assertEnabledWithin: jest.fn(
        (_tx: unknown, _tenantId: string, capability: string) =>
          Promise.resolve({
            enabled: true,
            limit:
              capability === 'partner_api.applications.max'
                ? (input.applicationLimit ?? null)
                : (input.credentialLimit ?? null),
          }),
      ),
    };
    const service = new PartnerApplicationsService(
      prisma as never,
      {
        get: jest.fn((key: string, fallback?: unknown) => {
          if (key === 'PARTNER_API_ENABLED') return 'true';
          if (key === 'PARTNER_API_KEY_PEPPER') return 'p'.repeat(32);
          return fallback;
        }),
      } as never,
      { createWithin: jest.fn() } as never,
      entitlements as never,
    );
    return { service, prisma, tx, entitlements };
  }

  it('serializa e bloqueia a criacao ao atingir a cota de Partner Apps', async () => {
    const fixture = quotaFixture({ applications: 3, applicationLimit: 3 });

    await expect(fixture.service.create(user, baseDto)).rejects.toMatchObject({
      response: {
        code: 'PARTNER_APPLICATION_QUOTA_EXCEEDED',
        limit: 3,
        consumed: 3,
      },
    });
    expect(fixture.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(fixture.entitlements.assertEnabledWithin).toHaveBeenCalledWith(
      fixture.tx,
      'tenant-1',
      'partner_api.applications.max',
    );
    expect(fixture.tx.partnerApplication.create).not.toHaveBeenCalled();
  });

  it('conta apenas credenciais nao revogadas e nao expiradas na cota comercial', async () => {
    const fixture = quotaFixture({
      applications: 0,
      applicationLimit: 5,
      activeCredentials: 2,
      totalCredentials: 40,
      credentialLimit: 2,
    });

    await expect(fixture.service.create(user, baseDto)).rejects.toMatchObject({
      response: {
        code: 'PARTNER_CREDENTIAL_QUOTA_EXCEEDED',
        limit: 2,
        consumed: 2,
      },
    });
    const [activeCountInput] = fixture.tx.apiCredential.count.mock
      .calls[0] as unknown as [
      {
        where: {
          tenantId: string;
          revokedAt: null;
          OR: [{ expiresAt: null }, { expiresAt: { gt: Date } }];
        };
      },
    ];
    expect(activeCountInput.where).toMatchObject({
      tenantId: 'tenant-1',
      revokedAt: null,
    });
    expect(activeCountInput.where.OR[0]).toEqual({ expiresAt: null });
    expect(activeCountInput.where.OR[1].expiresAt.gt).toBeInstanceOf(Date);
    expect(fixture.tx.apiCredential.create).not.toHaveBeenCalled();
  });

  it('aplica hard cap ao historico total mesmo se as chaves antigas foram revogadas', async () => {
    const fixture = quotaFixture({
      applications: 0,
      activeCredentials: 0,
      totalCredentials: 10_000,
    });

    await expect(fixture.service.create(user, baseDto)).rejects.toMatchObject({
      response: {
        code: 'PARTNER_CREDENTIAL_HARD_CAP_EXCEEDED',
        limit: 10_000,
        consumed: 10_000,
      },
    });
  });

  it('preserva LEGACY_FULL ilimitado sem bloquear recursos existentes', async () => {
    const fixture = quotaFixture({
      applications: 500,
      activeCredentials: 500,
      totalCredentials: 500,
      applicationLimit: null,
      credentialLimit: null,
    });

    await expect(fixture.service.create(user, baseDto)).resolves.toMatchObject({
      application: { id: 'application-1' },
      credential: { id: 'credential-1', displayedOnce: true },
    });
    expect(fixture.entitlements.assertEnabledWithin).toHaveBeenNthCalledWith(
      1,
      fixture.tx,
      'tenant-1',
      'partner_api.applications.max',
    );
    expect(fixture.entitlements.assertEnabledWithin).toHaveBeenNthCalledWith(
      2,
      fixture.tx,
      'tenant-1',
      'partner_api.credentials.max',
    );
    expect(fixture.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(fixture.tx.partnerApplication.create).toHaveBeenCalledTimes(1);
    expect(fixture.tx.apiCredential.create).toHaveBeenCalledTimes(1);
  });
});

describe('PartnerApplicationsService credential issuance boundary', () => {
  function fixture(
    application: {
      id: string;
      tenantId: string;
      branchId: string | null;
    } | null,
  ) {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce(application ? [application] : [])
        .mockResolvedValueOnce([{ locked: true }]),
      apiCredential: {
        count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(0),
        create: jest.fn().mockResolvedValue({
          id: 'credential-2',
          name: 'Rotacao',
          scopes: ['orders:read'],
          expiresAt: null,
          createdAt: new Date(),
        }),
      },
    };
    const prisma = {
      partnerApplication: { findFirst: jest.fn() },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const service = new PartnerApplicationsService(
      prisma as never,
      {
        get: jest.fn((key: string, fallback?: unknown) => {
          if (key === 'PARTNER_API_ENABLED') return 'true';
          if (key === 'PARTNER_API_KEY_PEPPER') return 'p'.repeat(32);
          return fallback;
        }),
      } as never,
      { createWithin: jest.fn().mockResolvedValue({}) } as never,
      {
        assertEnabledWithin: jest.fn().mockResolvedValue({ limit: 5 }),
      } as never,
    );
    return { service, prisma, tx };
  }

  it('trava e revalida a aplicacao ativa dentro da transacao de emissao', async () => {
    const f = fixture({
      id: 'application-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });

    await expect(
      f.service.createCredential(
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          sub: 'admin-1',
        } as never,
        'application-1',
        { name: 'Rotacao', scopes: ['orders:read'] } as never,
      ),
    ).resolves.toMatchObject({ id: 'credential-2', displayedOnce: true });
    expect(f.prisma.partnerApplication.findFirst).not.toHaveBeenCalled();
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(f.tx.apiCredential.create).toHaveBeenCalledTimes(1);
  });

  it('falha fechado sem criar segredo filho se a aplicacao deixou de estar ativa', async () => {
    const f = fixture(null);

    await expect(
      f.service.createCredential(
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          sub: 'admin-1',
        } as never,
        'application-1',
        { name: 'Rotacao', scopes: ['orders:read'] } as never,
      ),
    ).rejects.toThrow('Aplicacao nao encontrada');
    expect(f.tx.apiCredential.create).not.toHaveBeenCalled();
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
