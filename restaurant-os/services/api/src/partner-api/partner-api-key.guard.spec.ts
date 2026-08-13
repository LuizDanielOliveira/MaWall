import { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { TenantContextService } from '../database/tenant-context.service';
import { PartnerApiKeyGuard } from './partner-api-key.guard';
import {
  digestPartnerApiKey,
  generatePartnerApiKey,
} from './partner-api.crypto';

function contextFor(key?: string) {
  const request = {
    header: jest.fn((name: string) =>
      name.toLowerCase() === 'x-api-key' ? key : undefined,
    ),
  };
  return {
    request,
    context: {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext,
  };
}

describe('PartnerApiKeyGuard', () => {
  const pepper = 'p'.repeat(64);

  function fixture(environment: 'test' | 'live' = 'test') {
    const generated = generatePartnerApiKey(environment);
    const prisma = {
      apiCredential: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'credential-id',
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          applicationId: 'application-id',
          secretHash: digestPartnerApiKey(generated.secret, pepper),
          scopes: ['orders:read', 'admin:*'],
          expiresAt: null,
          revokedAt: null,
          lastUsedAt: new Date(),
          application: { status: 'ACTIVE' },
        }),
        updateMany: jest.fn(),
      },
    };
    const config = new ConfigService({
      PARTNER_API_ENABLED: 'true',
      PARTNER_API_KEY_PEPPER: pepper,
      NODE_ENV: 'test',
    });
    return {
      generated,
      prisma,
      config,
      guard: new PartnerApiKeyGuard(prisma as never, config),
    };
  }

  it('deriva tenant/filial/scopes somente do registro autenticado', async () => {
    const { generated, guard, prisma } = fixture();
    const { request, context } = contextFor(generated.key);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request).toMatchObject({
      partner: {
        credentialId: 'credential-id',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        scopes: ['orders:read'],
      },
    });
    expect(prisma.apiCredential.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { prefix: `test:${generated.prefix}` },
      }),
    );
  });

  it('resolve a credencial em SystemScope e vincula o tenant dela ao contexto da requisição', async () => {
    const { generated, prisma, config } = fixture();
    const tenantContext = new TenantContextService();
    const guard = new PartnerApiKeyGuard(
      prisma as never,
      config,
      tenantContext,
    );
    // O middleware de request abre um contexto vazio antes dos guards; o bind
    // do guard precisa preencher ESTE store com o tenant da credencial.
    await tenantContext.open(async () => {
      await expect(
        guard.canActivate(contextFor(generated.key).context),
      ).resolves.toBe(true);
      expect(tenantContext.current()).toMatchObject({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        scope: expect.objectContaining({
          kind: 'tenant',
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          source: 'partner-api',
        }),
      });
    });
  });

  it('rejeita segredo incorreto sem revelar estado da chave', async () => {
    const { generated, guard } = fixture();
    const wrong =
      generated.key.slice(0, -1) + (generated.key.endsWith('a') ? 'b' : 'a');
    await expect(
      guard.canActivate(contextFor(wrong).context),
    ).rejects.toMatchObject({
      status: 401,
    });
  });

  it('rejeita chave test em produção antes da consulta', async () => {
    const { generated, guard, config, prisma } = fixture('test');
    config.set('NODE_ENV', 'production');
    await expect(
      guard.canActivate(contextFor(generated.key).context),
    ).rejects.toMatchObject({ status: 401 });
    expect(prisma.apiCredential.findUnique).not.toHaveBeenCalled();
  });

  it('falha fechado quando a capacidade está desligada', async () => {
    const { generated, guard, config } = fixture();
    config.set('PARTNER_API_ENABLED', 'false');
    await expect(
      guard.canActivate(contextFor(generated.key).context),
    ).rejects.toMatchObject({ status: 503 });
  });
});
