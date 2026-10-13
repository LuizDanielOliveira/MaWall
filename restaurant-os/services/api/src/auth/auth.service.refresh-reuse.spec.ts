import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

/**
 * Detecção de reuso de refresh token (achado A13 da auditoria).
 *
 * Antes, a rotação APAGAVA o token antigo. Efeito: um atacante que roubasse um
 * refresh token o usava, recebia um par novo, e a vítima — no refresh seguinte —
 * recebia 401 e interpretava como "a sessão caiu". O sistema nunca sabia que
 * houve roubo, apesar de ter a evidência exata na mão (um token já rotacionado
 * sendo reapresentado). Detecção de reuso é o único sinal disponível para esse
 * ataque, e ele era descartado.
 */
describe('AuthService refresh reuse', () => {
  const authUser = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'user@example.invalid',
    name: 'User',
    authVersion: 3,
    roles: [],
    permissions: [],
  };

  function setup(storedToken: Record<string, unknown> | null) {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { authVersion: authUser.authVersion, status: 'ACTIVE' },
        ]),
      refreshToken: {
        findFirst: jest.fn().mockResolvedValue(storedToken),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 'refresh-new' }),
      },
      user: {
        update: jest.fn().mockResolvedValue(undefined),
        findUnique: jest.fn().mockResolvedValue({
          tenantId: authUser.tenantId,
          branchId: authUser.branchId,
        }),
      },
      $transaction: jest.fn(
        (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          operation(prisma),
      ),
    };
    const auditLogService = { create: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(
      { findAuthUserById: jest.fn().mockResolvedValue(authUser) } as never,
      { signAsync: jest.fn().mockResolvedValue('access') } as never,
      {
        get: jest.fn((_key: string, fallback?: unknown) => fallback),
        getOrThrow: jest.fn().mockReturnValue('secret'),
      } as never,
      auditLogService as never,
      prisma as never,
      { createLoginChallenge: jest.fn().mockResolvedValue(null) } as never,
    );
    return { service, prisma, auditLogService };
  }

  const validToken = {
    id: 'refresh-1',
    userId: authUser.id,
    authVersion: authUser.authVersion,
    user: { tenantId: authUser.tenantId, branchId: authUser.branchId },
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  };

  it('marca o token rotacionado em vez de apagá-lo', async () => {
    const { service, prisma } = setup(validToken);

    await service.refresh('token-cru');

    // Apagar destruiria a evidência que torna o reuso detectável.
    const calls = prisma.refreshToken.updateMany.mock.calls as unknown as Array<
      [
        {
          where: { id: string; revokedAt: Date | null };
          data: { revokedAt: Date };
        },
      ]
    >;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].where.id).toBe('refresh-1');
    expect(calls[0][0].where.revokedAt).toBeNull();
    expect(calls[0][0].data.revokedAt).toBeInstanceOf(Date);
  });

  it('derruba TODAS as sessões quando um token já revogado é reapresentado', async () => {
    // Sem `auditLogService` aqui: este caso mede a REVOGAÇÃO. O traço na
    // auditoria tem caso próprio logo abaixo ('registra o reuso na
    // auditoria'), com asserção de verdade — manter o binding solto aqui só
    // sugeria uma cobertura que este caso nunca teve.
    const { service, prisma } = setup({
      ...validToken,
      revokedAt: new Date(Date.now() - 1_000),
    });

    await expect(service.refresh('token-roubado')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    // Não dá para distinguir vítima de atacante — então a família inteira cai.
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: authUser.id },
    });
    // authVersion++ invalida na hora todo access token já emitido.
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: authUser.id },
      data: { authVersion: { increment: 1 } },
    });
    // E nenhum par novo é emitido para quem apresentou o token reusado.
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('registra o reuso na auditoria — é o único traço de credencial roubada', async () => {
    const { service, auditLogService } = setup({
      ...validToken,
      revokedAt: new Date(Date.now() - 1_000),
    });

    await expect(service.refresh('token-roubado')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(auditLogService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.refresh_reuse_detected',
        userId: authUser.id,
        tenantId: authUser.tenantId,
      }),
    );
  });

  it('token expirado continua sendo 401 simples, sem alarme de reuso', async () => {
    const { service, prisma, auditLogService } = setup({
      ...validToken,
      expiresAt: new Date(Date.now() - 1_000),
    });

    await expect(service.refresh('token-velho')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(auditLogService.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('token desconhecido não dispara revogação em massa', async () => {
    const { service, prisma } = setup(null);

    await expect(service.refresh('token-inventado')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
